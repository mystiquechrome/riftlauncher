import { create } from "zustand";
import { useLauncherStore } from "@/app/store";
import { translate } from "@/shared/i18n";
import { validPosition } from "./wallLayout";
import { sanitizeWallDrawing, validWallDrawing } from "./wallDrawing";
import type { Account, Instance, Language } from "@/shared/types";
import { renderSkinHeadDataUrl } from "@/shared/ui/AccountAvatar";
import {
  getRiftWsUrl,
  RiftApiError,
  riftBackendApi,
  type Accessory,
  type BootstrapResponse,
  type EquippedAccessory,
  type WsServerEvent,
} from "@/features/players/backendApi";
import type {
  DirectMessage,
  MediaVideo,
  MyProfileSettings,
  PackVisibility,
  PlayerPresence,
  PlayerProfile,
  PlayersSubView,
  SharedModpack,
  WallCursor,
  WallDrawingStroke,
  WallPosition,
  WallPost,
  WallPostImage,
} from "@/features/players/types";

// Clean up any legacy demo-mode data from earlier prototypes
try {
  window.localStorage.removeItem("rift_social_demo_v1");
} catch {
  // ignore
}

export type ConnectionStatus = "idle" | "connecting" | "connected" | "error";

const DEFAULT_MY_PROFILE: MyProfileSettings = {
  bio: "",
  customAvatarData: null,
  avatarKind: "skin",
  avatarPresetId: null,
  avatarColor: "#cfe391",
  bannerData: null,
  bannerPreset: "auto",
  presence: "online",
  allowMessagesFrom: "friends",
};

const INITIAL_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 15_000;
const OFFLINE_FALLBACK_RETRY_MS = 15_000;
const CONNECT_REQUEST_TIMEOUT_MS = 12_000;
const PING_INTERVAL_MS = 25_000;
const PONG_TIMEOUT_MS = 8_000;
const BACKGROUND_SYNC_INTERVAL_MS = 20_000;
const SOFT_REFRESH_THROTTLE_MS = 5_000;

// Module-level socket & timers (kept outside Zustand state to avoid re-renders)
let activeSocket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let pingTimer: number | null = null;
let pongTimeoutTimer: number | null = null;
let backgroundSyncTimer: number | null = null;
let lastBootstrapRefreshAt = 0;
let lifecycleCleanup: (() => void) | null = null;
let desiredAccount: Account | null = null;
let connectGeneration = 0;
let retryDelayMs = INITIAL_RETRY_DELAY_MS;
let wsConsecutiveFailures = 0;
let connectInFlight = false;
let activeConnectAbort: AbortController | null = null;
const typingClearTimers = new Map<string, number>();

function clearPongTimeout() {
  if (pongTimeoutTimer !== null) {
    window.clearTimeout(pongTimeoutTimer);
    pongTimeoutTimer = null;
  }
}

