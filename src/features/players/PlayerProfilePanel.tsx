import { type Ref, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { ChatRoundDotsIcon } from "@solar-icons/react/linear/chat-round-dots";
import { Pen2Icon } from "@solar-icons/react/linear/pen-2";
import { Tuning2Icon } from "@solar-icons/react/linear/tuning-2";
import { UserCheckRoundedIcon } from "@solar-icons/react/linear/user-check-rounded";
import { UserPlusRoundedIcon } from "@solar-icons/react/linear/user-plus-rounded";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  type AppIcon,
  ArrowLeft,
  Camera,
  Check,
  Copy,
  EyeOff,
  FileText,
  Gamepad2,
  Globe,
  Heart,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Package,
  Pipette,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Star,
  Upload,
  UserCheck,
  Users,
  X,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import type { Account, Instance } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { AccentColorPicker } from "@/shared/ui/AccentColorPicker";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import { ContentEmptyState } from "@/shared/ui/ContentEmptyState";
import { ImageLightbox, type LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { extractSkinAccentColor } from "@/shared/color";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InlineSearchMorph } from "@/shared/ui/SearchMorph";
import {
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  SEGMENT_TRACK,
  SEGMENT_TRACK_SURFACE,
  segmentTabClass,
} from "@/shared/ui/ui";
import {
  BANNER_PRESETS,
  buildColorAvatarUrl,
  DEFAULT_BANNER_PRESET,
  DEMO_HEADS,
  isAutoBannerPreset,
  isCustomBannerColor,
  processUploadedImage,
  resolveBannerBackground,
  resolveBannerColor,
  STANDARD_AVATARS,
} from "@/features/players/demoArt";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { ProfileWallPostCard } from "@/features/players/ProfileWallPostCard";
import { ProfileWall } from "@/features/players/ProfileWall";
import {
  WallPostComposer,
  type WallPostComposerPayload,
} from "@/features/players/WallPostComposer";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";
import type {
  AvatarKind,
  PackVisibility,
  PlayerPresence,
  PlayerProfile,
  SharedModpack,
  WallCursor,
} from "@/features/players/types";

interface PlayerProfilePanelProps {
  playerId: string; // "me" or remote player id
  activeAccount: Account | null;
  localInstances: Instance[];
}

type ProfileSection = "wall" | "packs" | "friends";

function ProfileAction({
  ref,
  icon: Icon,
  label,
  onClick,
  expanded,
  popup,
  hasIndicator,
}: {
  ref?: Ref<HTMLButtonElement>;
  icon: AppIcon;
  label: string;
  onClick: () => void;
  expanded?: boolean;
  popup?: "menu" | "dialog";
  hasIndicator?: boolean;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className="profile-action relative"
      title={label}
      aria-label={label}
      aria-expanded={expanded}
      aria-haspopup={popup}
      onClick={onClick}
    >
      <Icon aria-hidden="true" className="size-5" strokeWidth={1.8} />
      {hasIndicator && (
        <span
          aria-hidden="true"
          className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent ring-2 ring-(--bg-panel)"
        />
      )}
    </button>
  );
}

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
  const wallDrawingsByOwner = useSocialStore((s) => s.wallDrawingsByOwner);
  const historyBefore = useSocialStore((s) => s.wallHistoryBefore);

  const { data: platform } = useQuery({
    queryKey: ["platform"],
    queryFn: riftApi.getPlatformInfo,
    staleTime: Infinity,
  });
  const isMac =
    platform?.os !== undefined
      ? platform.os === "macos"
      : typeof navigator !== "undefined" &&
        /Mac|iPhone|iPad|iPod/i.test(navigator.platform);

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
  const moveWallPost = useSocialStore((s) => s.moveWallPost);
  const saveMyWallDrawing = useSocialStore((s) => s.saveMyWallDrawing);
  const fetchPlayerWallDrawing = useSocialStore((s) => s.fetchPlayerWallDrawing);
  const profileViewport = useRef<HTMLDivElement>(null);
  const togglePostLike = useSocialStore((s) => s.togglePostLike);
  const addPostComment = useSocialStore((s) => s.addPostComment);
  const deletePostComment = useSocialStore((s) => s.deletePostComment);
  const toggleCommentLike = useSocialStore((s) => s.toggleCommentLike);

  const isMe = playerId === "me";
  const remotePlayer: PlayerProfile | null = isMe
    ? null
    : players.find((p) => p.id === playerId) ?? null;

  const myUsername = activeAccount?.username ?? "player";

  const friends = useMemo(
    () => players.filter((p) => p.relation === "friend"),
    [players]
  );

  const profileFriends = useMemo(() => {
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

  const [section, setSection] = useState<ProfileSection>("wall");
  const [wallSearchOpen, setWallSearchOpen] = useState(false);
  const [wallQuery, setWallQuery] = useState("");
  const [wallDrawPinned, setWallDrawPinned] = useState(false);
  const wallStrokes = useMemo(
    () => wallDrawingsByOwner[playerId] ?? [],
    [wallDrawingsByOwner, playerId]
  );
  const packsById = useMemo(() => new Map(packs.map((p) => [p.id, p])), [packs]);
  const searchTerm = wallSearchOpen ? wallQuery.trim().toLowerCase() : "";
  const visiblePosts = useMemo(() => {
    if (!searchTerm) return wallPosts.filter((post) => !post.searchOnly);
    const authors = new Map(players.map((p) => [p.id, p.username]));
    authors.set("me", myUsername);
    return wallPosts.filter((post) => {
      const author = authors.get(post.authorId) ?? post.authorId;
      const pack = post.attachedPackId ? packsById.get(post.attachedPackId) : null;
      return (
        post.text.toLowerCase().includes(searchTerm) ||
        author.toLowerCase().includes(searchTerm) ||
        pack?.name.toLowerCase().includes(searchTerm)
      );
    });
  }, [wallPosts, searchTerm, players, myUsername, packsById]);

  const hasWallPosts = useMemo(
    () => wallPosts.some((post) => !post.searchOnly),
    [wallPosts]
  );

  const searchHistory = authToken && searchTerm ? historyBefore : null;

  function closeSearch() {
    setWallSearchOpen(false);
    setWallQuery("");
  }

  const skinColorSource = isMe
    ? activeAccount?.skinUrl ?? DEMO_HEADS.selfFallback
    : remotePlayer?.skinHeadData ?? null;
  const [skinAccentColor, setSkinAccentColor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!skinColorSource) {
      setSkinAccentColor(null);
      return;
    }
    void extractSkinAccentColor(skinColorSource).then((hex) => {
      if (!cancelled) setSkinAccentColor(hex);
    });
    return () => {
      cancelled = true;
    };
  }, [skinColorSource]);

  // Menus & Modals
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const profileMenuPortalRef = useRef<HTMLDivElement>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerHasDraft, setComposerHasDraft] = useState(false);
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
    setSection("wall");
    setWallSearchOpen(false);
    setWallQuery("");
    setWallDrawPinned(false);
    setProfileMenuOpen(false);
    setComposerOpen(false);
    setComposerHasDraft(false);
  }, [playerId]);

  useEffect(() => {
    if (!isMe && section === "wall" && authToken) {
      void fetchPlayerWallDrawing(playerId);
    }
  }, [isMe, section, authToken, playerId, fetchPlayerWallDrawing]);

  useEffect(() => {
    if (wallSearchOpen) setWallDrawPinned(false);
  }, [wallSearchOpen]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !profileMenuButtonRef.current?.contains(target) &&
        !profileMenuPortalRef.current?.contains(target)
      ) {
        setProfileMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setProfileMenuOpen(false);
        profileMenuButtonRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!editorOpen && !publishModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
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

  const handlePublishPost = (payload: WallPostComposerPayload) => {
    createWallPost({
      ...payload,
      wallOwnerId: isMe ? "me" : playerId,
    });
    setWallSearchOpen(false);
    setWallQuery("");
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
  const displayBannerPreset = isMe
    ? myProfile.bannerPreset
    : remotePlayer!.bannerPreset;
  const displayBannerBackground = resolveBannerBackground(
    displayBannerPreset,
    skinAccentColor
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
        <span className="px-1.5 py-0.5 rounded-md bg-ink/[0.06] border border-(--border-subtle) text-[10.5px] text-(color:--text-secondary) inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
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
        <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/25 text-[10.5px] text-tone-success inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          <Check className="w-2.5 h-2.5 shrink-0" />
          <span>{t("playersPackSynced")}</span>
        </span>
      );
    }
    if (pack.syncedLocalInstanceId) {
      return (
        <span className="px-1.5 py-0.5 rounded-md bg-ink/[0.06] text-[10.5px] text-(color:--text-secondary) shrink-0 whitespace-nowrap">
          {t("playersPackCopyInstalled")}
        </span>
      );
    }
    return (
      <span className="px-1.5 py-0.5 rounded-md bg-ink/[0.05] text-[10.5px] font-mono text-(color:--text-muted) shrink-0 whitespace-nowrap">
        v{pack.revision}
      </span>
    );
  };

  const isFriend = remotePlayer?.relation === "friend";
  const canPostOnWall = isMe || isFriend;
  const friendsLabel = t(isMe ? "playersFriends" : "playersMutualFriends");
  const menuLabel = t(isFriend ? "playersInFriends" : "playersProfileMenu");

  function showSection(next: ProfileSection) {
    setSection(next);
    setWallSearchOpen(false);
    setWallQuery("");
    if (next !== "wall") setWallDrawPinned(false);
    setProfileMenuOpen(false);
    if (profileMenuOpen) profileMenuButtonRef.current?.focus();
  }

  const isFullBleedWall =
    section === "wall" &&
    !searchTerm &&
    !(visiblePosts.length === 0 && !searchHistory && !isMe && wallStrokes.length === 0);

  return (
    <div className="relative -m-4 h-[calc(100%+2rem)] shrink-0 flex flex-col min-h-0">
      <ScrollArea
        viewportRef={profileViewport}
        className="flex-1 min-h-0"
        contentClassName={`@container ${isFullBleedWall ? "" : "pb-4"}`}
      >
        {/* Full-bleed wide cinematic cover banner (seamless fade into panel background) */}
        <div className="w-full">
          <div
            className="group/banner relative h-[188px] @[520px]:h-[204px] w-full overflow-hidden bg-(--bg-recessed)"
            style={
              displayBannerData
                ? undefined
                : { background: displayBannerBackground }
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
                  "linear-gradient(to bottom, transparent 0%, color-mix(in srgb, var(--bg-panel) 12%, transparent) 42%, var(--bg-panel) 100%)",
              }}
            />

            {!isMe && (
              <button
                type="button"
                onClick={() =>
                  remotePlayer!.relation === "friend"
                    ? openPlayerChat(remotePlayer!.id)
                    : openDiscover()
                }
                title={
                  remotePlayer!.relation === "friend"
                    ? t("playersChatBackToMessages")
                    : t("playersFindPlayer")
                }
                aria-label={
                  remotePlayer!.relation === "friend"
                    ? t("playersChatBackToMessages")
                    : t("playersFindPlayer")
                }
                className="absolute top-3.5 left-3.5 z-10 w-8 h-8 rounded-xl bg-black/45 hover:bg-black/62 backdrop-blur-md border border-white/[0.14] hover:border-white/[0.24] text-white/90 hover:text-white inline-flex items-center justify-center shadow-sm opacity-0 group-hover/banner:opacity-100 focus-visible:opacity-100 transition-[opacity,background-color,border-color,color] duration-150 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Overlapping Identity Hero */}
          <div className="relative mx-auto -mt-5 w-full max-w-[1080px] px-3 @[520px]:px-4">
            <div className="flex items-center gap-2 @[520px]:gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2.5 @[520px]:gap-3.5">
                {isMe ? (
                  <button
                    type="button"
                    onClick={openEditor}
                    title={t("playersEditProfile")}
                    className="group -mt-5 inline-flex shrink-0 rounded-2xl cursor-pointer focus-visible:outline-offset-4"
                  >
                    <PlayerAvatar
                      username={displayName}
                      account={activeAccount}
                      skinHeadData={DEMO_HEADS.selfFallback}
                      customAvatarData={myProfile.customAvatarData}
                      size="lg"
                      presence={displayPresence}
                      showPresenceDot
                      ringClass="ring-(color:--bg-panel)"
                      className="size-[52px]! @[520px]:size-[72px]! ring-4 ring-(color:--bg-panel)"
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
                    wrapperClassName="-mt-5"
                    account={null}
                    skinHeadData={remotePlayer!.skinHeadData}
                    customAvatarData={remotePlayer!.customAvatarData}
                    size="lg"
                    presence={displayPresence}
                    showPresenceDot
                    ringClass="ring-(color:--bg-panel)"
                    className="size-[52px]! @[520px]:size-[72px]! ring-4 ring-(color:--bg-panel)"
                  />
                )}

                <div className="min-w-0">
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(displayName);
                        pushToast(t("copied"));
                      }}
                      title={`${displayName} · ${t("playersCopyTag")}`}
                      className="text-[17px] @[520px]:text-[20px] font-bold text-(color:--text-primary) hover:text-accent-text transition-colors leading-tight truncate cursor-pointer text-left"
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
                    <p title={displayBio} className="mt-0.5 truncate text-[12.5px] text-(color:--text-secondary) leading-snug max-w-[540px]">
                      {displayBio}
                    </p>
                  )}

                  {/* In-game live pill + clickable server IP */}
                  {!isMe &&
                    remotePlayer!.presence === "in_game" &&
                    remotePlayer!.playingLabel && (() => {
                      const serverIp = extractServerFromPlayingLabel(remotePlayer!.playingLabel);
                      return (
                        <div className="mt-1 flex min-w-0 items-center gap-1.5">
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
                              title={`${t("copy")} · ${serverIp}`}
                              className="inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded-full bg-ink/[0.06] hover:bg-ink/[0.12] border border-(--border-subtle) text-[11px] font-mono text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                            >
                              <Copy className="w-2.5 h-2.5 opacity-70" />
                              <span className="hidden max-w-32 truncate @[780px]:block">{serverIp}</span>
                            </button>
                          )}
                        </div>
                      );
                    })()}
                </div>
              </div>

              {section !== "wall" ? (
                <ProfileAction
                  icon={ArrowLeft}
                  label={t("playersWallSection")}
                  onClick={() => showSection("wall")}
                />
              ) : hasWallPosts ? (
                <InlineSearchMorph
                  open={wallSearchOpen}
                  onOpenChange={setWallSearchOpen}
                  value={wallQuery}
                  onChange={setWallQuery}
                  placeholder={t("playersWallSearch")}
                  variant="ghost"
                  size="md"
                  expandedWidth="min(260px, 46cqw)"
                />
              ) : null}

              <div
                className={`wall-actions-tray shrink-0 grid ${
                  wallSearchOpen
                    ? "-ml-2 @[520px]:-ml-3 @[680px]:ml-0 grid-cols-[0fr] opacity-0 invisible @[680px]:grid-cols-[1fr] @[680px]:opacity-100 @[680px]:visible"
                    : "grid-cols-[1fr]"
                }`}
              >
                <div className="min-w-0 overflow-hidden @[680px]:overflow-visible flex items-center gap-2 @[520px]:gap-3">
                  {section === "wall" && canPostOnWall && (
                    <ProfileAction
                      icon={Pen2Icon}
                      label={t("playersWallWrite")}
                      popup="dialog"
                      expanded={composerOpen}
                      hasIndicator={composerHasDraft && !composerOpen}
                      onClick={() => setComposerOpen(true)}
                    />
                  )}
                  {isMe ? (
                    <ProfileAction
                      icon={Tuning2Icon}
                      label={t("playersEditProfile")}
                      onClick={openEditor}
                    />
                  ) : isFriend ? (
                    <ProfileAction
                      icon={ChatRoundDotsIcon}
                      label={t("playersMessage")}
                      onClick={() => openPlayerChat(playerId)}
                    />
                  ) : remotePlayer?.relation === "incoming" ? (
                    <>
                      <ProfileAction
                        icon={Check}
                        label={t("playersAcceptRequest")}
                        onClick={() => {
                          acceptFriendRequest(remotePlayer.id);
                          pushToast(`${t("playersFriendAddedToast")} ${remotePlayer.username}`);
                        }}
                      />
                      <ProfileAction
                        icon={X}
                        label={t("playersDeclineRequest")}
                        onClick={() => declineFriendRequest(remotePlayer.id)}
                      />
                    </>
                  ) : remotePlayer?.relation === "outgoing" ? (
                    <ProfileAction
                      icon={X}
                      label={t("playersCancelRequest")}
                      onClick={() => cancelFriendRequest(remotePlayer.id)}
                    />
                  ) : remotePlayer ? (
                    <ProfileAction
                      icon={UserPlusRoundedIcon}
                      label={t("playersAddFriend")}
                      onClick={() => {
                        sendFriendRequest(remotePlayer.id);
                        pushToast(`${t("playersRequestSentToast")} ${remotePlayer.username}`);
                      }}
                    />
                  ) : null}
                  <ProfileAction
                    ref={profileMenuButtonRef}
                    icon={isFriend ? UserCheckRoundedIcon : MoreHorizontal}
                    label={menuLabel}
                    popup="menu"
                    expanded={profileMenuOpen}
                    onClick={() => setProfileMenuOpen((v) => !v)}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {profileMenuOpen &&
          createPortal(
            <FixedMenu ref={profileMenuPortalRef} anchorRef={profileMenuButtonRef} aria-label={menuLabel}>
              <button role="menuitem" type="button" onClick={() => showSection("friends")} className={MENU_ITEM}>
                <MenuIcon.Users className="text-(color:--text-muted)" />
                {friendsLabel}
              </button>
              <button role="menuitem" type="button" onClick={() => showSection("packs")} className={MENU_ITEM}>
                <MenuIcon.Package className="text-(color:--text-muted)" />
                {t("playersPacksSection")}
              </button>
              {isMe && (
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    showSection("wall");
                    setWallDrawPinned(true);
                  }}
                  className={`${MENU_ITEM} justify-between`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <MenuIcon.PaintBrush className="text-(color:--text-muted) shrink-0" />
                    <span>{t("playersWallDrawMenu")}</span>
                  </span>
                  <span className="ml-1.5 text-[11px] text-(color:--text-muted) shrink-0">
                    {isMac ? "⌘" : "Ctrl"}
                  </span>
                </button>
              )}
              {isFriend && (
                <>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      toggleFavoritePlayer(remotePlayer.id);
                      setProfileMenuOpen(false);
                    }}
                    className={MENU_ITEM}
                  >
                    <Star
                      className={`shrink-0 ${
                        remotePlayer.isFavorite
                          ? "text-tone-warn-icon fill-current"
                          : "text-(color:--text-muted)"
                      }`}
                    />
                    <span>
                      {remotePlayer.isFavorite
                        ? t("removeFav")
                        : t("addFav")}
                    </span>
                  </button>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      toggleMutePlayer(remotePlayer.id);
                      setProfileMenuOpen(false);
                    }}
                    className={MENU_ITEM}
                  >
                    {remotePlayer.isMuted ? (
                      <MenuIcon.Bell className="text-(color:--text-muted) shrink-0" />
                    ) : (
                      <MenuIcon.BellOff className="text-(color:--text-muted) shrink-0" />
                    )}
                    <span>
                      {remotePlayer.isMuted
                        ? t("playersUnmute")
                        : t("playersMute")}
                    </span>
                  </button>
                  <ConfirmMorphMenuItem
                    role="menuitem"
                    onConfirm={() => {
                      setProfileMenuOpen(false);
                      removeFriend(remotePlayer.id);
                      pushToast(
                        `${t("playersFriendRemovedToast")} ${remotePlayer.username}`
                      );
                    }}
                    label={t("playersRemoveFriend")}
                    confirmLabel={lang === "ru" ? "точно удалить?" : "confirm remove?"}
                    icon={<MenuIcon.UserMinus />}
                    className={MENU_ITEM_DANGER}
                  />
                </>
              )}
            </FixedMenu>,
            document.body
          )}

        <div
          key={section}
          className={
            isFullBleedWall
              ? "mt-2 w-full view-enter"
              : `mx-auto w-full max-w-[1080px] px-3 pt-3.5 @[520px]:px-4 view-enter ${
                  section === "wall" &&
                  visiblePosts.length === 0 &&
                  !searchHistory &&
                  (Boolean(searchTerm) || (!isMe && wallStrokes.length === 0))
                    ? "flex-1 flex flex-col"
                    : ""
                }`
          }
        >
        {section === "wall" && (
          <section
            className={`mx-auto w-full space-y-3 min-w-0 ${searchTerm ? "max-w-[640px]" : ""} ${
              !isFullBleedWall &&
              visiblePosts.length === 0 &&
              !searchHistory &&
              (Boolean(searchTerm) || (!isMe && wallStrokes.length === 0))
                ? "flex-1 flex flex-col"
                : ""
            }`}
          >
            {visiblePosts.length === 0 &&
            !searchHistory &&
            (Boolean(searchTerm) || (!isMe && wallStrokes.length === 0)) ? (
              searchTerm ? (
                <div
                  role="status"
                  className="flex-1 min-h-[160px] flex flex-col items-center justify-center gap-2 text-[12px] text-(color:--text-muted) py-6"
                >
                  <span>{t("nothingFound")}</span>
                  <button
                    type="button"
                    onClick={closeSearch}
                    className="h-7 px-2.5 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.1] text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                  >
                    {t("resetFilter")}
                  </button>
                </div>
              ) : (
                <div role="status" className="flex-1 flex flex-col">
                  <ContentEmptyState
                    icon={<FileText size={28} />}
                    title={t("playersWallEmpty")}
                  />
                </div>
              )
            ) : (
              <ProfileWall
                key={playerId}
                posts={visiblePosts}
                strokes={wallStrokes}
                viewport={profileViewport}
                canMove={isMe}
                canDraw={
                  isMe &&
                  !searchTerm &&
                  !editorOpen &&
                  !publishModalOpen &&
                  !composerOpen &&
                  !profileMenuOpen &&
                  !shareTarget &&
                  !lightbox
                }
                searching={Boolean(searchTerm)}
                isMac={isMac}
                drawPinned={wallDrawPinned}
                onDrawPinnedChange={setWallDrawPinned}
                onMove={moveWallPost}
                onSaveDrawing={saveMyWallDrawing}
                emptyState={
                  <div role="status" className="flex-1 flex flex-col">
                    <ContentEmptyState
                      icon={<FileText size={28} />}
                      title={t("playersWallEmpty")}
                    />
                  </div>
                }
              >
                {(post) => {
                  const attachedPack = post.attachedPackId
                    ? packsById.get(post.attachedPackId) ?? null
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
                }}
              </ProfileWall>
            )}
            {searchHistory && searchTerm && (
              <WallHistorySearch
                key={JSON.stringify([playerId, searchTerm, searchHistory.id])}
                playerId={playerId}
                myUsername={myUsername}
                query={searchTerm}
                before={searchHistory}
                empty={visiblePosts.length === 0}
              />
            )}
          </section>
        )}

        {section === "packs" && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-(color:--text-primary)">{t("playersPacksSection")}</h2>
              {isMe && profilePacks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPublishModalOpen(true)}
                  className="h-8 px-3 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] border border-(--border-subtle) text-[12px] font-medium text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-accent-text" />
                  <span>{t("playersOpenPackBtn")}</span>
                </button>
              )}
            </div>

            {profilePacks.length === 0 ? (
              <div className="rounded-2xl bg-ink/[0.02] border border-(--border-subtle) px-4 py-6 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-ink/[0.04] flex items-center justify-center text-(color:--text-muted)/75 shrink-0">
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
                    className="group rounded-2xl bg-ink/[0.025] hover:bg-ink/[0.05] border border-(--border-subtle) hover:border-(--border-default) p-3 flex flex-col gap-2.5 text-left transition-colors cursor-pointer"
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

                    <div className="mt-auto pt-2 border-t border-(--border-subtle) flex items-center justify-between gap-2">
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
                              ? "dark:bg-[#ef6c6c]/15 dark:text-[#ef6c6c] light:bg-rose-500/12 light:text-rose-600"
                              : "text-(color:--text-muted) hover:bg-ink/[0.07] hover:text-(color:--text-primary)"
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
                          className="w-6.5 h-6.5 rounded-lg text-(color:--text-muted) hover:bg-ink/[0.07] hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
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

        {section === "friends" && (
          <section className="w-full space-y-3 min-w-0">
            <h2 className="text-[14px] font-semibold text-(color:--text-primary)">{friendsLabel}</h2>
            {profileFriends.length === 0 ? (
              <div className="rounded-2xl bg-ink/[0.02] border border-(--border-subtle) py-10 text-center text-[12.5px] text-(color:--text-muted)">
                {isMe
                  ? t("playersNoFriendsTitle")
                  : lang === "ru"
                    ? "общих друзей пока нет"
                    : "no mutual friends yet"}
              </div>
            ) : (
              <div className="grid grid-cols-1 @[480px]:grid-cols-2 @[720px]:grid-cols-3 gap-2.5">
                {profileFriends.map((f) => (
                  <div
                    key={f.id}
                    className="group rounded-2xl bg-ink/[0.025] hover:bg-ink/[0.05] border border-(--border-subtle) hover:border-(--border-default) px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(f.id)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <PlayerAvatar
                        username={f.username}
                        skinHeadData={f.skinHeadData}
                        customAvatarData={f.customAvatarData}
                        size="md"
                        presence={f.presence}
                        showPresenceDot
                        ringClass="ring-(color:--bg-panel)"
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-(color:--text-primary) group-hover:underline truncate leading-tight">
                          {f.username}
                        </div>
                        <div className="text-[11px] truncate mt-0.5 leading-tight text-(color:--text-muted)">
                          {f.presence === "in_game" ? (
                            <span className="text-accent-text/90">
                              {f.playingLabel || t("playersStatusInGame")}
                            </span>
                          ) : f.presence === "online" ? (
                            <span className="text-tone-success">
                              {t("playersStatusOnline")}
                            </span>
                          ) : f.presence === "dnd" ? (
                            <span className="text-tone-warn">
                              {t("playersStatusDnd")}
                            </span>
                          ) : (
                            <span>
                              {t("playersLastSeen")}{" "}
                              {formatShortRelativeTime(f.lastSeenAt, lang)}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                    {f.relation === "friend" && (
                      <button
                        type="button"
                        onClick={() => openPlayerChat(f.id)}
                        title={t("playersMessage")}
                        aria-label={`${t("playersMessage")} · ${f.username}`}
                        className="w-7.5 h-7.5 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        </div>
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
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Unified Live Profile Card Preview (Banner + Avatar + Status) */}
              <div className="rounded-2xl bg-(--bg-recessed) border border-(--border-subtle) overflow-hidden">
                <div
                  className="relative h-[74px] w-full overflow-hidden"
                  style={
                    draftBanner
                      ? undefined
                      : { background: resolveBannerBackground(draftBannerPreset, skinAccentColor) }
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
                        "linear-gradient(to bottom, transparent 30%, color-mix(in srgb, var(--bg-recessed) 94%, transparent) 100%)",
                    }}
                  />
                  <div className="absolute top-2 right-2 flex items-center gap-1">
                    {draftBanner && (
                      <button
                        type="button"
                        onClick={() => setDraftBanner(null)}
                        title={t("removeImage")}
                        className="w-6 h-6 rounded-[7px] bg-black/50 hover:bg-black/75 backdrop-blur-sm border border-white/[0.14] text-white/75 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => bannerUploadRef.current?.click()}
                      className="h-6 px-2 rounded-[7px] bg-black/45 hover:bg-black/70 backdrop-blur-sm border border-white/[0.14] text-[10.5px] text-white/85 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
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

                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-(color:--text-primary) truncate leading-tight">
                        {myUsername}
                      </div>
                      <div className="text-[10.5px] truncate mt-0.5 leading-tight">
                        {draftPresence === "online" ? (
                          <span className="text-tone-success">
                            {t("playersStatusOnline")}
                          </span>
                        ) : draftPresence === "dnd" ? (
                          <span className="text-tone-warn">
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
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                    {t("playersEditorAvatar")}
                  </span>
                  <span className="text-[10.5px] text-(color:--text-muted)/75 truncate">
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
                        : "border-(--border-default) opacity-75 hover:opacity-100 hover:border-(--border-strong)"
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
                            : "border-(--border-default) opacity-75 hover:opacity-100 hover:border-(--border-strong)"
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
                            : "border-(--border-default) opacity-80 hover:opacity-100 hover:border-(--border-strong)"
                        }`}
                      >
                        <img
                          src={buildColorAvatarUrl(draftAvatarColor, myUsername)}
                          alt=""
                          className="w-full h-full object-cover select-none"
                        />
                        <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-black/65 text-white flex items-center justify-center">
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
                          ? "border-(--border-default) opacity-80 hover:opacity-100 bg-(--bg-recessed)"
                          : "border-dashed border-(--border-strong) hover:border-ink/40 bg-ink/[0.03] hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary)"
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
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                    {t("playersEditorBanner")}
                  </span>
                  <span className="text-[10.5px] text-(color:--text-muted)/75 font-mono">
                    {draftBanner
                      ? t("playersEditorUploadBanner")
                      : isAutoBannerPreset(draftBannerPreset)
                        ? t("playersEditorBannerAuto")
                        : isCustomBannerColor(draftBannerPreset)
                          ? `${t("playersEditorBannerColor")} · ${resolveBannerColor(draftBannerPreset, skinAccentColor).toUpperCase()}`
                          : (() => {
                              const p = BANNER_PRESETS.find(
                                (b) => b.id === draftBannerPreset
                              );
                              return p
                                ? lang === "ru"
                                  ? p.labelRu
                                  : p.labelEn
                                : resolveBannerColor(draftBannerPreset, skinAccentColor).toUpperCase();
                            })()}
                  </span>
                </div>

                <div className="grid grid-cols-8 gap-1.5">
                  <button
                    type="button"
                    title={t("playersEditorBannerAuto")}
                    aria-label={t("playersEditorBannerAuto")}
                    onClick={() => {
                      setDraftBanner(null);
                      setDraftBannerPreset(DEFAULT_BANNER_PRESET);
                    }}
                    style={{
                      background: resolveBannerBackground(
                        DEFAULT_BANNER_PRESET,
                        skinAccentColor
                      ),
                    }}
                    className={`relative h-8 rounded-lg border transition-all cursor-pointer flex items-center justify-center text-white/90 ${
                      !draftBanner && isAutoBannerPreset(draftBannerPreset)
                        ? "border-accent ring-1 ring-accent"
                        : "border-(--border-default) opacity-80 hover:opacity-100 hover:border-(--border-strong)"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" />
                  </button>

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
                        style={{ background: resolveBannerBackground(preset.id) }}
                        className={`h-8 rounded-lg border transition-all cursor-pointer ${
                          active
                            ? "border-accent ring-1 ring-accent"
                            : "border-(--border-default) opacity-80 hover:opacity-100 hover:border-(--border-strong)"
                        }`}
                      />
                    );
                  })}

                  <AccentColorPicker
                    value={resolveBannerColor(draftBannerPreset, skinAccentColor)}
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
                                  background: resolveBannerBackground(
                                    draftBannerPreset,
                                    skinAccentColor
                                  ),
                                }
                              : undefined
                          }
                          className={`relative w-full h-8 rounded-lg overflow-hidden border transition-all cursor-pointer flex items-center justify-center ${
                            customActive
                              ? "border-accent ring-1 ring-accent text-white"
                              : open
                                ? "border-(--border-strong) bg-ink/[0.1] text-(color:--text-primary)"
                                : "border-dashed border-(--border-strong) hover:border-ink/40 bg-ink/[0.03] hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary)"
                          }`}
                        >
                          <Pipette className={`w-3.5 h-3.5 ${customActive ? "drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" : ""}`} />
                        </button>
                      );
                    }}
                  />
                </div>
              </div>

              {/* Bio */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                    {t("playersEditorBio")}
                  </label>
                  <span className="text-[10px] font-mono tabular-nums text-(color:--text-subtle)">
                    {draftBio.length}/180
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={180}
                  value={draftBio}
                  onChange={(e) => setDraftBio(e.target.value)}
                  placeholder={t("playersEditorBioPlaceholder")}
                  className="w-full rounded-xl bg-(--bg-recessed) border border-(--border-subtle) px-2.5 py-1.5 text-[12px] leading-snug text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong) resize-none"
                />
              </div>

              {/* Clean Footer: Cancel / Save */}
              <div className="pt-2.5 border-t border-(--border-subtle) flex items-center justify-end gap-1.5">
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
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] cursor-pointer"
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
                <div className="rounded-xl bg-(--bg-recessed) border border-(--border-subtle) p-2.5 space-y-2">
                  <div className="text-[11px] text-(color:--text-muted)">
                    {t("playersPackSelectFriendsHint")}
                  </div>
                  {friends.length === 0 ? (
                    <div className="text-[11.5px] text-(color:--text-muted)">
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
                                : "bg-ink/[0.03] border-(--border-subtle) text-(color:--text-secondary) hover:bg-ink/[0.07]"
                            }`}
                          >
                            <PlayerAvatar
                              username={f.username}
                              skinHeadData={f.skinHeadData}
                              customAvatarData={f.customAvatarData}
                              size="2xs"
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
                        className="w-full rounded-xl px-2.5 py-2 bg-ink/[0.03] hover:bg-ink/[0.08] disabled:opacity-45 disabled:pointer-events-none border border-(--border-subtle) hover:border-(--border-default) flex items-center gap-2.5 text-left transition-colors cursor-pointer"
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

      {/* Wall post composer */}
      {canPostOnWall && (
        <WallPostComposer
          open={composerOpen}
          onClose={() => setComposerOpen(false)}
          onPublish={handlePublishPost}
          onDraftChange={setComposerHasDraft}
          playerId={playerId}
          isMe={isMe}
          displayName={displayName}
          packs={packs}
          authToken={authToken}
          isMac={isMac}
        />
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
    </div>
  );
}

function WallHistorySearch({ playerId, myUsername, query, before, empty }: {
  playerId: string;
  myUsername: string;
  query: string;
  before: WallCursor;
  empty: boolean;
}) {
  const { t } = useT();
  const search = useSocialStore((s) => s.searchWallHistory);
  const clear = useSocialStore((s) => s.clearWallHistory);
  const [cursor, setCursor] = useState(before);
  const [next, setNext] = useState<WallCursor | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  // Each query owns its older results until the field closes or its key changes.
  useEffect(() => clear, [clear]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const more = await search(playerId, query, myUsername, cursor, controller.signal);
        if (controller.signal.aborted) return;
        setNext(more);
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }, cursor.id === before.id ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [playerId, query, myUsername, cursor, before.id, search]);

  if (status === "ready" && !next && !empty) return null;
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-4 text-[12.5px] text-(color:--text-muted)">
      {status === "loading" ? (
        <><Loader2 className="size-3.5 animate-spin" />{t("playersDirectorySearching")}</>
      ) : status === "error" ? (
        <>
          {t("playersWallHistoryError")}
          <button type="button" className={BTN_SECONDARY_SM} onClick={() => {
            setStatus("loading");
            setCursor({ ...cursor });
          }}>{t("catalogRetry")}</button>
        </>
      ) : next ? (
        <button type="button" className={BTN_SECONDARY_SM} onClick={() => {
          setStatus("loading");
          setCursor(next);
        }}>{t("showMore")}</button>
      ) : t("nothingFound")}
    </div>
  );
}
