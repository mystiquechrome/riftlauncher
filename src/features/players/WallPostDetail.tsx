import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, FileText, Loader2 } from "@/shared/ui/icons";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  ImageLightbox,
  type LightboxImageItem,
} from "@/shared/ui/ImageLightbox";
import { useLauncherStore, useT } from "@/app/store";
import type { Account } from "@/shared/types";
import { PackStatusChip } from "@/features/players/PackStatusChip";
import { ProfileWallPostCard } from "@/features/players/ProfileWallPostCard";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import { useSocialStore } from "@/features/players/socialStore";
import {
  WallPostComposer,
  type WallPostComposerPayload,
} from "@/features/players/WallPostComposer";
import type { SharedModpack, WallPost } from "@/features/players/types";

interface WallPostDetailProps {
  postId: string;
  activeAccount: Account | null;
  onBack: () => void;
  onOpenProfile: (playerId: string) => void;
  onOpenPack: (packId: string) => void;
  navigateToChatOnShare?: boolean;
  motion?: "drill-in";
}

export function WallPostDetail({
  postId,
  activeAccount,
  onBack,
  onOpenProfile,
  onOpenPack,
  navigateToChatOnShare = false,
  motion,
}: WallPostDetailProps) {
  const { t } = useT();
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const setFeedPostId = useLauncherStore((s) => s.setFeedPostId);
  const posts = useSocialStore((s) => s.posts);
  const packs = useSocialStore((s) => s.packs);
  const players = useSocialStore((s) => s.players);
  const myProfile = useSocialStore((s) => s.myProfile);
  const authToken = useSocialStore((s) => s.authToken);
  const createWallPost = useSocialStore((s) => s.createWallPost);
  const editWallPost = useSocialStore((s) => s.editWallPost);
  const deleteWallPost = useSocialStore((s) => s.deleteWallPost);
  const togglePostLike = useSocialStore((s) => s.togglePostLike);
  const addPostComment = useSocialStore((s) => s.addPostComment);
  const deletePostComment = useSocialStore((s) => s.deletePostComment);
  const toggleCommentLike = useSocialStore((s) => s.toggleCommentLike);
  const fetchPostById = useSocialStore((s) => s.fetchPostById);
  const setActiveFeedTag = useSocialStore((s) => s.setActiveFeedTag);

  const [shareTarget, setShareTarget] = useState<{
    postId: string;
    title: string;
  } | null>(null);
  const [quoteTarget, setQuoteTarget] = useState<WallPost | null>(null);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [lightbox, setLightbox] = useState<{
    images: LightboxImageItem[];
    index: number;
  } | null>(null);

  const post = useMemo(
    () => posts.find((p) => p.id === postId) ?? null,
    [posts, postId]
  );

  useEffect(() => {
    if (post || !authToken) return;
    let cancelled = false;
    setLoadingRemote(true);
    void fetchPostById(postId).finally(() => {
      if (!cancelled) setLoadingRemote(false);
    });
    return () => {
      cancelled = true;
    };
  }, [post, postId, authToken, fetchPostById]);

  const handleTagClick = useCallback(
    (tag: string) => {
      setActiveFeedTag(tag);
      setFeedPostId(null);
      setPanelMode("feed");
    },
    [setActiveFeedTag, setFeedPostId, setPanelMode]
  );

  const handleQuotePublish = useCallback(
    (payload: WallPostComposerPayload) => {
      createWallPost({
        text: payload.text,
        formattedHtml: payload.formattedHtml,
        images: payload.images,
        videos: payload.videos,
        attachedPackId: payload.attachedPackId,
        repostOfId: payload.repostOfId ?? quoteTarget?.id ?? null,
      });
      setQuoteTarget(null);
    },
    [createWallPost, quoteTarget]
  );

  const attachedPack = useMemo(() => {
    if (!post?.attachedPackId) return null;
    return packs.find((p) => p.id === post.attachedPackId) ?? null;
  }, [packs, post?.attachedPackId]);

  const myUsername = activeAccount?.username ?? "player";

  const renderPackChip = useCallback(
    (pack: SharedModpack) => (
      <PackStatusChip pack={pack} isOwnPack={pack.ownerId === "me"} />
    ),
    []
  );

  const handleDelete = useCallback(
    (id: string) => {
      deleteWallPost(id);
      onBack();
    },
    [deleteWallPost, onBack]
  );

  return (
    <div
      data-view-motion={motion}
      className="relative h-full flex-1 flex flex-col min-h-0 overflow-hidden"
    >
      {/* Floating back button anchored to the left edge */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 px-3 pt-3">
        <button
          type="button"
          onClick={onBack}
          title={t("back")}
          aria-label={t("back")}
          className="pointer-events-auto profile-action w-8 h-8 rounded-lg inline-flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4.5 h-4.5" />
        </button>
      </div>

      <ScrollArea
        className="flex-1 min-h-0"
        contentClassName="@container min-h-full flex flex-col"
        trackInsetTop={14}
        trackInsetBottom={14}
      >
        <div className="mx-auto w-full max-w-[640px] px-4 pt-14 @[740px]:pt-3.5 pb-10 flex-1 flex flex-col min-w-0">
          {!post ? (
            <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center gap-3 text-center">
              {loadingRemote ? (
                <Loader2 className="w-5 h-5 animate-spin text-(color:--text-muted)" />
              ) : (
                <>
                  <div className="text-(color:--text-muted)/55">
                    <FileText size={28} />
                  </div>
                  <p className="text-[13.5px] font-medium text-(color:--text-secondary)">
                    {t("postNotFound")}
                  </p>
                  <button
                    type="button"
                    onClick={onBack}
                    className="h-8 px-3.5 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] text-[12px] leading-none font-medium text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {t("back")}
                  </button>
                </>
              )}
            </div>
          ) : (
            <ProfileWallPostCard
              post={post}
              variant="detail"
              isOwnWall={post.wallOwnerId === "me"}
              fullWidth
              showWallTarget
              myUsername={myUsername}
              activeAccount={activeAccount}
              myProfile={myProfile}
              players={players}
              attachedPack={attachedPack}
              renderPackStatusChip={renderPackChip}
              onOpenPost={(id) => setFeedPostId(id)}
              onOpenProfile={onOpenProfile}
              onOpenPack={onOpenPack}
              onEditPost={editWallPost}
              onDeletePost={handleDelete}
              onTogglePostLike={togglePostLike}
              onAddComment={addPostComment}
              onDeleteComment={deletePostComment}
              onToggleCommentLike={toggleCommentLike}
              onQuotePost={(p) => setQuoteTarget(p)}
              onTagClick={handleTagClick}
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
          )}
        </div>
      </ScrollArea>

      {shareTarget && (
        <ShareToFriendModal
          postId={shareTarget.postId}
          title={shareTarget.title}
          navigateToChat={navigateToChatOnShare}
          onClose={() => setShareTarget(null)}
        />
      )}

      {quoteTarget && (
        <WallPostComposer
          open={Boolean(quoteTarget)}
          onClose={() => setQuoteTarget(null)}
          onPublish={handleQuotePublish}
          playerId="me"
          isMe
          displayName={myUsername}
          packs={packs}
          authToken={authToken}
          isMac={typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)}
          quotedPost={quoteTarget}
        />
      )}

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
