import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Forward,
  Heart,
  MessageSquare,
  Pencil,
  Send,
  Trash2,
  Video,
  X,
} from "@/shared/ui/icons";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import type { Account } from "@/shared/types";
import type { LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { useT } from "@/app/store";
import { resolveRiftMediaUrl } from "@/features/players/backendApi";
import { DEMO_HEADS } from "@/features/players/demoArt";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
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

const COMMENTS_COLLAPSE_THRESHOLD = 4;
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
  isOwnWall: boolean;
  myUsername: string;
  activeAccount: Account | null;
  myProfile: MyProfileSettings;
  players: PlayerProfile[];
  attachedPack: SharedModpack | null;
  renderPackStatusChip: (pack: SharedModpack) => React.ReactNode;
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
  onOpenLightbox: (images: LightboxImageItem[], index: number) => void;
}

export function ProfileWallPostCard({
  post,
  isOwnWall,
  myUsername,
  activeAccount,
  myProfile,
  players,
  attachedPack,
  renderPackStatusChip,
  onOpenProfile,
  onOpenPack,
  onEditPost,
  onDeletePost,
  onTogglePostLike,
  onAddComment,
  onDeleteComment,
  onToggleCommentLike,
  onSharePost,
  onOpenLightbox,
}: ProfileWallPostCardProps) {
  const { t, lang } = useT();
  const [commentsOpen, setCommentsOpen] = useState(post.comments.length > 0);
  const [commentsExpanded, setCommentsExpanded] = useState(false);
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

  const hiddenCommentCount = rootComments.length > COMMENTS_COLLAPSE_THRESHOLD
    ? rootComments.length - COMMENTS_PREVIEW_LIMIT
    : 0;
  const hiddenPreview = rootComments[hiddenCommentCount - 1];
  const previewAuthor = hiddenPreview ? resolveUser(hiddenPreview.authorId) : null;
  const recentRootComments = rootComments.slice(hiddenCommentCount);
  const visibleRootComments = commentsExpanded ? rootComments : recentRootComments;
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
            {cmt.text}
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
              className="mt-1.5 flex h-7 w-full max-w-[345px] items-center gap-0.5 rounded-[7px] bg-(--bg-control) ps-1.5 pe-0.5 transition-colors focus-within:bg-ink/[0.07]"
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
                className="h-full min-w-0 flex-1 bg-transparent px-0.5 text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted) outline-none"
              />
              <button
                type="button"
                onClick={closeReply}
                aria-label={t("cancel")}
                className="grid size-6 shrink-0 place-items-center rounded-[5px] text-(color:--text-muted) hover:bg-ink/[0.07] hover:text-(color:--text-primary) transition-colors cursor-pointer"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
              <button
                type="submit"
                disabled={!activeReply.draft.trim()}
                aria-label={t("playersChatSend")}
                className="grid size-6 shrink-0 place-items-center rounded-[5px] text-accent-text enabled:hover:bg-ink/[0.07] disabled:text-(color:--text-muted) disabled:opacity-45 transition-colors cursor-pointer disabled:cursor-default"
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
                ? "dark:text-[#f2a7b8] dark:bg-[#f2a7b8]/12 light:text-[#a83e59] light:bg-[#c95c78]/12"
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
    post.images.length > 0 ||
    (post.videos?.length ?? 0) > 0 ||
    attachedPack !== null;

  return (
    <article
      ref={cardRef}
      data-wall-wide={forceFullWidth || undefined}
      data-editing={editingPost ? "true" : "false"}
      className={`wall-post-card mx-auto rounded-2xl border overflow-hidden ${
        forceFullWidth ? "w-full" : "w-fit min-w-[min(100%,320px)] max-w-full"
      }`}
    >
      <div className="p-3.5 flex flex-col">
        {/* Post Header */}
        <div data-wall-heading className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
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
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => onOpenProfile(post.authorId)}
                  className="text-[13px] font-semibold text-(color:--text-primary) hover:underline truncate leading-tight cursor-pointer"
                >
                  {author.username}
                </button>
              </div>
              <div className="text-[11px] text-(color:--text-muted) mt-0.5 leading-tight flex items-center gap-1.5">
                <span>{formatShortRelativeTime(post.createdAt, lang)}</span>
                {post.edited && (
                  <span className="text-(color:--text-muted)/75">· {t("playersChatEdited")}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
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
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all duration-200 cursor-pointer shrink-0 ${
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
              />
            )}
          </div>
        </div>

        {/* Body Text / Seamless In-Place Editor */}
        {(hasPostText || canEdit) && (
          <div
            data-collapsed={!editingPost && !hasPostText ? "true" : "false"}
            aria-hidden={!editingPost && !hasPostText}
            inert={!editingPost && !hasPostText}
            className="wall-post-collapse wall-post-text-slot mt-[6px] -mb-1.5 -mx-2"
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
                  className="wall-post-editor-surface w-full min-h-[2rem] rounded-xl px-[7px] py-[5px] text-[13px] text-(color:--text-primary) leading-relaxed"
                />
              ) : hasPostText ? (
                <div className={`px-2 py-1.5 text-[13px] text-(color:--text-primary)/92 leading-relaxed select-text ${WALL_POST_TEXT_LAYOUT}`}>
                  {formattedHtml
                    ? <div dangerouslySetInnerHTML={{ __html: formattedHtml }} />
                    : post.text}
                </div>
              ) : (
                <div className="px-2 py-1.5 min-h-[2rem]" />
              )}
            </div>
          </div>
        )}

        {/* Video Attachments (up to 100 MB) */}
        {renderedVideos.length > 0 && (
          <div
            data-collapsed={videosCollapsed ? "true" : "false"}
            aria-hidden={videosCollapsed}
            inert={videosCollapsed}
            className="wall-post-collapse mt-3"
          >
            <div className="wall-post-collapse-inner">
              <div className="space-y-2">
                {renderedVideos.map(({ key, video: vid }) => (
                  <div
                    key={key}
                    data-removing={exitingVideoKeys.has(key) ? "true" : undefined}
                    className="wall-post-media-item relative rounded-xl overflow-hidden border border-(--border-default) bg-black"
                  >
                    <video
                      src={resolveRiftMediaUrl(vid.url)}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full max-h-[340px] block bg-black transition-opacity duration-200"
                    />
                    {(vid.fileName || vid.sizeBytes > 0) && (
                      <div className="px-3 py-1.5 bg-(--bg-recessed) border-t border-(--border-subtle) flex items-center justify-between gap-2 text-[11px] text-(color:--text-muted)">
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
                        className="wall-post-media-remove absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/68 hover:bg-danger text-white/95 hover:text-on-danger border border-white/18 backdrop-blur-md shadow-sm flex items-center justify-center cursor-pointer"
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
            className="wall-post-collapse mt-3"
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
                    className="wall-post-media-item group/img relative rounded-xl overflow-hidden border border-(--border-subtle) bg-(--bg-recessed)"
                  >
                    <button
                      data-wall-photo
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
                        className="wall-post-media-remove absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/68 hover:bg-danger text-white/95 hover:text-on-danger border border-white/18 backdrop-blur-md shadow-sm flex items-center justify-center cursor-pointer"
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
          <button
            type="button"
            disabled={editingPost}
            onClick={() => {
              if (!editingPost) onOpenPack(attachedPack.id);
            }}
            className={`mt-3 w-full rounded-xl px-3 py-2 bg-(--bg-recessed) border border-(--border-subtle) flex items-center justify-between gap-3 text-left transition-all duration-200 ${
              editingPost
                ? "opacity-75 cursor-default"
                : "dark:hover:bg-ink/[0.045] light:hover:bg-(--bg-selected)/75 hover:border-(--border-default) cursor-pointer"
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
                  {attachedPack.mcVersion} · {attachedPack.loader} ·{" "}
                  {attachedPack.modCount} {t("mods")}
                </div>
              </div>
            </div>
            {renderPackStatusChip(attachedPack)}
          </button>
        )}

        {/* Morphing Pill Action Bar (Social actions ⇄ Cancel / Save) */}
        <div
          data-editing={editingPost ? "true" : "false"}
          className="wall-post-footer-morph mt-3 pt-1"
        >
          <div
            aria-hidden={editingPost}
            inert={editingPost}
            className="wall-post-footer-layer wall-post-footer-social flex items-center justify-between gap-4"
          >
            <div className="wall-post-footer-social-left flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onTogglePostLike(post.id)}
                className={`h-7.5 px-2.5 rounded-full text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer border ${
                  post.likedByMe
                    ? "dark:bg-[#f2a7b8]/15 dark:text-[#f2a7b8] dark:border-[#f2a7b8]/30 light:bg-[#c95c78]/12 light:text-[#a83e59] light:border-[#c95c78]/30"
                    : "bg-ink/[0.04] hover:bg-ink/[0.08] text-(color:--text-secondary) border-transparent"
                }`}
              >
                <Heart
                  className={`w-3.5 h-3.5 ${post.likedByMe ? "fill-current" : ""}`}
                />
                <span className="tabular-nums">{post.likes}</span>
              </button>

              <button
                type="button"
                onClick={() => {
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
                className={`h-7.5 px-2.5 rounded-full text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                  commentsOpen
                    ? "bg-ink/[0.09] text-(color:--text-primary)"
                    : "bg-ink/[0.04] hover:bg-ink/[0.08] text-(color:--text-secondary)"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span className="tabular-nums">{post.comments.length}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => onSharePost(post)}
              title={t("playersPackShareInChat")}
              aria-label={t("playersPackShareInChat")}
              className="wall-post-footer-social-right w-7.5 h-7.5 rounded-full text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07] inline-flex items-center justify-center cursor-pointer shrink-0"
            >
              <Forward className="w-4 h-4 shrink-0" />
            </button>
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
                className="wall-post-footer-edit-cancel h-7.5 px-3 rounded-full bg-ink/[0.06] hover:bg-ink/[0.12] text-[12px] font-medium text-(color:--text-secondary) hover:text-(color:--text-primary) cursor-pointer"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={!canSavePostEdit}
                onClick={savePostEdit}
                className="wall-post-footer-edit-save h-7.5 px-3.5 rounded-full bg-accent hover:bg-accent-hover disabled:cursor-default text-on-accent btn-bevel text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t("save")}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {(commentsOpen || post.comments.length > 0) && (
        <div
          data-wall-static
          className={`relative px-3.5 py-3 border-t border-(--border-subtle) dark:bg-black/[0.16] light:bg-ink/[0.03] flex flex-col gap-3 transition-opacity duration-200 ${
            editingPost ? "opacity-55 pointer-events-none" : ""
          }`}
        >
          {hiddenPreview && previewAuthor && (
            <div className={commentsExpanded
              ? "absolute top-0 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
              : "relative isolate grid min-h-13 justify-items-center items-start pt-1.5"}
            >
              {!commentsExpanded && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
                >
                  <div className="flex items-start gap-2.5 px-0.5 pt-1.5 opacity-40 blur-[1.4px] transform-gpu will-change-[transform,filter]">
                    <PlayerAvatar {...previewAuthor} size="xs" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-semibold text-(color:--text-primary)">
                        {previewAuthor.username}
                      </div>
                      <p className="truncate text-[12.5px] text-(color:--text-secondary)">
                        {hiddenPreview.text}
                      </p>
                    </div>
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  if (
                    commentsExpanded &&
                    commentReply &&
                    !recentRootComments.some((root) => root.id === commentReply.parentId)
                  ) {
                    setCommentReply(null);
                  }
                  setCommentsExpanded(!commentsExpanded);
                }}
                aria-controls={commentsListId}
                aria-expanded={commentsExpanded}
                aria-label={commentsExpanded ? t("playersWallHideComments") : undefined}
                title={commentsExpanded ? t("playersWallHideComments") : undefined}
                className={`transition-colors cursor-pointer ${commentsExpanded
                  ? "grid h-6 w-6 place-items-center rounded-md text-(color:--text-muted) hover:bg-(--bg-elevated) hover:text-(color:--text-primary)"
                  : "relative z-10 flex min-h-8 max-w-full items-center gap-2 rounded-full border border-accent/20 bg-(--bg-elevated) px-3 text-center text-[11.5px] font-medium text-accent-text shadow-sm hover:border-accent/40 hover:bg-(--bg-selected) transform-gpu"}`}
              >
                {commentsExpanded ? (
                  <ChevronUp aria-hidden="true" className="w-3.5 h-3.5" />
                ) : (
                  <>
                    <span aria-hidden="true" className="flex shrink-0">
                      <PlayerAvatar
                        {...previewAuthor}
                        size="2xs"
                      />
                    </span>
                    <span>{formatMoreCommentsLabel(hiddenCommentCount, lang)}</span>
                    <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  </>
                )}
              </button>
            </div>
          )}

          {visibleRootComments.length > 0 && (
            <div id={commentsListId} className="space-y-3">
              {visibleRootComments.map((root) => {
                const replies = repliesByRoot.get(root.id) ?? [];
                const isThreadOpen = Boolean(expandedThreads[root.id]);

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

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!commentDraft.trim()) return;
              onAddComment(post.id, commentDraft);
              setCommentDraft("");
            }}
            className="flex items-center gap-2 pt-0.5"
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
              onChange={(e) => setCommentDraft(e.target.value)}
              placeholder={t("playersWallCommentPlaceholder")}
              className="flex-1 min-w-0 h-8 px-3 rounded-full bg-(--bg-recessed) border border-(--border-subtle) focus:border-(--border-strong) text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!commentDraft.trim()}
              aria-label={t("playersChatSend")}
              className="h-8 w-8 rounded-full bg-ink/[0.07] hover:bg-accent hover:text-on-accent disabled:opacity-35 text-(color:--text-secondary) flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}
    </article>
  );
}
