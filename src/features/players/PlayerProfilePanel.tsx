import {
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  Ban,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Flag,
  Gamepad2,
  Globe,
  Heart,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Package,
  Pipette,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Star,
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
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InlineSearchMorph } from "@/shared/ui/SearchMorph";
import {
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  SEGMENT_TRACK_SURFACE,
  segmentTabClass,
} from "@/shared/ui/ui";
import {
  BANNER_PRESETS,
  buildColorAvatarUrl,
  DEFAULT_BANNER_PRESET,
  DEMO_HEADS,
  findProfileBannerPreset,
  isAutoBannerPreset,
  isCustomBannerColor,
  processUploadedImage,
  resolveBannerBackground,
  resolveBannerColor,
  STANDARD_AVATARS,
  useProfileAvatarPalette,
} from "@/features/players/demoArt";
import { PlayerAvatar, PRESENCE } from "@/features/players/PlayerAvatar";
import { PackStatusChip } from "@/features/players/PackStatusChip";
import { ProfileWallPostCard } from "@/features/players/ProfileWallPostCard";
import {
  WallPostComposer,
  type WallPostComposerPayload,
} from "@/features/players/WallPostComposer";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import { resolveRiftMediaUrl } from "@/features/players/backendApi";
import { ReportModal } from "@/features/players/ReportModal";
import { useSocialStore } from "@/features/players/socialStore";
import { collectLocalPackContent } from "@/features/players/sharedPackSync";
import { formatModCount } from "@/features/players/socialText";
import { formatShortRelativeTime } from "@/features/players/time";
import type {
  AvatarKind,
  PackVisibility,
  PlayerPresence,
  PlayerProfile,
  SharedModpack,
  WallCursor,
  WallPost,
} from "@/features/players/types";

interface PlayerProfilePanelProps {
  playerId: string; // "me" or remote player id
  activeAccount: Account | null;
  localInstances: Instance[];
}

type ProfileSection = "wall" | "media" | "packs" | "liked" | "bookmarks" | "friends";