function clearReconnectTimer() {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function closeSocketOnly() {
  if (pingTimer !== null) {
    window.clearInterval(pingTimer);
    pingTimer = null;
  }
  clearPongTimeout();
  if (activeSocket) {
    const ws = activeSocket;
    activeSocket = null;
    ws.onopen = null;
    ws.onclose = null;
    ws.onmessage = null;
    ws.onerror = null;
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
}

function abortInFlightConnect() {
  if (activeConnectAbort) {
    activeConnectAbort.abort();
    activeConnectAbort = null;
  }
  connectInFlight = false;
}

function stopAllConnectionWork() {
  connectGeneration += 1;
  desiredAccount = null;
  retryDelayMs = INITIAL_RETRY_DELAY_MS;
  wsConsecutiveFailures = 0;
  abortInFlightConnect();
  clearReconnectTimer();
  closeSocketOnly();
  if (backgroundSyncTimer !== null) {
    window.clearInterval(backgroundSyncTimer);
    backgroundSyncTimer = null;
  }
  if (lifecycleCleanup) {
    lifecycleCleanup();
    lifecycleCleanup = null;
  }
  for (const timer of typingClearTimers.values()) {
    window.clearTimeout(timer);
  }
  typingClearTimers.clear();
}

function normalizeOwner(id: string, myUserId: string | null): string {
  return myUserId && id === myUserId ? "me" : id;
}

function localPositionKey(owner: string, id: string) {
  return `rift.wall.position.${owner}.${id}`;
}

function localDrawingKey(owner: string) {
  return `rift.wall.drawing.${owner}`;
}

function loadLocalWallDrawing(owner: string): WallDrawingStroke[] {
  try {
    const raw = localStorage.getItem(localDrawingKey(owner));
    if (!raw) return [];
    return sanitizeWallDrawing(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writeLocalWallDrawing(owner: string, strokes: WallDrawingStroke[]) {
  try {
    const key = localDrawingKey(owner);
    if (strokes.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(strokes));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function normalizeWallPost(post: WallPost, myId: string): WallPost {
  const wallOwnerId = normalizeOwner(post.wallOwnerId ?? post.authorId, myId);
  // Updated servers explicitly send null for automatic layout.
  const localPositionOnly = wallOwnerId === "me" && post.position === undefined;
  let position = post.position;
  if (localPositionOnly) {
    try {
      const saved = JSON.parse(localStorage.getItem(localPositionKey(myId, post.id)) ?? "null");
      if (validPosition(saved)) position = saved;
    } catch { /* Corrupt or unavailable storage leaves the post in flow. */ }
  }
  return {
    ...post,
    localPositionOnly,
    position,
    authorId: normalizeOwner(post.authorId, myId),
    wallOwnerId,
    videos: post.videos ?? [],
    comments: post.comments.map((c) => ({
      ...c,
      authorId: normalizeOwner(c.authorId, myId),
      likes: c.likes ?? 0,
      likedByMe: c.likedByMe ?? false,
    })),
  };
}

function normalizeBootstrap(data: BootstrapResponse): {
  myUserId: string;
  myProfile: MyProfileSettings;
  players: PlayerProfile[];
  packs: SharedModpack[];
  posts: WallPost[];
  wallDrawingsByOwner: Record<string, WallDrawingStroke[]>;
  wallDrawingLocalOnly: boolean;
  wallHistoryBefore: WallCursor | null;
  messages: DirectMessage[];
  pinnedMessageByPeer: Record<string, string>;
  equippedAccessories: EquippedAccessory[];
} {
  const myId = data.me.id;
  // A full bootstrap page may have older posts on the server.
  const last = data.posts.length >= 250 ? data.posts.at(-1) : null;
  const wallDrawingLocalOnly = data.wallDrawings === undefined;
  const wallDrawingsByOwner: Record<string, WallDrawingStroke[]> = {};
  if (wallDrawingLocalOnly) {
    const localOwn = loadLocalWallDrawing(myId);
    if (localOwn.length > 0) wallDrawingsByOwner.me = localOwn;
  } else {
    for (const [ownerId, rawStrokes] of Object.entries(data.wallDrawings ?? {})) {
      const normalizedOwner = normalizeOwner(ownerId, myId);
      const clean = sanitizeWallDrawing(rawStrokes);
      if (clean.length > 0) wallDrawingsByOwner[normalizedOwner] = clean;
    }
    if (wallDrawingsByOwner.me) {
      writeLocalWallDrawing(myId, wallDrawingsByOwner.me);
    }
  }
  return {
    myUserId: myId,
    myProfile: data.myProfile,
    players: data.players,
    packs: data.packs.map((p) => ({
      ...p,
      ownerId: normalizeOwner(p.ownerId, myId),
    })),
    posts: data.posts.map((post) => normalizeWallPost(post, myId)),
    wallDrawingsByOwner,
    wallDrawingLocalOnly,
    wallHistoryBefore: last ? { id: last.id, createdAt: last.createdAt } : null,
    messages: data.messages.map((m) => ({
      ...m,
      senderId: normalizeOwner(m.senderId, myId),
    })),
    pinnedMessageByPeer: data.pinnedMessageByPeer ?? {},
    equippedAccessories: data.equippedAccessories ?? [],
  };
}

function confirmMessage(local: DirectMessage, saved: DirectMessage): DirectMessage {
  return {
    ...saved,
    senderId: "me",
    clientKey: local.clientKey,
    createdAt: local.createdAt,
    serverCreatedAt: saved.createdAt,
  };
}

function insertReceivedMessage(messages: DirectMessage[], incoming: DirectMessage) {
  // The API emits UTC timestamps with variable fractional precision. Removing
  // the trailing Z keeps their chronological order down to database precision.
  const timestamp = incoming.createdAt.replace(/Z$/, "");
  let index = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    const previous = messages[i];
    if (previous.peerId !== incoming.peerId || previous.clientKey === previous.id) continue;
    const serverTime = previous.serverCreatedAt ?? previous.createdAt;
    if (serverTime.replace(/Z$/, "") <= timestamp) break;
    index = i;
  }
  const next = messages.slice();
  next.splice(index, 0, incoming);
  return next;
}

// Keep visible rows in place across a history refresh. Insert missed history just
// before its next known neighbour, and keep changes received during the request.
function reconcileMessageHistory(
  before: DirectMessage[],
  live: DirectMessage[],
  history: DirectMessage[]
) {
  const snapshot = new Map(before.map((m) => [m.id, m]));
  const current = new Set(live.map((m) => m.id));
  const saved = new Map(history.map((m) => [m.id, m]));
  const merged: DirectMessage[] = [];
  let missing: DirectMessage[] = [];
  let lastKnownId: string | undefined;
  const insertBefore = new Map<string, DirectMessage[]>();
  for (const msg of history) {
    if (current.has(msg.id)) {
      lastKnownId = msg.id;
      if (missing.length) insertBefore.set(msg.id, missing);
      missing = [];
    } else if (!snapshot.has(msg.id)) {
      missing.push(msg);
    }
  }
  if (!lastKnownId) merged.push(...missing);
  for (const msg of live) {
    const earlier = insertBefore.get(msg.id);
    if (earlier) merged.push(...earlier);
    const remote = saved.get(msg.id);
    if (snapshot.get(msg.id) !== msg || msg.id === msg.clientKey) {
      merged.push(msg);
    } else if (remote) {
      merged.push(msg.clientKey ? confirmMessage(msg, remote) : remote);
    }
    if (msg.id === lastKnownId) merged.push(...missing);
  }
  return merged;
}

function bumpMinorRevision(rev: string): string {
  const parts = rev.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length >= 2 && parts.every((n) => !Number.isNaN(n))) {
    return `${parts[0]}.${parts[1] + 1}`;
  }
  return "1.1";
}

interface SocialStoreState {
  // Backend connection state
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  hasConnectedOnce: boolean;
  isRetrying: boolean;
  connectedAccountId: string | null;
  authToken: string | null;
  myUserId: string | null;

  // Live social data from Rift Rust backend
  myProfile: MyProfileSettings;
  players: PlayerProfile[];
  packs: SharedModpack[];
  posts: WallPost[];
  wallDrawingsByOwner: Record<string, WallDrawingStroke[]>;
  wallDrawingLocalOnly: boolean;
  wallHistoryBefore: WallCursor | null;
  messages: DirectMessage[];
  pinnedMessageByPeer: Record<string, string>;
  draftsByPeer: Record<string, string>;
  historyHasMoreByPeer: Record<string, boolean>;
  loadingHistoryByPeer: Record<string, boolean>;
  equippedAccessories: EquippedAccessory[];
  accessoriesCatalog: Accessory[];

  // UI Navigation
  selectedPlayerId: string;
  subView: PlayersSubView;
  selectedPackId: string | null;
  previousSubViewBeforePack: PlayersSubView;
  typingPeerIds: Record<string, boolean>;

  // Lifecycle
  connect: (account: Account) => Promise<void>;
  retryConnection: () => Promise<void>;
  syncSkinHead: (skinUrl: string | null) => Promise<void>;
  refreshBootstrap: () => Promise<void>;
  disconnect: () => void;
  searchPlayersRemote: (query: string) => Promise<void>;

  // Navigation
  openPlayerProfile: (playerId: string) => void;
  openPlayerChat: (playerId: string) => void;
  openFriends: () => void;
  openDiscover: () => void;
  openPackDetail: (packId: string) => void;
  closePackDetail: () => void;

  // My profile customization & live presence
  updateMyProfile: (patch: Partial<MyProfileSettings>) => void;
  publishPresence: (
    presence: PlayerPresence,
    playingPackId?: string | null,
    playingLabel?: string | null
  ) => void;

  // Relations
  sendFriendRequest: (playerId: string) => void;
  cancelFriendRequest: (playerId: string) => void;
  acceptFriendRequest: (playerId: string) => void;
  declineFriendRequest: (playerId: string) => void;
  removeFriend: (playerId: string) => void;
  toggleFavoritePlayer: (playerId: string) => void;
  toggleMutePlayer: (playerId: string) => void;

  // Modpacks
  publishLocalInstance: (
    instance: Instance,
    modCount: number,
    modNames: Array<{ name: string; version: string; slug?: string }>,
    visibility: PackVisibility,
    allowedFriendIds?: string[]
  ) => SharedModpack;
  publishLocalInstanceAsync: (
    instance: Instance,
    modCount: number,
    modNames: Array<{ name: string; version: string; slug?: string }>,
    visibility: PackVisibility,
    allowedFriendIds?: string[]
  ) => Promise<SharedModpack>;
  updatePackVisibility: (
    packId: string,
    visibility: PackVisibility,
    allowedFriendIds?: string[]
  ) => void;
  publishPackRevision: (
    packId: string,
    changelog: string,
    alsoPostToWall: boolean
  ) => void;
  unpublishPack: (packId: string) => void;
  togglePackLike: (packId: string) => void;
  markPackInstalled: (
    packId: string,
    localInstanceId: string,
    syncEnabled: boolean
  ) => void;
  syncInstalledPack: (packId: string) => void;
  detachSyncedPack: (packId: string) => void;

  // Wall posts & comments
  searchWallHistory: (
    playerId: string,
    query: string,
    myUsername: string,
    before: WallCursor,
    signal: AbortSignal
  ) => Promise<WallCursor | null>;
  clearWallHistory: () => void;
  createWallPost: (input: {
    text: string;
    formattedHtml?: string | null;
    images: WallPostImage[];
    videos?: MediaVideo[];
    attachedPackId?: string | null;
    wallOwnerId?: string | null;
  }) => void;
  editWallPost: (
    postId: string,
    nextText: string,
    formattedHtml?: string | null,
    images?: WallPostImage[],
    videos?: MediaVideo[]
  ) => void;
  deleteWallPost: (postId: string) => void;
  moveWallPost: (postId: string, position: WallPosition | null) => void;
  saveMyWallDrawing: (strokes: WallDrawingStroke[]) => void;
  fetchPlayerWallDrawing: (playerId: string) => Promise<void>;
  togglePostLike: (postId: string) => void;
  addPostComment: (
    postId: string,
    text: string,
    reply?: { parentId?: string | null; replyToId?: string | null }
  ) => void;
  deletePostComment: (postId: string, commentId: string) => void;
  toggleCommentLike: (postId: string, commentId: string) => void;

  // Messages 1-on-1
  setDraft: (peerId: string, text: string) => void;
  loadOlderMessages: (peerId: string) => Promise<void>;
  markConversationRead: (peerId: string) => void;
  sendTyping: (peerId: string, isTyping: boolean) => void;
  sendMessage: (input: {
    peerId: string;
    text: string;
    replyToId?: string | null;
    forwardedFromUsername?: string | null;
    sharedPackId?: string | null;
    sharedPostId?: string | null;
    imageData?: string | null;
    videoUrl?: string | null;
    videoMeta?: MediaVideo | null;
    lang?: Language;
  }) => void;
  editMessage: (messageId: string, nextText: string) => void;
  deleteMessage: (messageId: string) => void;
  togglePinMessage: (peerId: string, messageId: string) => void;
  toggleMessageReaction: (messageId: string, emoji: string) => void;

  // Accessories (Rift Companion sync)
  loadAccessoriesCatalog: () => Promise<void>;
  equipAccessories: (
    slots: Array<{
      slot: string;
      accessoryId: string | null;
      config?: Record<string, unknown>;
    }>
  ) => Promise<void>;
}

export const useSocialStore = create<SocialStoreState>((set, get) => {
  // At most one request in flight per post. Coalesce successive moves and undo.
  const moves = new Map<string, { target: WallPosition | null; token: string }>();
  let localNoticeShown = false;
  let drawingLocalNoticeShown = false;
  let drawingSyncTimer: number | null = null;
  let drawingSyncJob: {
    token: string;
    target: WallDrawingStroke[];
    inFlight: boolean;
  } | null = null;
  const fetchedRemoteDrawings = new Set<string>();
  const applyPosition = (id: string, position: WallPosition | null) =>
    set(s => ({ posts: s.posts.map(p => p.id === id ? { ...p, position } : p) }));
  // Serialize delivery within each conversation. Other conversations send independently.
  let nextLocalId = 0;
  const sendQueues = new Map<string, Promise<void>>();
  const activeSends = new Map<string, Promise<void>>();

  const sendPing = (ws: WebSocket) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({ type: "ping", payload: {} }));
    } catch {
      try {
        ws.close();
      } catch {
        // ignore
      }
      return;
    }
    if (pongTimeoutTimer === null) {
      pongTimeoutTimer = window.setTimeout(() => {
        pongTimeoutTimer = null;
        if (activeSocket === ws) {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
      }, PONG_TIMEOUT_MS);
    }
  };

  const scheduleRetry = (generation: number, delayOverride?: number) => {
    if (generation !== connectGeneration || !desiredAccount) return;
    if (delayOverride !== undefined) {
      clearReconnectTimer();
    } else if (reconnectTimer !== null) {
      return;
    }

    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    const delay =
      delayOverride ?? (isOffline ? OFFLINE_FALLBACK_RETRY_MS : retryDelayMs);
    if (delayOverride === undefined && !isOffline) {
      retryDelayMs = Math.min(
        MAX_RETRY_DELAY_MS,
        Math.round(retryDelayMs * 1.8)
      );
    }

    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (generation !== connectGeneration || !desiredAccount) return;
      if (connectInFlight) {
        scheduleRetry(generation, INITIAL_RETRY_DELAY_MS);
        return;
      }
      const state = get();
      if (
        state.authToken &&
        state.myUserId &&
        wsConsecutiveFailures < 2
      ) {
        openSocket(state.authToken, true, generation);
      } else {
        void performFullConnect(desiredAccount, {
          silent: state.connectionStatus === "error",
          generation,
        });
      }
    }, delay);
  };

  const ensureLifecycleWatchers = () => {
    if (!lifecycleCleanup) {
      const triggerSoftRefresh = () => {
        if (!desiredAccount) return;
        const now = Date.now();
        if (now - lastBootstrapRefreshAt < SOFT_REFRESH_THROTTLE_MS) return;
        if (document.visibilityState === "hidden") return;
        void get().refreshBootstrap();
      };

      const onOnline = () => {
        if (!desiredAccount) return;
        retryDelayMs = INITIAL_RETRY_DELAY_MS;
        wsConsecutiveFailures = 0;
        const state = get();
        const socketOpen =
          activeSocket !== null && activeSocket.readyState === WebSocket.OPEN;
        if (state.connectionStatus !== "connected" || !socketOpen) {
          clearReconnectTimer();
          if (connectInFlight) return;
          set({ connectionStatus: "connecting", connectionError: null });
          if (state.authToken && state.myUserId) {
            openSocket(state.authToken, true, connectGeneration);
          } else {
            void performFullConnect(desiredAccount, {
              silent: false,
              generation: connectGeneration,
            });
          }
        } else {
          triggerSoftRefresh();
        }
      };

      const onOffline = () => {
        if (!desiredAccount) return;
        closeSocketOnly();
        set({
          connectionStatus: "error",
          connectionError: "offline",
          isRetrying: false,
        });
        scheduleRetry(connectGeneration, OFFLINE_FALLBACK_RETRY_MS);
      };

      const onForeground = () => {
        if (!desiredAccount || document.visibilityState === "hidden") return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          return;
        }
        const state = get();
        const socketOpen =
          activeSocket !== null && activeSocket.readyState === WebSocket.OPEN;
        if (state.connectionStatus === "error") {
          retryDelayMs = INITIAL_RETRY_DELAY_MS;
          if (!connectInFlight) {
            clearReconnectTimer();
            scheduleRetry(connectGeneration, 150);
          }
          return;
        }
        if (state.connectionStatus === "connected") {
          if (socketOpen && activeSocket) {
            sendPing(activeSocket);
            triggerSoftRefresh();
          } else {
            wsConsecutiveFailures = 0;
            retryDelayMs = INITIAL_RETRY_DELAY_MS;
            clearReconnectTimer();
            if (state.authToken && state.myUserId) {
              openSocket(state.authToken, true, connectGeneration);
            } else if (!connectInFlight) {
              void performFullConnect(desiredAccount, {
                silent: false,
                generation: connectGeneration,
              });
            }
          }
        }
      };

      const onVisibilityChange = () => {
        if (document.visibilityState === "visible") onForeground();
      };

      window.addEventListener("focus", onForeground);
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
      document.addEventListener("visibilitychange", onVisibilityChange);
      lifecycleCleanup = () => {
        window.removeEventListener("focus", onForeground);
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
        document.removeEventListener("visibilitychange", onVisibilityChange);
      };
    }

    if (backgroundSyncTimer === null) {
      // Safety-net periodic sync while visible so posts, comments, likes, and DMs
      // stay fresh, and ensure disconnected sessions never stop retrying.
      backgroundSyncTimer = window.setInterval(() => {
        if (!desiredAccount) return;
        const state = get();
        if (state.connectionStatus === "connected" && state.authToken) {
          if (document.visibilityState === "visible") {
            void get().refreshBootstrap();
          }
        } else if (
          state.connectionStatus === "error" &&
          reconnectTimer === null &&
          !connectInFlight
        ) {
          scheduleRetry(connectGeneration);
        }
      }, BACKGROUND_SYNC_INTERVAL_MS);
    }
  };

  const performFullConnect = async (
    account: Account,
    opts: { silent: boolean; generation: number }
  ) => {
    const { silent, generation } = opts;
    if (generation !== connectGeneration) return;

    abortInFlightConnect();
    clearReconnectTimer();
    closeSocketOnly();

    const controller = new AbortController();
    activeConnectAbort = controller;
    connectInFlight = true;
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      CONNECT_REQUEST_TIMEOUT_MS
    );

    if (silent) {
      set({ isRetrying: true, connectedAccountId: account.id });
    } else {
      set({
        connectionStatus: "connecting",
        connectionError: null,
        isRetrying: true,
        connectedAccountId: account.id,
      });
    }

    try {
      const skinHeadData = account.skinUrl
        ? await renderSkinHeadDataUrl(account.skinUrl)
        : null;
      if (generation !== connectGeneration) return;

      // Use dev auth while Mojang App ID approval is pending (works seamlessly for both
      // local test accounts and Microsoft accounts; once MS token bridge is added, switch to authMinecraft)
      const auth = await riftBackendApi.authDev(
        {
          username: account.username,
          uuid: account.uuid,
          skinHeadData: skinHeadData ?? undefined,
        },
        controller.signal
      );
      if (generation !== connectGeneration) return;

      const boot = await riftBackendApi.bootstrap(auth.token, controller.signal);
      if (generation !== connectGeneration) return;
      const hydrated = normalizeBootstrap(boot);
      lastBootstrapRefreshAt = Date.now();

      set((prev) => {
        const firstFriend = hydrated.players.find(
          (p) => p.relation === "friend"
        );
        const keepSelection =
          prev.selectedPlayerId === "me" ||
          hydrated.players.some((p) => p.id === prev.selectedPlayerId);
        return {
          authToken: auth.token,
          ...hydrated,
          connectionStatus: "connected",
          connectionError: null,
          hasConnectedOnce: true,
          isRetrying: false,
          selectedPlayerId: keepSelection
            ? prev.selectedPlayerId
            : firstFriend
              ? firstFriend.id
              : "me",
          subView: keepSelection
            ? prev.subView
            : firstFriend
              ? "chat"
              : "profile",
        };
      });

      retryDelayMs = INITIAL_RETRY_DELAY_MS;
      wsConsecutiveFailures = 0;
      openSocket(auth.token, false, generation);
    } catch (err) {
      if (generation !== connectGeneration) return;
      const isOffline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      const message = isOffline
        ? "offline"
        : err instanceof Error
          ? err.message
          : "Failed to connect to Rift server";
      set({
        connectionStatus: "error",
        connectionError: message,
        isRetrying: false,
      });
      scheduleRetry(generation);
    } finally {
      window.clearTimeout(timeoutId);
      if (activeConnectAbort === controller) {
        activeConnectAbort = null;
      }
      if (generation === connectGeneration) {
        connectInFlight = false;
      }
    }
  };

  const openSocket = (
    token: string,
    isReconnect = false,
    generation = connectGeneration
  ) => {
    if (generation !== connectGeneration || !desiredAccount) return;
    closeSocketOnly();
    let ws: WebSocket;
    try {
      ws = new WebSocket(getRiftWsUrl(token));
    } catch {
      wsConsecutiveFailures += 1;
      set({
        connectionStatus: "error",
        connectionError: "Connection lost",
        isRetrying: false,
      });
      scheduleRetry(generation);
      return;
    }
    activeSocket = ws;
    let didOpen = false;

    ws.onopen = () => {
      if (activeSocket !== ws || generation !== connectGeneration) {
        ws.close();
        return;
      }
      didOpen = true;
      wsConsecutiveFailures = 0;
      retryDelayMs = INITIAL_RETRY_DELAY_MS;
      set({
        connectionStatus: "connected",
        connectionError: null,
        hasConnectedOnce: true,
        isRetrying: false,
      });
      if (isReconnect) {
        void get().refreshBootstrap();
      }
      pingTimer = window.setInterval(() => {
        if (activeSocket === ws) {
          sendPing(ws);
        }
      }, PING_INTERVAL_MS);
    };

    ws.onmessage = async (ev) => {
      clearPongTimeout();
      try {
        const event = JSON.parse(String(ev.data)) as WsServerEvent;
        // The sender receives both a socket echo and the POST response. Only the
        // response identifies the exact local bubble, including for identical texts.
        if (
          (event.type === "message:new" && event.payload.senderId === get().myUserId) ||
          event.type === "message:updated" || event.type === "message:deleted" ||
          event.type === "message:read"
        ) {
          const send = activeSends.get(event.payload.peerId);
          if (send) await send;
        }
        if (activeSocket !== ws) return;
        const state = get();
        const myId = state.myUserId;

        switch (event.type) {
          case "presence:changed": {
            const p = event.payload;
            set((s) => ({
              players: s.players.map((pl) =>
                pl.id === p.playerId
                  ? {
                      ...pl,
                      presence: p.presence,
                      playingPackId: p.playingPackId ?? null,
                      playingLabel: p.playingLabel ?? null,
                      lastSeenAt: p.lastSeenAt,
                    }
                  : pl
              ),
            }));
            break;
          }
          case "message:new": {
            const incoming: DirectMessage = {
              ...event.payload,
              senderId: normalizeOwner(event.payload.senderId, myId),
            };
            const isFromPeer = incoming.senderId !== "me";
            const launcherState = useLauncherStore.getState();
            const isPlayersOpen = launcherState.panelMode === "players";
            const isViewing =
              isPlayersOpen &&
              state.subView === "chat" &&
              state.selectedPlayerId === incoming.peerId;
            let wasAdded = false;
            set((s) => {
              if (s.messages.some((m) => m.id === incoming.id)) return s;
              wasAdded = true;
              const nextTyping = { ...s.typingPeerIds };
              if (isFromPeer) delete nextTyping[incoming.peerId];

              return {
                messages: insertReceivedMessage(
                  s.messages,
                  isViewing && isFromPeer ? { ...incoming, read: true } : incoming
                ),
                typingPeerIds: nextTyping,
              };
            });
            if (isViewing && isFromPeer && state.authToken) {
              void riftBackendApi
                .markConversationRead(state.authToken, incoming.peerId)
                .catch(() => {});
            } else if (
              wasAdded &&
              isFromPeer &&
              state.myProfile.presence !== "dnd"
            ) {
              const peer = get().players.find((p) => p.id === incoming.peerId);
              if (!peer?.isMuted) {
                const lang = launcherState.language;
                const trimmed = incoming.text.trim();
                const preview = trimmed
                  ? trimmed
                  : incoming.imageData
                    ? translate(lang, "notificationsPhotoAttachment")
                    : incoming.videoUrl
                      ? translate(lang, "notificationsVideoAttachment")
                      : incoming.sharedPackId
                        ? translate(lang, "notificationsPackAttachment")
                        : incoming.sharedPostId
                          ? translate(lang, "notificationsPostAttachment")
                          : "...";
                launcherState.pushPlayerNotification({
                  kind: "message",
                  playerId: incoming.peerId,
                  title: peer?.username ?? "player",
                  message: preview,
                  avatarUrl:
                    peer?.customAvatarData || peer?.skinHeadData || null,
                });
              }
            }
            break;
          }
          case "message:updated": {
            const { id, text } = event.payload;
            set((s) => ({
              messages: s.messages.map((m) =>
                m.id === id ? { ...m, text, edited: true } : m
              ),
            }));
            break;
          }
          case "message:deleted": {
            const { id, peerId } = event.payload;
            set((s) => {
              const messages = s.messages.filter((m) => m.id !== id);
              let pinnedMessageByPeer = s.pinnedMessageByPeer;
              if (pinnedMessageByPeer[peerId] === id) {
                const { [peerId]: _removed, ...rest } = pinnedMessageByPeer;
                pinnedMessageByPeer = rest;
              }
              return { messages, pinnedMessageByPeer };
            });
            break;
          }
          case "message:read": {
            const { peerId } = event.payload;
            set((s) => ({
              messages: s.messages.map((m) =>
                m.peerId === peerId && m.senderId === "me" && m.id !== m.clientKey
                  ? { ...m, read: true }
                  : m
              ),
            }));
            break;
          }
          case "message:pinned": {
            const { peerId, messageId } = event.payload;
            set((s) => {
              const next = { ...s.pinnedMessageByPeer };
              if (messageId) next[peerId] = messageId;
              else delete next[peerId];
              return { pinnedMessageByPeer: next };
            });
            break;
          }
          case "message:reaction": {
            const { id, reactions } = event.payload;
            set((s) => ({
              messages: s.messages.map((m) =>
                m.id === id ? { ...m, reactions } : m
              ),
            }));
            break;
          }
          case "typing": {
            const { peerId, isTyping } = event.payload;
            const prev = typingClearTimers.get(peerId);
            if (prev) window.clearTimeout(prev);
            set((s) => {
              const next = { ...s.typingPeerIds };
              if (isTyping) {
                next[peerId] = true;
              } else {
                delete next[peerId];
              }
              return { typingPeerIds: next };
            });
            if (isTyping) {
              typingClearTimers.set(
                peerId,
                window.setTimeout(() => {
                  set((s) => {
                    const next = { ...s.typingPeerIds };
                    delete next[peerId];
                    return { typingPeerIds: next };
                  });
                }, 4000)
              );
            }
            break;
          }
          case "friend:updated": {
            // Refresh full bootstrap so new friend/request profile details are hydrated
            void get().refreshBootstrap();
            break;
          }
          case "profile:updated": {
            const p = event.payload;
            set((s) => ({
              players: s.players.map((pl) =>
                pl.id === p.playerId
                  ? {
                      ...pl,
                      bio: p.bio,
                      skinHeadData: p.skinHeadData,
                      customAvatarData: p.customAvatarData,
                      bannerData: p.bannerData,
                      bannerPreset: p.bannerPreset,
                    }
                  : pl
              ),
            }));
            break;
          }
          case "accessories:updated": {
            if (event.payload.playerId === myId) {
              set({ equippedAccessories: event.payload.equipped });
            }
            break;
          }
          case "pack:shared": {
            const incomingPack: SharedModpack = {
              ...event.payload,
              ownerId: normalizeOwner(event.payload.ownerId, myId),
            };
            set((s) => {
              const exists = s.packs.some((p) => p.id === incomingPack.id);
              return {
                packs: exists
                  ? s.packs.map((p) =>
                      p.id === incomingPack.id ? { ...p, ...incomingPack } : p
                    )
                  : [incomingPack, ...s.packs],
              };
            });
            break;
          }
          case "post:created": {
            const raw = event.payload;
            const incomingPost: WallPost = {
              ...raw,
              authorId: normalizeOwner(raw.authorId, myId),
              wallOwnerId: normalizeOwner(raw.wallOwnerId ?? raw.authorId, myId),
              videos: raw.videos ?? [],
              comments: (raw.comments ?? []).map((c) => ({
                ...c,
                authorId: normalizeOwner(c.authorId, myId),
                likes: c.likes ?? 0,
                likedByMe: c.likedByMe ?? false,
              })),
            };
            set((s) => {
              if (s.posts.some((p) => p.id === incomingPost.id)) return s;
              if (incomingPost.authorId === "me") {
                const tmpIdx = s.posts.findIndex(
                  (p) =>
                    p.id.startsWith("post_tmp_") &&
                    p.text === incomingPost.text &&
                    p.wallOwnerId === incomingPost.wallOwnerId &&
                    (incomingPost.formattedHtml === undefined ||
                      (p.formattedHtml ?? null) === incomingPost.formattedHtml)
                );
                if (tmpIdx !== -1) {
                  const next = s.posts.slice();
                  next[tmpIdx] = {
                    ...incomingPost,
                    formattedHtml: incomingPost.formattedHtml === undefined
                      ? next[tmpIdx].formattedHtml
                      : incomingPost.formattedHtml,
                  };
                  return { posts: next };
                }
              }
              return { posts: [incomingPost, ...s.posts] };
            });
            break;
          }
          case "post:moved": {
            const { postId, position } = event.payload;
            if (!moves.has(postId)) applyPosition(postId, position);
            break;
          }
          case "wall:drawing_updated": {
            const owner = normalizeOwner(event.payload.playerId, myId);
            if (owner === "me" && (drawingSyncJob !== null || drawingSyncTimer !== null)) {
              break;
            }
            const clean = sanitizeWallDrawing(event.payload.strokes);
            set((s) => {
              const next = { ...s.wallDrawingsByOwner };
              if (clean.length > 0) next[owner] = clean;
              else delete next[owner];
              return { wallDrawingsByOwner: next };
            });
            if (owner === "me" && myId) {
              writeLocalWallDrawing(myId, clean);
            }
            break;
          }
          case "post:updated": {
            const { postId, text, formattedHtml, images, videos } = event.payload;
            set((s) => ({
              posts: s.posts.map((p) =>
                p.id === postId
                  ? {
                      ...p,
                      text,
                      formattedHtml: formattedHtml === undefined && p.text === text
                        ? p.formattedHtml
                        : formattedHtml,
                      images: images === undefined ? p.images : images,
                      videos: videos === undefined ? p.videos : videos,
                      edited: true,
                    }
                  : p
              ),
            }));
            break;
          }
          case "post:deleted": {
            const { postId } = event.payload;
            set((s) => ({
              posts: s.posts.filter((p) => p.id !== postId),
            }));
            break;
          }
          case "post:liked": {
            const { postId, likes, actorId, liked } = event.payload;
            const isActorMe = Boolean(myId && actorId === myId);
            set((s) => ({
              posts: s.posts.map((p) =>
                p.id === postId
                  ? {
                      ...p,
                      likes,
                      likedByMe: isActorMe ? liked : p.likedByMe,
                    }
                  : p
              ),
            }));
            break;
          }
          case "comment:created": {
            const { postId, comment: rawCmt } = event.payload;
            const incomingComment = {
              ...rawCmt,
              authorId: normalizeOwner(rawCmt.authorId, myId),
              likes: rawCmt.likes ?? 0,
              likedByMe: rawCmt.likedByMe ?? false,
            };
            set((s) => ({
              posts: s.posts.map((p) => {
                if (p.id !== postId) return p;
                if (p.comments.some((c) => c.id === incomingComment.id)) return p;
                if (incomingComment.authorId === "me") {
                  const tmpIdx = p.comments.findIndex(
                    (c) =>
                      c.id.startsWith("cmt_tmp_") &&
                      c.text === incomingComment.text &&
                      (c.parentId ?? null) === (incomingComment.parentId ?? null)
                  );
                  if (tmpIdx !== -1) {
                    const next = p.comments.slice();
                    next[tmpIdx] = incomingComment;
                    return { ...p, comments: next };
                  }
                }
                return { ...p, comments: [...p.comments, incomingComment] };
              }),
            }));
            break;
          }
          case "comment:liked": {
            const { postId, commentId, likes, actorId, liked } = event.payload;
            const isActorMe = Boolean(myId && actorId === myId);
            set((s) => ({
              posts: s.posts.map((p) =>
                p.id === postId
                  ? {
                      ...p,
                      comments: p.comments.map((c) =>
                        c.id === commentId
                          ? {
                              ...c,
                              likes,
                              likedByMe: isActorMe ? liked : c.likedByMe,
                            }
                          : c
                      ),
                    }
                  : p
              ),
            }));
            break;
          }
          case "comment:deleted": {
            const { postId, commentId } = event.payload;
            set((s) => ({
              posts: s.posts.map((p) =>
                p.id === postId
                  ? {
                      ...p,
                      comments: p.comments.filter(
                        (c) => c.id !== commentId && c.parentId !== commentId
                      ),
                    }
                  : p
              ),
            }));
            break;
          }
          case "pong":
            break;
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      clearPongTimeout();
      if (activeSocket !== ws) return;
      activeSocket = null;
      if (generation !== connectGeneration || !desiredAccount) return;

      const isOffline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      if (!didOpen) {
        wsConsecutiveFailures += 1;
      } else {
        wsConsecutiveFailures = isOffline ? 1 : 0;
      }

      if (isOffline || wsConsecutiveFailures >= 1) {
        set({
          connectionStatus: "error",
          connectionError: isOffline ? "offline" : "Connection lost",
          isRetrying: false,
        });
      } else {
        set({ connectionStatus: "connecting", connectionError: null });
      }
      scheduleRetry(generation);
    };

    ws.onerror = () => {
      // handled in onclose
    };
  };

  return {
    connectionStatus: "idle",
    connectionError: null,
    hasConnectedOnce: false,
    isRetrying: false,
    connectedAccountId: null,
    authToken: null,
    myUserId: null,

    myProfile: DEFAULT_MY_PROFILE,
    players: [],
    packs: [],
    posts: [],
    wallDrawingsByOwner: {},
    wallDrawingLocalOnly: false,
    wallHistoryBefore: null,
    messages: [],
    pinnedMessageByPeer: {},
    draftsByPeer: {},
    historyHasMoreByPeer: {},
    loadingHistoryByPeer: {},
    equippedAccessories: [],
    accessoriesCatalog: [],

    selectedPlayerId: "me",
    subView: "profile",
    selectedPackId: null,
    previousSubViewBeforePack: "profile",
    typingPeerIds: {},

    connect: async (account) => {
      const state = get();
      const isSameAccount =
        state.connectedAccountId === account.id &&
        desiredAccount?.username === account.username &&
        desiredAccount?.uuid === account.uuid;
      if (
        isSameAccount &&
        (state.connectionStatus === "connected" ||
          state.connectionStatus === "connecting")
      ) {
        return;
      }

      const switchedAccount = state.connectedAccountId !== account.id;
      desiredAccount = account;
      connectGeneration += 1;
      const generation = connectGeneration;
      retryDelayMs = INITIAL_RETRY_DELAY_MS;
      wsConsecutiveFailures = 0;

      if (switchedAccount) {
        if (drawingSyncTimer !== null) {
          window.clearTimeout(drawingSyncTimer);
          drawingSyncTimer = null;
        }
        drawingSyncJob = null;
        fetchedRemoteDrawings.clear();
        activeSends.clear();
        sendQueues.clear();
        set({
          hasConnectedOnce: false,
          wallDrawingsByOwner: {},
          wallDrawingLocalOnly: false,
        });
      }

      ensureLifecycleWatchers();
      await performFullConnect(account, { silent: false, generation });
    },

    retryConnection: async () => {
      if (!desiredAccount) return;
      const state = get();
      const socketOpen =
        activeSocket !== null && activeSocket.readyState === WebSocket.OPEN;
      if (state.connectionStatus === "connected" && socketOpen) {
        await get().refreshBootstrap();
        return;
      }
      connectGeneration += 1;
      const generation = connectGeneration;
      retryDelayMs = INITIAL_RETRY_DELAY_MS;
      wsConsecutiveFailures = 0;
      ensureLifecycleWatchers();
      await performFullConnect(desiredAccount, { silent: false, generation });
    },

    refreshBootstrap: async () => {
      const token = get().authToken;
      if (!token) return;
      lastBootstrapRefreshAt = Date.now();
      try {
        const before = get().messages;
        const prevIncomingIds = new Set(
          get()
            .players.filter((p) => p.relation === "incoming")
            .map((p) => p.id)
        );
        const hydrated = normalizeBootstrap(await riftBackendApi.bootstrap(token));
        await Promise.all(sendQueues.values());
        if (get().authToken !== token) return;
        set((state) => {
          const currentPosts = new Map(state.posts.map((post) => [post.id, post]));
          const recentIds = new Set(hydrated.posts.map((post) => post.id));
          const searchHits = state.posts.filter((post) => post.searchOnly && !recentIds.has(post.id));
          const mergedDrawings: Record<string, WallDrawingStroke[]> = {
            ...hydrated.wallDrawingsByOwner,
          };
          for (const fetchedId of fetchedRemoteDrawings) {
            if (!(fetchedId in mergedDrawings) && state.wallDrawingsByOwner[fetchedId]) {
              mergedDrawings[fetchedId] = state.wallDrawingsByOwner[fetchedId];
            }
          }
          if (
            hydrated.wallDrawingLocalOnly ||
            state.wallDrawingLocalOnly ||
            drawingSyncJob !== null ||
            drawingSyncTimer !== null
          ) {
            if (state.wallDrawingsByOwner.me) {
              mergedDrawings.me = state.wallDrawingsByOwner.me;
            } else {
              delete mergedDrawings.me;
            }
          }
          return {
            ...hydrated,
            wallDrawingsByOwner: mergedDrawings,
            wallDrawingLocalOnly: hydrated.wallDrawingLocalOnly || state.wallDrawingLocalOnly,
            posts: hydrated.posts.map((post) => {
              const move = moves.get(post.id);
              if (move?.token === token) post.position = move.target;
              const current = currentPosts.get(post.id);
              if (post.formattedHtml === undefined && current?.formattedHtml && current.text === post.text) {
                return { ...post, formattedHtml: current.formattedHtml };
              }
              return post;
            }).concat(searchHits),
            messages: reconcileMessageHistory(before, state.messages, hydrated.messages),
          };
        });
        if (hydrated.myProfile.presence !== "dnd") {
          const launcherState = useLauncherStore.getState();
          for (const pl of hydrated.players) {
            if (
              pl.relation === "incoming" &&
              !prevIncomingIds.has(pl.id) &&
              !pl.isMuted
            ) {
              launcherState.pushPlayerNotification({
                kind: "friend_request",
                playerId: pl.id,
                title: pl.username,
                message: translate(
                  launcherState.language,
                  "notificationsFriendRequest"
                ),
                avatarUrl: pl.customAvatarData || pl.skinHeadData || null,
              });
            }
          }
        }
      } catch (err) {
        if (
          err instanceof RiftApiError &&
          (err.status === 401 || err.status === 403) &&
          desiredAccount &&
          !connectInFlight
        ) {
          connectGeneration += 1;
          void performFullConnect(desiredAccount, {
            silent: true,
            generation: connectGeneration,
          });
          return;
        }
        const socketOpen =
          activeSocket !== null && activeSocket.readyState === WebSocket.OPEN;
        if (!socketOpen && desiredAccount && get().connectionStatus === "connected") {
          set({
            connectionStatus: "error",
            connectionError:
              err instanceof Error ? err.message : "Connection lost",
          });
          scheduleRetry(connectGeneration);
        }
      }
    },

    syncSkinHead: async (skinUrl) => {
      const token = get().authToken;
      if (!token || !skinUrl) return;
      try {
        const skinHeadData = await renderSkinHeadDataUrl(skinUrl);
        if (!skinHeadData) return;
        await riftBackendApi.updateMyProfile(token, { skinHeadData });
      } catch {
        // ignore transient skin head sync failure
      }
    },

    disconnect: () => {
      stopAllConnectionWork();
      if (drawingSyncTimer !== null) {
        window.clearTimeout(drawingSyncTimer);
        drawingSyncTimer = null;
      }
      drawingSyncJob = null;
      fetchedRemoteDrawings.clear();
      activeSends.clear();
      sendQueues.clear();
      set({
        connectionStatus: "idle",
        connectionError: null,
        hasConnectedOnce: false,
        isRetrying: false,
        connectedAccountId: null,
        authToken: null,
        myUserId: null,
        myProfile: DEFAULT_MY_PROFILE,
        players: [],
        packs: [],
        posts: [],
        wallDrawingsByOwner: {},
        wallDrawingLocalOnly: false,
        wallHistoryBefore: null,
        messages: [],
        pinnedMessageByPeer: {},
        equippedAccessories: [],
        typingPeerIds: {},
        selectedPlayerId: "me",
        subView: "profile",
        selectedPackId: null,
      });
    },

    searchPlayersRemote: async (query) => {
      const { authToken: token, players } = get();
      if (!token) return;
      const previousRelations = new Map(players.map((player) => [player.id, player.relation]));
      try {
        const found = await riftBackendApi.searchPlayers(token, query);
        if (get().authToken !== token) return;
        set((s) => {
          const byId = new Map(s.players.map((p) => [p.id, p]));
          for (const pl of found) {
            const existing = byId.get(pl.id);
            byId.set(
              pl.id,
              existing
                ? {
                    ...pl,
                    relation:
                      previousRelations.get(pl.id) === existing.relation
                        ? pl.relation
                        : existing.relation,
                    isFavorite: existing.isFavorite,
                    isMuted: existing.isMuted,
                    friendsCount: Math.max(pl.friendsCount, existing.friendsCount),
                    mutualFriendIds:
                      pl.mutualFriendIds && pl.mutualFriendIds.length > 0
                        ? pl.mutualFriendIds
                        : existing.mutualFriendIds,
                  }
                : pl
            );
          }
          return { players: Array.from(byId.values()) };
        });
      } catch {
        // ignore search failure
      }
    },

    openPlayerProfile: (playerId) => {
      set({
        selectedPlayerId: playerId,
        subView: "profile",
        selectedPackId: null,
      });
    },

    openPlayerChat: (playerId) => {
      const player = get().players.find((p) => p.id === playerId);
      if (!player || player.relation !== "friend") {
        set({
          selectedPlayerId: playerId,
          subView: "profile",
          selectedPackId: null,
        });
        return;
      }
      set({
        selectedPlayerId: playerId,
        subView: "chat",
        selectedPackId: null,
      });
      get().markConversationRead(playerId);
    },

    openFriends: () =>
      set({ selectedPlayerId: "me", subView: "friends", selectedPackId: null }),

    openDiscover: () =>
      set({ selectedPlayerId: "me", subView: "discover", selectedPackId: null }),

    openPackDetail: (packId) => {
      const { subView } = get();
      set({
        selectedPackId: packId,
        previousSubViewBeforePack:
          subView === "pack_detail" ? "profile" : subView,
        subView: "pack_detail",
      });
    },

    closePackDetail: () => {
      const prev = get().previousSubViewBeforePack;
      set({
        subView: prev === "pack_detail" ? "profile" : prev,
        selectedPackId: null,
      });
    },

    updateMyProfile: (patch) => {
      set((state) => ({ myProfile: { ...state.myProfile, ...patch } }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.updateMyProfile(token, patch).catch(() => {});
      }
    },

    publishPresence: (presence, playingPackId = null, playingLabel = null) => {
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        activeSocket.send(
          JSON.stringify({
            type: "presence:update",
            payload: { presence, playingPackId, playingLabel },
          })
        );
        return;
      }
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .updatePresence(token, { presence, playingPackId, playingLabel })
          .catch(() => {});
      }
    },

    sendFriendRequest: (playerId) => {
      set((state) => ({
        players: state.players.map((p) =>
          p.id === playerId ? { ...p, relation: "outgoing" as const } : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .sendFriendRequest(token, playerId)
          .then((res) => {
            set((state) => ({
              players: state.players.map((p) =>
                p.id === playerId
                  ? { ...p, relation: res.relation as PlayerProfile["relation"] }
                  : p
              ),
            }));
          })
          .catch(() => void get().refreshBootstrap());
      }
    },

    cancelFriendRequest: (playerId) => {
      set((state) => ({
        players: state.players.map((p) =>
          p.id === playerId ? { ...p, relation: "none" as const } : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .cancelFriendRequest(token, playerId)
          .catch(() => void get().refreshBootstrap());
      }
    },

    acceptFriendRequest: (playerId) => {
      useLauncherStore.getState().markPlayerNotificationsRead(playerId);
      set((state) => ({
        players: state.players.map((p) =>
          p.id === playerId
            ? {
                ...p,
                relation: "friend" as const,
                friendsCount: p.friendsCount + 1,
              }
            : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .acceptFriendRequest(token, playerId)
          .catch(() => void get().refreshBootstrap());
      }
    },

    declineFriendRequest: (playerId) => {
      useLauncherStore.getState().markPlayerNotificationsRead(playerId);
      set((state) => ({
        players: state.players.map((p) =>
          p.id === playerId ? { ...p, relation: "none" as const } : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .declineFriendRequest(token, playerId)
          .catch(() => void get().refreshBootstrap());
      }
    },

    removeFriend: (playerId) => {
      set((state) => {
        const players = state.players.map((p) =>
          p.id === playerId
            ? {
                ...p,
                relation: "none" as const,
                isFavorite: false,
                friendsCount: Math.max(0, p.friendsCount - 1),
              }
            : p
        );
        const subView =
          state.selectedPlayerId === playerId && state.subView === "chat"
            ? ("profile" as const)
            : state.subView;
        return { players, subView };
      });
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .removeFriend(token, playerId)
          .catch(() => void get().refreshBootstrap());
      }
    },

    toggleFavoritePlayer: (playerId) => {
      const target = get().players.find((p) => p.id === playerId);
      const nextFav = !(target?.isFavorite ?? false);
      set((state) => ({
        players: state.players.map((p) =>
          p.id === playerId ? { ...p, isFavorite: nextFav } : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .updatePeerPrefs(token, playerId, { isFavorite: nextFav })
          .catch(() => {});
      }
    },

    toggleMutePlayer: (playerId) => {
      const target = get().players.find((p) => p.id === playerId);
      const nextMuted = !(target?.isMuted ?? false);
      set((state) => ({
        players: state.players.map((p) =>
          p.id === playerId ? { ...p, isMuted: nextMuted } : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .updatePeerPrefs(token, playerId, { isMuted: nextMuted })
          .catch(() => {});
      }
    },

    publishLocalInstance: (
      instance,
      modCount,
      modNames,
      visibility,
      allowedFriendIds
    ) => {
      const existing = get().packs.find(
        (p) => p.ownerId === "me" && p.localInstanceId === instance.id
      );
      if (existing) {
        get().updatePackVisibility(existing.id, visibility, allowedFriendIds);
        return {
          ...existing,
          visibility,
          allowedFriendIds:
            visibility === "selected"
              ? (allowedFriendIds ?? existing.allowedFriendIds ?? [])
              : undefined,
        };
      }

      const tempId = `pack_tmp_${Date.now().toString(36)}`;
      const optimistic: SharedModpack = {
        id: tempId,
        ownerId: "me",
        localInstanceId: instance.id,
        name: instance.name,
        description:
          instance.description?.trim() ||
          `${instance.mcVersion} · ${instance.loader}`,
        mcVersion: instance.mcVersion,
        loader: instance.loader,
        loaderVersion: instance.loaderVersion,
        iconAccent: instance.iconAccent,
        iconData: instance.iconData,
        revision: "1.0",
        updatedAt: new Date().toISOString(),
        changelog: "Initial publication",
        visibility,
        allowedFriendIds:
          visibility === "selected" ? (allowedFriendIds ?? []) : undefined,
        modCount: Math.max(modCount, modNames.length),
        mods: modNames.map((m) => ({
          name: m.name,
          version: m.version,
          slug: m.slug,
        })),
        likes: 0,
        likedByMe: false,
      };

      set((state) => ({ packs: [optimistic, ...state.packs] }));

      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .publishPack(token, {
            localInstanceId: instance.id,
            name: optimistic.name,
            description: optimistic.description,
            mcVersion: optimistic.mcVersion,
            loader: optimistic.loader,
            loaderVersion: optimistic.loaderVersion,
            iconAccent: optimistic.iconAccent,
            iconData: optimistic.iconData,
            visibility: optimistic.visibility,
            allowedFriendIds: optimistic.allowedFriendIds,
            modCount: optimistic.modCount,
            mods: optimistic.mods,
          })
          .then((saved) => {
            set((state) => ({
              packs: state.packs.map((p) =>
                p.id === tempId ? { ...saved, ownerId: "me" } : p
              ),
              messages: state.messages.map((m) =>
                m.sharedPackId === tempId ? { ...m, sharedPackId: saved.id } : m
              ),
              posts: state.posts.map((post) =>
                post.attachedPackId === tempId
                  ? { ...post, attachedPackId: saved.id }
                  : post
              ),
            }));
          })
          .catch(() => {});
      }

      return optimistic;
    },

    publishLocalInstanceAsync: async (
      instance,
      modCount,
      modNames,
      visibility,
      allowedFriendIds
    ) => {
      const existing = get().packs.find(
        (p) =>
          p.ownerId === "me" &&
          p.localInstanceId === instance.id &&
          !p.id.startsWith("pack_tmp_")
      );
      if (existing) {
        return existing;
      }

      const token = get().authToken;
      const payload = {
        localInstanceId: instance.id,
        name: instance.name,
        description:
          instance.description?.trim() ||
          `${instance.mcVersion} · ${instance.loader}`,
        mcVersion: instance.mcVersion,
        loader: instance.loader,
        loaderVersion: instance.loaderVersion,
        iconAccent: instance.iconAccent,
        iconData: instance.iconData,
        visibility,
        allowedFriendIds:
          visibility === "selected" ? (allowedFriendIds ?? []) : undefined,
        modCount: Math.max(modCount, modNames.length),
        mods: modNames.map((m) => ({
          name: m.name,
          version: m.version,
          slug: m.slug,
        })),
      };

      if (token) {
        const saved = await riftBackendApi.publishPack(token, payload);
        const normalized: SharedModpack = { ...saved, ownerId: "me" };
        set((state) => {
          const filtered = state.packs.filter(
            (p) =>
              p.id !== normalized.id &&
              !(
                p.id.startsWith("pack_tmp_") &&
                p.localInstanceId === instance.id
              )
          );
          return { packs: [normalized, ...filtered] };
        });
        return normalized;
      }

      return get().publishLocalInstance(
        instance,
        modCount,
        modNames,
        visibility,
        allowedFriendIds
      );
    },

    updatePackVisibility: (packId, visibility, allowedFriendIds) => {
      set((state) => ({
        packs: state.packs.map((p) =>
          p.id === packId
            ? {
                ...p,
                visibility,
                allowedFriendIds:
                  visibility === "selected"
                    ? (allowedFriendIds ?? p.allowedFriendIds ?? [])
                    : undefined,
              }
            : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .updatePackVisibility(token, packId, visibility, allowedFriendIds)
          .catch(() => {});
      }
    },

    publishPackRevision: (packId, changelog, alsoPostToWall) => {
      const target = get().packs.find((p) => p.id === packId);
      if (!target) return;
      const nextRev = bumpMinorRevision(target.revision);
      const now = new Date().toISOString();

      set((state) => ({
        packs: state.packs.map((p) =>
          p.id === packId
            ? {
                ...p,
                revision: nextRev,
                updatedAt: now,
                changelog: changelog.trim() || p.changelog,
                hasLocalChanges: false,
              }
            : p
        ),
      }));

      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .publishPackRevision(token, packId, changelog, alsoPostToWall)
          .then((res) => {
            if (res.post) {
              const newPost: WallPost = {
                ...res.post,
                authorId: "me",
                wallOwnerId: "me",
                videos: res.post.videos ?? [],
              };
              set((state) => ({ posts: [newPost, ...state.posts] }));
            }
          })
          .catch(() => {});
      }
    },

    unpublishPack: (packId) => {
      set((state) => ({
        packs: state.packs.filter((p) => p.id !== packId),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.deletePack(token, packId).catch(() => {});
      }
    },

    togglePackLike: (packId) => {
      set((state) => ({
        packs: state.packs.map((p) => {
          if (p.id !== packId) return p;
          const likedByMe = !p.likedByMe;
          return {
            ...p,
            likedByMe,
            likes: Math.max(0, p.likes + (likedByMe ? 1 : -1)),
          };
        }),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .togglePackLike(token, packId)
          .then((res) => {
            set((state) => ({
              packs: state.packs.map((p) =>
                p.id === packId
                  ? { ...p, likedByMe: res.likedByMe, likes: res.likes }
                  : p
              ),
            }));
          })
          .catch(() => {});
      }
    },

    markPackInstalled: (packId, localInstanceId, syncEnabled) => {
      set((state) => ({
        packs: state.packs.map((p) =>
          p.id === packId
            ? {
                ...p,
                syncedLocalInstanceId: localInstanceId,
                syncEnabled,
                syncedRevision: p.revision,
                pendingDiff: null,
              }
            : p
        ),
      }));
    },

    syncInstalledPack: (packId) => {
      set((state) => ({
        packs: state.packs.map((p) =>
          p.id === packId
            ? {
                ...p,
                syncedRevision: p.revision,
                pendingDiff: null,
                mods: p.mods.map((m) => ({
                  ...m,
                  status: "unchanged" as const,
                })),
              }
            : p
        ),
      }));
    },

    detachSyncedPack: (packId) => {
      set((state) => ({
        packs: state.packs.map((p) =>
          p.id === packId ? { ...p, syncEnabled: false, pendingDiff: null } : p
        ),
      }));
    },

    searchWallHistory: async (playerId, query, myUsername, before, signal) => {
      const { authToken, myUserId, players, packs } = get();
      if (!authToken || !myUserId) return null;
      const matches = (name: string) => name.toLowerCase().includes(query);
      const authorIds = players.filter((p) => matches(p.username)).map((p) => p.id);
      if (matches(myUsername)) authorIds.push(myUserId);
      const result = await riftBackendApi.searchWallPosts(authToken, {
        wallOwnerId: playerId === "me" ? myUserId : playerId,
        query,
        before,
        authorIds,
        packIds: packs.filter((p) => matches(p.name)).map((p) => p.id),
      }, signal);
      if (signal.aborted || get().authToken !== authToken) return null;
      set((state) => {
        const ids = new Set(state.posts.map((post) => post.id));
        const hits = result.posts
          .filter((post) => !ids.has(post.id))
          .map((post) => ({ ...normalizeWallPost(post, myUserId), searchOnly: true }));
        return { posts: state.posts.concat(hits) };
      });
      const last = result.posts.at(-1);
      return result.hasMore && last ? { id: last.id, createdAt: last.createdAt } : null;
    },

    clearWallHistory: () => {
      set((state) => state.posts.some((post) => post.searchOnly)
        ? { posts: state.posts.filter((post) => !post.searchOnly) }
        : state);
    },

    createWallPost: ({ text, formattedHtml, images, videos = [], attachedPackId, wallOwnerId }) => {
      const trimmed = text.trim();
      if (
        !trimmed &&
        images.length === 0 &&
        videos.length === 0 &&
        !attachedPackId
      ) {
        return;
      }
      const ownerId = wallOwnerId && wallOwnerId !== "me" ? wallOwnerId : "me";
      const tempId = `post_tmp_${Date.now().toString(36)}`;
      const optimistic: WallPost = {
        id: tempId,
        authorId: "me",
        wallOwnerId: ownerId,
        createdAt: new Date().toISOString(),
        text: trimmed,
        formattedHtml,
        images,
        videos,
        attachedPackId: attachedPackId ?? null,
        likes: 0,
        likedByMe: false,
        comments: [],
      };
      set((state) => ({ posts: [optimistic, ...state.posts] }));
      const token = get().authToken;
      const myId = get().myUserId;
      if (token) {
        void riftBackendApi
          .createWallPost(token, {
            text: trimmed,
            formattedHtml,
            images,
            videos,
            attachedPackId,
            wallOwnerId: ownerId === "me" ? null : ownerId,
          })
          .then((saved) => {
            set((state) => {
              const normalized: WallPost = {
                ...saved,
                authorId: "me",
                formattedHtml: saved.formattedHtml === undefined ? formattedHtml : saved.formattedHtml,
                wallOwnerId: normalizeOwner(
                  saved.wallOwnerId ?? saved.authorId,
                  myId
                ),
                videos: saved.videos ?? [],
              };
              const alreadyAdded = state.posts.some((p) => p.id === normalized.id);
              return {
                posts: alreadyAdded
                  ? state.posts.filter((p) => p.id !== tempId)
                  : state.posts.map((p) => (p.id === tempId ? normalized : p)),
              };
            });
          })
          .catch(() => {});
      }
    },

    moveWallPost: async (postId, position) => {
      const { authToken: token, myUserId, posts } = get();
      const post = posts.find(p => p.id === postId);
      if (!post || post.wallOwnerId !== "me" || post.searchOnly || (position && !validPosition(position))) return;
      if (token && postId.startsWith("post_tmp_")) return;
      const launcher = useLauncherStore.getState();
      const reportError = () => launcher.pushToast(translate(launcher.language, "playersWallMoveError"), "error");
      if (!token || post.localPositionOnly || post.position === undefined) {
        try {
          if (myUserId) {
            const key = localPositionKey(myUserId, postId);
            if (position) localStorage.setItem(key, JSON.stringify(position));
            else localStorage.removeItem(key);
          }
          if (token && !localNoticeShown) {
            launcher.pushToast(translate(launcher.language, "playersWallLocalOnly"));
            localNoticeShown = true;
          }
          set(s => ({ posts: s.posts.map(p => p.id === postId ? { ...p, position, localPositionOnly: true } : p) }));
        } catch { reportError(); }
        return;
      }

      applyPosition(postId, position);
      const pending = moves.get(postId);
      if (pending?.token === token) {
        pending.target = position;
        return;
      }
      const move = { token, target: position };
      moves.set(postId, move);
      let confirmed = post.position;
      try {
        while (get().authToken === token) {
          const target = move.target;
          try {
            await riftBackendApi.moveWallPost(token, postId, target);
            confirmed = target;
          } catch {
            if (get().authToken === token && move.target === target) {
              applyPosition(postId, confirmed);
              reportError();
            }
          }
          if (move.target === target) break;
        }
      } finally {
        if (moves.get(postId) === move) moves.delete(postId);
      }
    },

    saveMyWallDrawing: (rawStrokes) => {
      const strokes = validWallDrawing(rawStrokes)
        ? rawStrokes
        : sanitizeWallDrawing(rawStrokes);
      const { authToken: token, myUserId, connectedAccountId, wallDrawingLocalOnly } = get();
      const storageOwner = myUserId ?? connectedAccountId ?? "local";
      writeLocalWallDrawing(storageOwner, strokes);

      set((s) => {
        const next = { ...s.wallDrawingsByOwner };
        if (strokes.length > 0) next.me = strokes;
        else delete next.me;
        return { wallDrawingsByOwner: next };
      });

      const launcher = useLauncherStore.getState();
      if (!token || wallDrawingLocalOnly) {
        if (token && wallDrawingLocalOnly && !drawingLocalNoticeShown) {
          launcher.pushToast(translate(launcher.language, "playersWallDrawingLocalOnly"));
          drawingLocalNoticeShown = true;
        }
        return;
      }

      const flush = async () => {
        if (!drawingSyncJob || drawingSyncJob.inFlight) return;
        const job = drawingSyncJob;
        job.inFlight = true;
        try {
          while (get().authToken === job.token && !get().wallDrawingLocalOnly) {
            const target = job.target;
            try {
              await riftBackendApi.updateMyWallDrawing(job.token, target);
            } catch (err) {
              if (err instanceof RiftApiError && (err.status === 404 || err.status === 405)) {
                set({ wallDrawingLocalOnly: true });
                if (!drawingLocalNoticeShown) {
                  const currentLauncher = useLauncherStore.getState();
                  currentLauncher.pushToast(
                    translate(currentLauncher.language, "playersWallDrawingLocalOnly")
                  );
                  drawingLocalNoticeShown = true;
                }
                break;
              }
              if (get().authToken === job.token && job.target === target) {
                const currentLauncher = useLauncherStore.getState();
                currentLauncher.pushToast(
                  translate(currentLauncher.language, "playersWallDrawingSaveError"),
                  "error"
                );
              }
            }
            if (job.target === target) break;
          }
        } finally {
          job.inFlight = false;
          if (drawingSyncJob === job && drawingSyncTimer === null) {
            drawingSyncJob = null;
          }
        }
      };

      if (drawingSyncJob && drawingSyncJob.token === token) {
        drawingSyncJob.target = strokes;
      } else {
        drawingSyncJob = { token, target: strokes, inFlight: false };
      }

      if (drawingSyncTimer !== null) {
        window.clearTimeout(drawingSyncTimer);
      }
      drawingSyncTimer = window.setTimeout(() => {
        drawingSyncTimer = null;
        void flush();
      }, 320);
    },

    fetchPlayerWallDrawing: async (playerId) => {
      const { authToken: token, wallDrawingLocalOnly } = get();
      if (!token || wallDrawingLocalOnly || playerId === "me") return;
      if (fetchedRemoteDrawings.has(playerId)) return;
      fetchedRemoteDrawings.add(playerId);
      try {
        const res = await riftBackendApi.getPlayerWallDrawing(token, playerId);
        if (get().authToken !== token) return;
        const clean = sanitizeWallDrawing(res.strokes);
        set((s) => {
          const next = { ...s.wallDrawingsByOwner };
          if (clean.length > 0) next[playerId] = clean;
          else delete next[playerId];
          return { wallDrawingsByOwner: next };
        });
      } catch {
        // Older servers or transient errors simply show no drawing.
      }
    },

    editWallPost: (postId, nextText, formattedHtml, images, videos) => {
      const target = get().posts.find((p) => p.id === postId);
      const trimmed = nextText.trim();
      const nextImages = images ?? target?.images ?? [];
      const nextVideos = videos ?? target?.videos ?? [];
      const hasContent =
        Boolean(trimmed) ||
        nextImages.length > 0 ||
        nextVideos.length > 0 ||
        Boolean(target?.attachedPackId);
      if (!hasContent) return;
      const nextFormattedHtml = trimmed ? formattedHtml : null;
      set((state) => ({
        posts: state.posts.map((p) =>
          p.id === postId
            ? {
                ...p,
                text: trimmed,
                formattedHtml: nextFormattedHtml,
                images: images === undefined ? p.images : images,
                videos: videos === undefined ? p.videos : videos,
                edited: true,
              }
            : p
        ),
      }));
      const token = get().authToken;
      if (token && !postId.startsWith("post_tmp_")) {
        void riftBackendApi
          .editWallPost(token, postId, trimmed, nextFormattedHtml, images, videos)
          .catch(() => {});
      }
    },

    deleteWallPost: (postId) => {
      set((state) => ({
        posts: state.posts.filter((p) => p.id !== postId),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.deleteWallPost(token, postId).catch(() => {});
      }
    },

    togglePostLike: (postId) => {
      set((state) => ({
        posts: state.posts.map((p) => {
          if (p.id !== postId) return p;
          const likedByMe = !p.likedByMe;
          return {
            ...p,
            likedByMe,
            likes: Math.max(0, p.likes + (likedByMe ? 1 : -1)),
          };
        }),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .togglePostLike(token, postId)
          .then((res) => {
            set((state) => ({
              posts: state.posts.map((p) =>
                p.id === postId
                  ? { ...p, likedByMe: res.likedByMe, likes: res.likes }
                  : p
              ),
            }));
          })
          .catch(() => {});
      }
    },

    addPostComment: (postId, text, reply) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const tempId = `cmt_tmp_${Date.now().toString(36)}`;
      const parentId = reply?.parentId ?? null;
      const replyToId = reply?.replyToId ?? null;
      const optimistic = {
        id: tempId,
        authorId: "me",
        text: trimmed,
        createdAt: new Date().toISOString(),
        likes: 0,
        likedByMe: false,
        parentId,
        replyToId,
      };
      set((state) => ({
        posts: state.posts.map((p) =>
          p.id === postId ? { ...p, comments: [...p.comments, optimistic] } : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .addPostComment(token, postId, trimmed, { parentId, replyToId })
          .then((saved) => {
            set((state) => ({
              posts: state.posts.map((p) => {
                if (p.id !== postId) return p;
                const normalized = {
                  ...saved,
                  authorId: "me",
                  likes: saved.likes ?? 0,
                  likedByMe: saved.likedByMe ?? false,
                  parentId: saved.parentId ?? parentId,
                  replyToId: saved.replyToId ?? replyToId,
                };
                const alreadyAdded = p.comments.some((c) => c.id === normalized.id);
                return {
                  ...p,
                  comments: alreadyAdded
                    ? p.comments.filter((c) => c.id !== tempId)
                    : p.comments.map((c) => (c.id === tempId ? normalized : c)),
                };
              }),
            }));
          })
          .catch(() => {});
      }
    },

    deletePostComment: (postId, commentId) => {
      set((state) => ({
        posts: state.posts.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: p.comments.filter(
                  (c) => c.id !== commentId && c.parentId !== commentId
                ),
              }
            : p
        ),
      }));
      const token = get().authToken;
      if (token && !commentId.startsWith("cmt_tmp_")) {
        void riftBackendApi.deletePostComment(token, commentId).catch(() => {});
      }
    },

    toggleCommentLike: (postId, commentId) => {
      set((state) => ({
        posts: state.posts.map((p) => {
          if (p.id !== postId) return p;
          return {
            ...p,
            comments: p.comments.map((c) => {
              if (c.id !== commentId) return c;
              const likedByMe = !c.likedByMe;
              return {
                ...c,
                likedByMe,
                likes: Math.max(0, c.likes + (likedByMe ? 1 : -1)),
              };
            }),
          };
        }),
      }));
      const token = get().authToken;
      if (token && !commentId.startsWith("cmt_tmp_")) {
        void riftBackendApi
          .toggleCommentLike(token, commentId)
          .then((res) => {
            set((state) => ({
              posts: state.posts.map((p) =>
                p.id === postId
                  ? {
                      ...p,
                      comments: p.comments.map((c) =>
                        c.id === commentId
                          ? { ...c, likedByMe: res.likedByMe, likes: res.likes }
                          : c
                      ),
                    }
                  : p
              ),
            }));
          })
          .catch(() => {});
      }
    },

    setDraft: (peerId, text) => {
      set((state) => {
        if (!text) {
          if (!(peerId in state.draftsByPeer)) return state;
          const { [peerId]: _removed, ...rest } = state.draftsByPeer;
          return { draftsByPeer: rest };
        }
        return { draftsByPeer: { ...state.draftsByPeer, [peerId]: text } };
      });
    },

    loadOlderMessages: async (peerId) => {
      const state = get();
      const token = state.authToken;
      if (!token) return;
      if (state.loadingHistoryByPeer[peerId]) return;
      if (state.historyHasMoreByPeer[peerId] === false) return;

      const peerMsgs = state.messages.filter((m) => m.peerId === peerId);
      const oldest = peerMsgs[0];
      const before = oldest ? (oldest.serverCreatedAt ?? oldest.createdAt) : undefined;

      set((s) => ({
        loadingHistoryByPeer: { ...s.loadingHistoryByPeer, [peerId]: true },
      }));
      try {
        const res = await riftBackendApi.listMessagesHistory(token, peerId, before, 50);
        const myId = get().myUserId;
        const normalized = res.messages.map((m) => ({
          ...m,
          senderId: normalizeOwner(m.senderId, myId),
        }));
        set((s) => {
          const existingIds = new Set(s.messages.map((m) => m.id));
          const fresh = normalized.filter((m) => !existingIds.has(m.id));
          return {
            messages: fresh.length > 0 ? [...fresh, ...s.messages] : s.messages,
            historyHasMoreByPeer: {
              ...s.historyHasMoreByPeer,
              [peerId]: res.hasMore,
            },
            loadingHistoryByPeer: {
              ...s.loadingHistoryByPeer,
              [peerId]: false,
            },
          };
        });
      } catch {
        set((s) => ({
          loadingHistoryByPeer: { ...s.loadingHistoryByPeer, [peerId]: false },
        }));
      }
    },

    markConversationRead: (peerId) => {
      useLauncherStore.getState().markPlayerNotificationsRead(peerId);
      const hasUnread = get().messages.some(
        (m) => m.peerId === peerId && m.senderId !== "me" && !m.read
      );
      if (!hasUnread) return;
      set((state) => ({
        messages: state.messages.map((m) =>
          m.peerId === peerId && m.senderId !== "me" ? { ...m, read: true } : m
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.markConversationRead(token, peerId).catch(() => {});
      }
    },

    sendTyping: (peerId, isTyping) => {
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        activeSocket.send(
          JSON.stringify({ type: "typing", payload: { peerId, isTyping } })
        );
      }
    },

    sendMessage: ({
      peerId,
      text,
      replyToId,
      forwardedFromUsername,
      sharedPackId,
      sharedPostId,
      imageData,
      videoUrl,
      videoMeta,
    }) => {
      const trimmed = text.trim();
      if (
        !trimmed &&
        !sharedPackId &&
        !sharedPostId &&
        !imageData &&
        !videoUrl
      ) {
        return;
      }

      const tempId = `msg_tmp_${++nextLocalId}`;
      const token = get().authToken;
      const optimistic: DirectMessage = {
        id: tempId,
        clientKey: token ? tempId : undefined,
        peerId,
        senderId: "me",
        text: trimmed,
        createdAt: new Date().toISOString(),
        read: false,
        replyToId: replyToId ?? null,
        forwardedFromUsername: forwardedFromUsername ?? null,
        sharedPackId: sharedPackId ?? null,
        sharedPostId: sharedPostId ?? null,
        imageData: imageData ?? null,
        videoUrl: videoUrl ?? null,
        videoMeta: videoMeta ?? null,
        reactions: [],
      };

      set((state) => ({ messages: [...state.messages, optimistic] }));

      if (!token) return;

      const deliver = async () => {
        try {
          const saved = await riftBackendApi.sendMessage(token, {
            peerId,
            text: trimmed,
            replyToId,
            forwardedFromUsername,
            sharedPackId,
            sharedPostId,
            imageData,
            videoUrl,
            videoMeta,
          });
          if (get().authToken !== token) return;
          set((state) => ({
            messages: state.messages.map((m) =>
              m.id === tempId ? confirmMessage(m, saved) : m
            ),
          }));
        } catch (error) {
          if (get().authToken !== token) return;
          set((state) => ({ messages: state.messages.filter((m) => m.id !== tempId) }));
          useLauncherStore.getState().pushToast(error, "error");
        }
      };
      const previous = sendQueues.get(peerId) ?? Promise.resolve();
      const queued = previous.then(async () => {
        if (get().authToken !== token) return;
        const request = deliver();
        activeSends.set(peerId, request);
        await request;
        if (activeSends.get(peerId) === request) activeSends.delete(peerId);
      });
      sendQueues.set(peerId, queued);
      void queued.then(() => {
        if (sendQueues.get(peerId) === queued) sendQueues.delete(peerId);
      });
    },

    editMessage: (messageId, nextText) => {
      const trimmed = nextText.trim();
      if (!trimmed) return;
      set((state) => ({
        messages: state.messages.map((m) =>
          m.id === messageId && m.senderId === "me"
            ? { ...m, text: trimmed, edited: true }
            : m
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .editMessage(token, messageId, trimmed)
          .catch(() => {});
      }
    },

    deleteMessage: (messageId) => {
      set((state) => {
        const target = state.messages.find((m) => m.id === messageId);
        const messages = state.messages.filter((m) => m.id !== messageId);
        let pinnedMessageByPeer = state.pinnedMessageByPeer;
        if (target && pinnedMessageByPeer[target.peerId] === messageId) {
          const { [target.peerId]: _removed, ...rest } = pinnedMessageByPeer;
          pinnedMessageByPeer = rest;
        }
        return { messages, pinnedMessageByPeer };
      });
      const token = get().authToken;
      if (token) {
        void riftBackendApi.deleteMessage(token, messageId).catch(() => {});
      }
    },

    togglePinMessage: (peerId, messageId) => {
      const currentlyPinned = get().pinnedMessageByPeer[peerId] === messageId;
      const nextPinnedId = currentlyPinned ? null : messageId;
      set((state) => {
        const pinnedMessageByPeer = { ...state.pinnedMessageByPeer };
        if (currentlyPinned) {
          delete pinnedMessageByPeer[peerId];
        } else {
          pinnedMessageByPeer[peerId] = messageId;
        }
        return { pinnedMessageByPeer };
      });
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .updatePeerPrefs(token, peerId, { pinnedMessageId: nextPinnedId })
          .catch(() => {});
      }
    },

    toggleMessageReaction: (messageId, emoji) => {
      const myId = get().myUserId ?? "me";
      set((state) => ({
        messages: state.messages.map((m) => {
          if (m.id !== messageId) return m;
          const prev = m.reactions ?? [];
          const existing = prev.find((r) => r.emoji === emoji);
          let next;
          if (existing) {
            const hasMe = existing.userIds.includes(myId) || existing.userIds.includes("me");
            if (hasMe) {
              const filtered = existing.userIds.filter((u) => u !== myId && u !== "me");
              next = filtered.length > 0
                ? prev.map((r) => (r.emoji === emoji ? { ...r, userIds: filtered } : r))
                : prev.filter((r) => r.emoji !== emoji);
            } else {
              next = prev.map((r) =>
                r.emoji === emoji ? { ...r, userIds: [...r.userIds, myId] } : r
              );
            }
          } else {
            next = [...prev, { emoji, userIds: [myId] }];
          }
          return { ...m, reactions: next };
        }),
      }));
      const token = get().authToken;
      if (token && !messageId.startsWith("msg_tmp_")) {
        void riftBackendApi
          .toggleMessageReaction(token, messageId, emoji)
          .then((res) => {
            set((state) => ({
              messages: state.messages.map((m) =>
                m.id === messageId ? { ...m, reactions: res.reactions } : m
              ),
            }));
          })
          .catch(() => {});
      }
    },

    loadAccessoriesCatalog: async () => {
      try {
        const catalog = await riftBackendApi.listAccessories();
        set({ accessoriesCatalog: catalog });
      } catch {
        // ignore
      }
    },

    equipAccessories: async (slots) => {
      const token = get().authToken;
      if (!token) return;
      const updated = await riftBackendApi.updateMyAccessories(token, slots);
      set({ equippedAccessories: updated });
    },
  };
});

/** Selector helper for total unread messages + incoming friend requests badge in NavRail. */
export function selectSocialNotificationCount(state: SocialStoreState): number {
  const unreadMsgs = state.messages.filter(
    (m) => m.senderId !== "me" && !m.read
  ).length;
  const incomingReqs = state.players.filter(
    (p) => p.relation === "incoming"
  ).length;
  return unreadMsgs + incomingReqs;
}
