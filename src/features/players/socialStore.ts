import { create } from "zustand";
import { useLauncherStore } from "@/app/store";
import { translate } from "@/shared/i18n";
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
import { collectLocalPackContent } from "@/features/players/sharedPackSync";
import type {
  AutoPostPrefs,
  DirectMessage,
  MediaVideo,
  MediaVoice,
  MyProfileSettings,
  PackVisibility,
  PlayerPresence,
  PlayerProfile,
  PlayersSubView,
  ReportTargetType,
  SharedModpack,
  SocialNotification,
  WallCursor,
  WallPost,
  WallPostImage,
  WallPostSourceKind,
} from "@/features/players/types";
import { extractTagsFromText } from "@/features/players/socialText";

const AUTO_POST_PREFS_KEY = "rift_social_auto_post_v1";

function loadAutoPostPrefs(): AutoPostPrefs {
  try {
    const raw = window.localStorage.getItem(AUTO_POST_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AutoPostPrefs>;
      return {
        packUpdate: Boolean(parsed.packUpdate),
        screenshot: Boolean(parsed.screenshot),
      };
    }
  } catch {
    // ignore
  }
  return { packUpdate: false, screenshot: false };
}

function saveAutoPostPrefs(prefs: AutoPostPrefs) {
  try {
    window.localStorage.setItem(AUTO_POST_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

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
  avatarColor: "#a8b3ff",
  bannerData: null,
  bannerPreset: "auto",
  presence: "online",
  allowMessagesFrom: "friends",
};

const INITIAL_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 20_000;
const OFFLINE_FALLBACK_RETRY_MS = 15_000;
const CONNECT_REQUEST_TIMEOUT_MS = 12_000;
const PING_INTERVAL_MS = 25_000;
const PONG_TIMEOUT_MS = 20_000;
const FOREGROUND_PING_STALE_MS = 15_000;
const BACKGROUND_SYNC_INTERVAL_MS = 60_000;
const SOFT_REFRESH_THROTTLE_MS = 15_000;

// Module-level socket & timers (kept outside Zustand state to avoid re-renders)
let activeSocket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let pingTimer: number | null = null;
let pongTimeoutTimer: number | null = null;
let backgroundSyncTimer: number | null = null;
let lastBootstrapRefreshAt = 0;
let lastSocketFrameAt = 0;
let lifecycleCleanup: (() => void) | null = null;
let desiredAccount: Account | null = null;
let connectGeneration = 0;
let retryDelayMs = INITIAL_RETRY_DELAY_MS;
let wsConsecutiveFailures = 0;
let connectInFlight = false;
let activeConnectAbort: AbortController | null = null;
const typingClearTimers = new Map<string, number>();

type CompanionEventListener = (event: WsServerEvent) => void;
const companionEventListeners = new Set<CompanionEventListener>();
const companionWsOpenListeners = new Set<() => void>();

export function subscribeCompanionEvents(
  listener: CompanionEventListener
): () => void {
  companionEventListeners.add(listener);
  return () => {
    companionEventListeners.delete(listener);
  };
}

export function subscribeCompanionWsOpen(listener: () => void): () => void {
  companionWsOpenListeners.add(listener);
  return () => {
    companionWsOpenListeners.delete(listener);
  };
}

export function sendCompanionWsMessage(
  type: string,
  payload: Record<string, unknown>
): boolean {
  if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
    try {
      activeSocket.send(JSON.stringify({ type, payload }));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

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
  lastSocketFrameAt = 0;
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

function normalizeWallPost(post: WallPost, myId: string): WallPost {
  const wallOwnerId = normalizeOwner(post.wallOwnerId ?? post.authorId, myId);
  return {
    ...post,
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

const INSTALLED_PACKS_STORAGE_KEY = "rift.installedSharedPacks.v1";

interface InstalledPackBinding {
  localInstanceId: string;
  syncEnabled: boolean;
  syncedRevision: string;
}

function loadInstalledPackBindings(): Record<string, InstalledPackBinding> {
  try {
    const raw = window.localStorage.getItem(INSTALLED_PACKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, InstalledPackBinding>)
      : {};
  } catch {
    return {};
  }
}

function saveInstalledPackBinding(
  packId: string,
  binding: InstalledPackBinding
): void {
  try {
    const map = loadInstalledPackBindings();
    map[packId] = binding;
    window.localStorage.setItem(
      INSTALLED_PACKS_STORAGE_KEY,
      JSON.stringify(map)
    );
  } catch {
    // ignore storage quota errors
  }
}

function applyInstalledPackBinding(
  pack: SharedModpack,
  bindings = loadInstalledPackBindings()
): SharedModpack {
  const binding = bindings[pack.id];
  if (!binding) return pack;
  return {
    ...pack,
    syncedLocalInstanceId: binding.localInstanceId,
    syncEnabled: binding.syncEnabled,
    syncedRevision: binding.syncedRevision,
  };
}

function normalizeBootstrap(data: BootstrapResponse): {
  myUserId: string;
  myProfile: MyProfileSettings;
  players: PlayerProfile[];
  packs: SharedModpack[];
  posts: WallPost[];
  wallHistoryBefore: WallCursor | null;
  messages: DirectMessage[];
  pinnedMessageByPeer: Record<string, string>;
  equippedAccessories: EquippedAccessory[];
  notifications: SocialNotification[];
  unreadSocialNotifCount: number;
  bookmarkedPostIds: string[];
  hiddenAuthorIds: string[];
  blockedUserIds: string[];
} {
  const myId = data.me.id;
  const installedBindings = loadInstalledPackBindings();
  // A full bootstrap page may have older posts on the server.
  const last = data.posts.length >= 250 ? data.posts.at(-1) : null;
  const bookmarkedPostIds = data.bookmarkedPostIds ?? [];
  const bookmarkedSet = new Set(bookmarkedPostIds);
  const notifications = data.notifications ?? [];
  const unreadSocialNotifCount =
    data.unreadNotificationsCount ?? notifications.filter((n) => !n.read).length;
  return {
    myUserId: myId,
    myProfile: data.myProfile,
    players: data.players,
    packs: data.packs.map((p) =>
      applyInstalledPackBinding(
        {
          ...p,
          ownerId: normalizeOwner(p.ownerId, myId),
        },
        installedBindings
      )
    ),
    posts: data.posts.map((post) => {
      const normalized = normalizeWallPost(post, myId);
      return {
        ...normalized,
        bookmarkedByMe: normalized.bookmarkedByMe ?? bookmarkedSet.has(normalized.id),
      };
    }),
    wallHistoryBefore: last ? { id: last.id, createdAt: last.createdAt } : null,
    messages: data.messages.map((m) => ({
      ...m,
      senderId: normalizeOwner(m.senderId, myId),
    })),
    pinnedMessageByPeer: data.pinnedMessageByPeer ?? {},
    equippedAccessories: data.equippedAccessories ?? [],
    notifications,
    unreadSocialNotifCount,
    bookmarkedPostIds,
    hiddenAuthorIds: data.hiddenAuthorIds ?? [],
    blockedUserIds: data.blockedUserIds ?? [],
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
  wallHistoryBefore: WallCursor | null;
  feedHasMore: boolean;
  feedLoadingMore: boolean;
  feedHasUnread: boolean;
  activeFeedTag: string | null;
  notifications: SocialNotification[];
  unreadSocialNotifCount: number;
  bookmarkedPostIds: string[];
  hiddenAuthorIds: string[];
  blockedUserIds: string[];
  autoPostPrefs: AutoPostPrefs;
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
  selectedPostId: string | null;
  previousSubViewBeforePost: PlayersSubView;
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
  openPostDetail: (postId: string) => void;
  closePostDetail: () => void;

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
    modNames: Array<{ name: string; version: string; slug?: string; iconUrl?: string | null }>,
    visibility: PackVisibility,
    allowedFriendIds?: string[],
    extra?: {
      resourcepacks?: Array<{ name: string; version: string; slug?: string; iconUrl?: string | null }>;
      shaderpacks?: Array<{ name: string; version: string; slug?: string; iconUrl?: string | null }>;
    }
  ) => SharedModpack;
  publishLocalInstanceAsync: (
    instance: Instance,
    modCount: number,
    modNames: Array<{ name: string; version: string; slug?: string; iconUrl?: string | null }>,
    visibility: PackVisibility,
    allowedFriendIds?: string[],
    extra?: {
      resourcepacks?: Array<{ name: string; version: string; slug?: string; iconUrl?: string | null }>;
      shaderpacks?: Array<{ name: string; version: string; slug?: string; iconUrl?: string | null }>;
    }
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
  markFeedSeen: () => void;
  setActiveFeedTag: (tag: string | null) => void;
  setAutoPostPrefs: (patch: Partial<AutoPostPrefs>) => void;
  loadOlderFeedPosts: (opts?: { scope?: "all" | "friends" | "following"; tag?: string | null }) => Promise<void>;
  fetchPostById: (postId: string) => Promise<WallPost | null>;
  loadBookmarkedPosts: () => Promise<WallPost[]>;
  loadLikedPosts: (playerId: string) => Promise<WallPost[]>;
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
    repostOfId?: string | null;
    sourceKind?: WallPostSourceKind | null;
  }) => void;
  editWallPost: (
    postId: string,
    nextText: string,
    formattedHtml?: string | null,
    images?: WallPostImage[],
    videos?: MediaVideo[]
  ) => void;
  deleteWallPost: (postId: string) => void;
  togglePostPin: (postId: string) => void;
  togglePostRepost: (postId: string) => void;
  togglePostBookmark: (postId: string) => void;
  togglePostLike: (postId: string) => void;
  addPostComment: (
    postId: string,
    text: string,
    reply?: { parentId?: string | null; replyToId?: string | null }
  ) => void;
  deletePostComment: (postId: string, commentId: string) => void;
  toggleCommentLike: (postId: string, commentId: string) => void;

  // Follows, notifications & safety
  followPlayer: (playerId: string) => void;
  unfollowPlayer: (playerId: string) => void;
  markSocialNotificationsRead: (notificationIds?: string[]) => void;
  hideAuthor: (playerId: string) => void;
  unhideAuthor: (playerId: string) => void;
  blockPlayer: (playerId: string) => void;
  unblockPlayer: (playerId: string) => void;
  reportContent: (input: {
    targetType: ReportTargetType;
    targetId: string;
    reason: string;
    details?: string;
  }) => Promise<boolean>;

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
    voiceUrl?: string | null;
    voiceMeta?: MediaVoice | null;
    lang?: Language;
  }) => void;
  updateVoiceTranscript: (
    messageId: string,
    transcript: string,
    transcriptLang: string
  ) => void;
  editMessage: (messageId: string, nextText: string) => void;
  deleteMessage: (messageId: string) => void;
  togglePinMessage: (peerId: string, messageId: string) => void;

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
        if (
          activeSocket === ws &&
          Date.now() - lastSocketFrameAt >= PONG_TIMEOUT_MS
        ) {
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
    const baseDelay =
      delayOverride ?? (isOffline ? OFFLINE_FALLBACK_RETRY_MS : retryDelayMs);
    const delay =
      delayOverride === undefined && !isOffline
        ? Math.round(baseDelay * (0.8 + Math.random() * 0.4))
        : baseDelay;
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
            if (Date.now() - lastSocketFrameAt > FOREGROUND_PING_STALE_MS) {
              sendPing(activeSocket);
            }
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
          feedHasMore: hydrated.wallHistoryBefore !== null,
          feedLoadingMore: false,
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
      lastSocketFrameAt = Date.now();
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
      for (const listener of companionWsOpenListeners) {
        try {
          listener();
        } catch {
          // ignore listener errors
        }
      }
      pingTimer = window.setInterval(() => {
        if (activeSocket === ws) {
          sendPing(ws);
        }
      }, PING_INTERVAL_MS);
    };

    ws.onmessage = async (ev) => {
      lastSocketFrameAt = Date.now();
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
            for (const listener of companionEventListeners) {
              try {
                listener(event);
              } catch {
                // ignore
              }
            }
            break;
          }
          case "companion:players_state":
          case "companion:loadout_updated":
          case "companion:emote_started":
          case "companion:emote_stopped":
          case "companion:emote_pair_start": {
            for (const listener of companionEventListeners) {
              try {
                listener(event);
              } catch {
                // ignore
              }
            }
            break;
          }
          case "pack:shared": {
            const incomingPack = applyInstalledPackBinding({
              ...event.payload,
              ownerId: normalizeOwner(event.payload.ownerId, myId),
            });
            set((s) => {
              const exists = s.packs.some((p) => p.id === incomingPack.id);
              return {
                packs: exists
                  ? s.packs.map((p) =>
                      p.id === incomingPack.id
                        ? applyInstalledPackBinding({ ...p, ...incomingPack })
                        : p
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
              return {
                posts: [incomingPost, ...s.posts],
                feedHasUnread:
                  incomingPost.authorId !== "me" &&
                  !s.hiddenAuthorIds.includes(incomingPost.authorId) &&
                  !s.blockedUserIds.includes(incomingPost.authorId) &&
                  useLauncherStore.getState().panelMode !== "feed"
                    ? true
                    : s.feedHasUnread,
              };
            });
            break;
          }
          case "post:pinned": {
            const { postId, wallOwnerId, pinned } = event.payload;
            const normOwner = normalizeOwner(wallOwnerId, myId);
            set((s) => ({
              posts: s.posts.map((p) => {
                if (p.wallOwnerId !== normOwner) return p;
                if (p.id === postId) return { ...p, pinned };
                return pinned ? { ...p, pinned: false } : p;
              }),
            }));
            break;
          }
          case "post:reposted": {
            const { postId, repostCount, actorId, reposted } = event.payload;
            const isActorMe = Boolean(myId && actorId === myId);
            set((s) => ({
              posts: s.posts.map((p) =>
                p.id === postId
                  ? {
                      ...p,
                      repostCount,
                      repostedByMe: isActorMe ? reposted : p.repostedByMe,
                    }
                  : p
              ),
            }));
            break;
          }
          case "follow:updated": {
            const { playerId, followersCount, following } = event.payload;
            set((s) => ({
              players: s.players.map((pl) =>
                pl.id === playerId
                  ? {
                      ...pl,
                      followersCount,
                      isFollowing: following || pl.isFollowing,
                    }
                  : pl
              ),
            }));
            break;
          }
          case "notification:new": {
            const notif = event.payload;
            set((s) => {
              if (s.notifications.some((n) => n.id === notif.id)) return s;
              const next = [notif, ...s.notifications].slice(0, 100);
              return {
                notifications: next,
                unreadSocialNotifCount: s.unreadSocialNotifCount + 1,
              };
            });
            break;
          }
          case "notification:read": {
            const ids = event.payload.notificationIds;
            set((s) => {
              const idSet = ids && ids.length > 0 ? new Set(ids) : null;
              const notifications = s.notifications.map((n) =>
                !idSet || idSet.has(n.id) ? { ...n, read: true } : n
              );
              return {
                notifications,
                unreadSocialNotifCount: notifications.filter((n) => !n.read).length,
              };
            });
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

      if (isOffline || wsConsecutiveFailures >= 2) {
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
    wallHistoryBefore: null,
    feedHasMore: false,
    feedLoadingMore: false,
    feedHasUnread: false,
    activeFeedTag: null,
    notifications: [],
    unreadSocialNotifCount: 0,
    bookmarkedPostIds: [],
    hiddenAuthorIds: [],
    blockedUserIds: [],
    autoPostPrefs: loadAutoPostPrefs(),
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
    selectedPostId: null,
    previousSubViewBeforePost: "profile",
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
        activeSends.clear();
        sendQueues.clear();
        set({
          hasConnectedOnce: false,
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
          const oldestBootTime = hydrated.wallHistoryBefore?.createdAt ?? null;
          const olderAndSearchHits = state.posts.filter(
            (post) =>
              !recentIds.has(post.id) &&
              (post.searchOnly ||
                (oldestBootTime !== null && post.createdAt < oldestBootTime))
          );
          return {
            ...hydrated,
            posts: hydrated.posts.map((post) => {
              const current = currentPosts.get(post.id);
              if (post.formattedHtml === undefined && current?.formattedHtml && current.text === post.text) {
                return { ...post, formattedHtml: current.formattedHtml };
              }
              return post;
            }).concat(olderAndSearchHits),
            feedHasMore:
              state.feedHasMore ||
              (hydrated.wallHistoryBefore !== null && olderAndSearchHits.every((p) => p.searchOnly)),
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
        wallHistoryBefore: null,
        feedHasMore: false,
        feedLoadingMore: false,
        feedHasUnread: false,
        activeFeedTag: null,
        notifications: [],
        unreadSocialNotifCount: 0,
        bookmarkedPostIds: [],
        hiddenAuthorIds: [],
        blockedUserIds: [],
        messages: [],
        pinnedMessageByPeer: {},
        equippedAccessories: [],
        typingPeerIds: {},
        selectedPlayerId: "me",
        subView: "profile",
        selectedPackId: null,
        selectedPostId: null,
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
        selectedPostId: null,
      });
    },

    openPlayerChat: (playerId) => {
      const player = get().players.find((p) => p.id === playerId);
      if (!player || player.relation !== "friend") {
        set({
          selectedPlayerId: playerId,
          subView: "profile",
          selectedPackId: null,
          selectedPostId: null,
        });
        return;
      }
      set({
        selectedPlayerId: playerId,
        subView: "chat",
        selectedPackId: null,
        selectedPostId: null,
      });
      get().markConversationRead(playerId);
    },

    openFriends: () =>
      set({ selectedPlayerId: "me", subView: "friends", selectedPackId: null, selectedPostId: null }),

    openDiscover: () =>
      set({ selectedPlayerId: "me", subView: "discover", selectedPackId: null, selectedPostId: null }),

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

    openPostDetail: (postId) => {
      const { subView } = get();
      set({
        selectedPostId: postId,
        previousSubViewBeforePost:
          subView === "post_detail" ? "profile" : subView,
        subView: "post_detail",
      });
    },

    closePostDetail: () => {
      const prev = get().previousSubViewBeforePost;
      set({
        subView: prev === "post_detail" ? "profile" : prev,
        selectedPostId: null,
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
      allowedFriendIds,
      extra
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
          iconUrl: m.iconUrl ?? null,
        })),
        resourcepacks: (extra?.resourcepacks ?? []).map((r) => ({
          name: r.name,
          version: r.version,
          slug: r.slug,
          iconUrl: r.iconUrl ?? null,
        })),
        shaderpacks: (extra?.shaderpacks ?? []).map((s) => ({
          name: s.name,
          version: s.version,
          slug: s.slug,
          iconUrl: s.iconUrl ?? null,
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
            resourcepacks: optimistic.resourcepacks,
            shaderpacks: optimistic.shaderpacks,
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
      allowedFriendIds,
      extra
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
          iconUrl: m.iconUrl ?? null,
        })),
        resourcepacks: (extra?.resourcepacks ?? []).map((r) => ({
          name: r.name,
          version: r.version,
          slug: r.slug,
          iconUrl: r.iconUrl ?? null,
        })),
        shaderpacks: (extra?.shaderpacks ?? []).map((s) => ({
          name: s.name,
          version: s.version,
          slug: s.slug,
          iconUrl: s.iconUrl ?? null,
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
        allowedFriendIds,
        extra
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
      const shouldPost = alsoPostToWall || get().autoPostPrefs.packUpdate;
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
        const localInstId = target.localInstanceId;
        void (async () => {
          const content = localInstId
            ? await collectLocalPackContent(localInstId)
            : undefined;
          if (content) {
            set((state) => ({
              packs: state.packs.map((p) =>
                p.id === packId
                  ? {
                      ...p,
                      modCount: content.mods.length,
                      mods: content.mods,
                      resourcepacks: content.resourcepacks,
                      shaderpacks: content.shaderpacks,
                    }
                  : p
              ),
            }));
          }
          const res = await riftBackendApi.publishPackRevision(
            token,
            packId,
            changelog,
            shouldPost,
            content
          );
          if (res.post) {
            const newPost: WallPost = {
              ...res.post,
              authorId: "me",
              wallOwnerId: "me",
              videos: res.post.videos ?? [],
            };
            set((state) => ({ posts: [newPost, ...state.posts] }));
          }
        })().catch(() => {});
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
      const target = get().packs.find((p) => p.id === packId);
      if (target) {
        saveInstalledPackBinding(packId, {
          localInstanceId,
          syncEnabled,
          syncedRevision: target.revision,
        });
      }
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
      const target = get().packs.find((p) => p.id === packId);
      if (target?.syncedLocalInstanceId) {
        saveInstalledPackBinding(packId, {
          localInstanceId: target.syncedLocalInstanceId,
          syncEnabled: target.syncEnabled ?? true,
          syncedRevision: target.revision,
        });
      }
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
      const target = get().packs.find((p) => p.id === packId);
      if (target?.syncedLocalInstanceId) {
        saveInstalledPackBinding(packId, {
          localInstanceId: target.syncedLocalInstanceId,
          syncEnabled: false,
          syncedRevision: target.syncedRevision ?? target.revision,
        });
      }
      set((state) => ({
        packs: state.packs.map((p) =>
          p.id === packId ? { ...p, syncEnabled: false, pendingDiff: null } : p
        ),
      }));
    },

    markFeedSeen: () => {
      if (get().feedHasUnread) {
        set({ feedHasUnread: false });
      }
    },

    setActiveFeedTag: (tag) => {
      const normalized = tag ? tag.trim().replace(/^#/, "").toLowerCase() : null;
      set({ activeFeedTag: normalized || null });
    },

    setAutoPostPrefs: (patch) => {
      const next = { ...get().autoPostPrefs, ...patch };
      saveAutoPostPrefs(next);
      set({ autoPostPrefs: next });
    },

    fetchPostById: async (postId) => {
      const { authToken: token, myUserId } = get();
      if (!token || !myUserId) return null;
      try {
        const raw = await riftBackendApi.getPostById(token, postId);
        const normalized = normalizeWallPost(raw, myUserId);
        set((s) => {
          const exists = s.posts.some((p) => p.id === normalized.id);
          return {
            posts: exists
              ? s.posts.map((p) => (p.id === normalized.id ? normalized : p))
              : [normalized, ...s.posts],
          };
        });
        return normalized;
      } catch {
        return null;
      }
    },

    loadBookmarkedPosts: async () => {
      const { authToken: token, myUserId } = get();
      if (!token || !myUserId) return [];
      try {
        const list = await riftBackendApi.listBookmarkedPosts(token);
        const normalized = list.map((p) => ({
          ...normalizeWallPost(p, myUserId),
          bookmarkedByMe: true,
        }));
        set((s) => {
          const byId = new Map(s.posts.map((p) => [p.id, p]));
          for (const p of normalized) {
            if (!byId.has(p.id)) byId.set(p.id, { ...p, searchOnly: true });
            else byId.set(p.id, { ...byId.get(p.id)!, bookmarkedByMe: true });
          }
          return {
            posts: Array.from(byId.values()),
            bookmarkedPostIds: normalized.map((p) => p.id),
          };
        });
        return normalized;
      } catch {
        return [];
      }
    },

    loadLikedPosts: async (playerId) => {
      const { authToken: token, myUserId } = get();
      if (!token || !myUserId) return [];
      try {
        const list = await riftBackendApi.listLikedPosts(token, playerId);
        const normalized = list.map((p) => normalizeWallPost(p, myUserId));
        set((s) => {
          const byId = new Map(s.posts.map((p) => [p.id, p]));
          for (const p of normalized) {
            if (!byId.has(p.id)) byId.set(p.id, { ...p, searchOnly: true });
          }
          return { posts: Array.from(byId.values()) };
        });
        return normalized;
      } catch {
        return [];
      }
    },

    loadOlderFeedPosts: async (opts) => {
      const state = get();
      const { authToken: token, myUserId, feedLoadingMore, feedHasMore } = state;
      if (!token || !myUserId || feedLoadingMore || !feedHasMore) return;

      const regularPosts = state.posts
        .filter((p) => !p.searchOnly)
        .sort(
          (a, b) =>
            b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
        );
      const oldest = regularPosts.at(-1);
      if (!oldest) {
        set({ feedHasMore: false });
        return;
      }

      set({ feedLoadingMore: true });
      try {
        const res = await riftBackendApi.listFeedPosts(token, {
          before: { id: oldest.id, createdAt: oldest.createdAt },
          limit: 30,
          scope: opts?.scope,
          tag: opts?.tag,
        });
        if (get().authToken !== token) return;
        set((s) => {
          const existingPostIds = new Set(s.posts.map((p) => p.id));
          const freshPosts = res.posts
            .filter((p) => !existingPostIds.has(p.id))
            .map((p) => normalizeWallPost(p, myUserId));

          let nextPlayers = s.players;
          if (res.players && res.players.length > 0) {
            const byId = new Map(s.players.map((pl) => [pl.id, pl]));
            let addedAny = false;
            for (const pl of res.players) {
              if (pl.id !== myUserId && !byId.has(pl.id)) {
                byId.set(pl.id, pl);
                addedAny = true;
              }
            }
            if (addedAny) {
              nextPlayers = Array.from(byId.values());
            }
          }

          return {
            posts: freshPosts.length > 0 ? s.posts.concat(freshPosts) : s.posts,
            players: nextPlayers,
            feedHasMore: res.hasMore && res.posts.length > 0,
            feedLoadingMore: false,
          };
        });
      } catch (err) {
        if (get().authToken !== token) return;
        if (err instanceof RiftApiError && (err.status === 404 || err.status === 405)) {
          set({ feedHasMore: false, feedLoadingMore: false });
        } else {
          set({ feedLoadingMore: false });
        }
      }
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

    createWallPost: ({
      text,
      formattedHtml,
      images,
      videos = [],
      attachedPackId,
      wallOwnerId,
      repostOfId,
      sourceKind,
    }) => {
      const trimmed = text.trim();
      if (
        !trimmed &&
        images.length === 0 &&
        videos.length === 0 &&
        !attachedPackId &&
        !repostOfId
      ) {
        return;
      }
      const ownerId = wallOwnerId && wallOwnerId !== "me" ? wallOwnerId : "me";
      const tempId = `post_tmp_${Date.now().toString(36)}`;
      const tags = extractTagsFromText(trimmed);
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
        repostOfId: repostOfId ?? null,
        tags,
        sourceKind: sourceKind ?? null,
        repostCount: 0,
        repostedByMe: false,
        bookmarkedByMe: false,
        likes: 0,
        likedByMe: false,
        comments: [],
      };
      set((state) => ({
        posts: [
          optimistic,
          ...state.posts.map((p) =>
            repostOfId && p.id === repostOfId
              ? { ...p, repostCount: (p.repostCount ?? 0) + 1 }
              : p
          ),
        ],
      }));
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
            repostOfId: repostOfId ?? null,
            sourceKind: sourceKind ?? null,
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
      voiceUrl,
      voiceMeta,
    }) => {
      const trimmed = text.trim();
      if (
        !trimmed &&
        !sharedPackId &&
        !sharedPostId &&
        !imageData &&
        !videoUrl &&
        !voiceUrl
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
        voiceUrl: voiceUrl ?? null,
        voiceMeta: voiceMeta ?? null,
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
            voiceUrl,
            voiceMeta,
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

    updateVoiceTranscript: (messageId, transcript, transcriptLang) => {
      set((state) => ({
        messages: state.messages.map((m) =>
          m.id === messageId && m.voiceMeta
            ? {
                ...m,
                voiceMeta: {
                  ...m.voiceMeta,
                  transcript,
                  transcriptLang,
                },
              }
            : m
        ),
      }));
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

    togglePostPin: (postId) => {
      const target = get().posts.find((p) => p.id === postId);
      if (!target) return;
      const nextPinned = !target.pinned;
      set((s) => ({
        posts: s.posts.map((p) => {
          if (p.wallOwnerId !== target.wallOwnerId) return p;
          if (p.id === postId) return { ...p, pinned: nextPinned };
          return nextPinned ? { ...p, pinned: false } : p;
        }),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .togglePostPin(token, postId)
          .catch(() => {
            set((s) => ({
              posts: s.posts.map((p) =>
                p.id === postId ? { ...p, pinned: !nextPinned } : p
              ),
            }));
          });
      }
    },

    togglePostRepost: (postId) => {
      const target = get().posts.find((p) => p.id === postId);
      if (!target) return;
      const nextReposted = !target.repostedByMe;
      set((s) => ({
        posts: s.posts.map((p) =>
          p.id === postId
            ? {
                ...p,
                repostedByMe: nextReposted,
                repostCount: Math.max(0, (p.repostCount ?? 0) + (nextReposted ? 1 : -1)),
              }
            : p
        ),
      }));
      const token = get().authToken;
      const myId = get().myUserId;
      if (token) {
        void riftBackendApi
          .togglePostRepost(token, postId)
          .then((res) => {
            set((s) => {
              let posts = s.posts.map((p) =>
                p.id === postId
                  ? {
                      ...p,
                      repostedByMe: res.repostedByMe,
                      repostCount: res.repostCount,
                    }
                  : p
              );
              if (res.post && !posts.some((p) => p.id === res.post!.id)) {
                posts = [normalizeWallPost(res.post, myId ?? ""), ...posts];
              }
              return { posts };
            });
          })
          .catch(() => {});
      }
    },

    togglePostBookmark: (postId) => {
      const currentlySaved = get().bookmarkedPostIds.includes(postId);
      const nextSaved = !currentlySaved;
      set((s) => ({
        bookmarkedPostIds: nextSaved
          ? [postId, ...s.bookmarkedPostIds.filter((id) => id !== postId)]
          : s.bookmarkedPostIds.filter((id) => id !== postId),
        posts: s.posts.map((p) =>
          p.id === postId ? { ...p, bookmarkedByMe: nextSaved } : p
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.togglePostBookmark(token, postId).catch(() => {});
      }
    },

    followPlayer: (playerId) => {
      set((s) => ({
        players: s.players.map((pl) =>
          pl.id === playerId
            ? {
                ...pl,
                isFollowing: true,
                followersCount: (pl.followersCount ?? 0) + (pl.isFollowing ? 0 : 1),
              }
            : pl
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .followPlayer(token, playerId)
          .then((res) => {
            set((s) => ({
              players: s.players.map((pl) =>
                pl.id === playerId
                  ? {
                      ...pl,
                      isFollowing: res.isFollowing,
                      followersCount: res.followersCount,
                    }
                  : pl
              ),
            }));
          })
          .catch(() => {});
      }
    },

    unfollowPlayer: (playerId) => {
      set((s) => ({
        players: s.players.map((pl) =>
          pl.id === playerId
            ? {
                ...pl,
                isFollowing: false,
                followersCount: Math.max(
                  0,
                  (pl.followersCount ?? 0) - (pl.isFollowing ? 1 : 0)
                ),
              }
            : pl
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi
          .unfollowPlayer(token, playerId)
          .then((res) => {
            set((s) => ({
              players: s.players.map((pl) =>
                pl.id === playerId
                  ? {
                      ...pl,
                      isFollowing: res.isFollowing,
                      followersCount: res.followersCount,
                    }
                  : pl
              ),
            }));
          })
          .catch(() => {});
      }
    },

    markSocialNotificationsRead: (notificationIds) => {
      const idSet = notificationIds && notificationIds.length > 0 ? new Set(notificationIds) : null;
      set((s) => {
        const notifications = s.notifications.map((n) =>
          !idSet || idSet.has(n.id) ? { ...n, read: true } : n
        );
        return {
          notifications,
          unreadSocialNotifCount: notifications.filter((n) => !n.read).length,
        };
      });
      const token = get().authToken;
      if (token) {
        void riftBackendApi.markNotificationsRead(token, notificationIds).catch(() => {});
      }
    },

    hideAuthor: (playerId) => {
      set((s) => ({
        hiddenAuthorIds: s.hiddenAuthorIds.includes(playerId)
          ? s.hiddenAuthorIds
          : [...s.hiddenAuthorIds, playerId],
        players: s.players.map((pl) =>
          pl.id === playerId ? { ...pl, isHidden: true } : pl
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.hideAuthor(token, playerId).catch(() => {});
      }
    },

    unhideAuthor: (playerId) => {
      set((s) => ({
        hiddenAuthorIds: s.hiddenAuthorIds.filter((id) => id !== playerId),
        players: s.players.map((pl) =>
          pl.id === playerId ? { ...pl, isHidden: false } : pl
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.unhideAuthor(token, playerId).catch(() => {});
      }
    },

    blockPlayer: (playerId) => {
      set((s) => ({
        blockedUserIds: s.blockedUserIds.includes(playerId)
          ? s.blockedUserIds
          : [...s.blockedUserIds, playerId],
        players: s.players.map((pl) =>
          pl.id === playerId
            ? { ...pl, isBlocked: true, isFollowing: false, relation: "none" }
            : pl
        ),
        posts: s.posts.filter((p) => p.authorId !== playerId),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.blockPlayer(token, playerId).catch(() => {});
      }
    },

    unblockPlayer: (playerId) => {
      set((s) => ({
        blockedUserIds: s.blockedUserIds.filter((id) => id !== playerId),
        players: s.players.map((pl) =>
          pl.id === playerId ? { ...pl, isBlocked: false } : pl
        ),
      }));
      const token = get().authToken;
      if (token) {
        void riftBackendApi.unblockPlayer(token, playerId).catch(() => {});
      }
    },

    reportContent: async (input) => {
      const token = get().authToken;
      if (!token) return false;
      try {
        await riftBackendApi.createReport(token, input);
        return true;
      } catch {
        return false;
      }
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
