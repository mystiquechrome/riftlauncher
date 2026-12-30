import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Pen2Icon } from "@solar-icons/react/linear/pen-2";
import {
  Check,
  ChevronUp,
  FileText,
  Flame,
  Image as ImageIcon,
  ListFilter,
  Loader2,
  Package,
  RotateCcw,
  Users,
  X,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import { scrollBehavior } from "@/shared/motion";
import type { Account } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { ContentEmptyState } from "@/shared/ui/ContentEmptyState";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { ImageLightbox, type LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InlineSearchMorph } from "@/shared/ui/SearchMorph";
import { useSlidingIndicator } from "@/shared/ui/useSlidingIndicator";
import { BTN_PRIMARY, MENU_ITEM } from "@/shared/ui/ui";
import { DEMO_HEADS } from "@/features/players/demoArt";
import { PackStatusChip } from "@/features/players/PackStatusChip";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { ProfileWallPostCard } from "@/features/players/ProfileWallPostCard";
import { WallPostDetail } from "@/features/players/WallPostDetail";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import { useSocialStore } from "@/features/players/socialStore";
import {
  WallPostComposer,
  type WallPostComposerPayload,
} from "@/features/players/WallPostComposer";
import type { SharedModpack, WallPost } from "@/features/players/types";

type FeedScope = "all" | "following" | "friends";
type FeedSort = "recent" | "popular";
type FeedMediaFilter = "all" | "media" | "packs";

const PAGE_RENDER_STEP = 20;
const russianPluralRules = new Intl.PluralRules("ru");

function formatNewPostsLabel(count: number, lang: string): string {
  if (lang === "ru") {
    const plural = russianPluralRules.select(count);
    const word =
      plural === "one"
        ? "новая запись"
        : plural === "few"
          ? "новые записи"
          : "новых записей";
    return `${count} ${word}`;
  }
  return count === 1 ? "1 new post" : `${count} new posts`;
}

function postPopularityScore(post: WallPost): number {
  return post.likes * 2 + post.comments.length * 3;
}

interface FeedViewProps {
  activeAccount: Account | null;
}

export function FeedView({ activeAccount }: FeedViewProps) {
  const { t, lang } = useT();
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const feedScrollTopTick = useLauncherStore((s) => s.feedScrollTopTick);
  const feedPostId = useLauncherStore((s) => s.feedPostId);
  const setFeedPostId = useLauncherStore((s) => s.setFeedPostId);

  const myProfile = useSocialStore((s) => s.myProfile);
  const authToken = useSocialStore((s) => s.authToken);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const posts = useSocialStore((s) => s.posts);
  const connectionStatus = useSocialStore((s) => s.connectionStatus);
  const connectionError = useSocialStore((s) => s.connectionError);
  const hasConnectedOnce = useSocialStore((s) => s.hasConnectedOnce);
  const myUserId = useSocialStore((s) => s.myUserId);
  const isRetryingConnection = useSocialStore((s) => s.isRetrying);
  const feedHasMore = useSocialStore((s) => s.feedHasMore);
  const feedLoadingMore = useSocialStore((s) => s.feedLoadingMore);
  const activeFeedTag = useSocialStore((s) => s.activeFeedTag);
  const hiddenAuthorIds = useSocialStore((s) => s.hiddenAuthorIds);
  const blockedUserIds = useSocialStore((s) => s.blockedUserIds);

  const retryConnection = useSocialStore((s) => s.retryConnection);
  const markFeedSeen = useSocialStore((s) => s.markFeedSeen);
  const setActiveFeedTag = useSocialStore((s) => s.setActiveFeedTag);
  const loadOlderFeedPosts = useSocialStore((s) => s.loadOlderFeedPosts);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const openDiscover = useSocialStore((s) => s.openDiscover);
  const openPackDetail = useSocialStore((s) => s.openPackDetail);
  const createWallPost = useSocialStore((s) => s.createWallPost);
  const editWallPost = useSocialStore((s) => s.editWallPost);
  const deleteWallPost = useSocialStore((s) => s.deleteWallPost);
  const togglePostLike = useSocialStore((s) => s.togglePostLike);
  const addPostComment = useSocialStore((s) => s.addPostComment);
  const deletePostComment = useSocialStore((s) => s.deletePostComment);
  const toggleCommentLike = useSocialStore((s) => s.toggleCommentLike);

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

  const [scope, setScope] = useState<FeedScope>("all");
  const [sort, setSort] = useState<FeedSort>("recent");
  const [mediaFilter, setMediaFilter] = useState<FeedMediaFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [quoteTarget, setQuoteTarget] = useState<WallPost | null>(null);
  const [composerHasDraft, setComposerHasDraft] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_RENDER_STEP);
  const [pendingNewIds, setPendingNewIds] = useState<Set<string>>(() => new Set());
  const [shareTarget, setShareTarget] = useState<{
    postId: string;
    title: string;
  } | null>(null);
  const [lightbox, setLightbox] = useState<{
    images: LightboxImageItem[];
    index: number;
  } | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const scopeTrackRef = useRef<HTMLDivElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const isScrolledDownRef = useRef(false);
  const lastScrollTickRef = useRef(feedScrollTopTick);
  const knownPostIdsRef = useRef<Set<string> | null>(null);
  const newestKnownCreatedAtRef = useRef<string | null>(null);

  const scopeIndicator = useSlidingIndicator(scopeTrackRef, {
    activeKey: scope,
  });

  const myUsername = activeAccount?.username ?? "player";

  // Clear NavRail unread dot whenever the feed is open
  useEffect(() => {
    markFeedSeen();
  }, [markFeedSeen, posts.length]);

  // Close filter menu on outside click / Escape
  useEffect(() => {
    if (!filterMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !filterBtnRef.current?.contains(target) &&
        !filterMenuRef.current?.contains(target)
      ) {
        setFilterMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setFilterMenuOpen(false);
        filterBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [filterMenuOpen]);

  // ⌘F / Ctrl+F opens feed search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === "f" &&
        !feedPostId &&
        !composerOpen &&
        !shareTarget &&
        !lightbox &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        e.preventDefault();
        setFilterMenuOpen(false);
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [feedPostId, composerOpen, shareTarget, lightbox]);

  const scrollToTop = useCallback(() => {
    setPendingNewIds((prev) => (prev.size === 0 ? prev : new Set()));
    viewportRef.current?.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, []);

  // Clicking the active Feed icon in NavRail scrolls smoothly to top
  useEffect(() => {
    if (feedScrollTopTick === lastScrollTickRef.current) return;
    lastScrollTickRef.current = feedScrollTopTick;
    scrollToTop();
  }, [feedScrollTopTick, scrollToTop]);

  // Track scroll position to buffer live incoming posts when reading down the feed
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onScroll = () => {
      const top = vp.scrollTop;
      isScrolledDownRef.current = top > 140;
      if (top <= 40) {
        setPendingNewIds((prev) => (prev.size === 0 ? prev : new Set()));
      }
    };
    vp.addEventListener("scroll", onScroll, { passive: true });
    return () => vp.removeEventListener("scroll", onScroll);
  }, []);

  // Reset live-post tracking when switching accounts
  useEffect(() => {
    knownPostIdsRef.current = null;
    newestKnownCreatedAtRef.current = null;
    setPendingNewIds(new Set());
  }, [activeAccount?.id]);

  // Buffer incoming WebSocket posts from other users while scrolled down
  // (ignoring older posts appended via pagination)
  useEffect(() => {
    const regularPosts = posts.filter((p) => !p.searchOnly);
    if (regularPosts.length === 0) return;

    if (knownPostIdsRef.current === null) {
      knownPostIdsRef.current = new Set(regularPosts.map((p) => p.id));
      let latest = regularPosts[0].createdAt;
      for (const p of regularPosts) {
        if (p.createdAt > latest) latest = p.createdAt;
      }
      newestKnownCreatedAtRef.current = latest;
      return;
    }

    const known = knownPostIdsRef.current;
    const prevLatest = newestKnownCreatedAtRef.current;
    let nextLatest = prevLatest;
    const newlyArrivedFromOthers: string[] = [];

    for (const post of regularPosts) {
      if (!known.has(post.id)) {
        known.add(post.id);
        const isNewerThanTop =
          prevLatest !== null && post.createdAt > prevLatest;
        if (post.authorId !== "me" && isNewerThanTop) {
          newlyArrivedFromOthers.push(post.id);
        }
      }
      if (nextLatest === null || post.createdAt > nextLatest) {
        nextLatest = post.createdAt;
      }
    }
    newestKnownCreatedAtRef.current = nextLatest;

    if (newlyArrivedFromOthers.length > 0 && isScrolledDownRef.current) {
      setPendingNewIds((prev) => {
        const next = new Set(prev);
        for (const id of newlyArrivedFromOthers) next.add(id);
        return next;
      });
    }
  }, [posts]);

  const friendIds = useMemo(() => {
    const set = new Set<string>();
    for (const p of players) {
      if (p.relation === "friend") set.add(p.id);
    }
    return set;
  }, [players]);

  const followingIds = useMemo(() => {
    const set = new Set<string>();
    for (const p of players) {
      if (p.isFollowing) set.add(p.id);
    }
    return set;
  }, [players]);

  const hiddenSet = useMemo(() => new Set(hiddenAuthorIds), [hiddenAuthorIds]);
  const blockedSet = useMemo(() => new Set(blockedUserIds), [blockedUserIds]);

  const popularTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of posts) {
      if (p.searchOnly || hiddenSet.has(p.authorId) || blockedSet.has(p.authorId)) continue;
      for (const tag of p.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 6)
      .map(([tag]) => tag);
  }, [posts, hiddenSet, blockedSet]);

  const packsById = useMemo(
    () => new Map(packs.map((p) => [p.id, p])),
    [packs]
  );

  const playerNamesById = useMemo(() => {
    const map = new Map<string, string>();
    map.set("me", myUsername);
    for (const p of players) {
      map.set(p.id, p.username);
    }
    return map;
  }, [players, myUsername]);

  const searchTerm = searchOpen ? searchQuery.trim().toLowerCase() : "";

  const matchesCurrentCriteria = useCallback(
    (post: WallPost) => {
      if (post.searchOnly) return false;
      if (hiddenSet.has(post.authorId) || blockedSet.has(post.authorId)) {
        return false;
      }

      if (scope === "friends") {
        const fromFriend = friendIds.has(post.authorId);
        const onFriendWall = Boolean(
          post.wallOwnerId && friendIds.has(post.wallOwnerId)
        );
        if (!fromFriend && !onFriendWall) return false;
      } else if (scope === "following") {
        if (post.authorId !== "me" && !followingIds.has(post.authorId)) {
          return false;
        }
      }

      if (activeFeedTag) {
        const tagMatch =
          (post.tags ?? []).includes(activeFeedTag) ||
          post.text.toLowerCase().includes(`#${activeFeedTag}`);
        if (!tagMatch) return false;
      }

      if (mediaFilter === "media") {
        if (post.images.length === 0 && (post.videos?.length ?? 0) === 0) {
          return false;
        }
      } else if (mediaFilter === "packs") {
        if (!post.attachedPackId || !packsById.has(post.attachedPackId)) {
          return false;
        }
      }

      if (searchTerm) {
        const authorName = playerNamesById.get(post.authorId) ?? post.authorId;
        const ownerName = post.wallOwnerId
          ? playerNamesById.get(post.wallOwnerId) ?? post.wallOwnerId
          : "";
        const packName = post.attachedPackId
          ? packsById.get(post.attachedPackId)?.name ?? ""
          : "";
        const haystack =
          post.text.toLowerCase().includes(searchTerm) ||
          authorName.toLowerCase().includes(searchTerm) ||
          ownerName.toLowerCase().includes(searchTerm) ||
          packName.toLowerCase().includes(searchTerm);
        if (!haystack) return false;
      }

      return true;
    },
    [
      scope,
      friendIds,
      followingIds,
      hiddenSet,
      blockedSet,
      activeFeedTag,
      mediaFilter,
      packsById,
      searchTerm,
      playerNamesById,
    ]
  );

  const pendingMatchingCount = useMemo(() => {
    if (pendingNewIds.size === 0) return 0;
    let count = 0;
    for (const post of posts) {
      if (pendingNewIds.has(post.id) && matchesCurrentCriteria(post)) {
        count += 1;
      }
    }
    return count;
  }, [posts, pendingNewIds, matchesCurrentCriteria]);

  const filteredPosts = useMemo(() => {
    const list = posts.filter(
      (post) => !pendingNewIds.has(post.id) && matchesCurrentCriteria(post)
    );
    if (sort === "popular") {
      return [...list].sort(
        (a, b) =>
          postPopularityScore(b) - postPopularityScore(a) ||
          b.createdAt.localeCompare(a.createdAt) ||
          b.id.localeCompare(a.id)
      );
    }
    return [...list].sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
    );
  }, [posts, pendingNewIds, matchesCurrentCriteria, sort]);

  // Reset pagination step and scroll top when switching feed mode/filter/sort
  useEffect(() => {
    setVisibleLimit(PAGE_RENDER_STEP);
    setPendingNewIds((prev) => (prev.size === 0 ? prev : new Set()));
    viewportRef.current?.scrollTo({ top: 0 });
  }, [scope, sort, mediaFilter, searchTerm, activeFeedTag]);

  const renderedPosts = useMemo(
    () => filteredPosts.slice(0, visibleLimit),
    [filteredPosts, visibleLimit]
  );
  const hasMoreLocal = visibleLimit < filteredPosts.length;
  const canLoadMore = hasMoreLocal || (feedHasMore && !searchTerm);

  // Auto-load next slice when sentinel enters view
  useEffect(() => {
    if (!canLoadMore) return;
    const sentinel = sentinelRef.current;
    const root = viewportRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (hasMoreLocal) {
          setVisibleLimit((prev) => prev + PAGE_RENDER_STEP);
        } else if (feedHasMore && !feedLoadingMore && !searchTerm) {
          void loadOlderFeedPosts({ scope, tag: activeFeedTag });
        }
      },
      { root, rootMargin: "320px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    canLoadMore,
    hasMoreLocal,
    feedHasMore,
    feedLoadingMore,
    searchTerm,
    scope,
    activeFeedTag,
    loadOlderFeedPosts,
  ]);

  const handleOpenProfile = useCallback(
    (playerId: string) => {
      openPlayerProfile(playerId);
      setPanelMode("players");
    },
    [openPlayerProfile, setPanelMode]
  );

  const handleOpenPack = useCallback(
    (packId: string) => {
      openPackDetail(packId);
      setPanelMode("players");
    },
    [openPackDetail, setPanelMode]
  );

  const handleOpenPost = useCallback(
    (postId: string) => {
      setFeedPostId(postId);
    },
    [setFeedPostId]
  );

  const handleOpenDiscover = useCallback(() => {
    openDiscover();
    setPanelMode("players");
  }, [openDiscover, setPanelMode]);

  const handlePublishPost = useCallback(
    (payload: WallPostComposerPayload) => {
      createWallPost({
        ...payload,
        wallOwnerId: "me",
      });
      if (scope === "friends") setScope("all");
      if (
        mediaFilter === "media" &&
        payload.images.length === 0 &&
        payload.videos.length === 0
      ) {
        setMediaFilter("all");
      } else if (mediaFilter === "packs" && !payload.attachedPackId) {
        setMediaFilter("all");
      }
      if (searchOpen) {
        setSearchOpen(false);
        setSearchQuery("");
      }
      setPendingNewIds(new Set());
      window.requestAnimationFrame(() => {
        viewportRef.current?.scrollTo({ top: 0, behavior: scrollBehavior() });
      });
    },
    [createWallPost, scope, mediaFilter, searchOpen]
  );

  const renderPackChip = useCallback(
    (pack: SharedModpack) => <PackStatusChip pack={pack} />,
    []
  );

  const hasExtraFilter =
    sort !== "recent" || mediaFilter !== "all" || Boolean(activeFeedTag);
  const isErrorState =
    connectionStatus === "error" && !myUserId && Boolean(activeAccount);
  const isInitialLoading =
    connectionStatus === "connecting" &&
    !hasConnectedOnce &&
    posts.length === 0;

  if (isErrorState) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-4 px-6">
        <div className="w-11 h-11 rounded-2xl bg-red-500/12 border border-red-500/25 text-tone-danger flex items-center justify-center mb-3.5">
          {isRetryingConnection ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <RotateCcw className="w-5 h-5" />
          )}
        </div>
        <h1 className="text-[16px] font-semibold text-(color:--text-primary)">
          {lang === "ru"
            ? "нет соединения с сервером Rift"
            : "no connection to Rift server"}
        </h1>
        <p className="mt-1.5 text-[12px] text-(color:--text-muted) max-w-sm">
          {t("connectionReconnectingHint")}
        </p>
        {connectionError && connectionError !== "offline" && (
          <p className="mt-1 text-[11px] text-(color:--text-muted)/70 max-w-sm">
            {connectionError}
          </p>
        )}
        <button
          type="button"
          disabled={isRetryingConnection}
          onClick={() => void retryConnection()}
          className={`mt-4 ${BTN_PRIMARY} disabled:opacity-50`}
        >
          {t("connectionRetry")}
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-full flex flex-col min-h-0">
      {feedPostId && (
        <WallPostDetail
          postId={feedPostId}
          activeAccount={activeAccount}
          onBack={() => setFeedPostId(null)}
          onOpenProfile={handleOpenProfile}
          onOpenPack={handleOpenPack}
          motion="drill-in"
        />
      )}
      <div
        className={
          feedPostId
            ? "hidden"
            : "relative h-full flex flex-col min-h-0"
        }
      >
      {/* Floating transparent progressive-blur feed header */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 px-4 pt-3.5 pb-2">
        <div aria-hidden="true" className="chat-header-blur pointer-events-none">
          <span className="chat-header-blur-layer" data-step="1" />
          <span className="chat-header-blur-layer" data-step="2" />
          <span className="chat-header-blur-layer" data-step="3" />
        </div>

        <div className="relative mx-auto w-full max-w-[640px] flex items-center justify-between gap-2 min-h-[36px]">
          {/* Scope segmented pill: all (default) / friends */}
          <div
            ref={scopeTrackRef}
            role="tablist"
            aria-label={t("feedTitle")}
            className="pointer-events-auto relative inline-flex items-center p-[3px] rounded-xl bg-(--bg-recessed) shrink-0"
          >
            <span
              aria-hidden="true"
              data-animate={scopeIndicator.animate ? "true" : undefined}
              style={scopeIndicator.style}
              className="sliding-pill rounded-[9px] bg-(--bg-selected) shadow-[inset_0_1px_0_var(--bevel-subtle)]"
            />
            {(
              [
                { key: "all" as const, label: t("feedScopeAll") },
                { key: "following" as const, label: t("feedScopeFollowing") },
                { key: "friends" as const, label: t("feedScopeFriends") },
              ]
            ).map((tab) => {
              const active = scope === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-pill-key={tab.key}
                  onClick={() => {
                    if (active) {
                      scrollToTop();
                    } else {
                      setScope(tab.key);
                    }
                  }}
                  className={`relative z-[1] h-7 px-3 rounded-[9px] text-[12.5px] leading-none font-medium inline-flex items-center justify-center transition-colors cursor-pointer select-none ${
                    active
                      ? `text-(color:--text-primary) ${
                          scopeIndicator.showFallback
                            ? "bg-(--bg-selected) shadow-[inset_0_1px_0_var(--bevel-subtle)]"
                            : ""
                        }`
                      : "text-(color:--text-muted) hover:text-(color:--text-secondary)"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Right actions: search morph, filter/sort menu, compose */}
          <div className="pointer-events-auto flex items-center gap-1 shrink-0">
            <InlineSearchMorph
              open={searchOpen}
              onOpenChange={setSearchOpen}
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder={t("feedSearchPlaceholder")}
              variant="ghost"
              size="md"
              expandedWidth="min(230px, 44cqw)"
            />

            <button
              ref={filterBtnRef}
              type="button"
              onClick={() => setFilterMenuOpen((v) => !v)}
              title={t("feedFilterLabel")}
              aria-label={t("feedFilterLabel")}
              aria-haspopup="menu"
              aria-expanded={filterMenuOpen}
              className="profile-action relative"
            >
              <ListFilter aria-hidden="true" className="size-[18px]" />
              {hasExtraFilter && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent ring-2 ring-(--bg-panel)"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              title={t("feedComposeBtn")}
              aria-label={t("feedComposeBtn")}
              aria-haspopup="dialog"
              aria-expanded={composerOpen}
              className="profile-action relative"
            >
              <Pen2Icon aria-hidden="true" className="size-5" strokeWidth={1.8} />
              {composerHasDraft && !composerOpen && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent ring-2 ring-(--bg-panel)"
                />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Filter & sort dropdown menu */}
      {filterMenuOpen &&
        createPortal(
          <FixedMenu
            ref={filterMenuRef}
            anchorRef={filterBtnRef}
            aria-label={t("feedFilterLabel")}
            className="min-w-[184px]"
          >
            <div className="px-2.5 pt-1 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/75 select-none">
              {t("feedSortLabel")}
            </div>
            {(
              [
                { key: "recent" as const, label: t("feedSortRecent") },
                { key: "popular" as const, label: t("feedSortPopular") },
              ]
            ).map((opt) => (
              <button
                key={opt.key}
                role="menuitemradio"
                aria-checked={sort === opt.key}
                type="button"
                onClick={() => {
                  setSort(opt.key);
                  setFilterMenuOpen(false);
                }}
                className={`${MENU_ITEM} justify-between`}
              >
                <span>{opt.label}</span>
                {sort === opt.key && (
                  <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                )}
              </button>
            ))}

            <div className="h-px bg-(--border-subtle) mx-1.5 my-1" />

            <div className="px-2.5 pt-1 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/75 select-none">
              {t("feedFilterLabel")}
            </div>
            {(
              [
                { key: "all" as const, label: t("feedFilterAll") },
                { key: "media" as const, label: t("feedFilterMedia") },
                { key: "packs" as const, label: t("feedFilterPacks") },
              ]
            ).map((opt) => (
              <button
                key={opt.key}
                role="menuitemradio"
                aria-checked={mediaFilter === opt.key}
                type="button"
                onClick={() => {
                  setMediaFilter(opt.key);
                  setFilterMenuOpen(false);
                }}
                className={`${MENU_ITEM} justify-between`}
              >
                <span>{opt.label}</span>
                {mediaFilter === opt.key && (
                  <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                )}
              </button>
            ))}
          </FixedMenu>,
          document.body
        )}

      {/* Live floating pill when new posts arrive while scrolled down */}
      {pendingMatchingCount > 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-[58px] z-20 flex justify-center px-4">
          <button
            type="button"
            onClick={scrollToTop}
            className="pointer-events-auto h-8 px-3.5 rounded-full bg-accent hover:bg-accent-hover text-on-accent btn-bevel shadow-(--shadow-floating) text-[12px] font-semibold inline-flex items-center gap-1.5 transition-[background-color,transform] active:scale-[0.97] cursor-pointer popover-enter"
          >
            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
            <span>{formatNewPostsLabel(pendingMatchingCount, lang)}</span>
          </button>
        </div>
      )}

      {/* Full-width scrollable feed column */}
      <ScrollArea
        viewportRef={viewportRef}
        className="flex-1 min-h-0"
        contentClassName="@container min-h-full flex flex-col"
        trackInsetTop={60}
        trackInsetBottom={14}
      >
        <div className="mx-auto w-full max-w-[640px] px-4 pt-[62px] pb-8 flex-1 flex flex-col gap-3 min-w-0">
          {/* Active non-default filter / sort / tag chips */}
          {(hasExtraFilter || (!searchTerm && popularTags.length > 0)) && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {activeFeedTag && (
                <button
                  type="button"
                  onClick={() => setActiveFeedTag(null)}
                  className="h-6.5 px-2.5 rounded-full bg-accent/[0.14] hover:bg-accent/[0.2] text-accent-text text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span>#{activeFeedTag}</span>
                  <X className="w-3 h-3 opacity-75 shrink-0" />
                </button>
              )}
              {sort === "popular" && (
                <button
                  type="button"
                  onClick={() => setSort("recent")}
                  className="h-6.5 px-2.5 rounded-full bg-accent/[0.12] hover:bg-accent/[0.18] text-accent-text text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Flame className="w-3 h-3 shrink-0" />
                  <span>{t("feedSortPopular")}</span>
                  <X className="w-3 h-3 opacity-75 shrink-0" />
                </button>
              )}
              {mediaFilter !== "all" && (
                <button
                  type="button"
                  onClick={() => setMediaFilter("all")}
                  className="h-6.5 px-2.5 rounded-full bg-accent/[0.12] hover:bg-accent/[0.18] text-accent-text text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {mediaFilter === "media" ? (
                    <ImageIcon className="w-3 h-3 shrink-0" />
                  ) : (
                    <Package className="w-3 h-3 shrink-0" />
                  )}
                  <span>
                    {mediaFilter === "media"
                      ? t("feedFilterMedia")
                      : t("feedFilterPacks")}
                  </span>
                  <X className="w-3 h-3 opacity-75 shrink-0" />
                </button>
              )}
              {!activeFeedTag &&
                !searchTerm &&
                popularTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setActiveFeedTag(tag)}
                    className="h-6.5 px-2.5 rounded-full bg-ink/[0.045] hover:bg-ink/[0.09] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[11.5px] font-medium transition-colors cursor-pointer"
                  >
                    #{tag}
                  </button>
                ))}
            </div>
          )}

          {/* Minimal quick-compose bar */}
          {!searchTerm && !isInitialLoading && (
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="group w-full rounded-2xl bg-ink/[0.025] hover:bg-ink/[0.045] px-3.5 py-2.5 flex items-center gap-2.5 text-left transition-colors cursor-pointer"
            >
              <PlayerAvatar
                username={myUsername}
                account={activeAccount}
                skinHeadData={DEMO_HEADS.selfFallback}
                customAvatarData={myProfile.customAvatarData}
                size="sm"
              />
              <span
                className={`flex-1 min-w-0 truncate text-[13px] ${
                  composerHasDraft
                    ? "text-accent-text font-medium"
                    : "text-(color:--text-muted) group-hover:text-(color:--text-secondary) transition-colors"
                }`}
              >
                {composerHasDraft
                  ? t("feedComposeDraft")
                  : t("feedComposePrompt")}
              </span>
              <span
                aria-hidden="true"
                className="flex items-center gap-2 text-(color:--text-muted)/50 group-hover:text-(color:--text-muted) transition-colors shrink-0 pr-0.5"
              >
                <ImageIcon className="w-4 h-4" />
                <Package className="w-4 h-4" />
              </span>
            </button>
          )}

          {/* Feed body states */}
          {isInitialLoading ? (
            <div className="space-y-3 animate-pulse">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="rounded-2xl bg-ink/[0.025] p-3.5 space-y-3"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-ink/[0.06]" />
                    <div className="space-y-1.5">
                      <div className="h-3 w-28 rounded-md bg-ink/[0.07]" />
                      <div className="h-2.5 w-16 rounded-md bg-ink/[0.045]" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="h-3 w-full rounded-md bg-ink/[0.05]" />
                    <div className="h-3 w-3/4 rounded-md bg-ink/[0.04]" />
                  </div>
                  {idx === 0 && (
                    <div className="h-44 w-full rounded-xl bg-ink/[0.04]" />
                  )}
                </div>
              ))}
            </div>
          ) : renderedPosts.length === 0 ? (
            searchTerm || hasExtraFilter ? (
              <div
                role="status"
                className="flex-1 min-h-[220px] flex flex-col items-center justify-center gap-2 text-[12.5px] text-(color:--text-muted) py-8"
              >
                <span>{t("nothingFound")}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchOpen(false);
                    setSort("recent");
                    setMediaFilter("all");
                    setActiveFeedTag(null);
                  }}
                  className="h-7.5 px-3 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.1] text-[12px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                >
                  {t("resetFilter")}
                </button>
              </div>
            ) : scope === "friends" ? (
              friendIds.size === 0 ? (
                <ContentEmptyState
                  icon={<Users size={28} />}
                  title={t("feedEmptyNoFriends")}
                  primaryLabel={t("playersFindPlayer")}
                  onPrimaryAction={handleOpenDiscover}
                />
              ) : (
                <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center px-6 py-8">
                  <div className="text-(color:--text-muted)/55 mb-2.5">
                    <FileText size={28} />
                  </div>
                  <p className="text-[13.5px] font-medium text-(color:--text-secondary) tracking-[-0.01em]">
                    {t("feedEmptyFriends")}
                  </p>
                  <button
                    type="button"
                    onClick={() => setScope("all")}
                    className="mt-3.5 h-8 px-3.5 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.1] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12px] leading-none font-medium inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {t("feedShowAllPosts")}
                  </button>
                </div>
              )
            ) : (
              <ContentEmptyState
                icon={<FileText size={28} />}
                title={t("feedEmptyAll")}
                primaryLabel={t("feedWritePost")}
                onPrimaryAction={() => setComposerOpen(true)}
              />
            )
          ) : (
            <>
              <div
                key={`${scope}-${sort}-${mediaFilter}`}
                data-view-motion="fade"
                className="flex flex-col gap-3"
              >
                {renderedPosts.map((post) => {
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
                      renderPackStatusChip={renderPackChip}
                      onOpenPost={handleOpenPost}
                      onOpenProfile={handleOpenProfile}
                      onOpenPack={handleOpenPack}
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
                      onTagClick={(tag) => setActiveFeedTag(tag)}
                      onSharePost={(p) =>
                        setShareTarget({
                          postId: p.id,
                          title:
                            p.text.slice(0, 64) || t("playersWallSharedPost"),
                        })
                      }
                      onOpenLightbox={(images, index) =>
                        setLightbox({ images, index })
                      }
                    />
                  );
                })}
              </div>

              {canLoadMore && (
                <div
                  ref={sentinelRef}
                  className="py-4 flex items-center justify-center text-[12px] text-(color:--text-muted)"
                >
                  {feedLoadingMore && (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{t("feedLoadingMore")}</span>
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>

      {/* Post composer */}
      <WallPostComposer
        open={composerOpen}
        onClose={() => {
          setComposerOpen(false);
          setQuoteTarget(null);
        }}
        onPublish={handlePublishPost}
        onDraftChange={setComposerHasDraft}
        playerId="me"
        isMe
        displayName={myUsername}
        packs={packs}
        authToken={authToken}
        isMac={isMac}
        quotedPost={quoteTarget}
      />

      {/* Share post to chat modal */}
      {shareTarget && (
        <ShareToFriendModal
          postId={shareTarget.postId}
          title={shareTarget.title}
          navigateToChat={false}
          onClose={() => setShareTarget(null)}
        />
      )}

      {/* Fullscreen media lightbox */}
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
    </div>
  );
}