function isInsideAccentPickerPopover(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('[data-accent-picker-popover="true"]'))
  );
}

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
  const resolvedTheme = useLauncherStore((s) => s.resolvedTheme);

  const myProfile = useSocialStore((s) => s.myProfile);
  const authToken = useSocialStore((s) => s.authToken);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const posts = useSocialStore((s) => s.posts);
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
  const openPostDetail = useSocialStore((s) => s.openPostDetail);
  const updateMyProfile = useSocialStore((s) => s.updateMyProfile);
  const sendFriendRequest = useSocialStore((s) => s.sendFriendRequest);
  const cancelFriendRequest = useSocialStore((s) => s.cancelFriendRequest);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);
  const removeFriend = useSocialStore((s) => s.removeFriend);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const followPlayer = useSocialStore((s) => s.followPlayer);
  const unfollowPlayer = useSocialStore((s) => s.unfollowPlayer);
  const hideAuthor = useSocialStore((s) => s.hideAuthor);
  const unhideAuthor = useSocialStore((s) => s.unhideAuthor);
  const blockPlayer = useSocialStore((s) => s.blockPlayer);
  const unblockPlayer = useSocialStore((s) => s.unblockPlayer);
  const loadLikedPosts = useSocialStore((s) => s.loadLikedPosts);
  const loadBookmarkedPosts = useSocialStore((s) => s.loadBookmarkedPosts);
  const setActiveFeedTag = useSocialStore((s) => s.setActiveFeedTag);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const hiddenAuthorIds = useSocialStore((s) => s.hiddenAuthorIds);
  const blockedUserIds = useSocialStore((s) => s.blockedUserIds);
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
        .sort((a, b) => {
          const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
          if (pinDiff !== 0) return pinDiff;
          return b.createdAt.localeCompare(a.createdAt);
        }),
    [posts, playerId]
  );

  const [section, setSection] = useState<ProfileSection>("wall");
  const [quoteTarget, setQuoteTarget] = useState<WallPost | null>(null);
  const [reportProfileOpen, setReportProfileOpen] = useState(false);
  const [likedPostsList, setLikedPostsList] = useState<WallPost[] | null>(null);
  const [bookmarkedPostsList, setBookmarkedPostsList] = useState<WallPost[] | null>(null);
  const [loadingExtraTab, setLoadingExtraTab] = useState(false);

  const mediaPosts = useMemo(
    () =>
      wallPosts.filter(
        (p) =>
          !p.searchOnly &&
          (p.images.length > 0 || (p.videos?.length ?? 0) > 0)
      ),
    [wallPosts]
  );

  useEffect(() => {
    if (section === "liked") {
      let cancelled = false;
      setLoadingExtraTab(true);
      void loadLikedPosts(playerId).then((res) => {
        if (!cancelled) {
          setLikedPostsList(res);
          setLoadingExtraTab(false);
        }
      });
      return () => {
        cancelled = true;
      };
    }
    if (section === "bookmarks" && isMe) {
      let cancelled = false;
      setLoadingExtraTab(true);
      void loadBookmarkedPosts().then((res) => {
        if (!cancelled) {
          setBookmarkedPostsList(res);
          setLoadingExtraTab(false);
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [section, playerId, isMe, loadLikedPosts, loadBookmarkedPosts]);
  const initialSectionRef = useRef(section);
  const hasChangedSectionRef = useRef(false);
  if (section !== initialSectionRef.current) {
    hasChangedSectionRef.current = true;
  }
  const animateProfileSection = hasChangedSectionRef.current;
  const [wallSearchOpen, setWallSearchOpen] = useState(false);
  const [wallQuery, setWallQuery] = useState("");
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
  const profileAvatarPalette = useProfileAvatarPalette({
    avatarSrc: isMe
      ? myProfile.customAvatarData
      : remotePlayer?.customAvatarData ?? null,
    skinSrc: skinColorSource,
    overrideColor:
      isMe && myProfile.avatarKind === "color" ? myProfile.avatarColor : null,
  });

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
    myProfile.avatarColor ?? "#a8b3ff"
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
  const [editorBannerMenuOpen, setEditorBannerMenuOpen] = useState(false);
  const [editorAvatarMenuOpen, setEditorAvatarMenuOpen] = useState(false);
  const [editorStatusMenuOpen, setEditorStatusMenuOpen] = useState(false);
  const [editorBioFocused, setEditorBioFocused] = useState(false);

  const avatarUploadRef = useRef<HTMLInputElement>(null);
  const bannerUploadRef = useRef<HTMLInputElement>(null);
  const editorBannerBtnRef = useRef<HTMLButtonElement>(null);
  const editorBannerAnchorRef = useRef<HTMLSpanElement>(null);
  const editorBannerPopoverRef = useRef<HTMLDivElement>(null);
  const editorAvatarBtnRef = useRef<HTMLButtonElement>(null);
  const editorAvatarPopoverRef = useRef<HTMLDivElement>(null);
  const editorStatusBtnRef = useRef<HTMLButtonElement>(null);
  const editorStatusPopoverRef = useRef<HTMLDivElement>(null);
  const editorBioRef = useRef<HTMLTextAreaElement>(null);

  const closeEditorPopovers = useCallback(() => {
    setEditorBannerMenuOpen(false);
    setEditorAvatarMenuOpen(false);
    setEditorStatusMenuOpen(false);
  }, []);

  useEffect(() => {
    setSection("wall");
    setWallSearchOpen(false);
    setWallQuery("");
    setProfileMenuOpen(false);
    setComposerOpen(false);
    setComposerHasDraft(false);
  }, [playerId]);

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
    if (!editorBannerMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        editorBannerBtnRef.current?.contains(target) ||
        editorBannerPopoverRef.current?.contains(target) ||
        isInsideAccentPickerPopover(target)
      ) {
        return;
      }
      setEditorBannerMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setEditorBannerMenuOpen(false);
        editorBannerBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [editorBannerMenuOpen]);

  useEffect(() => {
    if (!editorAvatarMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        editorAvatarBtnRef.current?.contains(target) ||
        editorAvatarPopoverRef.current?.contains(target)
      ) {
        return;
      }
      setEditorAvatarMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setEditorAvatarMenuOpen(false);
        editorAvatarBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [editorAvatarMenuOpen]);

  useEffect(() => {
    if (!editorStatusMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        editorStatusBtnRef.current?.contains(target) ||
        editorStatusPopoverRef.current?.contains(target)
      ) {
        return;
      }
      setEditorStatusMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setEditorStatusMenuOpen(false);
        editorStatusBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [editorStatusMenuOpen]);

  useLayoutEffect(() => {
    if (!editorOpen) return;
    const el = editorBioRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 84)}px`;
  }, [editorOpen, draftBio]);

  useEffect(() => {
    if (!editorOpen && !publishModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (editorOpen) {
        closeEditorPopovers();
        setEditorOpen(false);
      }
      if (publishModalOpen) setPublishModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorOpen, publishModalOpen, closeEditorPopovers]);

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

  const draftAvatarPalette = useProfileAvatarPalette({
    avatarSrc: resolvedDraftAvatar,
    skinSrc: activeAccount?.skinUrl ?? DEMO_HEADS.selfFallback,
    overrideColor: draftAvatarKind === "color" ? draftAvatarColor : null,
    enabled: editorOpen,
  });

  const syncEditorDrafts = useCallback(() => {
    const inferredKind: AvatarKind =
      myProfile.avatarKind ?? (myProfile.customAvatarData ? "upload" : "skin");
    setDraftBio(myProfile.bio);
    setDraftAvatarKind(inferredKind);
    setDraftAvatarPresetId(myProfile.avatarPresetId ?? null);
    setDraftAvatarColor(myProfile.avatarColor ?? "#a8b3ff");
    setDraftUploadedAvatar(
      inferredKind === "upload" ? myProfile.customAvatarData : null
    );
    setDraftBanner(myProfile.bannerData);
    setDraftBannerPreset(myProfile.bannerPreset);
    setDraftPresence(myProfile.presence);
  }, [myProfile]);

  const openEditor = () => {
    syncEditorDrafts();
    closeEditorPopovers();
    setEditorBioFocused(false);
    setEditorOpen(true);
  };

  const closeEditor = useCallback(() => {
    closeEditorPopovers();
    setEditorBioFocused(false);
    setEditorOpen(false);
  }, [closeEditorPopovers]);

  const isEditorDirty = useMemo(() => {
    const savedAvatarKind: AvatarKind =
      myProfile.avatarKind ?? (myProfile.customAvatarData ? "upload" : "skin");
    const savedUploadedAvatar =
      savedAvatarKind === "upload" ? myProfile.customAvatarData : null;
    const sameAvatar =
      draftAvatarKind === savedAvatarKind &&
      (draftAvatarKind !== "upload" ||
        draftUploadedAvatar === savedUploadedAvatar) &&
      (draftAvatarKind !== "preset" ||
        draftAvatarPresetId === (myProfile.avatarPresetId ?? null)) &&
      (draftAvatarKind !== "color" ||
        draftAvatarColor === (myProfile.avatarColor ?? "#a8b3ff"));
    const sameBanner =
      draftBanner === myProfile.bannerData &&
      (Boolean(draftBanner) ||
        (isAutoBannerPreset(draftBannerPreset) &&
          isAutoBannerPreset(myProfile.bannerPreset)) ||
        draftBannerPreset === myProfile.bannerPreset);
    return (
      draftBio.trim() !== myProfile.bio.trim() ||
      !sameAvatar ||
      !sameBanner ||
      draftPresence !== myProfile.presence
    );
  }, [
    myProfile,
    draftBio,
    draftAvatarKind,
    draftUploadedAvatar,
    draftAvatarPresetId,
    draftAvatarColor,
    draftBanner,
    draftBannerPreset,
    draftPresence,
  ]);

  const handleSaveProfile = useCallback(() => {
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
    closeEditor();
    pushToast(t("playersEditorSavedToast"));
  }, [
    updateMyProfile,
    draftBio,
    resolvedDraftAvatar,
    draftAvatarKind,
    draftAvatarPresetId,
    draftAvatarColor,
    draftBanner,
    draftBannerPreset,
    draftPresence,
    closeEditor,
    pushToast,
    t,
  ]);

  useEffect(() => {
    if (!editorOpen || !isEditorDirty) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleSaveProfile();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorOpen, isEditorDirty, handleSaveProfile]);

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
      setEditorAvatarMenuOpen(false);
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
      setEditorBannerMenuOpen(false);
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
    const content = await collectLocalPackContent(inst.id);
    publishLocalInstance(
      inst,
      content.mods.length,
      content.mods,
      publishVisibility,
      publishVisibility === "selected" ? publishFriendIds : undefined,
      {
        resourcepacks: content.resourcepacks,
        shaderpacks: content.shaderpacks,
      }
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
    profileAvatarPalette,
    resolvedTheme
  );

  const renderPackStatusChip = (pack: SharedModpack) => (
    <PackStatusChip pack={pack} isOwnPack={isMe} />
  );

  const isFriend = remotePlayer?.relation === "friend";
  const canPostOnWall = isMe || isFriend;
  const friendsLabel = t(isMe ? "playersFriends" : "playersMutualFriends");
  const menuLabel = t(isFriend ? "playersInFriends" : "playersProfileMenu");

  function showSection(next: ProfileSection) {
    setSection(next);
    setWallSearchOpen(false);
    setWallQuery("");
    setProfileMenuOpen(false);
    if (profileMenuOpen) profileMenuButtonRef.current?.focus();
  }

  return (
    <div className="relative h-full flex-1 flex flex-col min-h-0">
      <ScrollArea
        className="flex-1 min-h-0"
        contentClassName="@container pb-4"
        trackInset={14}
      >
        {/* Full-bleed wide cinematic cover banner (seamless fade into panel background) */}
        <div className="relative w-full">
          <div className="group/banner profile-cover">
            <div
              className="profile-cover-stage"
              data-kind={displayBannerData ? "image" : "gradient"}
            >
              {displayBannerData ? (
                <img
                  src={displayBannerData}
                  alt=""
                  draggable={false}
                  className="select-none"
                />
              ) : (
                <div
                  className="profile-cover-fill"
                  style={{ background: displayBannerBackground }}
                />
              )}
            </div>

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
          <div className="relative z-[1] mx-auto -mt-5 w-full max-w-[1080px] px-[clamp(12px,calc(12px+(100cqw-460px)*0.04),16px)]">
            <div className="flex items-center gap-[clamp(8px,calc(8px+(100cqw-460px)*0.04),12px)]">
              <div className="flex min-w-0 flex-1 items-center gap-[clamp(10px,calc(10px+(100cqw-460px)*0.04),14px)]">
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
                      className="size-[clamp(52px,calc(52px+(100cqw-460px)*0.2),72px)]! ring-4 ring-(color:--bg-panel)"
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
                    className="size-[clamp(52px,calc(52px+(100cqw-460px)*0.2),72px)]! ring-4 ring-(color:--bg-panel)"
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
                      className="text-[clamp(17px,calc(17px+(100cqw-460px)*0.03),20px)] font-bold text-(color:--text-primary) hover:text-accent-text transition-colors leading-tight truncate cursor-pointer text-left"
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

                  {!isMe && remotePlayer && (remotePlayer.followersCount ?? 0) > 0 && (
                    <div className="mt-0.5 text-[11px] text-(color:--text-muted) tabular-nums">
                      {remotePlayer.followersCount} {t("profileFollowersLabel")}
                    </div>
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
                            className="inline-flex items-center gap-1.5 max-w-full min-w-0 px-2.5 py-0.5 rounded-full bg-tone-info/12 border border-tone-info/25 text-[11.5px] text-tone-info hover:bg-tone-info/20 transition-colors cursor-pointer"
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
                  {!isMe && remotePlayer && !blockedUserIds.includes(remotePlayer.id) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (remotePlayer.isFollowing) unfollowPlayer(remotePlayer.id);
                        else followPlayer(remotePlayer.id);
                      }}
                      className={`h-8 px-3 rounded-[10px] text-[12px] font-medium inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                        remotePlayer.isFollowing
                          ? "bg-ink/[0.08] text-(color:--text-primary) hover:bg-ink/[0.13]"
                          : "bg-accent hover:bg-accent-hover text-on-accent btn-bevel"
                      }`}
                    >
                      {remotePlayer.isFollowing
                        ? t("profileFollowing")
                        : t("profileFollow")}
                    </button>
                  )}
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
              <button role="menuitem" type="button" onClick={() => showSection("media")} className={MENU_ITEM}>
                <ImageIcon className="w-4 h-4 text-(color:--text-muted) shrink-0" />
                {t("profileTabMedia")}
              </button>
              <button role="menuitem" type="button" onClick={() => showSection("packs")} className={MENU_ITEM}>
                <MenuIcon.Package className="text-(color:--text-muted)" />
                {t("playersPacksSection")}
              </button>
              <button role="menuitem" type="button" onClick={() => showSection("liked")} className={MENU_ITEM}>
                <Heart className="w-4 h-4 text-(color:--text-muted) shrink-0" />
                {t("profileTabLiked")}
              </button>
              {isMe && (
                <button role="menuitem" type="button" onClick={() => showSection("bookmarks")} className={MENU_ITEM}>
                  <Bookmark className="w-4 h-4 text-(color:--text-muted) shrink-0" />
                  {t("profileTabBookmarks")}
                </button>
              )}
              {!isMe && remotePlayer && (
                <>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      if (hiddenAuthorIds.includes(remotePlayer.id)) {
                        unhideAuthor(remotePlayer.id);
                      } else {
                        hideAuthor(remotePlayer.id);
                      }
                    }}
                    className={MENU_ITEM}
                  >
                    <Ban className="w-4 h-4 text-(color:--text-muted) shrink-0" />
                    <span>
                      {hiddenAuthorIds.includes(remotePlayer.id)
                        ? t("postUnhideAuthor")
                        : t("postHideAuthor")}
                    </span>
                  </button>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      if (blockedUserIds.includes(remotePlayer.id)) {
                        unblockPlayer(remotePlayer.id);
                      } else {
                        blockPlayer(remotePlayer.id);
                      }
                    }}
                    className={MENU_ITEM_DANGER}
                  >
                    <Ban className="w-4 h-4 shrink-0" />
                    <span>
                      {blockedUserIds.includes(remotePlayer.id)
                        ? t("postUnblockAuthor")
                        : t("postBlockAuthor")}
                    </span>
                  </button>
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setReportProfileOpen(true);
                    }}
                    className={MENU_ITEM_DANGER}
                  >
                    <Flag className="w-4 h-4 shrink-0" />
                    <span>{t("postReport")}</span>
                  </button>
                </>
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
          data-view-motion={animateProfileSection ? "fade" : undefined}
          className={`relative z-[1] mx-auto w-full max-w-[1080px] px-3 pt-3.5 @[520px]:px-4 ${
            section === "wall" && visiblePosts.length === 0 && !searchHistory
              ? "flex-1 flex flex-col"
              : ""
          }`}
        >
        {section === "wall" && (
          <section
            className={`mx-auto w-full max-w-[640px] space-y-3 min-w-0 ${
              visiblePosts.length === 0 && !searchHistory ? "flex-1 flex flex-col" : ""
            }`}
          >
            {visiblePosts.length === 0 && !searchHistory ? (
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
              <div className="flex flex-col gap-3">
                {visiblePosts.map((post) => {
                  const attachedPack = post.attachedPackId
                    ? packsById.get(post.attachedPackId) ?? null
                    : null;
                  return (
                    <ProfileWallPostCard
                      key={post.id}
                      post={post}
                      isOwnWall={isMe}
                      fullWidth
                      myUsername={myUsername}
                      activeAccount={activeAccount}
                      myProfile={myProfile}
                      players={players}
                      attachedPack={attachedPack}
                      renderPackStatusChip={renderPackStatusChip}
                      onOpenPost={openPostDetail}
                      onOpenProfile={openPlayerProfile}
                      onOpenPack={openPackDetail}
                      onEditPost={editWallPost}
                      onDeletePost={deleteWallPost}
                      onTogglePostLike={togglePostLike}
                      onAddComment={addPostComment}
                      onDeleteComment={deletePostComment}
                      onToggleCommentLike={toggleCommentLike}
                      onQuotePost={(p) => {
                        setQuoteTarget(p);
                        setComposerOpen(true);
                      }}
                      onTagClick={(tag) => {
                        setActiveFeedTag(tag);
                        setPanelMode("feed");
                      }}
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

        {section === "media" && (
          <section className="mx-auto w-full max-w-[760px] space-y-3">
            <h2 className="text-[14px] font-semibold text-(color:--text-primary)">
              {t("profileTabMedia")}
            </h2>
            {mediaPosts.length === 0 ? (
              <ContentEmptyState
                icon={<ImageIcon size={28} />}
                title={t("profileEmptyMedia")}
              />
            ) : (
              <div className="grid grid-cols-2 @[620px]:grid-cols-3 gap-2">
                {mediaPosts.flatMap((post) =>
                  post.images.map((img, idx) => (
                    <button
                      key={`${post.id}-img-${idx}`}
                      type="button"
                      onClick={() => setLightbox({ images: post.images, index: idx })}
                      className="aspect-square rounded-xl overflow-hidden bg-(--bg-recessed) group/m cursor-pointer"
                    >
                      <img
                        src={resolveRiftMediaUrl(img.url)}
                        alt={img.title ?? ""}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover/m:scale-[1.03]"
                        loading="lazy"
                      />
                    </button>
                  ))
                )}
              </div>
            )}
          </section>
        )}

        {(section === "liked" || (section === "bookmarks" && isMe)) && (() => {
          const isBookmarks = section === "bookmarks";
          const list = isBookmarks ? (bookmarkedPostsList ?? []) : (likedPostsList ?? []);
          return (
            <section className="mx-auto w-full max-w-[640px] space-y-3 min-w-0">
              <h2 className="text-[14px] font-semibold text-(color:--text-primary)">
                {isBookmarks ? t("profileTabBookmarks") : t("profileTabLiked")}
              </h2>
              {loadingExtraTab ? (
                <div className="py-10 flex items-center justify-center text-(color:--text-muted)">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : list.length === 0 ? (
                <ContentEmptyState
                  icon={isBookmarks ? <Bookmark size={28} /> : <Heart size={28} />}
                  title={isBookmarks ? t("profileEmptyBookmarks") : t("profileEmptyLiked")}
                />
              ) : (
                <div className="flex flex-col gap-3">
                  {list.map((post) => {
                    const attachedPack = post.attachedPackId
                      ? packsById.get(post.attachedPackId) ?? null
                      : null;
                    return (
                      <ProfileWallPostCard
                        key={post.id}
                        post={post}
                        isOwnWall={post.wallOwnerId === "me"}
                        fullWidth
                        showWallTarget
                        myUsername={myUsername}
                        activeAccount={activeAccount}
                        myProfile={myProfile}
                        players={players}
                        attachedPack={attachedPack}
                        renderPackStatusChip={renderPackStatusChip}
                        onOpenPost={openPostDetail}
                        onOpenProfile={openPlayerProfile}
                        onOpenPack={openPackDetail}
                        onEditPost={editWallPost}
                        onDeletePost={deleteWallPost}
                        onTogglePostLike={togglePostLike}
                        onAddComment={addPostComment}
                        onDeleteComment={deletePostComment}
                        onToggleCommentLike={toggleCommentLike}
                        onQuotePost={(p) => {
                          setQuoteTarget(p);
                          setComposerOpen(true);
                        }}
                        onTagClick={(tag) => {
                          setActiveFeedTag(tag);
                          setPanelMode("feed");
                        }}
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
          );
        })()}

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
              <div
                data-smooth-reflow="grid"
                className="grid grid-cols-1 @[560px]:grid-cols-2 @[920px]:grid-cols-3 gap-2.5"
              >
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
                    className="group rounded-2xl bg-ink/[0.03] hover:bg-ink/[0.055] p-3 flex flex-col gap-2.5 text-left transition-colors cursor-pointer"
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
                          {pack.mcVersion} · {LOADER_VISUALS[pack.loader]?.label ?? pack.loader} · {formatModCount(pack.modCount, lang)}
                        </div>
                      </div>
                    </div>

                    <p className="text-[12px] text-(color:--text-secondary) line-clamp-2 leading-relaxed">
                      {pack.description}
                    </p>

                    <div className="mt-auto pt-1.5 flex items-center justify-between gap-2">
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
                              ? "dark:bg-[#f2a7b8]/15 dark:text-[#f2a7b8] light:bg-[#c95c78]/12 light:text-[#a83e59]"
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
                              title: `${pack.name} · ${pack.mcVersion} ${LOADER_VISUALS[pack.loader]?.label ?? pack.loader}`,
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
              <div
                data-smooth-reflow="grid"
                className="grid grid-cols-1 @[480px]:grid-cols-2 @[720px]:grid-cols-3 gap-2.5"
              >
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
                        <div className={`text-[11px] truncate mt-0.5 leading-tight ${PRESENCE[f.presence].text}`}>
                          {f.presence === "offline"
                            ? `${t("playersLastSeen")} ${formatShortRelativeTime(f.lastSeenAt, lang)}`
                            : (f.presence === "in_game" && f.playingLabel) || t(PRESENCE[f.presence].label)}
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

      {/* Profile Editor Modal (WYSIWYG live profile preview card) */}
      {editorOpen &&
        createPortal(
          <div
            onClick={() => {
              if (
                editorBannerMenuOpen ||
                editorAvatarMenuOpen ||
                editorStatusMenuOpen
              ) {
                closeEditorPopovers();
                return;
              }
              closeEditor();
            }}
            className={MODAL_BACKDROP}
          >
            <div className="flex flex-col items-center w-full max-w-[560px]">
              {/* Live Profile Preview Card — matches real profile proportions & surface */}
              <div
                role="dialog"
                aria-modal="true"
                aria-label={t("playersEditorTitle")}
                onClick={(e) => e.stopPropagation()}
                className="w-full rounded-[22px] bg-(--bg-panel) border border-(--border-default) shadow-(--shadow-modal) overflow-hidden popover-enter"
              >
                {/* Hidden file inputs kept inside dialog so programmatic .click() never bubbles to backdrop */}
                <input
                  ref={avatarUploadRef}
                  type="file"
                  accept="image/*"
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => void handleAvatarFile(e)}
                  className="hidden"
                />
                <input
                  ref={bannerUploadRef}
                  type="file"
                  accept="image/*"
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => void handleBannerFile(e)}
                  className="hidden"
                />
                {/* Seamless Cover Banner (no rectangular hover tint so the fade stays silky) */}
                <div className="group/hero-banner profile-editor-cover">
                  <div
                    className="profile-editor-cover-stage"
                    data-kind={draftBanner ? "image" : "gradient"}
                  >
                    {draftBanner ? (
                      <img
                        src={draftBanner}
                        alt=""
                        draggable={false}
                        className="select-none"
                      />
                    ) : (
                      <div
                        className="profile-cover-fill"
                        style={{
                          background: resolveBannerBackground(
                            draftBannerPreset,
                            draftAvatarPalette,
                            resolvedTheme
                          ),
                        }}
                      />
                    )}
                  </div>

                  {/* Click anywhere on the banner to open the instance-style banner picker */}
                  <button
                    ref={editorBannerBtnRef}
                    type="button"
                    onClick={() => {
                      const next = !editorBannerMenuOpen;
                      closeEditorPopovers();
                      setEditorBannerMenuOpen(next);
                    }}
                    title={t("playersEditorBanner")}
                    aria-label={t("playersEditorBanner")}
                    aria-expanded={editorBannerMenuOpen}
                    aria-haspopup="dialog"
                    className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none"
                  >
                    <span
                      ref={editorBannerAnchorRef}
                      className={`absolute top-3 right-[48px] grid size-[30px] place-items-center rounded-[10px] backdrop-blur-md border text-white/95 shadow-[0_1px_4px_rgba(0,0,0,0.16)] transition-all duration-150 ${
                        editorBannerMenuOpen
                          ? "bg-black/55 border-white/25 scale-[1.03]"
                          : "bg-black/26 border-white/[0.15] group-hover/hero-banner:bg-black/48 group-hover/hero-banner:border-white/[0.24] group-hover/hero-banner:scale-[1.03] group-focus-visible/hero-banner:bg-black/48"
                      }`}
                    >
                      <MenuIcon.Image className="size-3.5" strokeWidth={1.85} />
                    </span>
                  </button>

                  {/* Corner close button */}
                  <button
                    type="button"
                    onClick={closeEditor}
                    title={t("cancel")}
                    aria-label={t("cancel")}
                    className="absolute top-3 right-3 z-20 grid size-[30px] place-items-center rounded-[10px] bg-black/26 hover:bg-black/48 backdrop-blur-md border border-white/[0.15] hover:border-white/[0.24] text-white/90 hover:text-white shadow-[0_1px_4px_rgba(0,0,0,0.16)] transition-all duration-150 cursor-pointer"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>

                {/* Live Identity Row — matches real profile avatar/name/bio proportions */}
                <div className="relative z-[1] px-5 -mt-5 pb-6">
                  <div className="flex items-start gap-3.5">
                    {/* Direct-click Avatar: 1-click upload from skin, 2-item menu when custom */}
                    <button
                      ref={editorAvatarBtnRef}
                      type="button"
                      onClick={() => {
                        if (draftAvatarKind === "skin") {
                          closeEditorPopovers();
                          avatarUploadRef.current?.click();
                        } else {
                          const next = !editorAvatarMenuOpen;
                          closeEditorPopovers();
                          setEditorAvatarMenuOpen(next);
                        }
                      }}
                      title={
                        draftAvatarKind === "skin"
                          ? t("playersEditorUploadAvatar")
                          : t("playersEditorAvatar")
                      }
                      aria-label={
                        draftAvatarKind === "skin"
                          ? t("playersEditorUploadAvatar")
                          : t("playersEditorAvatar")
                      }
                      aria-expanded={
                        draftAvatarKind === "skin"
                          ? undefined
                          : editorAvatarMenuOpen
                      }
                      aria-haspopup={
                        draftAvatarKind === "skin" ? undefined : "menu"
                      }
                      className="group -mt-5 inline-flex shrink-0 rounded-2xl cursor-pointer focus-visible:outline-offset-4"
                    >
                      <PlayerAvatar
                        username={myUsername}
                        account={activeAccount}
                        skinHeadData={DEMO_HEADS.selfFallback}
                        customAvatarData={resolvedDraftAvatar}
                        size="lg"
                        presence={draftPresence}
                        showPresenceDot
                        ringClass="ring-(color:--bg-panel)"
                        className="size-[72px]! ring-4 ring-(color:--bg-panel)"
                        overlay={
                          <span
                            className={`absolute inset-0 bg-black/48 flex items-center justify-center text-white transition-opacity ${
                              editorAvatarMenuOpen
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                            }`}
                          >
                            <Camera className="size-[18px]" />
                          </span>
                        }
                      />
                    </button>

                    {/* Username + Interactive Status Pill + Inline Bio */}
                    <div className="min-w-0 flex-1 pt-1">
                      <div className="flex items-center justify-between gap-2.5">
                        <span className="text-[19px] font-bold tracking-[-0.015em] text-(color:--text-primary) leading-tight truncate">
                          {myUsername}
                        </span>

                        {/* Interactive Status Pill */}
                        <button
                          ref={editorStatusBtnRef}
                          type="button"
                          onClick={() => {
                            const next = !editorStatusMenuOpen;
                            closeEditorPopovers();
                            setEditorStatusMenuOpen(next);
                          }}
                          title={t("playersEditorStatus")}
                          aria-label={t("playersEditorStatus")}
                          aria-expanded={editorStatusMenuOpen}
                          aria-haspopup="menu"
                          className={`h-7 pl-2.5 pr-2 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-medium shrink-0 transition-colors cursor-pointer select-none ${
                            editorStatusMenuOpen
                              ? "bg-ink/[0.11] text-(color:--text-primary)"
                              : "bg-ink/[0.055] hover:bg-ink/[0.095] text-(color:--text-secondary) hover:text-(color:--text-primary)"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`size-2 rounded-full shrink-0 ${
                              draftPresence === "online"
                                ? "bg-tone-success"
                                : draftPresence === "dnd"
                                  ? "bg-tone-warn-icon"
                                  : "border-[1.5px] border-(color:--text-muted)/70 bg-transparent"
                            }`}
                          />
                          <span>{t(PRESENCE[draftPresence].label)}</span>
                          <ChevronDown
                            className={`size-3 opacity-55 transition-transform duration-150 ${
                              editorStatusMenuOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                      </div>

                      {/* Inline Editable Bio directly in its live profile position */}
                      <div className="relative mt-0.5">
                        <textarea
                          ref={editorBioRef}
                          id="profile-editor-bio"
                          rows={1}
                          maxLength={180}
                          value={draftBio}
                          onFocus={() => setEditorBioFocused(true)}
                          onBlur={() => setEditorBioFocused(false)}
                          onChange={(e) =>
                            setDraftBio(e.target.value.replace(/\r?\n/g, " "))
                          }
                          onKeyDown={(e) => {
                            if (
                              e.key === "Enter" &&
                              !e.metaKey &&
                              !e.ctrlKey
                            ) {
                              e.preventDefault();
                              e.currentTarget.blur();
                            }
                          }}
                          placeholder={t("playersEditorBioPlaceholder")}
                          aria-label={t("playersEditorBio")}
                          className="block w-[calc(100%+6px)] -ml-1.5 px-1.5 py-0.5 rounded-lg bg-transparent hover:bg-ink/[0.045] focus:bg-ink/[0.06] text-[12.5px] leading-[1.45] text-(color:--text-secondary) focus:text-(color:--text-primary) placeholder:text-(color:--text-muted)/55 outline-none resize-none overflow-hidden transition-colors"
                        />
                        <span
                          aria-hidden={!editorBioFocused && draftBio.length < 140}
                          className={`pointer-events-none absolute -bottom-4 right-0 text-[10px] font-mono tabular-nums text-(color:--text-muted)/70 transition-opacity duration-150 ${
                            editorBioFocused || draftBio.length >= 140
                              ? "opacity-100"
                              : "opacity-0"
                          }`}
                        >
                          {draftBio.length}/180
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Floating dirty-state action pill (reserved vertical slot — zero card jump) */}
              <div className="mt-3 h-10 flex items-center justify-center">
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`rounded-full bg-(--bg-elevated) border border-(--border-default) shadow-(--shadow-popover) p-1 inline-flex items-center gap-1 transition-[opacity,transform] duration-150 ${
                    isEditorDirty
                      ? "opacity-100 translate-y-0 scale-100"
                      : "opacity-0 translate-y-1.5 scale-[0.97] pointer-events-none"
                  }`}
                >
                  <button
                    type="button"
                    tabIndex={isEditorDirty ? 0 : -1}
                    onClick={() => {
                      syncEditorDrafts();
                      closeEditorPopovers();
                    }}
                    className="h-8 px-3 rounded-full text-[12px] font-medium text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.07] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="size-3.5 opacity-75" />
                    <span>{t("resetChanges")}</span>
                  </button>
                  <button
                    type="button"
                    tabIndex={isEditorDirty ? 0 : -1}
                    onClick={handleSaveProfile}
                    className="h-8 px-3.5 rounded-full bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[12px] font-semibold inline-flex items-center gap-1.5 btn-bevel transition-[background-color,box-shadow,scale] duration-100 motion-safe:active:scale-[0.985] cursor-pointer"
                  >
                    <Check className="size-3.5" />
                    <span>{t("save")}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Profile Editor — Instance-style Banner Picker Popover */}
      {editorOpen &&
        editorBannerMenuOpen &&
        createPortal(
          (() => {
            const activeBannerPreset = draftBanner
              ? null
              : findProfileBannerPreset(draftBannerPreset);
            const isAutoBanner =
              !draftBanner && isAutoBannerPreset(draftBannerPreset);
            const isCustomBanner =
              !draftBanner && isCustomBannerColor(draftBannerPreset);
            const activeHex = resolveBannerColor(
              draftBannerPreset,
              draftAvatarPalette
            );
            const activeRing =
              "ring-[1.5px] ring-ink/35 dark:ring-white/55 ring-offset-[1px] ring-offset-(--bg-menu)";
            const inactiveSwatch =
              "ring-1 ring-inset ring-ink/[0.08] opacity-90 hover:opacity-100 hover:scale-[1.04] active:scale-[0.97]";
            const inactiveTool =
              "border border-(--border-default) bg-(--bg-recessed)/75 hover:bg-ink/[0.08] hover:border-(--border-strong) text-(color:--text-muted) hover:text-(color:--text-primary)";

            return (
              <FixedMenu
                ref={editorBannerPopoverRef}
                anchorRef={editorBannerAnchorRef}
                align="right"
                role="dialog"
                aria-label={t("playersEditorBanner")}
                className="z-[55] !rounded-[14px] !p-1.5"
              >
                <div className="flex items-center gap-1">
                  {/* Adaptive gradient matching current avatar/skin */}
                  <button
                    type="button"
                    title={t("playersEditorBannerAuto")}
                    aria-label={t("playersEditorBannerAuto")}
                    aria-pressed={isAutoBanner}
                    onClick={() => {
                      setDraftBanner(null);
                      setDraftBannerPreset(DEFAULT_BANNER_PRESET);
                    }}
                    style={{
                      background: resolveBannerBackground(
                        DEFAULT_BANNER_PRESET,
                        draftAvatarPalette,
                        resolvedTheme
                      ),
                    }}
                    className={`relative size-8 shrink-0 rounded-[9px] flex items-center justify-center transition-all cursor-pointer ${
                      isAutoBanner ? activeRing : inactiveSwatch
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] light:text-black/70 light:drop-shadow-none" />
                  </button>

                  {/* Four curated light/dark gradients */}
                  {BANNER_PRESETS.map((preset) => {
                    const active = activeBannerPreset?.id === preset.id;
                    const label =
                      lang === "ru" ? preset.labelRu : preset.labelEn;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={active}
                        onClick={() => {
                          setDraftBanner(null);
                          setDraftBannerPreset(preset.id);
                        }}
                        style={{
                          background: resolveBannerBackground(
                            preset.id,
                            null,
                            resolvedTheme
                          ),
                        }}
                        className={`size-8 shrink-0 rounded-[9px] transition-all cursor-pointer ${
                          active ? activeRing : inactiveSwatch
                        }`}
                      />
                    );
                  })}

                  <div
                    aria-hidden="true"
                    className="w-px h-4.5 bg-(--border-subtle) mx-[1px] shrink-0"
                  />

                  {/* Custom gradient color */}
                  <div className="size-8 shrink-0">
                    <AccentColorPicker
                      value={activeHex}
                      onChange={(hex) => {
                        setDraftBanner(null);
                        setDraftBannerPreset(hex);
                      }}
                      placement="bottom-end"
                      customColorLabel={t("playersEditorBannerColor")}
                      selectColorLabel={t("playersEditorBannerColor")}
                      renderCustomTrigger={({ triggerRef, open, toggle }) => (
                        <button
                          ref={triggerRef}
                          type="button"
                          title={t("playersEditorBannerColor")}
                          aria-label={t("playersEditorBannerColor")}
                          aria-expanded={open}
                          aria-pressed={isCustomBanner}
                          onClick={toggle}
                          style={
                            isCustomBanner
                              ? {
                                  background: resolveBannerBackground(
                                    draftBannerPreset,
                                    draftAvatarPalette,
                                    resolvedTheme
                                  ),
                                }
                              : undefined
                          }
                          className={`relative size-8 rounded-[9px] overflow-hidden transition-all cursor-pointer flex items-center justify-center ${
                            isCustomBanner
                              ? `${activeRing} text-white/90 light:text-black/70`
                              : open
                                ? "border border-(--border-strong) bg-ink/[0.1] text-(color:--text-primary)"
                                : inactiveTool
                          }`}
                        >
                          <Pipette
                            className={`w-3.5 h-3.5 ${
                              isCustomBanner
                                ? "drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] light:drop-shadow-none"
                                : ""
                            }`}
                          />
                        </button>
                      )}
                    />
                  </div>

                  {/* Custom image banner tile */}
                  <button
                    type="button"
                    title={t("playersEditorUploadBanner")}
                    aria-label={t("playersEditorUploadBanner")}
                    aria-pressed={Boolean(draftBanner)}
                    onClick={() => bannerUploadRef.current?.click()}
                    className={`group/upload relative size-8 shrink-0 rounded-[9px] overflow-hidden transition-all cursor-pointer flex items-center justify-center ${
                      draftBanner ? activeRing : inactiveTool
                    }`}
                  >
                    {draftBanner ? (
                      <>
                        <img
                          src={draftBanner}
                          alt=""
                          draggable={false}
                          className="w-full h-full object-cover select-none"
                        />
                        <span className="absolute inset-0 bg-black/45 opacity-0 group-hover/upload:opacity-100 flex items-center justify-center text-white transition-opacity">
                          <MenuIcon.ImagePlus
                            className="w-3.5 h-3.5"
                            strokeWidth={1.85}
                          />
                        </span>
                      </>
                    ) : (
                      <MenuIcon.ImagePlus
                        className="w-3.5 h-3.5"
                        strokeWidth={1.85}
                      />
                    )}
                  </button>
                </div>
              </FixedMenu>
            );
          })(),
          document.body
        )}

      {/* Profile Editor — Avatar Menu (shown when a custom avatar is active) */}
      {editorOpen &&
        editorAvatarMenuOpen &&
        createPortal(
          <FixedMenu
            ref={editorAvatarPopoverRef}
            anchorRef={editorAvatarBtnRef}
            align="left"
            aria-label={t("playersEditorAvatar")}
            className="z-[55] min-w-[164px]"
          >
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                setEditorAvatarMenuOpen(false);
                avatarUploadRef.current?.click();
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.ImagePlus
                className="size-4 text-(color:--text-muted) shrink-0"
                strokeWidth={1.85}
              />
              <span>{t("playersEditorChangeAvatar")}</span>
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                setDraftAvatarKind("skin");
                setEditorAvatarMenuOpen(false);
              }}
              className={MENU_ITEM}
            >
              <PlayerAvatar
                username={myUsername}
                account={activeAccount}
                skinHeadData={DEMO_HEADS.selfFallback}
                customAvatarData={null}
                size="2xs"
                className="size-4! rounded-[4px]! border-0!"
              />
              <span>{t("playersEditorRevertSkin")}</span>
            </button>
          </FixedMenu>,
          document.body
        )}

      {/* Profile Editor — Status Picker Popover */}
      {editorOpen &&
        editorStatusMenuOpen &&
        createPortal(
          <FixedMenu
            ref={editorStatusPopoverRef}
            anchorRef={editorStatusBtnRef}
            align="right"
            aria-label={t("playersEditorStatus")}
            className="z-[55] min-w-[168px]"
          >
            {(
              [
                {
                  id: "online",
                  label: t("playersStatusOnline"),
                  dot: "bg-tone-success",
                },
                {
                  id: "dnd",
                  label: t("playersStatusDnd"),
                  dot: "bg-tone-warn-icon",
                },
                {
                  id: "offline",
                  label: t("playersStatusOffline"),
                  dot: "border-[1.5px] border-(color:--text-muted)/70 bg-transparent",
                },
              ] as const
            ).map((st) => {
              const active = draftPresence === st.id;
              return (
                <button
                  key={st.id}
                  role="menuitemradio"
                  aria-checked={active}
                  type="button"
                  onClick={() => {
                    setDraftPresence(st.id);
                    setEditorStatusMenuOpen(false);
                  }}
                  className={`${MENU_ITEM} justify-between`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`size-2 rounded-full shrink-0 ${st.dot}`}
                    />
                    <span className="truncate">{st.label}</span>
                  </span>
                  {active && (
                    <Check className="size-3.5 text-(color:--text-primary) shrink-0" />
                  )}
                </button>
              );
            })}
          </FixedMenu>,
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
              className={`${MODAL_CARD} w-full max-w-[390px] max-h-full overflow-y-auto rift-scroll-viewport p-4 space-y-3 popover-enter`}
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
                <div className="space-y-1.5 max-h-[min(240px,calc(48vh/var(--app-preview-ratio,1)))] overflow-y-auto rift-scroll-viewport">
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
                          <span className="px-2 py-0.5 rounded-md bg-tone-success/15 text-tone-success text-[10.5px]">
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
      {(canPostOnWall || quoteTarget) && (
        <WallPostComposer
          open={composerOpen}
          onClose={() => {
            setComposerOpen(false);
            setQuoteTarget(null);
          }}
          onPublish={handlePublishPost}
          onDraftChange={setComposerHasDraft}
          quotedPost={quoteTarget}
          playerId={playerId}
          isMe={isMe}
          displayName={displayName}
          packs={packs}
          authToken={authToken}
          isMac={isMac}
        />
      )}

      {reportProfileOpen && remotePlayer && (
        <ReportModal
          targetType="player"
          targetId={remotePlayer.id}
          targetLabel={remotePlayer.username}
          onClose={() => setReportProfileOpen(false)}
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
