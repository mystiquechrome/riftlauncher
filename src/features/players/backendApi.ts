import type {
  DirectMessage,
  MediaVideo,
  MessageReaction,
  MyProfileSettings,
  PackVisibility,
  PlayerPresence,
  PlayerProfile,
  SharedModItem,
  SharedModpack,
  WallComment,
  WallCursor,
  WallDrawingStroke,
  WallPosition,
  WallPost,
  WallPostImage,
} from "@/features/players/types";

export const MAX_MEDIA_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

export const DEFAULT_RIFT_API_URL =
  import.meta.env.VITE_RIFT_API_URL ||
  "https://rift-api-production.up.railway.app";

export function getRiftApiBaseUrl(): string {
  try {
    const override = window.localStorage.getItem("rift_api_url")?.trim();
    if (override) return override.replace(/\/+$/, "");
  } catch {
    // ignore
  }
  return DEFAULT_RIFT_API_URL.replace(/\/+$/, "");
}

export function resolveRiftMediaUrl(url: string): string {
  if (!url) return url;
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("data:") ||
    url.startsWith("blob:")
  ) {
    return url;
  }
  const base = getRiftApiBaseUrl();
  return url.startsWith("/") ? `${base}${url}` : `${base}/${url}`;
}

export function getRiftWsUrl(token: string): string {
  const base = getRiftApiBaseUrl();
  const wsBase = base.startsWith("https://")
    ? `wss://${base.slice("https://".length)}`
    : base.startsWith("http://")
      ? `ws://${base.slice("http://".length)}`
      : `wss://${base}`;
  return `${wsBase}/ws?token=${encodeURIComponent(token)}`;
}

export interface Accessory {
  id: string;
  slug: string;
  name: string;
  description: string;
  authorId: string | null;
  slot: string;
  modelUrl: string;
  textureUrl: string;
  previewUrl: string | null;
  sha256: string;
  isPublic: boolean;
  createdAt: string;
}

export interface EquippedAccessory {
  slot: string;
  accessory: Accessory;
  config: Record<string, unknown>;
  updatedAt: string;
}

export interface MeSummary {
  id: string;
  username: string;
  uuid: string;
  skinHeadData: string;
  joinedAt: string;
  playtimeHours: number;
}

export interface AuthResponse {
  token: string;
  me: MeSummary;
}

export interface BootstrapResponse {
  me: MeSummary;
  myProfile: MyProfileSettings;
  players: PlayerProfile[];
  packs: SharedModpack[];
  posts: WallPost[];
  wallDrawings?: Record<string, WallDrawingStroke[]>;
  messages: DirectMessage[];
  pinnedMessageByPeer: Record<string, string>;
  equippedAccessories: EquippedAccessory[];
}

export type WsServerEvent =
  | {
      type: "presence:changed";
      payload: {
        playerId: string;
        presence: PlayerPresence;
        playingPackId?: string | null;
        playingLabel?: string | null;
        lastSeenAt: string;
      };
    }
  | { type: "message:new"; payload: DirectMessage }
  | {
      type: "message:updated";
      payload: { id: string; peerId: string; text: string };
    }
  | { type: "message:deleted"; payload: { id: string; peerId: string } }
  | { type: "message:read"; payload: { peerId: string } }
  | {
      type: "message:pinned";
      payload: { peerId: string; messageId: string | null };
    }
  | {
      type: "message:reaction";
      payload: { id: string; peerId: string; reactions: MessageReaction[] };
    }
  | { type: "typing"; payload: { peerId: string; isTyping: boolean } }
  | { type: "friend:updated"; payload: { playerId: string; relation: string } }
  | {
      type: "profile:updated";
      payload: {
        playerId: string;
        bio: string;
        skinHeadData: string;
        customAvatarData: string | null;
        bannerData: string | null;
        bannerPreset: string;
      };
    }
  | {
      type: "accessories:updated";
      payload: {
        playerId: string;
        uuid: string;
        equipped: EquippedAccessory[];
      };
    }
  | { type: "pack:shared"; payload: SharedModpack }
  | { type: "post:created"; payload: WallPost }
  | { type: "post:moved"; payload: { postId: string; position: WallPosition | null } }
  | {
      type: "wall:drawing_updated";
      payload: { playerId: string; strokes: WallDrawingStroke[] };
    }
  | {
      type: "post:updated";
      payload: {
        postId: string;
        text: string;
        formattedHtml?: string | null;
        images?: WallPostImage[];
        videos?: MediaVideo[];
      };
    }
  | { type: "post:deleted"; payload: { postId: string } }
  | {
      type: "post:liked";
      payload: {
        postId: string;
        likes: number;
        actorId: string;
        liked: boolean;
      };
    }
  | {
      type: "comment:created";
      payload: {
        postId: string;
        comment: WallComment;
      };
    }
  | {
      type: "comment:liked";
      payload: {
        postId: string;
        commentId: string;
        likes: number;
        actorId: string;
        liked: boolean;
      };
    }
  | {
      type: "comment:deleted";
      payload: { postId: string; commentId: string };
    }
  | { type: "pong"; payload: Record<string, never> };

