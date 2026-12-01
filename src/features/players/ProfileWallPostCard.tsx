import { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Heart,
  MessageSquare,
  Send,
  Trash2,
  Video,
  X,
} from "@/shared/ui/icons";
import type { Account } from "@/shared/types";
import type { LightboxImageItem } from "@/shared/ui/ImageLightbox";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { useT } from "@/app/store";
import { resolveRiftMediaUrl } from "@/features/players/backendApi";
import { DEMO_HEADS } from "@/features/players/demoArt";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { formatShortRelativeTime } from "@/features/players/time";
import type {
  MyProfileSettings,
  PlayerProfile,
  SharedModpack,
  WallComment,
  WallPost,
} from "@/features/players/types";

const COMMENTS_PREVIEW_LIMIT = 4;

function formatBytesMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatRepliesToggleLabel(count: number, lang: string): string {
  if (lang === "ru") {
    const mod10 = count % 10;
    const mod100 = count % 100;
    let word = "ответов";
    if (mod10 === 1 && mod100 !== 11) word = "ответ";
    else if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
      word = "ответа";
    }
    return `Показать ${count} ${word}`;
  }
  return count === 1 ? "View 1 reply" : `View ${count} replies`;
}

interface ReplyTarget {
  parentId: string;
  replyToId: string;
  username: string;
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
  onDeletePost: (postId: string) => void;
  onTogglePostLike: (postId: string) => void;
  onAddComment: (
    postId: string,
    text: string,
    reply?: { parentId?: string | null; replyToId?: string | null }
  ) => void;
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
  onDeletePost,
  onTogglePostLike,
  onAddComment,
  onToggleCommentLike,
  onSharePost,
  onOpenLightbox,
}: ProfileWallPostCardProps) {
  const { t, lang } = useT();
  const [commentsOpen, setCommentsOpen] = useState(post.comments.length > 0);
  const [commentsExpanded, setCommentsExpanded] = useState(false);
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({});
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const commentInputRef = useRef<HTMLInputElement>(null);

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

  const hasHiddenComments = rootComments.length > COMMENTS_PREVIEW_LIMIT;
  const visibleRootComments =
    hasHiddenComments && !commentsExpanded
      ? rootComments.slice(-COMMENTS_PREVIEW_LIMIT)
      : rootComments;

  const handleReplyClick = (
    rootCommentId: string,
    targetCommentId: string,
    username: string
  ) => {
    setCommentsOpen(true);
    setReplyTarget({
      parentId: rootCommentId,
      replyToId: targetCommentId,
      username,
    });
    window.requestAnimationFrame(() => commentInputRef.current?.focus());
  };

  const toggleThread = (rootId: string) => {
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

    return (
      <div key={cmt.id} className="flex items-start gap-2.5 group/cmt">
        <button
          type="button"
          onClick={() => onOpenProfile(cmt.authorId)}
          className="shrink-0 mt-0.5 cursor-pointer"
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
          <div className="flex items-center gap-1.5 flex-wrap leading-tight">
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
              onClick={() => handleReplyClick(rootId, cmt.id, cmtAuthor.username)}
              className="font-medium text-white/45 hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              {t("playersChatReply")}
            </button>
          </div>
        </div>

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
              className="shrink-0 cursor-pointer"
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
              <div className="text-[11px] text-(color:--text-muted) mt-0.5 leading-tight">
                {formatShortRelativeTime(post.createdAt, lang)}
              </div>
            </div>
          </div>

          {canDelete && (
            <button
              type="button"
              onClick={() => onDeletePost(post.id)}
              title={t("playersWallDeletePost")}
              aria-label={t("playersWallDeletePost")}
              className="w-7 h-7 rounded-lg text-white/35 hover:text-red-300 hover:bg-red-500/12 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Body Text */}
        {post.text && (
          <p className="text-[13px] text-(color:--text-primary)/92 leading-relaxed whitespace-pre-wrap break-words select-text">
            {post.text}
          </p>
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
        <div className="pt-1 flex items-center justify-between gap-2">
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
            <Send className="w-3.5 h-3.5" />
            <span className="hidden @[460px]:inline">
              {t("playersPackShareInChat")}
            </span>
          </button>
        </div>
      </div>

      {/* TikTok-style Threaded Comments Footer Band */}
      {(commentsOpen || post.comments.length > 0) && (
        <div className="px-3.5 py-3 border-t border-white/[0.06] bg-black/[0.16] space-y-3">
          {hasHiddenComments && (
            <button
              type="button"
              onClick={() => setCommentsExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent-text/90 hover:text-accent-text transition-colors cursor-pointer"
            >
              {commentsExpanded ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>{t("playersWallHideComments")}</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>
                    {t("playersWallShowAllComments")} ({post.comments.length})
                  </span>
                </>
              )}
            </button>
          )}

          {visibleRootComments.length > 0 && (
            <div className="space-y-3">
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
                              <span>{lang === "ru" ? "Скрыть" : "Hide"}</span>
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

          {/* Reply context pill + Clean pill comment input */}
          <div className="space-y-1.5 pt-0.5">
            {replyTarget && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-white/[0.045] text-[11px] text-(color:--text-muted)">
                <span className="truncate">
                  {lang === "ru" ? "Ответ пользователю " : "Replying to "}
                  <span className="font-semibold text-(color:--text-primary)">
                    @{replyTarget.username}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  aria-label="Cancel reply"
                  className="w-4 h-4 rounded-full hover:bg-white/[0.1] flex items-center justify-center text-white/50 hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!commentDraft.trim()) return;
                const activeReply = replyTarget;
                onAddComment(
                  post.id,
                  commentDraft,
                  activeReply
                    ? {
                        parentId: activeReply.parentId,
                        replyToId: activeReply.replyToId,
                      }
                    : undefined
                );
                setCommentDraft("");
                setReplyTarget(null);
                if (activeReply) {
                  setExpandedThreads((prev) => ({
                    ...prev,
                    [activeReply.parentId]: true,
                  }));
                } else if (rootComments.length >= COMMENTS_PREVIEW_LIMIT) {
                  setCommentsExpanded(true);
                }
              }}
              className="flex items-center gap-2"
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
                onKeyDown={(e) => {
                  if (e.key === "Escape" && replyTarget) {
                    setReplyTarget(null);
                  }
                }}
                placeholder={
                  replyTarget
                    ? lang === "ru"
                      ? `Ответить @${replyTarget.username}…`
                      : `Reply to @${replyTarget.username}…`
                    : t("playersWallCommentPlaceholder")
                }
                className="flex-1 h-8 px-3 rounded-full bg-(--bg-recessed) border border-white/[0.08] focus:border-white/20 text-[12px] text-(color:--text-primary) placeholder:text-white/30 focus:outline-none"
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
        </div>
      )}
    </article>
  );
}
