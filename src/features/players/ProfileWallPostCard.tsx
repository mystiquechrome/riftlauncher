import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Ban,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Flag,
  Forward,
  Heart,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Repeat,
  Send,
  Trash2,
  Video,
  X,
} from "@/shared/ui/icons";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { MENU_ITEM, MENU_ITEM_DANGER } from "@/shared/ui/ui";
import type { Account } from "@/shared/types";
import type { LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import { useLauncherStore, useT } from "@/app/store";
import { resolveRiftMediaUrl } from "@/features/players/backendApi";
import { DEMO_HEADS } from "@/features/players/demoArt";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { RichSocialText } from "@/features/players/RichSocialText";
import { ReportModal } from "@/features/players/ReportModal";
import {
  buildPostShareLink,
  findMentionQueryBeforeCursor,
  formatModCount,
} from "@/features/players/socialText";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";
import { WallPostEditor } from "@/features/players/WallPostEditor";
import { sanitizeWallPostHtml, WALL_POST_TEXT_LAYOUT, type WallPostText } from "@/features/players/wallPostText";
import type {
  MediaVideo,
  MyProfileSettings,
  PlayerProfile,
  SharedModpack,
  WallComment,
  WallPost,
  WallPostImage,
} from "@/features/players/types";

const COMMENTS_COLLAPSE_THRESHOLD = 2;
const COMMENTS_PREVIEW_LIMIT = 2;
const russianPluralRules = new Intl.PluralRules("ru");

function formatBytesMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatRepliesToggleLabel(count: number, lang: string): string {
  if (lang === "ru") {
    const plural = russianPluralRules.select(count);
    const word = plural === "one" ? "ответ" : plural === "few" ? "ответа" : "ответов";
    return `показать ${count} ${word}`;
  }
  return count === 1 ? "view 1 reply" : `view ${count} replies`;
}

function formatMoreCommentsLabel(count: number, lang: string): string {
  if (lang === "ru") {
    const plural = russianPluralRules.select(count);
    const word = plural === "one" ? "комментарий" : plural === "few" ? "комментария" : "комментариев";
    return `ещё ${count} ${word}`;
  }
  return `${count} more ${count === 1 ? "comment" : "comments"}`;
}

interface CommentReply {
  parentId: string;
  replyToId: string;
  draft: string;
}

interface ProfileWallPostCardProps {
  post: WallPost;
  variant?: "card" | "detail";
  isOwnWall: boolean;
  fullWidth?: boolean;
  showWallTarget?: boolean;
  myUsername: string;
  activeAccount: Account | null;
  myProfile: MyProfileSettings;
  players: PlayerProfile[];
  attachedPack: SharedModpack | null;
  renderPackStatusChip: (pack: SharedModpack) => React.ReactNode;
  onOpenPost?: (postId: string) => void;
  onOpenProfile: (playerId: string) => void;
  onOpenPack: (packId: string) => void;
  onEditPost?: (
    postId: string,
    text: string,
    formattedHtml?: string | null,
    images?: WallPostImage[],
    videos?: MediaVideo[]
  ) => void;
  onDeletePost: (postId: string) => void;
  onTogglePostLike: (postId: string) => void;
  onAddComment: (
    postId: string,
    text: string,
    reply?: { parentId?: string | null; replyToId?: string | null }
  ) => void;
  onDeleteComment?: (postId: string, commentId: string) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onSharePost: (post: WallPost) => void;
  onQuotePost?: (post: WallPost) => void;
  onTagClick?: (tag: string) => void;
  onOpenLightbox: (images: LightboxImageItem[], index: number) => void;
}

export function ProfileWallPostCard({
  post,
  variant = "card",
  isOwnWall,
  fullWidth = false,
  showWallTarget = false,
  myUsername,
  activeAccount,
  myProfile,
  players,
  attachedPack,
  renderPackStatusChip,
  onOpenPost,
  onOpenProfile,
  onOpenPack,
  onEditPost,
  onDeletePost,
  onTogglePostLike,
  onAddComment,
  onDeleteComment,
  onToggleCommentLike,
  onSharePost,
  onQuotePost,
  onTagClick,
  onOpenLightbox,
}: ProfileWallPostCardProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const allPosts = useSocialStore((s) => s.posts);
  const togglePostPin = useSocialStore((s) => s.togglePostPin);
  const togglePostRepost = useSocialStore((s) => s.togglePostRepost);
  const togglePostBookmark = useSocialStore((s) => s.togglePostBookmark);
  const hideAuthor = useSocialStore((s) => s.hideAuthor);
  const unhideAuthor = useSocialStore((s) => s.unhideAuthor);
  const blockPlayer = useSocialStore((s) => s.blockPlayer);
  const hiddenAuthorIds = useSocialStore((s) => s.hiddenAuthorIds);
  const bookmarkedPostIds = useSocialStore((s) => s.bookmarkedPostIds);
  const isDetail = variant === "detail";
  const [repostMenuOpen, setRepostMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    type: "post" | "comment" | "player";
    id: string;
    label: string;
  } | null>(null);
  const [mentionQuery, setMentionQuery] = useState<{ start: number; query: string } | null>(null);
  const repostBtnRef = useRef<HTMLButtonElement>(null);
  const repostMenuRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const shareBtnRef = useRef<HTMLButtonElement>(null);
  const shareMenuRef = useRef<HTMLDivElement>(null);
  const [commentsOpen, setCommentsOpen] = useState(isDetail || post.comments.length > 0);
  const [commentsExpanded, setCommentsExpanded] = useState(isDetail);
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({});
  const [commentReply, setCommentReply] = useState<CommentReply | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [editingPost, setEditingPost] = useState(false);
  const [editPostDraft, setEditPostDraft] = useState<WallPostText>({ text: post.text });
  const [editImages, setEditImages] = useState<Array<{ key: string; image: WallPostImage }>>([]);
  const [editVideos, setEditVideos] = useState<Array<{ key: string; video: MediaVideo }>>([]);
  const [removedImageKeys, setRemovedImageKeys] = useState<Set<string>>(() => new Set());
  const [exitingImageKeys, setExitingImageKeys] = useState<Set<string>>(() => new Set());
  const [removedVideoKeys, setRemovedVideoKeys] = useState<Set<string>>(() => new Set());
  const [exitingVideoKeys, setExitingVideoKeys] = useState<Set<string>>(() => new Set());
  const imageTimersRef = useRef<Set<number>>(new Set());
  const videoTimersRef = useRef<Set<number>>(new Set());
  const cardRef = useRef<HTMLElement>(null);
  const commentInputRef = useRef<HTMLInputElement>(null);
  const replyInputRef = useRef<HTMLInputElement>(null);
  const replyButtonRef = useRef<HTMLButtonElement>(null);
  const commentsListId = useId();
  const replyFormId = useId();
  const formattedHtml = useMemo(() => sanitizeWallPostHtml(post.formattedHtml), [post.formattedHtml]);
  const canEdit = post.authorId === "me" && Boolean(onEditPost);
  const isBookmarked = Boolean(post.bookmarkedByMe || bookmarkedPostIds.includes(post.id));
  const isAuthorHidden = post.authorId !== "me" && hiddenAuthorIds.includes(post.authorId);
  const quotedPost = useMemo(() => {
    if (!post.repostOfId) return null;
    return allPosts.find((p) => p.id === post.repostOfId) ?? null;
  }, [allPosts, post.repostOfId]);
  const isPureRepost =
    Boolean(post.repostOfId) &&
    !post.text.trim() &&
    post.images.length === 0 &&
    (post.videos?.length ?? 0) === 0 &&
    !post.attachedPackId;

  const mentionSuggestions = useMemo(() => {
    if (!mentionQuery) return [];
    const q = mentionQuery.query.toLowerCase();
    return players
      .filter((pl) => !q || pl.username.toLowerCase().includes(q))
      .slice(0, 5);
  }, [mentionQuery, players]);

  useEffect(() => {
    if (!repostMenuOpen && !moreMenuOpen && !shareMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        repostMenuOpen &&
        !repostBtnRef.current?.contains(target) &&
        !repostMenuRef.current?.contains(target)
      ) {
        setRepostMenuOpen(false);
      }
      if (
        moreMenuOpen &&
        !moreBtnRef.current?.contains(target) &&
        !moreMenuRef.current?.contains(target)
      ) {
        setMoreMenuOpen(false);
      }
      if (
        shareMenuOpen &&
        !shareBtnRef.current?.contains(target) &&
        !shareMenuRef.current?.contains(target)
      ) {
        setShareMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRepostMenuOpen(false);
        setMoreMenuOpen(false);
        setShareMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [repostMenuOpen, moreMenuOpen, shareMenuOpen]);

  const handleCopyPostLink = async () => {
    try {
      await navigator.clipboard.writeText(buildPostShareLink(post.id));
      pushToast(t("postLinkCopied"));
    } catch {
      // ignore
    }
  };

  const clearImageTimers = () => {
    for (const timer of imageTimersRef.current) window.clearTimeout(timer);
    imageTimersRef.current.clear();
  };

  const clearVideoTimers = () => {
    for (const timer of videoTimersRef.current) window.clearTimeout(timer);
    videoTimersRef.current.clear();
  };

  const clearAllMediaTimers = () => {
    clearImageTimers();
    clearVideoTimers();
  };

  useEffect(() => clearAllMediaTimers, []);

  const startPostEdit = () => {
    clearAllMediaTimers();
    setEditPostDraft({ text: post.text, formattedHtml: post.formattedHtml });
    setEditImages(post.images.map((image, idx) => ({ key: `img-${idx}`, image })));
    setEditVideos((post.videos ?? []).map((video, idx) => ({ key: `vid-${idx}`, video })));
    setRemovedImageKeys(new Set());
    setExitingImageKeys(new Set());
    setRemovedVideoKeys(new Set());
    setExitingVideoKeys(new Set());
    setEditingPost(true);
  };

  const cancelPostEdit = () => {
    clearAllMediaTimers();
    setExitingImageKeys(new Set());
    setRemovedImageKeys(new Set());
    setExitingVideoKeys(new Set());
    setRemovedVideoKeys(new Set());
    setEditingPost(false);
  };

  const activeEditImages = useMemo(
    () =>
      editImages
        .filter((item) => !removedImageKeys.has(item.key) && !exitingImageKeys.has(item.key))
        .map((item) => item.image),
    [editImages, removedImageKeys, exitingImageKeys]
  );

  const activeEditVideos = useMemo(
    () =>
      editVideos
        .filter((item) => !removedVideoKeys.has(item.key) && !exitingVideoKeys.has(item.key))
        .map((item) => item.video),
    [editVideos, removedVideoKeys, exitingVideoKeys]
  );

  const renderedImages = useMemo(
    () =>
      editingPost
        ? editImages.filter((item) => !removedImageKeys.has(item.key))
        : post.images.map((image, idx) => ({ key: `img-${idx}`, image })),
    [editingPost, editImages, removedImageKeys, post.images]
  );

  const renderedVideos = useMemo(
    () =>
      editingPost
        ? editVideos.filter((item) => !removedVideoKeys.has(item.key))
        : (post.videos ?? []).map((video, idx) => ({ key: `vid-${idx}`, video })),
    [editingPost, editVideos, removedVideoKeys, post.videos]
  );

  const imagesCollapsed = editingPost && activeEditImages.length === 0;
  const videosCollapsed = editingPost && activeEditVideos.length === 0;

  const canSavePostEdit = Boolean(
    editPostDraft.text.trim() ||
    activeEditImages.length > 0 ||
    activeEditVideos.length > 0 ||
    attachedPack !== null
  );

  const removeEditImage = (key: string) => {
    if (!editingPost || exitingImageKeys.has(key) || removedImageKeys.has(key)) return;
    const remainingCount = editImages.filter(
      (item) =>
        item.key !== key &&
        !removedImageKeys.has(item.key) &&
        !exitingImageKeys.has(item.key)
    ).length;

    if (remainingCount === 0) {
      clearImageTimers();
      setExitingImageKeys((prev) => new Set(prev).add(key));
      return;
    }

    setExitingImageKeys((prev) => new Set(prev).add(key));
    const timer = window.setTimeout(() => {
      imageTimersRef.current.delete(timer);
      setRemovedImageKeys((prev) => new Set(prev).add(key));
      setExitingImageKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 180);
    imageTimersRef.current.add(timer);
  };

  const removeEditVideo = (key: string) => {
    if (!editingPost || exitingVideoKeys.has(key) || removedVideoKeys.has(key)) return;
    const remainingCount = editVideos.filter(
      (item) =>
        item.key !== key &&
        !removedVideoKeys.has(item.key) &&
        !exitingVideoKeys.has(item.key)
    ).length;

    if (remainingCount === 0) {
      clearVideoTimers();
      setExitingVideoKeys((prev) => new Set(prev).add(key));
      return;
    }

    setExitingVideoKeys((prev) => new Set(prev).add(key));
    const timer = window.setTimeout(() => {
      videoTimersRef.current.delete(timer);
      setRemovedVideoKeys((prev) => new Set(prev).add(key));
      setExitingVideoKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 180);
    videoTimersRef.current.add(timer);
  };

  const savePostEdit = () => {
    const nextText = editPostDraft.text.trim();
    const nextFormattedHtml = nextText ? (editPostDraft.formattedHtml ?? null) : null;
    if (
      !nextText &&
      activeEditImages.length === 0 &&
      activeEditVideos.length === 0 &&
      attachedPack === null
    ) {
      return;
    }

    const textChanged = nextText !== post.text.trim();
    const htmlChanged =
      (sanitizeWallPostHtml(nextFormattedHtml) ?? null) !== (formattedHtml ?? null);
    const imagesChanged =
      activeEditImages.length !== post.images.length ||
      activeEditImages.some((img, i) => img.url !== post.images[i]?.url);
    const prevVideos = post.videos ?? [];
    const videosChanged =
      activeEditVideos.length !== prevVideos.length ||
      activeEditVideos.some((vid, i) => vid.url !== prevVideos[i]?.url);

    clearAllMediaTimers();
    setExitingImageKeys(new Set());
    setRemovedImageKeys(new Set());
    setExitingVideoKeys(new Set());
    setRemovedVideoKeys(new Set());
    setEditingPost(false);

    if (!textChanged && !htmlChanged && !imagesChanged && !videosChanged) {
      return;
    }

    onEditPost?.(
      post.id,
      nextText,
      nextFormattedHtml,
      imagesChanged ? activeEditImages : undefined,
      videosChanged ? activeEditVideos : undefined
    );
  };

  const editActionsRef = useRef({ save: savePostEdit, cancel: cancelPostEdit });
  editActionsRef.current = { save: savePostEdit, cancel: cancelPostEdit };

  useEffect(() => {
    if (!editingPost) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        editActionsRef.current.cancel();
      } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        const active = document.activeElement;
        if (active && cardRef.current?.contains(active)) {
          event.preventDefault();
          editActionsRef.current.save();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingPost]);

  const resolveUser = (uid: string) => {
    if (uid === "me") {
      return {
        username: myUsername,
        account: activeAccount,
        skinHeadData: DEMO_HEADS.selfFallback,
        customAvatarData: myProfile.customAvatarData,
      };
    }
    const found = players.find((p) => p.id === uid);
    return {
      username: found?.username ?? uid,
      account: null,
      skinHeadData: found?.skinHeadData ?? DEMO_HEADS.selfFallback,
      customAvatarData: found?.customAvatarData ?? null,
    };
  };

  const author = resolveUser(post.authorId);
  const wallTarget =
    showWallTarget && post.wallOwnerId && post.wallOwnerId !== post.authorId
      ? { id: post.wallOwnerId, ...resolveUser(post.wallOwnerId) }
      : null;
  const canDelete = isOwnWall || post.authorId === "me";

  const { rootComments, repliesByRoot, commentById } = useMemo(() => {
    const byId = new Map<string, WallComment>();
    for (const c of post.comments) {
      byId.set(c.id, c);
    }
    const roots: WallComment[] = [];
    const replies = new Map<string, WallComment[]>();
    for (const c of post.comments) {
      if (c.parentId && byId.has(c.parentId)) {
        const list = replies.get(c.parentId);
        if (list) list.push(c);
        else replies.set(c.parentId, [c]);
      } else {
        roots.push(c);
      }
    }
    return { rootComments: roots, repliesByRoot: replies, commentById: byId };
  }, [post.comments]);

  const hiddenCommentCount =
    !isDetail && rootComments.length > COMMENTS_COLLAPSE_THRESHOLD
      ? rootComments.length - COMMENTS_PREVIEW_LIMIT
      : 0;
  const recentRootComments = rootComments.slice(hiddenCommentCount);
  const visibleRootComments =
    isDetail || commentsExpanded ? rootComments : recentRootComments;
  const activeReplyId = commentReply?.replyToId;

  useLayoutEffect(() => {
    const input = replyInputRef.current;
    if (!activeReplyId || !input) return;
    input.focus({ preventScroll: true });
    input.form?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeReplyId]);

  const closeReply = () => {
    setCommentReply(null);
    replyButtonRef.current?.focus({ preventScroll: true });
  };

  const toggleThread = (rootId: string) => {
    if (expandedThreads[rootId] && commentReply?.parentId === rootId && activeReplyId !== rootId) {
      setCommentReply(null);
    }
    setExpandedThreads((prev) => ({ ...prev, [rootId]: !prev[rootId] }));
  };

  const renderCommentRow = (
    cmt: WallComment,
    rootId: string,
    isReply: boolean
  ) => {
    const cmtAuthor = resolveUser(cmt.authorId);
    const repliedComment =
      isReply && cmt.replyToId && cmt.replyToId !== rootId
        ? commentById.get(cmt.replyToId)
        : undefined;
    const repliedUser = repliedComment
      ? resolveUser(repliedComment.authorId)
      : null;
    const activeReply = commentReply?.replyToId === cmt.id ? commentReply : null;
    const replyLabel = `${t("playersWallReplyTo")} @${cmtAuthor.username}`;

    return (
      <div key={cmt.id} className="flex items-start gap-2.5 group/cmt">
        <button
          type="button"
          onClick={() => onOpenProfile(cmt.authorId)}
          className="flex shrink-0 cursor-pointer"
        >
          <PlayerAvatar
            username={cmtAuthor.username}
            account={cmtAuthor.account}
            skinHeadData={cmtAuthor.skinHeadData}
            customAvatarData={cmtAuthor.customAvatarData}
            size="xs"
            className={isReply ? "!w-5 !h-5 !rounded-md" : ""}
          />
        </button>

        <div className="min-w-0 flex-1">
          <div className={`flex items-center gap-1.5 flex-wrap leading-tight ${isReply ? "min-h-5" : "min-h-6"}`}>
            <button
              type="button"
              onClick={() => onOpenProfile(cmt.authorId)}
              className="text-[12px] font-semibold text-(color:--text-primary) hover:underline truncate cursor-pointer"
            >
              {cmtAuthor.username}
            </button>
            {repliedComment && repliedUser && (
              <>
                <span className="text-[10px] text-(color:--text-muted)/75 select-none">▸</span>
                <button
                  type="button"
                  onClick={() => onOpenProfile(repliedComment.authorId)}
                  className="text-[11.5px] font-medium text-(color:--text-muted) hover:text-(color:--text-primary) hover:underline truncate cursor-pointer"
                >
                  {repliedUser.username}
                </button>
              </>
            )}
          </div>

          <p className="text-[12.5px] text-(color:--text-primary)/88 mt-0.5 leading-snug break-words select-text">
            <RichSocialText
              text={cmt.text}
              players={players}
              myUsername={myUsername}
              onMentionClick={onOpenProfile}
              onTagClick={onTagClick}
            />
          </p>

          <div className="mt-1 flex items-center gap-3 text-[11px] text-(color:--text-muted)">
            <span className="tabular-nums">
              {formatShortRelativeTime(cmt.createdAt, lang)}
            </span>
            <button
              type="button"
              aria-expanded={activeReply !== null}
              aria-controls={activeReply ? replyFormId : undefined}
              onClick={(event) => {
                if (activeReply) {
                  closeReply();
                  return;
                }
                replyButtonRef.current = event.currentTarget;
                setCommentsOpen(true);
                setCommentReply({ parentId: rootId, replyToId: cmt.id, draft: "" });
              }}
              className="font-medium text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              {t("playersChatReply")}
            </button>
          </div>
          {activeReply && (
            <form
              id={replyFormId}
              aria-label={replyLabel}
              className="mt-1.5 flex h-7.5 w-full max-w-[360px] items-center overflow-hidden rounded-[9px] bg-(--bg-recessed) transition-colors focus-within:bg-ink/[0.07]"
              onSubmit={(event) => {
                event.preventDefault();
                const text = activeReply.draft.trim();
                if (!text) return;
                onAddComment(post.id, text, {
                  parentId: activeReply.parentId,
                  replyToId: activeReply.replyToId,
                });
                setExpandedThreads((prev) => ({ ...prev, [activeReply.parentId]: true }));
                closeReply();
              }}
            >
              <input
                ref={replyInputRef}
                type="text"
                size={1}
                value={activeReply.draft}
                onChange={(event) => setCommentReply({ ...activeReply, draft: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    closeReply();
                  }
                }}
                aria-label={replyLabel}
                placeholder={`${replyLabel}…`}
                className="h-full min-w-0 flex-1 bg-transparent pl-2.5 pr-1 text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none"
              />
              <button
                type="button"
                onClick={closeReply}
                aria-label={t("cancel")}
                className="grid h-full w-7 shrink-0 place-items-center text-(color:--text-muted) hover:bg-ink/[0.06] hover:text-(color:--text-primary) transition-colors cursor-pointer"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
              <button
                type="submit"
                disabled={!activeReply.draft.trim()}
                aria-label={t("playersChatSend")}
                className={`grid h-full w-8 shrink-0 place-items-center transition-colors ${
                  activeReply.draft.trim()
                    ? "text-accent-text hover:bg-accent/15 cursor-pointer"
                    : "text-(color:--text-muted)/45 cursor-default"
                }`}
              >
                <Send aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </form>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {(cmt.authorId === "me" || isOwnWall || post.authorId === "me") &&
            onDeleteComment && (
              <div className="opacity-0 group-hover/cmt:opacity-100 focus-within:opacity-100 transition-opacity">
                <ConfirmMorphIconButton
                  onConfirm={() => onDeleteComment(post.id, cmt.id)}
                  title={t("playersChatDelete")}
                  confirmTitle={lang === "ru" ? "нажмите ещё раз для удаления" : "click again to delete"}
                  icon={<Trash2 className="w-3 h-3" />}
                  sizeClass="w-6 h-6 rounded-md"
                />
              </div>
            )}
          <button
            type="button"
            onClick={() => onToggleCommentLike(post.id, cmt.id)}
            aria-label="Like comment"
            className={`h-6 px-1.5 rounded-md flex items-center gap-1 text-[11px] tabular-nums transition-colors cursor-pointer shrink-0 ${
              cmt.likedByMe
                ? "dark:text-[#f2a7b8] light:text-[#a83e59] hover:bg-ink/[0.06]"
                : "text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.06]"
            }`}
          >
            <Heart className={`w-3 h-3 ${cmt.likedByMe ? "fill-current" : ""}`} />
            {cmt.likes > 0 && <span>{cmt.likes}</span>}
          </button>
        </div>
      </div>
    );
  };

  const hasPostText = Boolean(post.text.trim());
  const forceFullWidth =
    fullWidth ||
    post.images.length > 0 ||
    (post.videos?.length ?? 0) > 0 ||
    attachedPack !== null;

  const canOpenPost = Boolean(onOpenPost) && !isDetail && !editingPost;

  const handleCardClick = (e: React.MouseEvent<HTMLElement>) => {
    if (!canOpenPost || !onOpenPost) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        "button, a, input, textarea, select, video, audio, label, [contenteditable='true'], [role='button'], [data-stop-post-open]"
      )
    ) {
      return;
    }
    onOpenPost(post.id);
  };

  const fullDateLabel = useMemo(() => {
    const parsed = new Date(post.createdAt);
    if (Number.isNaN(parsed.getTime())) return undefined;
    try {
      return parsed.toLocaleString(lang === "ru" ? "ru-RU" : "en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return undefined;
    }
  }, [post.createdAt, lang]);

  const commentComposerForm = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!commentDraft.trim()) return;
        onAddComment(post.id, commentDraft);
        setCommentDraft("");
        setMentionQuery(null);
      }}
      className={isDetail ? "relative" : "relative pt-0.5"}
    >
      {mentionSuggestions.length > 0 && (
        <div className="absolute left-0 bottom-full mb-1.5 z-30 w-56 rounded-[10px] bg-(--bg-elevated) border border-(--border-subtle) shadow-lg py-1 overflow-hidden">
          {mentionSuggestions.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                if (!mentionQuery) return;
                const before = commentDraft.slice(0, mentionQuery.start);
                const cursor = commentInputRef.current?.selectionStart ?? commentDraft.length;
                const after = commentDraft.slice(cursor);
                const next = `${before}@${pl.username} ${after}`;
                setCommentDraft(next);
                setMentionQuery(null);
                window.requestAnimationFrame(() => commentInputRef.current?.focus());
              }}
              className="w-full px-2.5 py-1.5 flex items-center gap-2 text-left text-[12px] text-(color:--text-primary) hover:bg-ink/[0.07] cursor-pointer"
            >
              <PlayerAvatar
                username={pl.username}
                skinHeadData={pl.skinHeadData}
                customAvatarData={pl.customAvatarData}
                size="2xs"
              />
              <span className="truncate font-medium">@{pl.username}</span>
            </button>
          ))}
        </div>
      )}
      <div
        className={`w-full flex items-center overflow-hidden rounded-[10px] bg-(--bg-recessed) focus-within:bg-ink/[0.07] transition-colors ${
          isDetail ? "h-9 pl-1.5" : "h-8 pl-1"
        }`}
      >
        <PlayerAvatar
          username={myUsername}
          account={activeAccount}
          skinHeadData={DEMO_HEADS.selfFallback}
          customAvatarData={myProfile.customAvatarData}
          size="xs"
        />
        <input
          ref={commentInputRef}
          type="text"
          size={1}
          value={commentDraft}
          onChange={(e) => {
            const val = e.target.value;
            setCommentDraft(val);
            setMentionQuery(
              findMentionQueryBeforeCursor(
                val,
                e.target.selectionStart ?? val.length
              )
            );
          }}
          onBlur={() => {
            window.setTimeout(() => setMentionQuery(null), 120);
          }}
          placeholder={t("playersWallCommentPlaceholder")}
          className={`flex-1 min-w-0 h-full bg-transparent pl-2 pr-1.5 text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none ${
            isDetail ? "text-[13px]" : "text-[12px]"
          }`}
        />
        <button
          type="submit"
          disabled={!commentDraft.trim()}
          aria-label={t("playersChatSend")}
          className={`h-full shrink-0 inline-flex items-center justify-center transition-colors ${
            isDetail ? "w-9.5" : "w-8.5"
          } ${
            commentDraft.trim()
              ? "text-accent-text hover:bg-accent/15 cursor-pointer"
              : "text-(color:--text-muted)/45 cursor-default"
          }`}
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </div>
    </form>
  );

  const headerActions = (
    <div
      className={`flex items-center gap-0.5 shrink-0 -mr-1 -my-1 transition-opacity duration-150 ${
        editingPost || moreMenuOpen
          ? "opacity-100"
          : "opacity-0 group-hover/post:opacity-100 focus-within:opacity-100"
      }`}
    >
      {isOwnWall && (
        <button
          type="button"
          onClick={() => togglePostPin(post.id)}
          title={post.pinned ? t("postUnpin") : t("postPin")}
          aria-label={post.pinned ? t("postUnpin") : t("postPin")}
          className={`w-6.5 h-6.5 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            post.pinned
              ? "text-accent-text bg-accent/12 hover:bg-accent/20"
              : "text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08]"
          }`}
        >
          {post.pinned ? (
            <PinOff className="w-3.5 h-3.5" />
          ) : (
            <Pin className="w-3.5 h-3.5" />
          )}
        </button>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={() => {
            if (editingPost) cancelPostEdit();
            else startPostEdit();
          }}
          title={editingPost ? t("cancel") : t("playersChatEdit")}
          aria-label={editingPost ? t("cancel") : t("playersChatEdit")}
          aria-pressed={editingPost}
          className={`w-6.5 h-6.5 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            editingPost
              ? "bg-accent/14 text-accent-text"
              : "text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08]"
          }`}
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
      )}
      {canDelete && (
        <ConfirmMorphIconButton
          onConfirm={() => onDeletePost(post.id)}
          title={t("playersWallDeletePost")}
          confirmTitle={lang === "ru" ? "нажмите ещё раз для удаления" : "click again to delete"}
          icon={<Trash2 className="w-3.5 h-3.5" />}
          sizeClass="w-6.5 h-6.5 rounded-lg"
        />
      )}
      {post.authorId !== "me" && (
        <button
          ref={moreBtnRef}
          type="button"
          onClick={() => setMoreMenuOpen((v) => !v)}
          title={t("postMoreActions")}
          aria-label={t("postMoreActions")}
          aria-expanded={moreMenuOpen}
          aria-haspopup="menu"
          className="w-6.5 h-6.5 rounded-lg flex items-center justify-center text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer shrink-0"
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );

  const headerMeta = (
    <div className="min-w-0 leading-tight">
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => onOpenProfile(post.authorId)}
          className="text-[13px] font-semibold text-(color:--text-primary) hover:underline truncate leading-tight cursor-pointer"
        >
          {author.username}
        </button>
        {wallTarget && (
          <>
            <span
              aria-hidden="true"
              className="text-[10px] text-(color:--text-muted)/75 select-none"
            >
              ▸
            </span>
            <button
              type="button"
              title={t("playersWallWroteOnWall")}
              onClick={() => onOpenProfile(wallTarget.id)}
              className="text-[12.5px] font-medium text-(color:--text-secondary) hover:text-(color:--text-primary) hover:underline truncate leading-tight cursor-pointer"
            >
              {wallTarget.username}
            </button>
          </>
        )}
      </div>
      <div className="text-[11px] text-(color:--text-muted) mt-0.5 leading-tight flex items-center gap-1.5">
        <span title={fullDateLabel} className="whitespace-nowrap">
          {isDetail && fullDateLabel ? fullDateLabel : formatShortRelativeTime(post.createdAt, lang)}
        </span>
        {post.edited && (
          <span className="text-(color:--text-muted)/75 whitespace-nowrap">
            · {t("playersChatEdited")}
          </span>
        )}
      </div>
    </div>
  );

  const avatarButton = (
    <button
      type="button"
      onClick={() => onOpenProfile(post.authorId)}
      className="flex shrink-0 cursor-pointer"
    >
      <PlayerAvatar
        username={author.username}
        account={author.account}
        skinHeadData={author.skinHeadData}
        customAvatarData={author.customAvatarData}
        size="sm"
      />
    </button>
  );

  return (
    <article
      ref={cardRef}
      data-editing={editingPost ? "true" : "false"}
      onClick={handleCardClick}
      className={`group/post wall-post-card mx-auto rounded-2xl overflow-hidden ${
        forceFullWidth ? "w-full" : "w-fit min-w-[min(100%,320px)] max-w-full"
      } ${canOpenPost ? "cursor-pointer hover:bg-ink/[0.038]" : ""}`}
    >
      <div
        className={
          isDetail
            ? "px-4 pt-3.5 pb-2.5 flex flex-col"
            : "px-3.5 pt-3 pb-2 flex flex-col"
        }
      >
        {/* Pinned / Auto-post / Repost eyebrow */}
        {(post.pinned || isPureRepost || post.sourceKind) && (
          <div className="mb-1.5 flex items-center gap-2 text-[11px] font-medium text-(color:--text-muted)">
            {post.pinned && (
              <span className="inline-flex items-center gap-1 text-accent-text">
                <Pin className="w-3 h-3" />
                <span>{t("postPinnedBadge")}</span>
              </span>
            )}
            {isPureRepost && (
              <span className="inline-flex items-center gap-1">
                <Repeat className="w-3 h-3" />
                <span>
                  {author.username} {t("postRepostedBy")}
                </span>
              </span>
            )}
            {post.sourceKind === "pack_update" && (
              <span className="px-1.5 py-0.5 rounded-md bg-ink/[0.06] text-[10.5px]">
                {t("postAutoPackBadge")}
              </span>
            )}
            {post.sourceKind === "screenshot" && (
              <span className="px-1.5 py-0.5 rounded-md bg-ink/[0.06] text-[10.5px]">
                {t("postAutoScreenshotBadge")}
              </span>
            )}
          </div>
        )}

        {/* Post Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {avatarButton}
            {headerMeta}
          </div>
          {headerActions}
        </div>

        {/* Body Text / Seamless In-Place Editor */}
        {(hasPostText || canEdit) && (
          <div
            data-collapsed={!editingPost && !hasPostText ? "true" : "false"}
            aria-hidden={!editingPost && !hasPostText}
            inert={!editingPost && !hasPostText}
            className="wall-post-collapse wall-post-text-slot mt-2"
          >
            <div className="wall-post-collapse-inner">
              {editingPost ? (
                <WallPostEditor
                  autoFocus
                  value={editPostDraft}
                  onChange={setEditPostDraft}
                  onSubmit={savePostEdit}
                  onCancel={cancelPostEdit}
                  placeholder={t("playersWallPlaceholder")}
                  className="wall-post-editor-surface w-full min-h-[2rem] rounded-xl px-2.5 py-1.5 text-[14px] text-(color:--text-primary) leading-[1.48]"
                />
              ) : hasPostText ? (
                <div
                  className={`text-(color:--text-primary)/95 break-words select-text ${
                    isDetail ? "text-[15px] leading-[1.55]" : "text-[14px] leading-[1.48]"
                  } ${WALL_POST_TEXT_LAYOUT}`}
                >
                  {formattedHtml ? (
                    <div dangerouslySetInnerHTML={{ __html: formattedHtml }} />
                  ) : (
                    <RichSocialText
                      text={post.text}
                      players={players}
                      myUsername={myUsername}
                      onMentionClick={onOpenProfile}
                      onTagClick={onTagClick}
                      showLinkPreviews
                    />
                  )}
                </div>
              ) : (
                <div className="min-h-[1.5rem]" />
              )}
            </div>
          </div>
        )}

        {/* Quoted / Reposted Original Card */}
        {quotedPost && (() => {
          const qAuthor = resolveUser(quotedPost.authorId);
          return (
            <button
              type="button"
              data-stop-post-open="true"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPost?.(quotedPost.id);
              }}
              className="mt-2.5 w-full rounded-xl bg-(--bg-recessed)/75 hover:bg-(--bg-recessed) border border-(--border-subtle) px-3 py-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <PlayerAvatar
                  username={qAuthor.username}
                  account={qAuthor.account}
                  skinHeadData={qAuthor.skinHeadData}
                  customAvatarData={qAuthor.customAvatarData}
                  size="2xs"
                />
                <span className="text-[12px] font-semibold text-(color:--text-primary) truncate">
                  {qAuthor.username}
                </span>
                <span className="text-[10.5px] text-(color:--text-muted) whitespace-nowrap">
                  {formatShortRelativeTime(quotedPost.createdAt, lang)}
                </span>
              </div>
              {quotedPost.text.trim() && (
                <p className="mt-1.5 text-[12.5px] leading-snug text-(color:--text-primary)/90 line-clamp-4 break-words">
                  {quotedPost.text}
                </p>
              )}
              {quotedPost.images.length > 0 && (
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {quotedPost.images.slice(0, 2).map((img, i) => (
                    <img
                      key={i}
                      src={resolveRiftMediaUrl(img.url)}
                      alt=""
                      className="w-full h-24 object-cover rounded-lg bg-ink/10"
                    />
                  ))}
                </div>
              )}
            </button>
          );
        })()}

        {/* Video Attachments (up to 100 MB) */}
        {renderedVideos.length > 0 && (
          <div
            data-collapsed={videosCollapsed ? "true" : "false"}
            aria-hidden={videosCollapsed}
            inert={videosCollapsed}
            className="wall-post-collapse mt-2.5"
          >
            <div className="wall-post-collapse-inner">
              <div className="space-y-2">
                {renderedVideos.map(({ key, video: vid }) => (
                  <div
                    key={key}
                    data-removing={exitingVideoKeys.has(key) ? "true" : undefined}
                    className="wall-post-media-item relative rounded-xl overflow-hidden bg-black"
                  >
                    <video
                      src={resolveRiftMediaUrl(vid.url)}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full max-h-[340px] block bg-black transition-opacity duration-200"
                    />
                    {(vid.fileName || vid.sizeBytes > 0) && (
                      <div className="px-3 py-1.5 bg-(--bg-recessed) flex items-center justify-between gap-2 text-[11px] text-(color:--text-muted)">
                        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                          <Video className="w-3.5 h-3.5 text-accent-text shrink-0" />
                          <span className="truncate">
                            {vid.fileName || t("playersChatVideoLabel")}
                          </span>
                        </span>
                        {vid.sizeBytes > 0 && (
                          <span className="font-mono tabular-nums shrink-0 text-(color:--text-muted)">
                            {formatBytesMb(vid.sizeBytes)}
                          </span>
                        )}
                      </div>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        aria-hidden={!editingPost}
                        tabIndex={editingPost ? 0 : -1}
                        onClick={() => removeEditVideo(key)}
                        title={t("removeVideo")}
                        aria-label={t("removeVideo")}
                        className="wall-post-media-remove absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/68 hover:bg-danger text-white/95 hover:text-on-danger backdrop-blur-md shadow-sm flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Images Grid */}
        {renderedImages.length > 0 && (
          <div
            data-collapsed={imagesCollapsed ? "true" : "false"}
            aria-hidden={imagesCollapsed}
            inert={imagesCollapsed}
            className="wall-post-collapse mt-2.5"
          >
            <div className="wall-post-collapse-inner">
              <div
                className={`grid gap-2 ${
                  renderedImages.length === 1 ? "grid-cols-1" : "grid-cols-2"
                }`}
              >
                {renderedImages.map(({ key, image: img }, idx) => (
                  <div
                    key={key}
                    data-removing={exitingImageKeys.has(key) ? "true" : undefined}
                    className="wall-post-media-item group/img relative rounded-xl overflow-hidden bg-(--bg-recessed)"
                  >
                    <button
                      type="button"
                      disabled={editingPost}
                      onClick={() => {
                        if (!editingPost) onOpenLightbox(post.images, idx);
                      }}
                      className={`block w-full overflow-hidden text-left ${
                        editingPost ? "cursor-default" : "cursor-pointer"
                      }`}
                    >
                      <img
                        src={resolveRiftMediaUrl(img.url)}
                        draggable={false}
                        alt={img.title ?? ""}
                        className={`w-full block object-cover transition-[transform,opacity] duration-200 ${
                          !editingPost ? "group-hover/img:scale-[1.015]" : ""
                        } ${
                          renderedImages.length === 1 ? "max-h-[300px]" : "h-40"
                        }`}
                      />
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        aria-hidden={!editingPost}
                        tabIndex={editingPost ? 0 : -1}
                        onClick={() => removeEditImage(key)}
                        title={t("removeImage")}
                        aria-label={t("removeImage")}
                        className="wall-post-media-remove absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/68 hover:bg-danger text-white/95 hover:text-on-danger backdrop-blur-md shadow-sm flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Secondary Compact Attached Modpack Card */}
        {attachedPack && (
          <div className="mt-2.5">
          <button
            type="button"
            disabled={editingPost}
            onClick={() => {
              if (!editingPost) onOpenPack(attachedPack.id);
            }}
            className={`w-full rounded-xl px-3 py-2 bg-(--bg-recessed) flex items-center justify-between gap-3 text-left transition-all duration-200 ${
              editingPost
                ? "opacity-75 cursor-default"
                : "dark:hover:bg-ink/[0.045] light:hover:bg-(--bg-selected)/75 cursor-pointer"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <InstanceAvatar
                instance={{
                  name: attachedPack.name,
                  loader: attachedPack.loader,
                  iconAccent: attachedPack.iconAccent,
                  iconData: attachedPack.iconData,
                }}
                size="sm"
              />
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-(color:--text-primary) truncate">
                  {attachedPack.name}
                </div>
                <div className="text-[11px] font-mono text-(color:--text-muted) truncate">
                  {attachedPack.mcVersion} · {LOADER_VISUALS[attachedPack.loader]?.label ?? attachedPack.loader} ·{" "}
                  {formatModCount(attachedPack.modCount, lang)}
                </div>
              </div>
            </div>
            {renderPackStatusChip(attachedPack)}
          </button>
          </div>
        )}

        {/* Morphing Pill Action Bar (Social actions ⇄ Cancel / Save) */}
        <div
          data-editing={editingPost ? "true" : "false"}
          className="wall-post-footer-morph mt-2.5"
        >
          <div
            aria-hidden={editingPost}
            inert={editingPost}
            className="wall-post-footer-layer wall-post-footer-social flex items-center justify-between gap-4"
          >
            <div className="wall-post-footer-social-left -ml-1.5 flex items-center gap-1">
              <button
                type="button"
                onClick={() => onTogglePostLike(post.id)}
                className={`h-6.5 px-1.5 rounded-lg text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  post.likedByMe
                    ? "dark:text-[#f2a7b8] light:text-[#a83e59] hover:bg-ink/[0.07]"
                    : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                }`}
              >
                <Heart
                  className={`w-3.5 h-3.5 ${post.likedByMe ? "fill-current" : ""}`}
                />
                {post.likes > 0 && <span className="tabular-nums">{post.likes}</span>}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isDetail) {
                    commentInputRef.current?.focus();
                    return;
                  }
                  if (hiddenCommentCount > 0 && onOpenPost) {
                    onOpenPost(post.id);
                    return;
                  }
                  setCommentsOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      window.requestAnimationFrame(() =>
                        commentInputRef.current?.focus()
                      );
                    }
                    return next;
                  });
                }}
                className={`h-6.5 px-1.5 rounded-lg text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                  commentsOpen
                    ? "text-(color:--text-primary) hover:bg-ink/[0.07]"
                    : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                {post.comments.length > 0 && (
                  <span className="tabular-nums">{post.comments.length}</span>
                )}
              </button>

              <button
                ref={repostBtnRef}
                type="button"
                onClick={() => {
                  if (onQuotePost) {
                    setRepostMenuOpen((v) => !v);
                  } else {
                    togglePostRepost(post.id);
                  }
                }}
                title={post.repostedByMe ? t("postUnrepost") : t("postRepost")}
                aria-label={post.repostedByMe ? t("postUnrepost") : t("postRepost")}
                aria-expanded={onQuotePost ? repostMenuOpen : undefined}
                aria-haspopup={onQuotePost ? "menu" : undefined}
                className={`h-6.5 px-1.5 rounded-lg text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  post.repostedByMe
                    ? "text-tone-success hover:bg-ink/[0.07]"
                    : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                {(post.repostCount ?? 0) > 0 && (
                  <span className="tabular-nums">{post.repostCount}</span>
                )}
              </button>
            </div>

            <div className="wall-post-footer-social-right flex items-center gap-0.5 -mr-1">
              <button
                type="button"
                onClick={() => togglePostBookmark(post.id)}
                title={isBookmarked ? t("postBookmarked") : t("postBookmark")}
                aria-label={isBookmarked ? t("postBookmarked") : t("postBookmark")}
                className={`w-6.5 h-6.5 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                  isBookmarked
                    ? "text-accent-text hover:bg-ink/[0.07]"
                    : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                }`}
              >
                <Bookmark
                  className={`w-3.5 h-3.5 ${isBookmarked ? "fill-current" : ""}`}
                />
              </button>

              <button
                ref={shareBtnRef}
                type="button"
                onClick={() => setShareMenuOpen((v) => !v)}
                title={t("playersPackShareInChat")}
                aria-label={t("playersPackShareInChat")}
                aria-expanded={shareMenuOpen}
                aria-haspopup="menu"
                className="w-6.5 h-6.5 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07] inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <Forward className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          </div>

          {canEdit && (
            <div
              aria-hidden={!editingPost}
              inert={!editingPost}
              className="wall-post-footer-layer wall-post-footer-edit flex items-center justify-end gap-1.5"
            >
              <button
                type="button"
                onClick={cancelPostEdit}
                className="wall-post-footer-edit-cancel h-6.5 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.12] text-[12px] font-medium text-(color:--text-secondary) hover:text-(color:--text-primary) cursor-pointer"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={!canSavePostEdit}
                onClick={savePostEdit}
                className="wall-post-footer-edit-save h-6.5 px-3 rounded-lg bg-accent hover:bg-accent-hover disabled:cursor-default text-on-accent btn-bevel text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t("save")}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {(isDetail || commentsOpen || post.comments.length > 0) && (
        <div
          data-stop-post-open
          className={`relative cursor-default ${
            isDetail
              ? "px-4 py-3 border-t border-(--border-subtle) dark:bg-black/[0.12] light:bg-ink/[0.02]"
              : "px-3.5 py-3 dark:bg-black/[0.16] light:bg-ink/[0.03]"
          } flex flex-col gap-3 transition-opacity duration-200 ${
            editingPost ? "opacity-55 pointer-events-none" : ""
          }`}
        >
          {isDetail && commentComposerForm}

          {!isDetail && hiddenCommentCount > 0 && (
            <button
              type="button"
              onClick={() => {
                if (onOpenPost) {
                  onOpenPost(post.id);
                  return;
                }
                if (
                  commentsExpanded &&
                  commentReply &&
                  !recentRootComments.some((root) => root.id === commentReply.parentId)
                ) {
                  setCommentReply(null);
                }
                setCommentsExpanded(!commentsExpanded);
              }}
              aria-controls={onOpenPost ? undefined : commentsListId}
              aria-expanded={onOpenPost ? undefined : commentsExpanded}
              className="self-start inline-flex items-center gap-1.5 text-[12px] font-medium text-accent-text hover:underline transition-colors cursor-pointer"
            >
              {!onOpenPost && commentsExpanded ? (
                <>
                  <span>{t("playersWallHideComments")}</span>
                  <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                </>
              ) : (
                <>
                  <span>{formatMoreCommentsLabel(hiddenCommentCount, lang)}</span>
                  <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                </>
              )}
            </button>
          )}

          {visibleRootComments.length > 0 && (
            <div
              id={commentsListId}
              className={isDetail ? "space-y-3.5 pt-2 border-t border-(--border-subtle)" : "space-y-3"}
            >
              {visibleRootComments.map((root) => {
                const replies = repliesByRoot.get(root.id) ?? [];
                const isThreadOpen =
                  expandedThreads[root.id] !== undefined
                    ? Boolean(expandedThreads[root.id])
                    : isDetail && replies.length <= 3;

                return (
                  <div key={root.id} className="space-y-2">
                    {renderCommentRow(root, root.id, false)}

                    {replies.length > 0 && (
                      <div className="pl-8.5">
                        {!isThreadOpen ? (
                          <button
                            type="button"
                            onClick={() => toggleThread(root.id)}
                            className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                          >
                            <span className="w-5 h-px bg-ink/20" />
                            <span>
                              {formatRepliesToggleLabel(replies.length, lang)}
                            </span>
                            <ChevronDown className="w-3 h-3 opacity-75" />
                          </button>
                        ) : (
                          <div className="space-y-2.5 pt-1">
                            {replies.map((reply) =>
                              renderCommentRow(reply, root.id, true)
                            )}
                            <button
                              type="button"
                              onClick={() => toggleThread(root.id)}
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                            >
                              <span className="w-4 h-px bg-ink/15" />
                              <span>{lang === "ru" ? "скрыть" : "hide"}</span>
                              <ChevronUp className="w-3 h-3 opacity-75" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {!isDetail && commentComposerForm}
        </div>
      )}

      {repostMenuOpen &&
        createPortal(
          <FixedMenu
            ref={repostMenuRef}
            anchorRef={repostBtnRef}
            align="left"
            className="z-[60] w-44 py-1"
          >
            <button
              type="button"
              className={MENU_ITEM}
              onClick={() => {
                setRepostMenuOpen(false);
                togglePostRepost(post.repostOfId && isPureRepost ? post.repostOfId : post.id);
              }}
            >
              <Repeat className="w-3.5 h-3.5 shrink-0" />
              <span>{post.repostedByMe ? t("postUnrepost") : t("postRepost")}</span>
            </button>
            {onQuotePost && (
              <button
                type="button"
                className={MENU_ITEM}
                onClick={() => {
                  setRepostMenuOpen(false);
                  onQuotePost(post);
                }}
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>{t("postQuote")}</span>
              </button>
            )}
          </FixedMenu>,
          document.body
        )}

      {shareMenuOpen &&
        createPortal(
          <FixedMenu
            ref={shareMenuRef}
            anchorRef={shareBtnRef}
            align="right"
            className="z-[60] w-48 py-1"
          >
            <button
              type="button"
              className={MENU_ITEM}
              onClick={() => {
                setShareMenuOpen(false);
                onSharePost(post);
              }}
            >
              <Forward className="w-3.5 h-3.5 shrink-0" />
              <span>{t("postShareToFriend")}</span>
            </button>
            <button
              type="button"
              className={MENU_ITEM}
              onClick={() => {
                setShareMenuOpen(false);
                void handleCopyPostLink();
              }}
            >
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t("postCopyLink")}</span>
            </button>
          </FixedMenu>,
          document.body
        )}

      {moreMenuOpen &&
        createPortal(
          <FixedMenu
            ref={moreMenuRef}
            anchorRef={moreBtnRef}
            align="right"
            className="z-[60] w-52 py-1"
          >
            <button
              type="button"
              className={MENU_ITEM}
              onClick={() => {
                setMoreMenuOpen(false);
                void handleCopyPostLink();
              }}
            >
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t("postCopyLink")}</span>
            </button>
            {post.authorId !== "me" && (
              <>
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    if (isAuthorHidden) unhideAuthor(post.authorId);
                    else hideAuthor(post.authorId);
                  }}
                >
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isAuthorHidden ? t("postUnhideAuthor") : t("postHideAuthor")}
                  </span>
                </button>
                <button
                  type="button"
                  className={MENU_ITEM_DANGER}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    blockPlayer(post.authorId);
                  }}
                >
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("postBlockAuthor")}</span>
                </button>
                <button
                  type="button"
                  className={MENU_ITEM_DANGER}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setReportTarget({
                      type: "post",
                      id: post.id,
                      label: author.username,
                    });
                  }}
                >
                  <Flag className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("postReport")}</span>
                </button>
              </>
            )}
          </FixedMenu>,
          document.body
        )}

      {reportTarget && (
        <ReportModal
          targetType={reportTarget.type}
          targetId={reportTarget.id}
          targetLabel={reportTarget.label}
          onClose={() => setReportTarget(null)}
        />
      )}
    </article>
  );
}