export class RiftApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "RiftApiError";
    this.status = status;
  }
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${getRiftApiBaseUrl()}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) msg = body.error;
    } catch {
      // ignore non-JSON error
    }
    throw new RiftApiError(msg, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const riftBackendApi = {
  authDev: (
    input: {
      username: string;
      uuid?: string;
      skinHeadData?: string;
    },
    signal?: AbortSignal
  ) =>
    apiRequest<AuthResponse>("/api/v1/auth/dev", {
      method: "POST",
      body: JSON.stringify(input),
      signal,
    }),

  authMinecraft: (input: { mcAccessToken: string; skinHeadData?: string }) =>
    apiRequest<AuthResponse>("/api/v1/auth/minecraft", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  bootstrap: (token: string, signal?: AbortSignal) =>
    apiRequest<BootstrapResponse>(
      "/api/v1/bootstrap",
      { method: "GET", signal },
      token
    ),

  updateMyProfile: (
    token: string,
    patch: Partial<MyProfileSettings> & { skinHeadData?: string }
  ) =>
    apiRequest<{ ok: boolean }>(
      "/api/v1/me/profile",
      { method: "PATCH", body: JSON.stringify(patch) },
      token
    ),

  updatePresence: (
    token: string,
    input: {
      presence: PlayerPresence;
      playingPackId?: string | null;
      playingLabel?: string | null;
    }
  ) =>
    apiRequest<{ ok: boolean }>(
      "/api/v1/me/presence",
      { method: "POST", body: JSON.stringify(input) },
      token
    ),

  searchPlayers: (token: string, q: string) =>
    apiRequest<PlayerProfile[]>(
      `/api/v1/players/search?q=${encodeURIComponent(q)}`,
      { method: "GET" },
      token
    ),

  sendFriendRequest: (token: string, targetId: string) =>
    apiRequest<{ relation: string }>(
      `/api/v1/friends/${encodeURIComponent(targetId)}/request`,
      { method: "POST" },
      token
    ),

  cancelFriendRequest: (token: string, targetId: string) =>
    apiRequest<{ relation: string }>(
      `/api/v1/friends/${encodeURIComponent(targetId)}/request`,
      { method: "DELETE" },
      token
    ),

  acceptFriendRequest: (token: string, requesterId: string) =>
    apiRequest<{ relation: string }>(
      `/api/v1/friends/${encodeURIComponent(requesterId)}/accept`,
      { method: "POST" },
      token
    ),

  declineFriendRequest: (token: string, requesterId: string) =>
    apiRequest<{ relation: string }>(
      `/api/v1/friends/${encodeURIComponent(requesterId)}/decline`,
      { method: "POST" },
      token
    ),

  removeFriend: (token: string, peerId: string) =>
    apiRequest<{ relation: string }>(
      `/api/v1/friends/${encodeURIComponent(peerId)}`,
      { method: "DELETE" },
      token
    ),

  updatePeerPrefs: (
    token: string,
    peerId: string,
    prefs: {
      isFavorite?: boolean;
      isMuted?: boolean;
      pinnedMessageId?: string | null;
    }
  ) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/players/${encodeURIComponent(peerId)}/prefs`,
      { method: "PATCH", body: JSON.stringify(prefs) },
      token
    ),

  sendMessage: (
    token: string,
    input: {
      peerId: string;
      text: string;
      replyToId?: string | null;
      forwardedFromUsername?: string | null;
      sharedPackId?: string | null;
      sharedPostId?: string | null;
      imageData?: string | null;
      videoUrl?: string | null;
      videoMeta?: MediaVideo | null;
    }
  ) =>
    apiRequest<DirectMessage>(
      "/api/v1/messages",
      { method: "POST", body: JSON.stringify(input) },
      token
    ),

  listMessagesHistory: (
    token: string,
    peerId: string,
    before?: string | null,
    limit = 50
  ) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", before);
    return apiRequest<{ messages: DirectMessage[]; hasMore: boolean }>(
      `/api/v1/messages/${encodeURIComponent(peerId)}?${params.toString()}`,
      { method: "GET" },
      token
    );
  },

  toggleMessageReaction: (token: string, messageId: string, emoji: string) =>
    apiRequest<{ reactions: MessageReaction[] }>(
      `/api/v1/messages/${encodeURIComponent(messageId)}/react`,
      { method: "POST", body: JSON.stringify({ emoji }) },
      token
    ),

  editMessage: (token: string, messageId: string, text: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/messages/${encodeURIComponent(messageId)}`,
      { method: "PATCH", body: JSON.stringify({ text }) },
      token
    ),

  deleteMessage: (token: string, messageId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/messages/${encodeURIComponent(messageId)}`,
      { method: "DELETE" },
      token
    ),

  markConversationRead: (token: string, peerId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/messages/${encodeURIComponent(peerId)}/read`,
      { method: "POST" },
      token
    ),

  publishPack: (
    token: string,
    input: {
      localInstanceId?: string | null;
      name: string;
      description: string;
      mcVersion: string;
      loader: string;
      loaderVersion?: string | null;
      iconAccent: string;
      iconData: string | null;
      visibility: PackVisibility;
      allowedFriendIds?: string[];
      modCount: number;
      mods: SharedModItem[];
    }
  ) =>
    apiRequest<SharedModpack>(
      "/api/v1/packs",
      { method: "POST", body: JSON.stringify(input) },
      token
    ),

  updatePackVisibility: (
    token: string,
    packId: string,
    visibility: PackVisibility,
    allowedFriendIds?: string[]
  ) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/packs/${encodeURIComponent(packId)}/visibility`,
      {
        method: "PATCH",
        body: JSON.stringify({
          visibility,
          allowedFriendIds: allowedFriendIds ?? [],
        }),
      },
      token
    ),

  publishPackRevision: (
    token: string,
    packId: string,
    changelog: string,
    alsoPostToWall: boolean
  ) =>
    apiRequest<{
      revision: string;
      updatedAt: string;
      post?: WallPost | null;
    }>(
      `/api/v1/packs/${encodeURIComponent(packId)}/revision`,
      {
        method: "POST",
        body: JSON.stringify({ changelog, alsoPostToWall }),
      },
      token
    ),

  deletePack: (token: string, packId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/packs/${encodeURIComponent(packId)}`,
      { method: "DELETE" },
      token
    ),

  togglePackLike: (token: string, packId: string) =>
    apiRequest<{ likedByMe: boolean; likes: number }>(
      `/api/v1/packs/${encodeURIComponent(packId)}/like`,
      { method: "POST" },
      token
    ),

  searchWallPosts: (
    token: string,
    input: {
      wallOwnerId: string;
      query: string;
      before: WallCursor;
      authorIds: string[];
      packIds: string[];
    },
    signal: AbortSignal
  ) =>
    apiRequest<{ posts: WallPost[]; hasMore: boolean }>(
      "/api/v1/posts/search",
      { method: "POST", body: JSON.stringify(input), signal },
      token
    ),

  createWallPost: (
    token: string,
    input: {
      text: string;
      formattedHtml?: string | null;
      images: WallPostImage[];
      videos?: MediaVideo[];
      attachedPackId?: string | null;
      wallOwnerId?: string | null;
    }
  ) =>
    apiRequest<WallPost>(
      "/api/v1/posts",
      { method: "POST", body: JSON.stringify(input) },
      token
    ),

  editWallPost: (
    token: string,
    postId: string,
    text: string,
    formattedHtml?: string | null,
    images?: WallPostImage[],
    videos?: MediaVideo[]
  ) =>
    apiRequest<{
      ok: boolean;
      text: string;
      formattedHtml?: string | null;
      images?: WallPostImage[];
      videos?: MediaVideo[];
    }>(
      `/api/v1/posts/${encodeURIComponent(postId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          text,
          formattedHtml,
          ...(images !== undefined ? { images } : {}),
          ...(videos !== undefined ? { videos } : {}),
        }),
      },
      token
    ),

  moveWallPost: (token: string, postId: string, position: WallPosition | null) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/posts/${encodeURIComponent(postId)}/position`,
      { method: "PATCH", body: JSON.stringify(position) },
      token
    ),

  updateMyWallDrawing: (token: string, strokes: WallDrawingStroke[]) =>
    apiRequest<{ ok: boolean }>(
      "/api/v1/me/wall-drawing",
      { method: "PUT", body: JSON.stringify({ strokes }) },
      token
    ),

  getPlayerWallDrawing: (token: string, playerId: string) =>
    apiRequest<{ strokes: WallDrawingStroke[] }>(
      `/api/v1/players/${encodeURIComponent(playerId)}/wall-drawing`,
      { method: "GET" },
      token
    ),

  deleteWallPost: (token: string, postId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/posts/${encodeURIComponent(postId)}`,
      { method: "DELETE" },
      token
    ),

  togglePostLike: (token: string, postId: string) =>
    apiRequest<{ likedByMe: boolean; likes: number }>(
      `/api/v1/posts/${encodeURIComponent(postId)}/like`,
      { method: "POST" },
      token
    ),

  addPostComment: (
    token: string,
    postId: string,
    text: string,
    reply?: { parentId?: string | null; replyToId?: string | null }
  ) =>
    apiRequest<WallComment>(
      `/api/v1/posts/${encodeURIComponent(postId)}/comments`,
      {
        method: "POST",
        body: JSON.stringify({
          text,
          parentId: reply?.parentId ?? null,
          replyToId: reply?.replyToId ?? null,
        }),
      },
      token
    ),

  deletePostComment: (token: string, commentId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/comments/${encodeURIComponent(commentId)}`,
      { method: "DELETE" },
      token
    ),

  toggleCommentLike: (token: string, commentId: string) =>
    apiRequest<{ likedByMe: boolean; likes: number }>(
      `/api/v1/comments/${encodeURIComponent(commentId)}/like`,
      { method: "POST" },
      token
    ),

  presignMediaUpload: (
    token: string,
    input: { contentType: string; sizeBytes: number }
  ) =>
    apiRequest<{ key: string; uploadUrl: string; mediaUrl: string }>(
      "/api/v1/media/presign-upload",
      { method: "POST", body: JSON.stringify(input) },
      token
    ),

  /**
   * Uploads an image or video (up to 100 MB) to Rift object storage.
   * Attempts direct S3 presigned PUT first; if S3 CORS rejects the browser PUT,
   * seamlessly falls back to streaming multipart upload via the Rift API.
   */
  uploadMediaFile: async (
    token: string,
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<{ mediaUrl: string; sizeBytes: number; contentType: string }> => {
    if (file.size <= 0 || file.size > MAX_MEDIA_UPLOAD_BYTES) {
      throw new Error("файл превышает лимит 100 МБ");
    }
    const contentType = file.type || "video/mp4";

    const xhrUpload = (
      method: "PUT" | "POST",
      url: string,
      body: File | FormData,
      headers: Record<string, string>
    ) =>
      new Promise<{ status: number; responseText: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url, true);
        for (const [k, v] of Object.entries(headers)) {
          xhr.setRequestHeader(k, v);
        }
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress?.(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onload = () => {
          resolve({ status: xhr.status, responseText: xhr.responseText });
        };
        xhr.onerror = () => reject(new Error("Network upload error"));
        xhr.onabort = () => reject(new Error("Upload aborted"));
        xhr.send(body);
      });

    // 1. Try presigned direct PUT to S3
    try {
      const presigned = await riftBackendApi.presignMediaUpload(token, {
        contentType,
        sizeBytes: file.size,
      });
      const putRes = await xhrUpload("PUT", presigned.uploadUrl, file, {
        "Content-Type": contentType,
      });
      if (putRes.status >= 200 && putRes.status < 300) {
        onProgress?.(100);
        return {
          mediaUrl: presigned.mediaUrl,
          sizeBytes: file.size,
          contentType,
        };
      }
    } catch {
      // Fall back to direct API multipart upload (e.g. if bucket CORS disallows browser PUT)
    }

    // 2. Fallback: multipart upload to /api/v1/media/upload
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await xhrUpload(
      "POST",
      `${getRiftApiBaseUrl()}/api/v1/media/upload`,
      form,
      { Authorization: `Bearer ${token}` }
    );
    if (res.status < 200 || res.status >= 300) {
      let msg = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(res.responseText) as { error?: string };
        if (parsed?.error) msg = parsed.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const data = JSON.parse(res.responseText) as {
      mediaUrl: string;
      sizeBytes: number;
      contentType: string;
    };
    onProgress?.(100);
    return data;
  },

  listAccessories: () =>
    apiRequest<Accessory[]>("/api/v1/accessories", { method: "GET" }),

  updateMyAccessories: (
    token: string,
    slots: Array<{
      slot: string;
      accessoryId: string | null;
      config?: Record<string, unknown>;
    }>
  ) =>
    apiRequest<EquippedAccessory[]>(
      "/api/v1/me/accessories",
      { method: "PUT", body: JSON.stringify({ slots }) },
      token
    ),
};
