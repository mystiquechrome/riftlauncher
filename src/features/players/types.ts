import type { ModLoader } from "@/shared/types";

export type PlayerPresence = "in_game" | "online" | "dnd" | "offline";

export type PlayerRelation =
  | "self"
  | "friend"
  | "incoming"
  | "outgoing"
  | "none";

export type PackVisibility = "private" | "selected" | "friends" | "public";

export type PlayersSubView = "profile" | "chat" | "friends" | "discover" | "pack_detail";

export interface SharedModItem {
  name: string;
  version: string;
  slug?: string;
  category?: string;
  status?: "unchanged" | "added" | "updated" | "removed";
}

export interface SharedModpackDiff {
  added: string[];
  updated: string[];
  removed: string[];
}

export interface SharedModpack {
  id: string;
  ownerId: string;
  localInstanceId?: string | null;
  name: string;
  description: string;
  mcVersion: string;
  loader: ModLoader;
  loaderVersion?: string | null;
  iconAccent: string;
  iconData: string | null;
  revision: string;
  updatedAt: string;
  changelog: string;
  visibility: PackVisibility;
  /** Friend IDs allowed to see this pack when visibility === "selected". */
  allowedFriendIds?: string[];
  modCount: number;
  mods: SharedModItem[];
  likes: number;
  likedByMe: boolean;
  /** If installed locally, the local instance ID in Rift (or synthetic demo ID). */
  syncedLocalInstanceId?: string | null;
  /** True if the local copy stays synced with author updates; false = independent fork. */
  syncEnabled?: boolean;
  /** Revision currently installed on the user's machine. */
  syncedRevision?: string | null;
  /** Visual diff shown when syncedRevision !== revision. */
  pendingDiff?: SharedModpackDiff | null;
  /** For own published packs: indicates unsynced local changes ready to publish. */
  hasLocalChanges?: boolean;
}

export interface MediaVideo {
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number | null;
}

export interface WallComment {
  id: string;
  authorId: string;
  text: string;
  createdAt: string;
  likes: number;
  likedByMe: boolean;
  /** Root comment ID when this comment is a reply in a TikTok-style 2-level thread. */
  parentId?: string | null;
  /** Specific comment ID being replied to (may be a subcomment inside the same thread). */
  replyToId?: string | null;
}

export interface WallPostImage {
  url: string;
  title?: string;
}

export type WallCursor = Pick<WallPost, "id" | "createdAt">;

export interface WallPost {
  /** Older search hits share the live store for likes, edits and comments. */
  searchOnly?: boolean;
  id: string;
  authorId: string;
  wallOwnerId: string;
  createdAt: string;
  text: string;
  formattedHtml?: string | null;
  edited?: boolean;
  images: WallPostImage[];
  videos: MediaVideo[];
  attachedPackId?: string | null;
  likes: number;
  likedByMe: boolean;
  comments: WallComment[];
}

export interface PlayerProfile {
  id: string;
  username: string;
  uuid: string;
  bio: string;
  /** Crisp 2D Minecraft head SVG/PNG data URL (default avatar). */
  skinHeadData: string;
  /** Optional user-uploaded custom square avatar (overrides 2D head). */
  customAvatarData: string | null;
  /** Optional custom banner image data URL. */
  bannerData: string | null;
  /** Preset banner id when no custom banner image is uploaded. */
  bannerPreset: string;
  presence: PlayerPresence;
  playingPackId?: string | null;
  playingLabel?: string | null;
  lastSeenAt: string;
  playtimeHours: number;
  friendsCount: number;
  /** IDs of friends shared between the current user and this player. */
  mutualFriendIds?: string[];
  joinedAt: string;
  isFavorite: boolean;
  isMuted: boolean;
  relation: PlayerRelation;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

export interface DirectMessage {
  id: string;
  /** Stable row key for a locally sent message, including after server confirmation. */
  clientKey?: string;
  /** Authoritative ordering time when the bubble keeps its local send time. */
  serverCreatedAt?: string;
  peerId: string;
  senderId: string; // "me" or peerId
  text: string;
  createdAt: string;
  read: boolean;
  edited?: boolean;
  replyToId?: string | null;
  forwardedFromUsername?: string | null;
  sharedPackId?: string | null;
  sharedPostId?: string | null;
  imageData?: string | null;
  videoUrl?: string | null;
  videoMeta?: MediaVideo | null;
  reactions?: MessageReaction[];
}

export type AvatarKind = "skin" | "preset" | "color" | "upload";

export interface MyProfileSettings {
  bio: string;
  customAvatarData: string | null;
  avatarKind?: AvatarKind;
  avatarPresetId?: string | null;
  avatarColor?: string | null;
  bannerData: string | null;
  bannerPreset: string;
  presence: PlayerPresence;
  allowMessagesFrom: "everyone" | "friends";
}
