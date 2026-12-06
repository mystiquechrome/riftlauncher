import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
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
  MyProfileSettings,
  PlayerProfile,
  SharedModpack,
  WallComment,
  WallPost,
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
  onEditPost?: (postId: string, text: string, formattedHtml?: string | null) => void;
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
  const commentInputRef = useRef<HTMLInputElement>(null);
  const replyInputRef = useRef<HTMLInputElement>(null);
  const replyButtonRef = useRef<HTMLButtonElement>(null);
  const commentsListId = useId();
  const replyFormId = useId();
  const formattedHtml = useMemo(() => sanitizeWallPostHtml(post.formattedHtml), [post.formattedHtml]);

  const savePostEdit = () => {
    if (!editPostDraft.text.trim()) return;
    onEditPost?.(post.id, editPostDraft.text, editPostDraft.formattedHtml);
    setEditingPost(false);
  };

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
  const isGuestPost = (post.wallOwnerId ?? post.authorId) !== post.authorId;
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
                <span className="text-[10px] text-white/35 select-none">▸</span>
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
              className="font-medium text-white/45 hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              {t("playersChatReply")}
            </button>
          </div>
          {activeReply && (
            <form
              id={replyFormId}
              aria-label={replyLabel}
              className="mt-1.5 flex h-7 w-full max-w-[345px] items-center gap-0.5 rounded-[7px] bg-(--bg-control) ps-1.5 pe-0.5 transition-colors focus-within:bg-white/[0.07]"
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
                className="grid size-6 shrink-0 place-items-center rounded-[5px] text-(color:--text-muted) hover:bg-white/[0.07] hover:text-(color:--text-primary) transition-colors cursor-pointer"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
              <button
                type="submit"
                disabled={!activeReply.draft.trim()}
                aria-label={t("playersChatSend")}
                className="grid size-6 shrink-0 place-items-center rounded-[5px] text-accent-text enabled:hover:bg-white/[0.07] disabled:text-(color:--text-muted) disabled:opacity-45 transition-colors cursor-pointer disabled:cursor-default"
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
            className={`mt-0.5 px-1.5 py-1 rounded-lg flex items-center gap-1 text-[11px] tabular-nums transition-colors cursor-pointer shrink-0 ${
              cmt.likedByMe
                ? "text-accent-text bg-accent/12"
                : "text-white/35 hover:text-white/80 hover:bg-white/[0.06]"
            }`}
          >
            <Heart className={`w-3 h-3 ${cmt.likedByMe ? "fill-current" : ""}`} />
            {cmt.likes > 0 && <span>{cmt.likes}</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <article className="rounded-2xl bg-white/[0.025] border border-white/[0.07] overflow-hidden">
      <div className="p-3.5 space-y-3">
        {/* Post Header */}
        <div className="flex items-center justify-between gap-2">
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
                {isGuestPost && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/[0.06] text-[10.5px] text-(color:--text-muted) leading-none">
                    {t("playersWallWroteOnWall")}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-(color:--text-muted) mt-0.5 leading-tight flex items-center gap-1.5">
                <span>{formatShortRelativeTime(post.createdAt, lang)}</span>
                {post.edited && (
                  <span className="text-white/35">· {t("playersChatEdited")}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {post.authorId === "me" && onEditPost && !editingPost && (
              <button
                type="button"
                onClick={() => {
                  setEditPostDraft({ text: post.text, formattedHtml: post.formattedHtml });
                  setEditingPost(true);
                }}
                title={t("playersChatEdit")}
                aria-label={t("playersChatEdit")}
                className="w-7 h-7 rounded-lg text-white/35 hover:text-(color:--text-primary) hover:bg-white/[0.08] flex items-center justify-center transition-colors cursor-pointer shrink-0"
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

        {/* Body Text / Inline Editor */}
        {editingPost ? (
          <div className="space-y-2">
            <WallPostEditor
              autoFocus
              value={editPostDraft}
              onChange={setEditPostDraft}
              onSubmit={savePostEdit}
              onCancel={() => setEditingPost(false)}
              placeholder={t("playersWallPlaceholder")}
              className="w-full min-h-20 rounded-xl bg-(--bg-recessed) border border-white/[0.12] focus:border-accent/50 px-3 py-2 text-[13px] text-(color:--text-primary) leading-relaxed"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditingPost(false)}
                className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11.5px] text-(color:--text-secondary) cursor-pointer transition-colors"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={!editPostDraft.text.trim()}
                onClick={savePostEdit}
                className="h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 text-on-accent btn-bevel text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Check className="w-3 h-3" />
                <span>{t("save")}</span>
              </button>
            </div>
          </div>
        ) : post.text && (
          <div className={`text-[13px] text-(color:--text-primary)/92 leading-relaxed select-text ${WALL_POST_TEXT_LAYOUT}`}>
            {formattedHtml
              ? <div dangerouslySetInnerHTML={{ __html: formattedHtml }} />
              : post.text}
          </div>
        )}

        {/* Video Attachments (up to 100 MB) */}
        {(post.videos?.length ?? 0) > 0 && (
          <div className="space-y-2">
            {post.videos.map((vid, idx) => (
              <div
                key={`${post.id}-vid-${idx}`}
                className="rounded-xl overflow-hidden border border-white/[0.09] bg-black"
              >
                <video
                  src={resolveRiftMediaUrl(vid.url)}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-[340px] block bg-black"
                />
                {(vid.fileName || vid.sizeBytes > 0) && (
                  <div className="px-3 py-1.5 bg-(--bg-recessed) border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px] text-(color:--text-muted)">
                    <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                      <Video className="w-3.5 h-3.5 text-accent-text shrink-0" />
                      <span className="truncate">
                        {vid.fileName || t("playersChatVideoLabel")}
                      </span>
                    </span>
                    {vid.sizeBytes > 0 && (
                      <span className="font-mono tabular-nums shrink-0 text-white/45">
                        {formatBytesMb(vid.sizeBytes)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Images Grid */}
        {post.images.length > 0 && (
          <div
            className={`grid gap-2 ${
              post.images.length === 1 ? "grid-cols-1" : "grid-cols-2"
            }`}
          >
            {post.images.map((img, idx) => (
              <button
                key={`${post.id}-img-${idx}`}
                type="button"
                onClick={() => onOpenLightbox(post.images, idx)}
                className="group relative rounded-xl overflow-hidden border border-white/[0.08] bg-(--bg-recessed) cursor-pointer text-left"
              >
                <img
                  src={resolveRiftMediaUrl(img.url)}
                  alt={img.title ?? ""}
                  className={`w-full object-cover transition-transform duration-200 group-hover:scale-[1.015] ${
                    post.images.length === 1 ? "max-h-[300px]" : "h-40"
                  }`}
                />
              </button>
            ))}
          </div>
        )}

        {/* Secondary Compact Attached Modpack Card */}
        {attachedPack && (
          <button
            type="button"
            onClick={() => onOpenPack(attachedPack.id)}
            className="w-full rounded-xl px-3 py-2 bg-(--bg-recessed) hover:bg-white/[0.045] border border-white/[0.075] hover:border-white/[0.15] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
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

        {/* Clean Pill Action Bar */}
        <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onTogglePostLike(post.id)}
              className={`h-7.5 px-2.5 rounded-full text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer border ${
                post.likedByMe
                  ? "bg-accent/15 text-accent-text border-accent/30"
                  : "bg-white/[0.04] hover:bg-white/[0.08] text-(color:--text-secondary) border-transparent"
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
                  ? "bg-white/[0.09] text-(color:--text-primary)"
                  : "bg-white/[0.04] hover:bg-white/[0.08] text-(color:--text-secondary)"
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
            className="h-7.5 px-2.5 rounded-full text-[11.5px] text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-white/[0.07] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden @[500px]:inline">
              {t("playersPackShareInChat")}
            </span>
          </button>
        </div>
      </div>

      {(commentsOpen || post.comments.length > 0) && (
        <div className="relative px-3.5 py-3 border-t border-white/[0.06] bg-black/[0.16] flex flex-col gap-3">
          {hiddenPreview && previewAuthor && (
            <div className={commentsExpanded
              ? "absolute top-0 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
              : "relative isolate grid min-h-13 justify-items-center items-start pt-1.5"}
            >
              {!commentsExpanded && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden select-none"
                >
                  <div className="flex items-start gap-2.5 px-0.5 pt-1.5 opacity-40 blur-[1.4px]">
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
                  : "relative flex min-h-8 max-w-full items-center gap-2 rounded-full border border-accent/20 bg-(--bg-elevated) px-3 text-center text-[11.5px] font-medium text-accent-text shadow-sm hover:border-accent/40 hover:bg-(--bg-selected)"}`}
              >
                {commentsExpanded ? (
                  <ChevronUp aria-hidden="true" className="w-3.5 h-3.5" />
                ) : (
                  <>
                    <span aria-hidden="true" className="flex shrink-0">
                      <PlayerAvatar
                        {...previewAuthor}
                        size="xs"
                        className="!w-4 !h-4 !rounded-[5px]"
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
                            <span className="w-5 h-px bg-white/20" />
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
                              <span className="w-4 h-px bg-white/15" />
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
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              placeholder={t("playersWallCommentPlaceholder")}
              className="flex-1 min-w-0 h-8 px-3 rounded-full bg-(--bg-recessed) border border-white/[0.08] focus:border-white/20 text-[12px] text-(color:--text-primary) placeholder:text-white/30 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!commentDraft.trim()}
              aria-label={t("playersChatSend")}
              className="h-8 w-8 rounded-full bg-white/[0.07] hover:bg-accent hover:text-on-accent disabled:opacity-35 text-(color:--text-secondary) flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}
    </article>
  );
}
