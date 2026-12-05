import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Copy,
  EyeOff,
  Gamepad2,
  Globe,
  Heart,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  MessageCircle,
  Package,
  Paperclip,
  Pencil,
  Pipette,
  Plus,
  RefreshCw,
  Send,
  Star,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import type { Account, Instance } from "@/shared/types";
import { getFixedAnchorRect, getFixedViewportSize } from "@/shared/zoom";
import { useLauncherStore, useT } from "@/app/store";
import { AccentColorPicker } from "@/shared/ui/AccentColorPicker";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import { ImageLightbox, type LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  BTN_ICON_SM,
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  POPOVER_SURFACE,
  SEGMENT_TRACK,
  SEGMENT_TRACK_SURFACE,
  segmentTabClass,
} from "@/shared/ui/ui";
import {
  MAX_MEDIA_UPLOAD_BYTES,
  resolveRiftMediaUrl,
  riftBackendApi,
} from "@/features/players/backendApi";
import {
  BANNER_PRESETS,
  buildColorAvatarUrl,
  DEMO_HEADS,
  isCustomBannerColor,
  processUploadedImage,
  resolveBannerColor,
  STANDARD_AVATARS,
} from "@/features/players/demoArt";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { ProfileWallPostCard } from "@/features/players/ProfileWallPostCard";
import { WallPostEditor } from "@/features/players/WallPostEditor";
import type { WallPostText } from "@/features/players/wallPostText";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";
import type {
  AvatarKind,
  MediaVideo,
  PackVisibility,
  PlayerPresence,
  PlayerProfile,
  SharedModpack,
  WallPostImage,
} from "@/features/players/types";

interface PlayerProfilePanelProps {
  playerId: string; // "me" or remote player id
  activeAccount: Account | null;
  localInstances: Instance[];
}

type ProfileTab = "wall" | "media" | "packs" | "friends_posts";

function extractServerFromPlayingLabel(label?: string | null): string | null {
  if (!label) return null;
  const parts = label.split("·").map((s) => s.trim());
  if (parts.length < 2) return null;
  const candidate = parts[parts.length - 1];
  if (
    /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(:\d{1,5})?$/i.test(
      candidate
    )
  ) {
    return candidate;
  }
  return null;
}

function formatFileSizeMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function PlayerProfilePanel({
  playerId,
  activeAccount,
  localInstances,
}: PlayerProfilePanelProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const myProfile = useSocialStore((s) => s.myProfile);
  const authToken = useSocialStore((s) => s.authToken);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const posts = useSocialStore((s) => s.posts);

  const openPlayerChat = useSocialStore((s) => s.openPlayerChat);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const openDiscover = useSocialStore((s) => s.openDiscover);
  const openPackDetail = useSocialStore((s) => s.openPackDetail);
  const updateMyProfile = useSocialStore((s) => s.updateMyProfile);
  const sendFriendRequest = useSocialStore((s) => s.sendFriendRequest);
  const cancelFriendRequest = useSocialStore((s) => s.cancelFriendRequest);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);
  const removeFriend = useSocialStore((s) => s.removeFriend);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const publishLocalInstance = useSocialStore((s) => s.publishLocalInstance);
  const togglePackLike = useSocialStore((s) => s.togglePackLike);
  const createWallPost = useSocialStore((s) => s.createWallPost);
  const editWallPost = useSocialStore((s) => s.editWallPost);
  const deleteWallPost = useSocialStore((s) => s.deleteWallPost);
  const togglePostLike = useSocialStore((s) => s.togglePostLike);
  const addPostComment = useSocialStore((s) => s.addPostComment);
  const deletePostComment = useSocialStore((s) => s.deletePostComment);
  const toggleCommentLike = useSocialStore((s) => s.toggleCommentLike);

  const isMe = playerId === "me";
  const remotePlayer: PlayerProfile | null = isMe
    ? null
    : players.find((p) => p.id === playerId) ?? null;

  const myUsername = activeAccount?.username ?? "player";
  const totalMyPlaytimeHours = useMemo(() => {
    const secs = localInstances.reduce((acc, i) => acc + i.playtimeSeconds, 0);
    return Math.max(0, Math.round(secs / 3600));
  }, [localInstances]);
  const myFriendsCount = useMemo(
    () => players.filter((p) => p.relation === "friend").length,
    [players]
  );

  const friends = useMemo(
    () => players.filter((p) => p.relation === "friend"),
    [players]
  );

  const railFriends = useMemo(() => {
    if (isMe) return friends;
    const mutualIds = remotePlayer?.mutualFriendIds;
    if (!mutualIds || mutualIds.length === 0) return [];
    const allowed = new Set(mutualIds);
    return players.filter(
      (p) => p.id !== playerId && p.id !== "me" && allowed.has(p.id)
    );
  }, [isMe, friends, remotePlayer?.mutualFriendIds, players, playerId]);

  const profilePacks = useMemo(
    () =>
      packs.filter((p) => {
        if (p.ownerId !== playerId) return false;
        if (p.visibility === "private") return false;
        if (isMe) return true;
        if (p.visibility === "selected") {
          return (
            remotePlayer?.relation === "friend" &&
            Boolean(p.allowedFriendIds?.includes("me"))
          );
        }
        if (p.visibility === "friends" && remotePlayer?.relation !== "friend") {
          return false;
        }
        return true;
      }),
    [packs, playerId, isMe, remotePlayer?.relation]
  );

  const wallPosts = useMemo(
    () =>
      posts
        .filter((p) => (p.wallOwnerId ?? p.authorId) === playerId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [posts, playerId]
  );

  const guestWallPosts = useMemo(
    () => wallPosts.filter((p) => p.authorId !== playerId),
    [wallPosts, playerId]
  );

  const profileMediaItems = useMemo(() => {
    const items: Array<
      | { kind: "image"; postId: string; url: string; title?: string; createdAt: string }
      | { kind: "video"; postId: string; video: MediaVideo; createdAt: string }
    > = [];
    for (const p of wallPosts) {
      for (const v of p.videos ?? []) {
        items.push({ kind: "video", postId: p.id, video: v, createdAt: p.createdAt });
      }
      for (const img of p.images) {
        items.push({
          kind: "image",
          postId: p.id,
          url: img.url,
          title: img.title,
          createdAt: p.createdAt,
        });
      }
    }
    return items;
  }, [wallPosts]);

  // Active social profile tab (Variant 2)
  const [activeTab, setActiveTab] = useState<ProfileTab>("wall");

  // Menus & Modals
  const [friendMenuOpen, setFriendMenuOpen] = useState(false);
  const [friendMenuPos, setFriendMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const friendBtnRef = useRef<HTMLButtonElement>(null);
  const friendMenuPortalRef = useRef<HTMLDivElement>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishVisibility, setPublishVisibility] =
    useState<PackVisibility>("friends");
  const [publishFriendIds, setPublishFriendIds] = useState<string[]>([]);
  const [shareTarget, setShareTarget] = useState<{
    packId?: string | null;
    postId?: string | null;
    title: string;
  } | null>(null);
  const [lightbox, setLightbox] = useState<{
    images: LightboxImageItem[];
    index: number;
  } | null>(null);
  const [videoModal, setVideoModal] = useState<MediaVideo | null>(null);
  const [friendsExpanded, setFriendsExpanded] = useState(false);
  const [composerDragOver, setComposerDragOver] = useState(false);

  // Wall composer state (own profile OR friend's wall)
  const [postDraft, setPostDraft] = useState<WallPostText>({ text: "" });
  const [postImages, setPostImages] = useState<WallPostImage[]>([]);
  const [postVideos, setPostVideos] = useState<MediaVideo[]>([]);
  const [videoUploadProgress, setVideoUploadProgress] = useState<number | null>(null);
  const [postPackId, setPostPackId] = useState<string | null>(null);
  const [postAttachmentPicker, setPostAttachmentPicker] = useState<"types" | "packs" | null>(null);
  const postAttachmentRef = useRef<HTMLDivElement>(null);
  const postAttachmentButtonRef = useRef<HTMLButtonElement>(null);
  const postImageInputRef = useRef<HTMLInputElement>(null);
  const postVideoInputRef = useRef<HTMLInputElement>(null);

  // Profile editor drafts
  const [draftBio, setDraftBio] = useState(myProfile.bio);
  const [draftAvatarKind, setDraftAvatarKind] = useState<AvatarKind>(
    myProfile.avatarKind ?? (myProfile.customAvatarData ? "upload" : "skin")
  );
  const [draftAvatarPresetId, setDraftAvatarPresetId] = useState<string | null>(
    myProfile.avatarPresetId ?? null
  );
  const [draftAvatarColor, setDraftAvatarColor] = useState(
    myProfile.avatarColor ?? "#cfe391"
  );
  const [draftUploadedAvatar, setDraftUploadedAvatar] = useState<string | null>(
    myProfile.avatarKind === "upload" ||
      (!myProfile.avatarKind && myProfile.customAvatarData)
      ? myProfile.customAvatarData
      : null
  );
  const [draftBanner, setDraftBanner] = useState<string | null>(
    myProfile.bannerData
  );
  const [draftBannerPreset, setDraftBannerPreset] = useState(
    myProfile.bannerPreset
  );
  const [draftPresence, setDraftPresence] = useState<PlayerPresence>(
    myProfile.presence
  );
  const avatarUploadRef = useRef<HTMLInputElement>(null);
  const bannerUploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setActiveTab("wall");
    setFriendMenuOpen(false);
    setPostAttachmentPicker(null);
    setFriendsExpanded(false);
    setPostDraft({ text: "" });
    setPostImages([]);
    setPostVideos([]);
    setPostPackId(null);
  }, [playerId]);

  useEffect(() => {
    if (!postAttachmentPicker) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!postAttachmentRef.current?.contains(event.target as Node)) {
        setPostAttachmentPicker(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setPostAttachmentPicker(null);
      postAttachmentButtonRef.current?.focus();
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [postAttachmentPicker]);

  useLayoutEffect(() => {
    if (!friendMenuOpen || !friendBtnRef.current) return;

    const updatePos = () => {
      const el = friendBtnRef.current;
      if (!el) return;
      const rect = getFixedAnchorRect(el);
      const vp = getFixedViewportSize();
      const menuWidth = 192;
      const menuHeight = 132;
      const margin = 10;

      const left = Math.min(
        vp.width - menuWidth - margin,
        Math.max(margin, rect.right - menuWidth)
      );
      const preferTop = rect.bottom + menuHeight + margin > vp.height;
      const top = preferTop
        ? Math.max(margin, rect.top - menuHeight - 6)
        : rect.bottom + 6;

      setFriendMenuPos({ top, left });
    };

    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [friendMenuOpen]);

  useEffect(() => {
    if (!friendMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !friendBtnRef.current?.contains(target) &&
        !friendMenuPortalRef.current?.contains(target)
      ) {
        setFriendMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setFriendMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [friendMenuOpen]);

  useEffect(() => {
    if (!editorOpen && !publishModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (editorOpen) setEditorOpen(false);
      if (publishModalOpen) setPublishModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorOpen, publishModalOpen]);

  const resolvedDraftAvatar = useMemo(() => {
    if (draftAvatarKind === "skin") return null;
    if (draftAvatarKind === "preset") {
      return (
        STANDARD_AVATARS.find((a) => a.id === draftAvatarPresetId)?.dataUrl ??
        null
      );
    }
    if (draftAvatarKind === "color") {
      return buildColorAvatarUrl(draftAvatarColor, myUsername);
    }
    return draftUploadedAvatar;
  }, [
    draftAvatarKind,
    draftAvatarPresetId,
    draftAvatarColor,
    draftUploadedAvatar,
    myUsername,
  ]);

  const openEditor = () => {
    const inferredKind: AvatarKind =
      myProfile.avatarKind ?? (myProfile.customAvatarData ? "upload" : "skin");
    setDraftBio(myProfile.bio);
    setDraftAvatarKind(inferredKind);
    setDraftAvatarPresetId(myProfile.avatarPresetId ?? null);
    setDraftAvatarColor(myProfile.avatarColor ?? "#cfe391");
    setDraftUploadedAvatar(
      inferredKind === "upload" ? myProfile.customAvatarData : null
    );
    setDraftBanner(myProfile.bannerData);
    setDraftBannerPreset(myProfile.bannerPreset);
    setDraftPresence(myProfile.presence);
    setEditorOpen(true);
  };

  const handleSaveProfile = () => {
    updateMyProfile({
      bio: draftBio.trim(),
      customAvatarData: resolvedDraftAvatar,
      avatarKind: draftAvatarKind,
      avatarPresetId: draftAvatarKind === "preset" ? draftAvatarPresetId : null,
      avatarColor: draftAvatarColor,
      bannerData: draftBanner,
      bannerPreset: draftBannerPreset,
      presence: draftPresence,
    });
    setEditorOpen(false);
    pushToast(t("playersEditorSavedToast"));
  };

  const handleAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const data = await processUploadedImage(file, {
        width: 256,
        height: 256,
        fit: "cover",
      });
      setDraftUploadedAvatar(data);
      setDraftAvatarKind("upload");
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleBannerFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const data = await processUploadedImage(file, {
        width: 960,
        height: 300,
        fit: "cover",
      });
      setDraftBanner(data);
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const attachImageBlob = async (file: File) => {
    try {
      const data = await processUploadedImage(file, {
        width: 1200,
        height: 800,
        fit: "contain",
      });
      setPostImages((prev) => [
        ...prev.slice(0, 3),
        { url: data, title: file.name || undefined },
      ]);
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handlePostImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await attachImageBlob(file);
  };

  const uploadVideoBlob = async (file: File) => {
    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      pushToast(
        lang === "ru"
          ? "Видео превышает лимит 100 МБ"
          : "Video exceeds 100 MB limit",
        "error"
      );
      return;
    }
    if (!authToken) {
      pushToast(
        lang === "ru"
          ? "Подключитесь к Rift для загрузки видео"
          : "Connect to Rift to upload video",
        "error"
      );
      return;
    }
    setVideoUploadProgress(1);
    try {
      const uploaded = await riftBackendApi.uploadMediaFile(
        authToken,
        file,
        (pct) => setVideoUploadProgress(pct)
      );
      setPostVideos((prev) => [
        ...prev.slice(0, 1),
        {
          url: uploaded.mediaUrl,
          fileName: file.name,
          mimeType: uploaded.contentType,
          sizeBytes: uploaded.sizeBytes,
        },
      ]);
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setVideoUploadProgress(null);
    }
  };

  const handlePostVideoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await uploadVideoBlob(file);
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void attachImageBlob(file);
          return;
        }
      }
    }
  };

  const handlePublishPost = () => {
    if (
      videoUploadProgress !== null ||
      (!postDraft.text.trim() &&
        postImages.length === 0 &&
        postVideos.length === 0 &&
        !postPackId)
    ) {
      return;
    }
    createWallPost({
      ...postDraft,
      images: postImages,
      videos: postVideos,
      attachedPackId: postPackId,
      wallOwnerId: isMe ? "me" : playerId,
    });
    setPostDraft({ text: "" });
    setPostImages([]);
    setPostVideos([]);
    setPostPackId(null);
    setPostAttachmentPicker(null);
  };

  const handlePublishLocalInstance = async (inst: Instance) => {
    if (publishVisibility === "selected" && publishFriendIds.length === 0) {
      pushToast(t("playersPackSelectFriendsEmpty"), "error");
      return;
    }
    let modNames: Array<{ name: string; version: string; slug?: string }> = [];
    try {
      const mods = await riftApi.listInstanceMods(inst.id);
      modNames = mods.map((m) => ({
        name: m.displayName,
        version: m.version ?? "1.0",
        slug: m.projectId ?? undefined,
      }));
    } catch {
      modNames = [];
    }
    publishLocalInstance(
      inst,
      modNames.length,
      modNames,
      publishVisibility,
      publishVisibility === "selected" ? publishFriendIds : undefined
    );
    pushToast(`${t("playersPackSharedToast")} ${inst.name}`);
    setPublishModalOpen(false);
  };

  if (!isMe && !remotePlayer) {
    return null;
  }

  const displayName = isMe ? myUsername : remotePlayer!.username;
  const displayBio = isMe ? myProfile.bio : remotePlayer!.bio;
  const displayPresence = isMe ? myProfile.presence : remotePlayer!.presence;
  const displayBannerData = isMe
    ? myProfile.bannerData
    : remotePlayer!.bannerData;
  const displayBannerColor = resolveBannerColor(
    isMe ? myProfile.bannerPreset : remotePlayer!.bannerPreset
  );

  const renderPackStatusChip = (pack: SharedModpack) => {
    if (isMe) {
      const VisIcon =
        pack.visibility === "public"
          ? Globe
          : pack.visibility === "selected"
            ? UserCheck
            : pack.visibility === "friends"
              ? Users
              : EyeOff;
      return (
        <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.07] text-[10.5px] text-white/65 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          <VisIcon className="w-2.5 h-2.5 shrink-0" />
          <span>
            {pack.visibility === "public"
              ? t("playersPackVisibilityPublic")
              : pack.visibility === "selected"
                ? `${t("playersPackVisibilitySelected")} · ${pack.allowedFriendIds?.length ?? 0}`
                : pack.visibility === "friends"
                  ? t("playersPackVisibilityFriends")
                  : t("playersPackVisibilityPrivate")}
          </span>
        </span>
      );
    }
    const isSynced = Boolean(pack.syncedLocalInstanceId && pack.syncEnabled);
    const hasUpdate =
      isSynced &&
      Boolean(pack.syncedRevision && pack.syncedRevision !== pack.revision);

    if (hasUpdate) {
      return (
        <span className="px-1.5 py-0.5 rounded-md bg-accent/18 border border-accent/35 text-[10.5px] font-medium text-accent-text inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          <RefreshCw className="w-2.5 h-2.5 shrink-0" />
          <span>v{pack.revision}</span>
        </span>
      );
    }
    if (isSynced) {
      return (
        <span className="px-1.5 py-0.5 rounded-md bg-emerald-400/12 border border-emerald-400/25 text-[10.5px] text-emerald-300 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          <Check className="w-2.5 h-2.5 shrink-0" />
          <span>{t("playersPackSynced")}</span>
        </span>
      );
    }
    if (pack.syncedLocalInstanceId) {
      return (
        <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] text-[10.5px] text-white/65 shrink-0 whitespace-nowrap">
          {t("playersPackCopyInstalled")}
        </span>
      );
    }
    return (
      <span className="px-1.5 py-0.5 rounded-md bg-white/[0.05] text-[10.5px] font-mono text-white/50 shrink-0 whitespace-nowrap">
        v{pack.revision}
      </span>
    );
  };

  const canPostOnWall = isMe || remotePlayer?.relation === "friend";
  const displayedFriendsCount = isMe
    ? myFriendsCount
    : remotePlayer!.friendsCount;
  const displayedPlaytime = isMe
    ? totalMyPlaytimeHours
    : Math.round(remotePlayer!.playtimeHours);

  const renderComposer = () => {
    if (!canPostOnWall) return null;
    const attachablePacks = postAttachmentPicker === "packs"
      ? packs.filter((pack) => pack.ownerId === "me" || pack.visibility !== "private")
      : [];
    const isDisabled =
      (!postDraft.text.trim() &&
        postImages.length === 0 &&
        postVideos.length === 0 &&
        !postPackId) ||
      videoUploadProgress !== null;

    return (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!composerDragOver) setComposerDragOver(true);
        }}
        onDragLeave={() => setComposerDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setComposerDragOver(false);
          const files = Array.from(e.dataTransfer?.files ?? []);
          for (const f of files) {
            if (f.type.startsWith("image/")) {
              void attachImageBlob(f);
            } else if (f.type.startsWith("video/")) {
              void uploadVideoBlob(f);
            }
          }
        }}
        className={`rounded-2xl bg-(--bg-recessed) border p-3 space-y-2.5 transition-colors ${
          composerDragOver ? "border-accent/60 bg-accent/[0.04]" : "border-white/[0.08]"
        }`}
      >
        <div className="flex items-start gap-2.5">
          <PlayerAvatar
            username={myUsername}
            account={activeAccount}
            skinHeadData={DEMO_HEADS.selfFallback}
            customAvatarData={myProfile.customAvatarData}
            size="sm"
          />
          <WallPostEditor
            value={postDraft}
            onChange={setPostDraft}
            onPaste={handleComposerPaste}
            onSubmit={handlePublishPost}
            placeholder={
              isMe
                ? t("playersWallPlaceholder")
                : `${t("playersWallGuestPlaceholder")} (${displayName})`
            }
            className="min-w-0 flex-1 min-h-11 bg-transparent text-[12.5px] text-(color:--text-primary) leading-relaxed pt-1"
          />
        </div>

        {/* Upload progress bar for videos up to 100 MB */}
        {videoUploadProgress !== null && (
          <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="inline-flex items-center gap-1.5 text-(color:--text-secondary)">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-text" />
                <span>{t("playersWallUploading")}…</span>
              </span>
              <span className="font-mono tabular-nums text-accent-text">
                {videoUploadProgress}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-all duration-150"
                style={{ width: `${videoUploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Staged image thumbnails */}
        {postImages.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {postImages.map((img, idx) => (
              <div
                key={`${img.url.slice(0, 24)}-${idx}`}
                className="relative w-24 h-16 rounded-xl overflow-hidden border border-white/[0.1]"
              >
                <img
                  src={img.url}
                  alt=""
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() =>
                    setPostImages((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="absolute top-1 right-1 w-5 h-5 rounded-md bg-black/70 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Staged video chips */}
        {postVideos.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {postVideos.map((vid, idx) => (
              <div
                key={`${vid.url}-${idx}`}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.05] border border-white/[0.1] max-w-full"
              >
                <Video className="w-4 h-4 text-accent-text shrink-0" />
                <div className="min-w-0 text-[11.5px]">
                  <div className="font-medium text-(color:--text-primary) truncate max-w-[200px]">
                    {vid.fileName || t("playersChatVideoLabel")}
                  </div>
                  <div className="text-[10.5px] font-mono text-(color:--text-muted)">
                    {formatFileSizeMb(vid.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPostVideos((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="w-5 h-5 rounded-md text-white/45 hover:text-white hover:bg-white/[0.1] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Staged modpack chip */}
        {postPackId &&
          (() => {
            const attached = packs.find((p) => p.id === postPackId);
            if (!attached) return null;
            return (
              <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                <InstanceAvatar
                  instance={{
                    name: attached.name,
                    loader: attached.loader,
                    iconAccent: attached.iconAccent,
                    iconData: attached.iconData,
                  }}
                  size="sm"
                />
                <div className="text-[12px]">
                  <span className="font-medium text-(color:--text-primary)">
                    {attached.name}
                  </span>
                  <span className="text-(color:--text-muted) ml-1.5 font-mono text-[11px]">
                    {attached.mcVersion}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPostPackId(null)}
                  className="text-white/40 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })()}

        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
          <div ref={postAttachmentRef} className="relative shrink-0">
            <input
              ref={postImageInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handlePostImageFile(e)}
              className="hidden"
            />
            <input
              ref={postVideoInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              onChange={(e) => void handlePostVideoFile(e)}
              className="hidden"
            />
            <button
              ref={postAttachmentButtonRef}
              type="button"
              onClick={() => setPostAttachmentPicker((picker) => picker ? null : "types")}
              title={t("playersChatAttachments")}
              aria-label={t("playersChatAttachments")}
              aria-expanded={postAttachmentPicker !== null}
              className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                postAttachmentPicker
                  ? "bg-(--bg-selected) border-white/[0.16] text-(color:--text-primary)"
                  : "bg-(--bg-recessed) border-white/[0.08] text-(color:--text-secondary) hover:text-(color:--text-primary) hover:border-white/[0.14]"
              }`}
            >
              <Paperclip className="w-4 h-4" />
            </button>

            {postAttachmentPicker === "types" && (
              <div className={`absolute bottom-full left-0 z-40 mb-2 w-48 ${POPOVER_SURFACE}`}>
                <button
                  type="button"
                  onClick={() => {
                    setPostAttachmentPicker("packs");
                    postAttachmentButtonRef.current?.focus();
                  }}
                  className={MENU_ITEM}
                >
                  <Layers className="w-3.5 h-3.5 text-accent-text" />
                  <span>{t("playersWallAttachPack")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPostAttachmentPicker(null);
                    postAttachmentButtonRef.current?.focus();
                    postImageInputRef.current?.click();
                  }}
                  className={MENU_ITEM}
                >
                  <ImagePlus className="w-3.5 h-3.5 text-(color:--text-muted)" />
                  <span>{t("playersWallAttachImage")}</span>
                </button>
                <button
                  type="button"
                  disabled={videoUploadProgress !== null}
                  onClick={() => {
                    setPostAttachmentPicker(null);
                    postAttachmentButtonRef.current?.focus();
                    postVideoInputRef.current?.click();
                  }}
                  className={`${MENU_ITEM} disabled:opacity-45 disabled:cursor-default`}
                >
                  <Video className="w-3.5 h-3.5 text-accent-text" />
                  <span>{t("playersWallAttachVideo")}</span>
                </button>
              </div>
            )}

            {postAttachmentPicker === "packs" && (
              <div className={`absolute bottom-full left-0 z-40 mb-2 w-60 max-h-[200px] overflow-y-auto rift-scroll-viewport ${POPOVER_SURFACE}`}>
                {attachablePacks.length === 0 && (
                  <p className="px-2.5 py-1.5 text-[12px] text-(color:--text-muted)">
                    {t("playersChatAttachmentsEmptyPacks")}
                  </p>
                )}
                {attachablePacks.map((pack) => (
                  <button
                    key={pack.id}
                    type="button"
                    onClick={() => {
                      setPostPackId(pack.id);
                      setPostAttachmentPicker(null);
                      postAttachmentButtonRef.current?.focus();
                    }}
                    className={`${MENU_ITEM} justify-between`}
                  >
                    <span className="truncate">{pack.name}</span>
                    <span className="shrink-0 text-[11px] font-mono text-(color:--text-muted)">
                      {pack.mcVersion} · {pack.loader}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={isDisabled}
            onClick={handlePublishPost}
            className="h-7.5 px-3.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 text-on-accent btn-bevel text-[12px] leading-none font-semibold inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            {t("playersWallPostBtn")}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Clean top back navigation strip outside the banner (never overlaps avatar) */}
      {!isMe && (
        <div className="pb-2.5 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              remotePlayer!.relation === "friend"
                ? openPlayerChat(remotePlayer!.id)
                : openDiscover()
            }
            className="h-7.5 pl-2 pr-2.5 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-[12px] leading-none font-medium text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>
              {remotePlayer!.relation === "friend"
                ? t("playersChatBackToMessages")
                : t("playersFindPlayer")}
            </span>
          </button>
        </div>
      )}

      <ScrollArea
        className="flex-1 min-h-0"
        viewportClassName="pr-1"
        contentClassName="gap-4 pb-5 mx-auto w-full max-w-[1080px]"
        fadeEdges
      >
        {/* Variant 2: Wide Cinematic Cover Banner */}
        <div className="rounded-2xl border border-(--border-subtle) overflow-hidden bg-white/[0.018]">
          <div
            className="relative h-[152px] w-full overflow-hidden bg-(--bg-recessed)"
            style={
              displayBannerData
                ? undefined
                : {
                    background: `linear-gradient(135deg, ${displayBannerColor} 0%, rgba(28,28,28,0.92) 100%)`,
                  }
            }
          >
            {displayBannerData && (
              <img
                src={displayBannerData}
                alt=""
                className="w-full h-full object-cover select-none"
              />
            )}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  "linear-gradient(to bottom, rgba(20,20,20,0.14) 0%, rgba(33,33,33,0.96) 100%)",
              }}
            />
          </div>

          {/* Overlapping Identity Hero */}
          <div className="px-5 pb-4 -mt-11 relative space-y-3.5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex items-end gap-3.5 min-w-0">
                {isMe ? (
                  <button
                    type="button"
                    onClick={openEditor}
                    title={t("playersEditProfile")}
                    className="group inline-flex shrink-0 rounded-2xl cursor-pointer focus-visible:outline-offset-4"
                  >
                    <PlayerAvatar
                      username={displayName}
                      account={activeAccount}
                      skinHeadData={DEMO_HEADS.selfFallback}
                      customAvatarData={myProfile.customAvatarData}
                      size="xl"
                      presence={displayPresence}
                      showPresenceDot
                      ringClass="ring-(color:--bg-panel)"
                      className="ring-4 ring-(color:--bg-panel)"
                      overlay={
                        <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                          <Camera className="w-5 h-5" />
                        </span>
                      }
                    />
                  </button>
                ) : (
                  <PlayerAvatar
                    username={displayName}
                    account={null}
                    skinHeadData={remotePlayer!.skinHeadData}
                    customAvatarData={remotePlayer!.customAvatarData}
                    size="xl"
                    presence={displayPresence}
                    showPresenceDot
                    ringClass="ring-(color:--bg-panel)"
                    className="ring-4 ring-(color:--bg-panel)"
                  />
                )}

                <div className="min-w-0 pb-0.5">
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(displayName);
                        pushToast(t("copied"));
                      }}
                      title={t("playersCopyTag")}
                      className="text-[20px] font-bold text-(color:--text-primary) hover:text-accent-text transition-colors leading-tight truncate cursor-pointer text-left"
                    >
                      {displayName}
                    </button>
                    <span className="sr-only">
                      {displayPresence === "in_game"
                        ? t("playersStatusInGame")
                        : displayPresence === "online"
                          ? t("playersStatusOnline")
                          : displayPresence === "dnd"
                            ? t("playersStatusDnd")
                            : isMe
                              ? t("playersStatusOffline")
                              : `${t("playersLastSeen")} ${formatShortRelativeTime(remotePlayer!.lastSeenAt, lang)}`}
                    </span>
                  </div>

                  {/* Bio / Status Quote directly under name */}
                  {displayBio && (
                    <p className="mt-1 text-[12.5px] text-(color:--text-secondary) leading-snug max-w-[540px]">
                      {displayBio}
                    </p>
                  )}

                  {/* In-game live pill + clickable server IP */}
                  {!isMe &&
                    remotePlayer!.presence === "in_game" &&
                    remotePlayer!.playingLabel && (() => {
                      const serverIp = extractServerFromPlayingLabel(remotePlayer!.playingLabel);
                      return (
                        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              if (remotePlayer!.playingPackId) {
                                openPackDetail(remotePlayer!.playingPackId);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 max-w-full min-w-0 px-2.5 py-0.5 rounded-full bg-accent/12 border border-accent/25 text-[11.5px] text-accent-text hover:bg-accent/20 transition-colors cursor-pointer"
                          >
                            <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {t("playersStatusInGame")}: {remotePlayer!.playingLabel}
                            </span>
                          </button>
                          {serverIp && (
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(serverIp);
                                pushToast(`${t("copied")}: ${serverIp}`);
                              }}
                              title={t("copy")}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-mono text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                            >
                              <Copy className="w-2.5 h-2.5 opacity-70" />
                              <span>{serverIp}</span>
                            </button>
                          )}
                        </div>
                      );
                    })()}
                </div>
              </div>

              {/* Action buttons */}
              <div className="flex items-center gap-1.5 shrink-0 pb-0.5 flex-wrap">
                {isMe ? (
                  <button
                    type="button"
                    onClick={openEditor}
                    title={t("playersEditProfile")}
                    aria-label={t("playersEditProfile")}
                    className={BTN_ICON_SM}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <>
                    {remotePlayer!.relation === "friend" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openPlayerChat(remotePlayer!.id)}
                          className="h-8.5 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>{t("playersMessage")}</span>
                        </button>
                        <button
                          ref={friendBtnRef}
                          type="button"
                          onClick={() => setFriendMenuOpen((v) => !v)}
                          aria-expanded={friendMenuOpen}
                          className={`h-8.5 px-2.5 rounded-xl border text-[12px] flex items-center gap-1 transition-colors cursor-pointer ${
                            friendMenuOpen
                              ? "bg-white/[0.11] border-white/[0.16] text-(color:--text-primary)"
                              : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.08] text-(color:--text-secondary) hover:text-(color:--text-primary)"
                          }`}
                        >
                          <UserCheck className="w-3.5 h-3.5 text-accent-text" />
                          <ChevronDown
                            className={`w-3 h-3 opacity-60 transition-transform duration-150 ${
                              friendMenuOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>

                        {friendMenuOpen &&
                          friendMenuPos &&
                          createPortal(
                            <div
                              ref={friendMenuPortalRef}
                              role="menu"
                              style={{
                                top: friendMenuPos.top,
                                left: friendMenuPos.left,
                              }}
                              className={`fixed z-50 w-[192px] ${POPOVER_SURFACE}`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  toggleFavoritePlayer(remotePlayer!.id);
                                  setFriendMenuOpen(false);
                                }}
                                className={MENU_ITEM}
                              >
                                <Star
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    remotePlayer!.isFavorite
                                      ? "text-amber-400 fill-amber-400"
                                      : "text-(color:--text-muted)"
                                  }`}
                                />
                                <span className="truncate">
                                  {remotePlayer!.isFavorite
                                    ? t("removeFav")
                                    : t("addFav")}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  toggleMutePlayer(remotePlayer!.id);
                                  setFriendMenuOpen(false);
                                }}
                                className={MENU_ITEM}
                              >
                                {remotePlayer!.isMuted ? (
                                  <Bell className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                                ) : (
                                  <BellOff className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                                )}
                                <span className="truncate">
                                  {remotePlayer!.isMuted
                                    ? t("playersUnmute")
                                    : t("playersMute")}
                                </span>
                              </button>
                              <div className={MENU_DIVIDER} />
                              <ConfirmMorphMenuItem
                                onConfirm={() => {
                                  setFriendMenuOpen(false);
                                  removeFriend(remotePlayer!.id);
                                  pushToast(
                                    `${t("playersFriendRemovedToast")} ${remotePlayer!.username}`
                                  );
                                }}
                                label={t("playersRemoveFriend")}
                                confirmLabel={lang === "ru" ? "Точно удалить?" : "Confirm remove?"}
                                icon={<UserMinus className="w-3.5 h-3.5 shrink-0" />}
                                className={MENU_ITEM_DANGER}
                              />
                            </div>,
                            document.body
                          )}
                      </>
                    ) : remotePlayer!.relation === "incoming" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            acceptFriendRequest(remotePlayer!.id);
                            pushToast(
                              `${t("playersFriendAddedToast")} ${remotePlayer!.username}`
                            );
                          }}
                          className="h-8.5 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{t("playersAcceptRequest")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => declineFriendRequest(remotePlayer!.id)}
                          className="h-8.5 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[12px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                        >
                          {t("playersDeclineRequest")}
                        </button>
                      </>
                    ) : remotePlayer!.relation === "outgoing" ? (
                      <button
                        type="button"
                        onClick={() => cancelFriendRequest(remotePlayer!.id)}
                        className="h-8.5 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[12px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5 opacity-70" />
                        <span>{t("playersCancelRequest")}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          sendFriendRequest(remotePlayer!.id);
                          pushToast(
                            `${t("playersRequestSentToast")} ${remotePlayer!.username}`
                          );
                        }}
                        className="h-8.5 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{t("playersAddFriend")}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Variant 2 Social Navigation Tabs */}
            <div className="pt-1 flex items-center gap-3.5 @[520px]:gap-5 border-b border-white/[0.08] overflow-x-auto rift-scroll-viewport">
              {(
                [
                  ["wall", t("playersWallTabAll"), wallPosts.length],
                  ["media", t("playersWallTabMedia"), profileMediaItems.length],
                  ["packs", t("playersWallTabPacks"), profilePacks.length],
                  [
                    "friends_posts",
                    t("playersWallTabFriends"),
                    guestWallPosts.length,
                  ],
                ] as const
              ).map(([tabId, label, count]) => {
                const active = activeTab === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => {
                      setPostAttachmentPicker(null);
                      setActiveTab(tabId);
                    }}
                    className={`pb-2.5 border-b-2 text-[12.5px] transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      active
                        ? "border-accent text-(color:--text-primary) font-semibold"
                        : "border-transparent text-(color:--text-muted) hover:text-(color:--text-primary)"
                    }`}
                  >
                    <span>{label}</span>
                    <span className="text-[11px] font-mono tabular-nums opacity-60">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Variant 2 Tab Content — adaptive 2-column layout */}
        {activeTab === "wall" && (
          <div className="grid grid-cols-1 @[480px]:grid-cols-[176px_minmax(0,1fr)] @[540px]:grid-cols-[210px_minmax(0,1fr)] @[660px]:grid-cols-[232px_minmax(0,1fr)] gap-3 @[600px]:gap-4 items-start">
            {/* Left Mini-Rail: Profile Info + Friends / Mutual Friends */}
            <aside className="space-y-3 min-w-0">
              {/* 1. Compact Profile Info Card */}
              <div className="rounded-2xl bg-(--bg-recessed) border border-white/[0.07] p-3.5 space-y-2 text-[11.5px] text-(color:--text-muted)">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-white/35" />
                    <span>{t("playersStatHours")}</span>
                  </span>
                  <span className="font-mono tabular-nums text-(color:--text-primary)">
                    {displayedPlaytime}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-white/35" />
                    <span>{t("playersStatPacks")}</span>
                  </span>
                  <span className="font-mono tabular-nums text-(color:--text-primary)">
                    {profilePacks.length}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-white/35" />
                    <span>{t("playersStatFriends")}</span>
                  </span>
                  <span className="font-mono tabular-nums text-(color:--text-primary)">
                    {displayedFriendsCount}
                  </span>
                </div>
              </div>

              {/* 2. Friends / Mutual Friends Block */}
              <div className="rounded-2xl bg-(--bg-recessed) border border-white/[0.07] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-(color:--text-primary)">
                    {isMe
                      ? t("playersStatFriends")
                      : lang === "ru"
                        ? "Общие друзья"
                        : "Mutual friends"}
                  </span>
                  <span className="font-mono text-[11px] text-(color:--text-muted) tabular-nums">
                    {railFriends.length}
                  </span>
                </div>

                {railFriends.length === 0 ? (
                  <p className="text-[11.5px] text-(color:--text-muted)">
                    {isMe
                      ? t("playersNoFriendsTitle")
                      : lang === "ru"
                        ? "Общих друзей пока нет"
                        : "No mutual friends yet"}
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      {(friendsExpanded ? railFriends : railFriends.slice(0, 6)).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => openPlayerProfile(f.id)}
                          className="group flex flex-col items-center gap-1 min-w-0 cursor-pointer"
                        >
                          <PlayerAvatar
                            username={f.username}
                            skinHeadData={f.skinHeadData}
                            customAvatarData={f.customAvatarData}
                            size="md"
                            presence={f.presence}
                            showPresenceDot
                            ringClass="ring-(color:--bg-recessed)"
                            className="group-hover:border-white/30 transition-colors"
                          />
                          <span className="text-[10.5px] text-(color:--text-secondary) group-hover:text-(color:--text-primary) truncate max-w-full leading-tight">
                            {f.username}
                          </span>
                        </button>
                      ))}
                    </div>
                    {railFriends.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setFriendsExpanded((v) => !v)}
                        className="w-full h-7 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-[11px] font-medium text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                      >
                        {friendsExpanded
                          ? lang === "ru"
                            ? "Свернуть"
                            : "Show less"
                          : lang === "ru"
                            ? `Показать всех (${railFriends.length})`
                            : `Show all (${railFriends.length})`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </aside>

            {/* Main Feed Column */}
            <div className="space-y-3 min-w-0">
              {renderComposer()}

              {wallPosts.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.02] border border-white/[0.06] py-10 text-center text-[12.5px] text-(color:--text-muted)">
                  {t("playersWallEmpty")}
                </div>
              ) : (
                <div className="space-y-3">
                  {wallPosts.map((post) => {
                    const attachedPack = post.attachedPackId
                      ? packs.find((p) => p.id === post.attachedPackId) ?? null
                      : null;
                    return (
                      <ProfileWallPostCard
                        key={post.id}
                        post={post}
                        isOwnWall={isMe}
                        myUsername={myUsername}
                        activeAccount={activeAccount}
                        myProfile={myProfile}
                        players={players}
                        attachedPack={attachedPack}
                        renderPackStatusChip={renderPackStatusChip}
                        onOpenProfile={openPlayerProfile}
                        onOpenPack={openPackDetail}
                        onEditPost={editWallPost}
                        onDeletePost={deleteWallPost}
                        onTogglePostLike={togglePostLike}
                        onAddComment={addPostComment}
                        onDeleteComment={deletePostComment}
                        onToggleCommentLike={toggleCommentLike}
                        onSharePost={(p) =>
                          setShareTarget({
                            postId: p.id,
                            title: p.text.slice(0, 64) || t("playersWallSharedPost"),
                          })
                        }
                        onOpenLightbox={(images, index) =>
                          setLightbox({ images, index })
                        }
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Media & Video Gallery */}
        {activeTab === "media" && (
          <section className="space-y-3">
            {profileMediaItems.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.02] border border-white/[0.06] py-12 text-center text-[12.5px] text-(color:--text-muted)">
                {t("playersWallMediaEmpty")}
              </div>
            ) : (
              <div className="grid grid-cols-2 @[660px]:grid-cols-3 @[960px]:grid-cols-4 gap-2.5">
                {profileMediaItems.map((item, idx) =>
                  item.kind === "video" ? (
                    <div
                      key={`media-vid-${item.postId}-${idx}`}
                      className="group relative rounded-xl overflow-hidden border border-white/[0.09] bg-black flex flex-col"
                    >
                      <video
                        src={resolveRiftMediaUrl(item.video.url)}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full aspect-[16/10] object-cover bg-black"
                      />
                      <div className="px-2.5 py-1.5 bg-(--bg-recessed) border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px] text-(color:--text-muted)">
                        <span className="inline-flex items-center gap-1 min-w-0 truncate">
                          <Video className="w-3 h-3 text-accent-text shrink-0" />
                          <span className="truncate">
                            {item.video.fileName || t("playersChatVideoLabel")}
                          </span>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.video.sizeBytes > 0 && (
                            <span className="font-mono text-white/45">
                              {formatFileSizeMb(item.video.sizeBytes)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setVideoModal(item.video)}
                            title={t("open")}
                            className="w-5 h-5 rounded-md hover:bg-white/[0.1] text-white/55 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Maximize2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      key={`media-img-${item.postId}-${idx}`}
                      type="button"
                      onClick={() => {
                        const allImages = profileMediaItems
                          .filter(
                            (m): m is Extract<typeof m, { kind: "image" }> =>
                              m.kind === "image"
                          )
                          .map((m) => ({
                            url: resolveRiftMediaUrl(m.url),
                            title: m.title,
                          }));
                        const imgIdx = allImages.findIndex(
                          (m) => m.url === resolveRiftMediaUrl(item.url)
                        );
                        setLightbox({
                          images: allImages,
                          index: Math.max(0, imgIdx),
                        });
                      }}
                      className="group relative aspect-[16/10] rounded-xl overflow-hidden border border-white/[0.09] bg-(--bg-recessed) cursor-pointer"
                    >
                      <img
                        src={resolveRiftMediaUrl(item.url)}
                        alt={item.title ?? ""}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                    </button>
                  )
                )}
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Modpacks Showcase */}
        {activeTab === "packs" && (
          <section className="space-y-3">
            {isMe && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setPublishModalOpen(true)}
                  className="h-8 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.09] text-[12px] font-medium text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-accent-text" />
                  <span>{t("playersOpenPackBtn")}</span>
                </button>
              </div>
            )}

            {profilePacks.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.02] border border-white/[0.055] px-4 py-6 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white/[0.04] flex items-center justify-center text-white/35 shrink-0">
                    <Package className="w-4 h-4" />
                  </div>
                  <span className="text-[12.5px] text-(color:--text-muted)">
                    {isMe ? t("playersNoPacksSelf") : t("playersNoPacksOther")}
                  </span>
                </div>
                {isMe && (
                  <button
                    type="button"
                    onClick={() => setPublishModalOpen(true)}
                    className="h-8 px-3 rounded-xl bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[12px] font-medium shrink-0 cursor-pointer"
                  >
                    {t("playersOpenPackBtn")}
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 @[560px]:grid-cols-2 @[920px]:grid-cols-3 gap-2.5">
                {profilePacks.map((pack) => (
                  <div
                    key={pack.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openPackDetail(pack.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openPackDetail(pack.id);
                      }
                    }}
                    className="group rounded-2xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] hover:border-white/[0.12] p-3 flex flex-col gap-2.5 text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-start gap-2.5">
                      <InstanceAvatar
                        instance={{
                          name: pack.name,
                          loader: pack.loader,
                          iconAccent: pack.iconAccent,
                          iconData: pack.iconData,
                        }}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13.5px] font-semibold text-(color:--text-primary) truncate">
                            {pack.name}
                          </span>
                          {renderPackStatusChip(pack)}
                        </div>
                        <div className="text-[11px] font-mono text-(color:--text-muted) mt-0.5 tabular-nums">
                          {pack.mcVersion} · {pack.loader} · {pack.modCount}{" "}
                          {t("mods")}
                        </div>
                      </div>
                    </div>

                    <p className="text-[12px] text-(color:--text-secondary) line-clamp-2 leading-relaxed">
                      {pack.description}
                    </p>

                    <div className="mt-auto pt-2 border-t border-white/[0.05] flex items-center justify-between gap-2">
                      <span className="text-[11px] text-(color:--text-muted)">
                        {formatShortRelativeTime(pack.updatedAt, lang)}
                      </span>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePackLike(pack.id);
                          }}
                          className={`h-6.5 px-2 rounded-lg text-[11px] flex items-center gap-1 transition-colors cursor-pointer ${
                            pack.likedByMe
                              ? "bg-rose-500/15 text-rose-300"
                              : "text-white/45 hover:bg-white/[0.07] hover:text-white/85"
                          }`}
                        >
                          <Heart
                            className={`w-3 h-3 ${pack.likedByMe ? "fill-current" : ""}`}
                          />
                          <span className="tabular-nums">{pack.likes}</span>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShareTarget({
                              packId: pack.id,
                              title: `${pack.name} · ${pack.mcVersion} ${pack.loader}`,
                            });
                          }}
                          title={t("playersPackShareInChat")}
                          className="w-6.5 h-6.5 rounded-lg text-white/45 hover:bg-white/[0.07] hover:text-white/85 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 4: Guestbook (Posts written by friends on this wall) */}
        {activeTab === "friends_posts" && (
          <section className="space-y-3">
            {!isMe && renderComposer()}
            {guestWallPosts.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.02] border border-white/[0.06] py-10 text-center text-[12.5px] text-(color:--text-muted)">
                {t("playersWallGuestEmpty")}
              </div>
            ) : (
              <div className="space-y-3">
                {guestWallPosts.map((post) => {
                  const attachedPack = post.attachedPackId
                    ? packs.find((p) => p.id === post.attachedPackId) ?? null
                    : null;
                  return (
                    <ProfileWallPostCard
                      key={post.id}
                      post={post}
                      isOwnWall={isMe}
                      myUsername={myUsername}
                      activeAccount={activeAccount}
                      myProfile={myProfile}
                      players={players}
                      attachedPack={attachedPack}
                      renderPackStatusChip={renderPackStatusChip}
                      onOpenProfile={openPlayerProfile}
                      onOpenPack={openPackDetail}
                      onEditPost={editWallPost}
                      onDeletePost={deleteWallPost}
                      onTogglePostLike={togglePostLike}
                      onAddComment={addPostComment}
                      onDeleteComment={deletePostComment}
                      onToggleCommentLike={toggleCommentLike}
                      onSharePost={(p) =>
                        setShareTarget({
                          postId: p.id,
                          title: p.text.slice(0, 64) || t("playersWallSharedPost"),
                        })
                      }
                      onOpenLightbox={(images, index) =>
                        setLightbox({ images, index })
                      }
                    />
                  );
                })}
              </div>
            )}
          </section>
        )}
      </ScrollArea>

      {/* Profile Editor Modal (own profile) */}
      {editorOpen &&
        createPortal(
          <div
            onClick={() => setEditorOpen(false)}
            className={MODAL_BACKDROP}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`${MODAL_CARD} w-full max-w-[500px] p-4 space-y-3 popover-enter max-h-[calc(100vh-32px)] overflow-y-auto rift-scroll-viewport`}
            >
              {/* Hidden file inputs */}
              <input
                ref={avatarUploadRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleAvatarFile(e)}
                className="hidden"
              />
              <input
                ref={bannerUploadRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleBannerFile(e)}
                className="hidden"
              />

              {/* Compact modal header */}
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold text-(color:--text-primary)">
                  {t("playersEditorTitle")}
                </h2>
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  aria-label={t("cancel")}
                  className="w-6.5 h-6.5 rounded-lg flex items-center justify-center text-white/45 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Unified Live Profile Card Preview (Banner + Avatar + Status) */}
              <div className="rounded-xl bg-(--bg-recessed) border border-white/[0.08] overflow-hidden">
                <div
                  className="relative h-[74px] w-full overflow-hidden"
                  style={
                    draftBanner
                      ? undefined
                      : { backgroundColor: resolveBannerColor(draftBannerPreset) }
                  }
                >
                  {draftBanner && (
                    <img
                      src={draftBanner}
                      alt=""
                      className="w-full h-full object-cover select-none"
                    />
                  )}
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        "linear-gradient(to bottom, transparent 30%, rgba(28,28,28,0.94) 100%)",
                    }}
                  />
                  <div className="absolute top-2 right-2 flex items-center gap-1">
                    {draftBanner && (
                      <button
                        type="button"
                        onClick={() => setDraftBanner(null)}
                        title={t("removeImage")}
                        className="w-6 h-6 rounded-md bg-black/50 hover:bg-black/75 backdrop-blur-sm border border-white/[0.14] text-white/75 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => bannerUploadRef.current?.click()}
                      className="h-6 px-2 rounded-md bg-black/45 hover:bg-black/70 backdrop-blur-sm border border-white/[0.14] text-[10.5px] text-white/85 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Upload className="w-2.5 h-2.5" />
                      <span>{t("playersEditorUploadBanner")}</span>
                    </button>
                  </div>
                </div>

                <div className="px-3 pb-2.5 -mt-6 relative flex items-end justify-between gap-2.5">
                  <div className="flex items-end gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => avatarUploadRef.current?.click()}
                      title={t("playersEditorUploadAvatar")}
                      className="group inline-flex shrink-0 rounded-[14px] cursor-pointer focus-visible:outline-offset-4"
                    >
                      <PlayerAvatar
                        username={myUsername}
                        account={activeAccount}
                        skinHeadData={DEMO_HEADS.selfFallback}
                        customAvatarData={resolvedDraftAvatar}
                        size="preview"
                        presence={draftPresence}
                        showPresenceDot
                        ringClass="ring-(color:--bg-recessed)"
                        className="ring-[3px] ring-(color:--bg-recessed)"
                        overlay={
                          <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                            <Camera className="w-4 h-4" />
                          </span>
                        }
                      />
                    </button>

                    <div className="min-w-0 pb-0.5">
                      <div className="text-[13.5px] font-semibold text-(color:--text-primary) truncate leading-tight">
                        {myUsername}
                      </div>
                      <div className="text-[10.5px] truncate mt-0.5 leading-tight">
                        {draftPresence === "online" ? (
                          <span className="text-emerald-300/90">
                            {t("playersStatusOnline")}
                          </span>
                        ) : draftPresence === "dnd" ? (
                          <span className="text-amber-300/90">
                            {t("playersStatusDnd")}
                          </span>
                        ) : (
                          <span className="text-(color:--text-muted)">
                            {t("playersStatusOffline")}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Inline compact Status switcher */}
                  <div className={`${SEGMENT_TRACK} shrink-0`}>
                    {(["online", "dnd", "offline"] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setDraftPresence(st)}
                        className={segmentTabClass(draftPresence === st, "sm")}
                      >
                        {st === "online"
                          ? t("playersStatusOnline")
                          : st === "dnd"
                            ? t("playersStatusDnd")
                            : t("playersStatusOffline")}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Avatar picker strip: Skin 2D head + 6 standard presets + Color monogram + Upload */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/40">
                    {t("playersEditorAvatar")}
                  </span>
                  <span className="text-[10.5px] text-white/35 truncate">
                    {draftAvatarKind === "skin"
                      ? t("playersEditorUseSkinHead")
                      : draftAvatarKind === "color"
                        ? `${t("playersEditorAvatarColor")} · ${draftAvatarColor.toUpperCase()}`
                        : draftAvatarKind === "upload"
                          ? t("playersEditorUploadAvatar")
                          : (() => {
                              const found = STANDARD_AVATARS.find(
                                (a) => a.id === draftAvatarPresetId
                              );
                              return found
                                ? lang === "ru"
                                  ? found.labelRu
                                  : found.labelEn
                                : t("playersEditorAvatarPresets");
                            })()}
                  </span>
                </div>

                <div className="grid grid-cols-9 gap-1.5">
                  {/* 1. Default 2D Minecraft Skin Head */}
                  <button
                    type="button"
                    onClick={() => setDraftAvatarKind("skin")}
                    title={t("playersEditorUseSkinHead")}
                    className={`aspect-square rounded-[10px] overflow-hidden border transition-all cursor-pointer flex items-center justify-center bg-(--bg-recessed) ${
                      draftAvatarKind === "skin"
                        ? "border-accent ring-1 ring-accent"
                        : "border-white/[0.1] opacity-75 hover:opacity-100 hover:border-white/25"
                    }`}
                  >
                    <PlayerAvatar
                      username={myUsername}
                      account={activeAccount}
                      skinHeadData={DEMO_HEADS.selfFallback}
                      customAvatarData={null}
                      size="md"
                      wrapperClassName="w-full h-full"
                      className="!w-full !h-full !rounded-none !border-0"
                    />
                  </button>

                  {/* 2..7. Standard built-in pixel avatars */}
                  {STANDARD_AVATARS.map((preset) => {
                    const active =
                      draftAvatarKind === "preset" &&
                      draftAvatarPresetId === preset.id;
                    const label = lang === "ru" ? preset.labelRu : preset.labelEn;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        onClick={() => {
                          setDraftAvatarPresetId(preset.id);
                          setDraftAvatarKind("preset");
                        }}
                        className={`aspect-square rounded-[10px] overflow-hidden border transition-all cursor-pointer bg-(--bg-recessed) ${
                          active
                            ? "border-accent ring-1 ring-accent"
                            : "border-white/[0.1] opacity-75 hover:opacity-100 hover:border-white/25"
                        }`}
                      >
                        <img
                          src={preset.dataUrl}
                          alt={label}
                          style={{ imageRendering: "pixelated" }}
                          className="w-full h-full object-cover select-none"
                        />
                      </button>
                    );
                  })}

                  {/* 8. Color monogram avatar (opens HSV/HEX picker popover) */}
                  <AccentColorPicker
                    value={draftAvatarColor}
                    onChange={(hex) => {
                      setDraftAvatarColor(hex);
                      setDraftAvatarKind("color");
                    }}
                    placement="bottom-end"
                    customColorLabel={t("playersEditorAvatarColor")}
                    selectColorLabel={t("playersEditorAvatarColor")}
                    renderCustomTrigger={({ triggerRef, open, toggle }) => (
                      <button
                        ref={triggerRef}
                        type="button"
                        title={t("playersEditorAvatarColor")}
                        aria-label={t("playersEditorAvatarColor")}
                        aria-expanded={open}
                        onClick={() => {
                          setDraftAvatarKind("color");
                          toggle();
                        }}
                        className={`relative w-full aspect-square rounded-[10px] overflow-hidden border transition-all cursor-pointer ${
                          draftAvatarKind === "color"
                            ? "border-accent ring-1 ring-accent"
                            : "border-white/[0.12] opacity-80 hover:opacity-100 hover:border-white/30"
                        }`}
                      >
                        <img
                          src={buildColorAvatarUrl(draftAvatarColor, myUsername)}
                          alt=""
                          className="w-full h-full object-cover select-none"
                        />
                        <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-[4px] bg-black/65 text-white flex items-center justify-center">
                          <Pipette className="w-2 h-2" />
                        </span>
                      </button>
                    )}
                  />

                  {/* 9. Upload custom photo tile */}
                  <button
                    type="button"
                    title={t("playersEditorUploadAvatar")}
                    aria-label={t("playersEditorUploadAvatar")}
                    onClick={() => {
                      if (draftUploadedAvatar && draftAvatarKind !== "upload") {
                        setDraftAvatarKind("upload");
                      } else {
                        avatarUploadRef.current?.click();
                      }
                    }}
                    className={`relative aspect-square rounded-[10px] overflow-hidden border transition-all cursor-pointer flex items-center justify-center ${
                      draftAvatarKind === "upload" && draftUploadedAvatar
                        ? "border-accent ring-1 ring-accent bg-(--bg-recessed)"
                        : draftUploadedAvatar
                          ? "border-white/[0.12] opacity-80 hover:opacity-100 bg-(--bg-recessed)"
                          : "border-dashed border-white/[0.18] hover:border-white/38 bg-white/[0.03] hover:bg-white/[0.08] text-white/55 hover:text-white"
                    }`}
                  >
                    {draftUploadedAvatar ? (
                      <>
                        <img
                          src={draftUploadedAvatar}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-0 bg-black/45 opacity-0 hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                          <Upload className="w-3.5 h-3.5" />
                        </span>
                      </>
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Banner color strip + custom color picker tile */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/40">
                    {t("playersEditorBanner")}
                  </span>
                  <span className="text-[10.5px] text-white/35 font-mono">
                    {draftBanner
                      ? t("playersEditorUploadBanner")
                      : isCustomBannerColor(draftBannerPreset)
                        ? `${t("playersEditorBannerColor")} · ${resolveBannerColor(draftBannerPreset).toUpperCase()}`
                        : (() => {
                            const p = BANNER_PRESETS.find(
                              (b) => b.id === draftBannerPreset
                            );
                            return p
                              ? lang === "ru"
                                ? p.labelRu
                                : p.labelEn
                              : resolveBannerColor(draftBannerPreset).toUpperCase();
                          })()}
                  </span>
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {BANNER_PRESETS.map((preset) => {
                    const active =
                      !draftBanner &&
                      (draftBannerPreset === preset.id ||
                        draftBannerPreset.toLowerCase() ===
                          preset.color.toLowerCase());
                    const label = lang === "ru" ? preset.labelRu : preset.labelEn;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        onClick={() => {
                          setDraftBanner(null);
                          setDraftBannerPreset(preset.id);
                        }}
                        style={{ backgroundColor: preset.color }}
                        className={`h-8 rounded-lg border transition-all cursor-pointer ${
                          active
                            ? "border-accent ring-1 ring-accent"
                            : "border-white/[0.12] opacity-80 hover:opacity-100 hover:border-white/30"
                        }`}
                      />
                    );
                  })}

                  <AccentColorPicker
                    value={resolveBannerColor(draftBannerPreset)}
                    onChange={(hex) => {
                      setDraftBanner(null);
                      setDraftBannerPreset(hex);
                    }}
                    placement="top-end"
                    customColorLabel={t("playersEditorBannerColor")}
                    selectColorLabel={t("playersEditorBannerColor")}
                    renderCustomTrigger={({ triggerRef, open, toggle }) => {
                      const customActive =
                        !draftBanner && isCustomBannerColor(draftBannerPreset);
                      return (
                        <button
                          ref={triggerRef}
                          type="button"
                          title={t("playersEditorBannerColor")}
                          aria-label={t("playersEditorBannerColor")}
                          aria-expanded={open}
                          onClick={toggle}
                          style={
                            customActive
                              ? {
                                  backgroundColor:
                                    resolveBannerColor(draftBannerPreset),
                                }
                              : undefined
                          }
                          className={`relative w-full h-8 rounded-lg overflow-hidden border transition-all cursor-pointer flex items-center justify-center ${
                            customActive
                              ? "border-accent ring-1 ring-accent text-white"
                              : open
                                ? "border-white/35 bg-white/[0.1] text-white"
                                : "border-dashed border-white/[0.18] hover:border-white/38 bg-white/[0.03] hover:bg-white/[0.08] text-white/55 hover:text-white"
                          }`}
                        >
                          <Pipette className="w-3.5 h-3.5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" />
                        </button>
                      );
                    }}
                  />
                </div>
              </div>

              {/* Bio */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/40">
                    {t("playersEditorBio")}
                  </label>
                  <span className="text-[10px] font-mono tabular-nums text-white/28">
                    {draftBio.length}/180
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={180}
                  value={draftBio}
                  onChange={(e) => setDraftBio(e.target.value)}
                  placeholder={t("playersEditorBioPlaceholder")}
                  className="w-full rounded-xl bg-(--bg-recessed) border border-white/[0.09] px-2.5 py-1.5 text-[12px] leading-snug text-(color:--text-primary) placeholder:text-white/30 focus:outline-none focus:border-white/22 resize-none"
                />
              </div>

              {/* Clean Footer: Cancel / Save */}
              <div className="pt-2.5 border-t border-white/[0.07] flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className={BTN_SECONDARY_SM}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleSaveProfile}
                  className={BTN_PRIMARY_SM}
                >
                  {t("save")}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Open local instance on profile modal */}
      {publishModalOpen &&
        createPortal(
          <div
            onClick={() => setPublishModalOpen(false)}
            className={MODAL_BACKDROP}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`${MODAL_CARD} w-full max-w-[390px] max-h-[calc(100vh-32px)] overflow-y-auto rift-scroll-viewport p-4 space-y-3 popover-enter`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-semibold text-(color:--text-primary)">
                  {t("playersPublishPickerTitle")}
                </h3>
                <button
                  type="button"
                  onClick={() => setPublishModalOpen(false)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Visibility choice */}
              <div className={`w-full grid grid-cols-3 items-center ${SEGMENT_TRACK_SURFACE}`}>
                {(["selected", "friends", "public"] as const).map((vis) => (
                  <button
                    key={vis}
                    type="button"
                    onClick={() => setPublishVisibility(vis)}
                    className={segmentTabClass(publishVisibility === vis, "sm")}
                  >
                    {vis === "selected" ? (
                      <UserCheck className="w-3 h-3" />
                    ) : vis === "friends" ? (
                      <Users className="w-3 h-3" />
                    ) : (
                      <Globe className="w-3 h-3" />
                    )}
                    <span>
                      {vis === "selected"
                        ? t("playersPackVisibilitySelected")
                        : vis === "friends"
                          ? t("playersPackVisibilityFriends")
                          : t("playersPackVisibilityPublic")}
                    </span>
                  </button>
                ))}
              </div>

              {publishVisibility === "selected" && (
                <div className="rounded-xl bg-(--bg-recessed) border border-white/[0.07] p-2.5 space-y-2">
                  <div className="text-[11px] text-(color:--text-muted)">
                    {t("playersPackSelectFriendsHint")}
                  </div>
                  {friends.length === 0 ? (
                    <div className="text-[11.5px] text-white/40">
                      {t("playersNoFriendsTitle")}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {friends.map((f) => {
                        const checked = publishFriendIds.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() =>
                              setPublishFriendIds((prev) =>
                                prev.includes(f.id)
                                  ? prev.filter((id) => id !== f.id)
                                  : [...prev, f.id]
                              )
                            }
                            className={`h-7 px-2 rounded-lg border text-[11.5px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                              checked
                                ? "bg-accent/[0.15] border-accent/40 text-(color:--text-primary)"
                                : "bg-white/[0.03] border-white/[0.08] text-(color:--text-secondary) hover:bg-white/[0.07]"
                            }`}
                          >
                            <PlayerAvatar
                              username={f.username}
                              skinHeadData={f.skinHeadData}
                              customAvatarData={f.customAvatarData}
                              size="xs"
                              className="!w-4 !h-4"
                            />
                            <span>{f.username}</span>
                            {checked && <Check className="w-3 h-3 text-accent-text" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {localInstances.length === 0 ? (
                <p className="text-[12px] text-(color:--text-muted) py-5 text-center leading-relaxed">
                  {t("playersPublishPickerEmpty")}
                </p>
              ) : (
                <div className="space-y-1.5 max-h-[min(240px,48vh)] overflow-y-auto rift-scroll-viewport">
                  {localInstances.map((inst) => {
                    const already = packs.some(
                      (p) =>
                        p.ownerId === "me" &&
                        p.localInstanceId === inst.id &&
                        p.visibility !== "private"
                    );
                    const disabledSelection =
                      publishVisibility === "selected" &&
                      publishFriendIds.length === 0;
                    return (
                      <button
                        key={inst.id}
                        type="button"
                        disabled={disabledSelection}
                        onClick={() => void handlePublishLocalInstance(inst)}
                        className="w-full rounded-xl px-2.5 py-2 bg-white/[0.03] hover:bg-white/[0.08] disabled:opacity-45 disabled:pointer-events-none border border-white/[0.06] hover:border-white/[0.12] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
                      >
                        <InstanceAvatar instance={inst} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                            {inst.name}
                          </div>
                          <div className="text-[11px] font-mono text-(color:--text-muted)">
                            {inst.mcVersion} · {inst.loader}
                          </div>
                        </div>
                        {already ? (
                          <span className="px-2 py-0.5 rounded-md bg-accent/15 text-accent-text text-[10.5px]">
                            {t("playersAlreadyShared")}
                          </span>
                        ) : (
                          <Plus className="w-4 h-4 text-accent-text shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Share modal */}
      {shareTarget && (
        <ShareToFriendModal
          packId={shareTarget.packId}
          postId={shareTarget.postId}
          title={shareTarget.title}
          onClose={() => setShareTarget(null)}
        />
      )}

      {/* Screenshot lightbox */}
      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          index={lightbox.index}
          onIndexChange={(idx) =>
            setLightbox((prev) => (prev ? { ...prev, index: idx } : null))
          }
          onClose={() => setLightbox(null)}
        />
      )}

      {/* Full-size video viewer modal */}
      {videoModal &&
        createPortal(
          <div
            onClick={() => setVideoModal(null)}
            className={MODAL_BACKDROP}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`${MODAL_CARD} w-full max-w-[780px] p-3 space-y-2 popover-enter`}
            >
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                  {videoModal.fileName || t("playersChatVideoLabel")}
                </span>
                <button
                  type="button"
                  onClick={() => setVideoModal(null)}
                  className="w-7 h-7 rounded-lg text-white/50 hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <video
                src={resolveRiftMediaUrl(videoModal.url)}
                controls
                autoPlay
                playsInline
                className="w-full max-h-[75vh] rounded-xl bg-black"
              />
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
