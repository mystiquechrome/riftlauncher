import { useEffect, useMemo, useRef, useState } from "react";
import { BellIcon } from "@solar-icons/react/linear/bell";
import { ArrowUpCircle, Check, Copy, Loader2, X } from "@/shared/ui/icons";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { riftApi } from "@/shared/api/rift";
import { useLauncherStore, useT } from "@/app/store";
import { useUpdaterStore } from "@/shared/updater/updaterStore";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";
import {
  useCompanionMutations,
  useCompanionOverview,
} from "@/features/panel/useCompanionStatus";
import type {
  DirectMessage,
  PlayerProfile,
  SocialNotification,
} from "@/features/players/types";

interface TitlebarNotificationCenterProps {
  searchOpen: boolean;
  onInspectError: (item: { id: string; message: string; detail?: string }) => void;
  onCopyText: (text: string) => void;
}

function MiniPlayerAvatar({
  avatarUrl,
  username,
  size = 18,
}: {
  avatarUrl?: string | null;
  username: string;
  size?: number;
}) {
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt=""
        style={{ width: size, height: size }}
        className="rounded-[5px] object-cover shrink-0 bg-(--bg-recessed) [image-rendering:pixelated]"
      />
    );
  }
  return (
    <span
      style={{ width: size, height: size }}
      className="rounded-[5px] bg-(--bg-selected) border border-(--border-subtle) text-[10px] font-semibold text-(color:--text-secondary) inline-flex items-center justify-center shrink-0 uppercase"
    >
      {username.slice(0, 1) || "?"}
    </span>
  );
}

export function TitlebarNotificationCenter({
  searchOpen,
  onInspectError,
  onCopyText,
}: TitlebarNotificationCenterProps) {
  const { t, lang } = useT();

  const isZoomHudShown = useLauncherStore((s) => s.zoomHudOpen);
  const toasts = useLauncherStore((s) => s.toasts);
  const notifications = useLauncherStore((s) => s.notifications);
  const notificationCenterOpen = useLauncherStore(
    (s) => s.notificationCenterOpen
  );
  const toggleNotificationCenter = useLauncherStore(
    (s) => s.toggleNotificationCenter
  );
  const setNotificationCenterOpen = useLauncherStore(
    (s) => s.setNotificationCenterOpen
  );
  const dismissToast = useLauncherStore((s) => s.dismissToast);
  const removeNotification = useLauncherStore((s) => s.removeNotification);
  const clearNotifications = useLauncherStore((s) => s.clearNotifications);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const setFeedPostId = useLauncherStore((s) => s.setFeedPostId);

  const updateStatus = useUpdaterStore((s) => s.status);
  const updateVersion = useUpdaterStore((s) => s.availableVersion);
  const updateCanAutoInstall = useUpdaterStore((s) => s.canAutoInstall);
  const updateFallbackUrl = useUpdaterStore((s) => s.fallbackDownloadUrl);
  const updateWaitingForGame = useUpdaterStore((s) => s.waitingForGameExit);
  const updateDownloadedBytes = useUpdaterStore((s) => s.downloadedBytes);
  const updateTotalBytes = useUpdaterStore((s) => s.totalBytes);
  const updateDismissed = useUpdaterStore((s) => s.dismissedBanner);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);
  const applyReadyUpdate = useUpdaterStore((s) => s.applyReadyUpdate);
  const dismissUpdateBanner = useUpdaterStore((s) => s.dismissBanner);

  const players = useSocialStore((s) => s.players);
  const messages = useSocialStore((s) => s.messages);
  const socialNotifications = useSocialStore((s) => s.notifications);
  const unreadSocialEventsCount = useSocialStore(
    (s) => s.unreadSocialNotifCount
  );
  const markSocialNotificationsRead = useSocialStore(
    (s) => s.markSocialNotificationsRead
  );
  const connectionStatus = useSocialStore((s) => s.connectionStatus);
  const connectionError = useSocialStore((s) => s.connectionError);
  const hasConnectedOnce = useSocialStore((s) => s.hasConnectedOnce);
  const isRetryingConnection = useSocialStore((s) => s.isRetrying);
  const retryConnection = useSocialStore((s) => s.retryConnection);
  const openPlayerChat = useSocialStore((s) => s.openPlayerChat);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);

  const { data: companionOverview } = useCompanionOverview();
  const { updateAllMutation: updateAllCompanionMutation } = useCompanionMutations();
  const outdatedCompanionCount = companionOverview?.outdatedInstanceIds.length ?? 0;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Avoid flashing "connecting..." during fast cold-start handshakes, while
  // showing reconnect / slow-connect states smoothly like Telegram.
  const [showConnectingBadge, setShowConnectingBadge] = useState(false);
  useEffect(() => {
    if (connectionStatus !== "connecting") {
      setShowConnectingBadge(false);
      return;
    }
    const delayMs = hasConnectedOnce ? 400 : 1200;
    const timer = window.setTimeout(() => setShowConnectingBadge(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [connectionStatus, hasConnectedOnce]);

  const showOfflineStatus = connectionStatus === "error";
  const showConnectingStatus = !showOfflineStatus && showConnectingBadge;
  const showConnectionStatus = showOfflineStatus || showConnectingStatus;

  const renderedToast = !notificationCenterOpen && !searchOpen
    ? (toasts[toasts.length - 1] ?? null)
    : null;
  const extraQueueCount = Math.max(0, toasts.length - 1);

  // Refresh relative timestamps while Notification Center is open
  const [, setTimeTick] = useState(0);
  useEffect(() => {
    if (!notificationCenterOpen) return;
    const interval = window.setInterval(() => {
      setTimeTick((n) => n + 1);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [notificationCenterOpen]);

  // Close on click outside
  useEffect(() => {
    if (!notificationCenterOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setNotificationCenterOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [notificationCenterOpen, setNotificationCenterOpen]);

  // Close Notification Center when zoom HUD appears
  useEffect(() => {
    if (isZoomHudShown && notificationCenterOpen) {
      setNotificationCenterOpen(false);
    }
  }, [isZoomHudShown, notificationCenterOpen, setNotificationCenterOpen]);

  const playersById = useMemo(() => {
    const map = new Map<string, PlayerProfile>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  // Live unread direct message threads (non-muted peers)
  const unreadConversations = useMemo(() => {
    const grouped = new Map<
      string,
      { peer: PlayerProfile; latest: DirectMessage; count: number }
    >();
    for (const msg of messages) {
      if (msg.senderId === "me" || msg.read) continue;
      const peer = playersById.get(msg.peerId);
      if (!peer || peer.isMuted) continue;
      const existing = grouped.get(msg.peerId);
      if (!existing) {
        grouped.set(msg.peerId, { peer, latest: msg, count: 1 });
      } else {
        existing.count += 1;
        if (msg.createdAt >= existing.latest.createdAt) {
          existing.latest = msg;
        }
      }
    }
    return Array.from(grouped.values()).sort((a, b) =>
      b.latest.createdAt.localeCompare(a.latest.createdAt)
    );
  }, [messages, playersById]);

  // Live incoming friend requests (non-muted)
  const incomingRequests = useMemo(
    () => players.filter((p) => p.relation === "incoming" && !p.isMuted),
    [players]
  );

  // Avoid showing duplicate player rows in activity list while they're already live above
  const activeSocialPlayerIds = useMemo(() => {
    const set = new Set<string>();
    for (const conv of unreadConversations) set.add(conv.peer.id);
    for (const req of incomingRequests) set.add(req.id);
    return set;
  }, [unreadConversations, incomingRequests]);

  const activityItems = useMemo(
    () =>
      notifications.filter(
        (n) =>
          !(
            (n.kind === "message" || n.kind === "friend_request") &&
            n.playerId &&
            activeSocialPlayerIds.has(n.playerId)
          )
      ),
    [notifications, activeSocialPlayerIds]
  );

  const unreadActivityCount = useMemo(
    () =>
      notifications.filter(
        (n) =>
          n.unread && n.kind !== "message" && n.kind !== "friend_request"
      ).length,
    [notifications]
  );

  const hasUnreadError = useMemo(
    () => notifications.some((n) => n.unread && n.kind === "error"),
    [notifications]
  );

  const unreadSocialTotal = useMemo(() => {
    const msgCount = unreadConversations.reduce((sum, c) => sum + c.count, 0);
    return msgCount + incomingRequests.length;
  }, [unreadConversations, incomingRequests]);

  const totalUnreadCount =
    unreadActivityCount +
    unreadSocialTotal +
    unreadSocialEventsCount +
    (outdatedCompanionCount > 0 ? 1 : 0);

  const socialNotifLabel = (kind: SocialNotification["kind"]) => {
    switch (kind) {
      case "post_like":
        return t("notificationsPostLike");
      case "comment":
        return t("notificationsComment");
      case "comment_reply":
        return t("notificationsCommentReply");
      case "comment_like":
        return t("notificationsCommentLike");
      case "mention":
        return t("notificationsMention");
      case "repost":
        return t("notificationsRepost");
      case "quote":
        return t("notificationsQuote");
      case "follow":
        return t("notificationsFollow");
    }
  };

  const handleOpenSocialNotif = (notif: SocialNotification) => {
    if (!notif.read) {
      markSocialNotificationsRead([notif.id]);
    }
    setNotificationCenterOpen(false);
    if (notif.kind === "follow") {
      setPanelMode("players");
      openPlayerProfile(notif.actorId);
    } else if (notif.postId) {
      setPanelMode("feed");
      setFeedPostId(notif.postId);
    } else {
      setPanelMode("players");
      openPlayerProfile(notif.actorId);
    }
  };

  const isUpdaterVisibleInTitlebar =
    !updateDismissed &&
    Boolean(updateVersion) &&
    (updateStatus === "available" ||
      updateStatus === "downloading" ||
      updateStatus === "ready" ||
      updateStatus === "installing");

  const updatePercent =
    updateStatus === "installing" || updateStatus === "ready"
      ? 100
      : updateTotalBytes && updateTotalBytes > 0
        ? Math.min(
            100,
            Math.round((updateDownloadedBytes / updateTotalBytes) * 100)
          )
        : null;

  const formatMessagePreview = (msg: DirectMessage) => {
    const trimmed = msg.text.trim();
    if (trimmed) return trimmed;
    if (msg.imageData) return t("notificationsPhotoAttachment");
    if (msg.videoUrl) return t("notificationsVideoAttachment");
    if (msg.sharedPackId) return t("notificationsPackAttachment");
    if (msg.sharedPostId) return t("notificationsPostAttachment");
    return "...";
  };

  const handleOpenPlayerChat = (playerId: string) => {
    setNotificationCenterOpen(false);
    setPanelMode("players");
    openPlayerChat(playerId);
  };

  const handleOpenPlayerProfile = (playerId: string) => {
    setNotificationCenterOpen(false);
    setPanelMode("players");
    openPlayerProfile(playerId);
  };

  const handleUpdateAction = async () => {
    if (updateStatus === "ready") {
      await applyReadyUpdate({ force: true });
      return;
    }
    if (updateStatus === "available") {
      if (updateCanAutoInstall) {
        await installUpdate();
      } else if (updateFallbackUrl) {
        await riftApi.openUrl(updateFallbackUrl);
      }
    }
  };


  const hasAnyCenterContent =
    isUpdaterVisibleInTitlebar ||
    unreadConversations.length > 0 ||
    incomingRequests.length > 0 ||
    socialNotifications.length > 0 ||
    activityItems.length > 0;

  return (
    <>
      <div className="pointer-events-none absolute inset-y-0 inset-x-[26%] flex items-center justify-center">
        {renderedToast ? (
          renderedToast.tone === "error" ? (
            <div
              key={renderedToast.id}
              className={`toast-enter status-error-group h-7 px-3 rounded-full text-tone-danger text-[12.5px] font-medium flex items-center gap-1.5 max-w-[min(520px,100%)] transition-colors ${
                !isZoomHudShown
                  ? "pointer-events-auto"
                  : "pointer-events-none"
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-tone-danger-icon shrink-0" />
              <button
                type="button"
                onClick={() => onInspectError(renderedToast)}
                title={t("details")}
                className="truncate leading-none hover:text-tone-danger-strong transition-colors cursor-pointer min-w-0"
              >
                {renderedToast.message}
              </button>
              {extraQueueCount > 0 && (
                <button
                  type="button"
                  onClick={toggleNotificationCenter}
                  className="h-4 px-1.5 rounded-full bg-red-500/15 hover:bg-red-500/25 text-[10.5px] font-semibold tabular-nums text-tone-danger-strong inline-flex items-center transition-colors cursor-pointer shrink-0"
                >
                  +{extraQueueCount}
                </button>
              )}
              <div className="status-error-actions flex items-center gap-1 shrink-0">
                <span className="w-px h-3 bg-red-500/25 mx-0.5 shrink-0" />
                <button
                  type="button"
                  onClick={() => onInspectError(renderedToast)}
                  className="h-5 px-1.5 rounded-full hover:bg-red-500/15 text-[11.5px] font-normal text-tone-danger/85 hover:text-tone-danger-strong transition-colors cursor-pointer shrink-0"
                >
                  {t("details")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCopyText(renderedToast.detail ?? renderedToast.message)
                  }
                  title={t("copy")}
                  aria-label={t("copy")}
                  className="w-5 h-5 rounded-full hover:bg-red-500/15 flex items-center justify-center text-tone-danger/75 hover:text-tone-danger-strong transition-colors cursor-pointer shrink-0"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(renderedToast.id)}
                title={t("dismiss")}
                aria-label={t("dismiss")}
                className="w-5 h-5 rounded-full hover:bg-red-500/15 flex items-center justify-center text-tone-danger/65 hover:text-tone-danger-strong transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : renderedToast.kind === "message" ||
            renderedToast.kind === "friend_request" ? (
            <button
              key={renderedToast.id}
              type="button"
              onClick={() => {
                dismissToast(renderedToast.id);
                if (renderedToast.playerId) {
                  if (renderedToast.kind === "message") {
                    handleOpenPlayerChat(renderedToast.playerId);
                  } else {
                    handleOpenPlayerProfile(renderedToast.playerId);
                  }
                } else {
                  toggleNotificationCenter();
                }
              }}
              className={`toast-enter h-7 px-2.5 rounded-full hover:bg-ink/[0.06] text-[12.5px] flex items-center gap-2 max-w-[min(460px,100%)] transition-colors cursor-pointer ${
                !isZoomHudShown
                  ? "pointer-events-auto"
                  : "pointer-events-none"
              }`}
            >
              <MiniPlayerAvatar
                avatarUrl={renderedToast.avatarUrl}
                username={renderedToast.title ?? "?"}
                size={16}
              />
              {renderedToast.title && (
                <span className="font-semibold text-(color:--text-primary) shrink-0 leading-none">
                  {renderedToast.title}
                </span>
              )}
              <span className="truncate text-(color:--text-secondary) leading-none">
                {renderedToast.message}
              </span>
              {extraQueueCount > 0 && (
                <span className="h-4 px-1.5 rounded-full bg-ink/[0.09] text-[10.5px] font-semibold tabular-nums text-(color:--text-secondary) inline-flex items-center shrink-0">
                  +{extraQueueCount}
                </span>
              )}
            </button>
          ) : (
            <button
              key={renderedToast.id}
              type="button"
              onClick={toggleNotificationCenter}
              title={t("notificationsTitle")}
              className={`toast-enter h-7 px-3 rounded-full hover:bg-ink/[0.06] text-[12.5px] font-medium text-(color:--text-primary) flex items-center gap-1.5 max-w-[min(460px,100%)] transition-colors cursor-pointer ${
                !isZoomHudShown
                  ? "pointer-events-auto"
                  : "pointer-events-none"
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-tone-info shrink-0" />
              <span className="truncate leading-none">
                {renderedToast.message}
              </span>
              {extraQueueCount > 0 && (
                <span className="h-4 px-1.5 rounded-full bg-ink/[0.09] text-[10.5px] font-semibold tabular-nums text-(color:--text-secondary) inline-flex items-center shrink-0">
                  +{extraQueueCount}
                </span>
              )}
            </button>
          )
        ) : null}
      </div>
      <div className="relative">
        <button
          ref={triggerRef}
          type="button"
          onClick={toggleNotificationCenter}
          className="titlebar-button"
          aria-expanded={notificationCenterOpen}
          aria-label={t("notificationsTitle") + (totalUnreadCount ? " (" + totalUnreadCount + ")" : "")}
          title={showOfflineStatus ? t("connectionOffline") : showConnectingStatus
            ? t("connectionConnecting") : t("notificationsTitle")}
        >
          <BellIcon size={18} />
          {(totalUnreadCount > 0 || showConnectionStatus || isUpdaterVisibleInTitlebar) && (
            <span className={`titlebar-dot ${hasUnreadError || showOfflineStatus
              ? "bg-tone-danger-icon" : showConnectingStatus
                ? "bg-tone-warn-icon animate-pulse" : "bg-tone-info"}`} />
          )}
        </button>
        {notificationCenterOpen && (
          <div
            ref={panelRef}
            role="dialog"
            aria-label={t("notificationsTitle")}
            className="titlebar-popover popover-enter absolute right-0 w-[356px] p-2 space-y-2"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5">
              <span className="text-[12.5px] font-semibold text-(color:--text-primary)">
                {t("notificationsTitle")}
              </span>
              {activityItems.length > 0 && (
                <button
                  type="button"
                  onClick={clearNotifications}
                  className="text-[11.5px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                >
                  {t("notificationsClearAll")}
                </button>
              )}
            </div>

            {/* Main list or empty state */}
            {hasAnyCenterContent ||
            outdatedCompanionCount > 0 ||
            showConnectionStatus ? (
              <ScrollArea className="max-h-[320px]" viewportClassName="pr-2" contentClassName="space-y-2" trackInset={8}>
                {isUpdaterVisibleInTitlebar && updateVersion && (
                  <div className="flex items-center gap-2 rounded-xl bg-ink/5 px-2.5 py-2 text-[12px]">
                    <ArrowUpCircle size={16} className="shrink-0 text-tone-info" />
                    <span className="min-w-0 flex-1 truncate">
                      Rift v{updateVersion}
                      {updateStatus === "downloading" && (updatePercent !== null
                        ? ` · ${updatePercent}%` : ` · ${t("updateDownloading")}`)}
                      {(updateStatus === "installing" || (updateStatus === "ready" && !updateWaitingForGame))
                        && ` · ${t("notificationsRestartingShort")}`}
                    </span>
                    {(updateStatus === "available" || (updateStatus === "ready" && updateWaitingForGame)) && (
                      <button type="button" onClick={() => void handleUpdateAction()}
                        className="rounded-lg bg-accent px-2 py-1 text-[11px] font-medium text-on-accent cursor-pointer">
                        {t(updateStatus === "ready" ? "updateRestartNowBtn"
                          : updateCanAutoInstall ? "updateInstallRestartBtn" : "updateDownloadBtn")}
                      </button>
                    )}
                    {updateStatus === "available" && (
                      <button type="button" onClick={dismissUpdateBanner} aria-label={t("dismiss")} className="titlebar-button">
                        <X size={14} />
                      </button>
                    )}
                  </div>
                )}
                {/* Live Rift connection status */}
                {showConnectionStatus && (
                  <div
                    className={`rounded-[11px] px-2.5 py-2 flex items-center justify-between gap-2.5 border ${
                      showOfflineStatus
                        ? "bg-red-500/[0.07] border-red-400/20"
                        : "bg-amber-500/[0.07] border-amber-400/20"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          showOfflineStatus
                            ? "bg-tone-danger-icon"
                            : "bg-tone-warn-icon animate-pulse"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold text-(color:--text-primary) truncate">
                          {showOfflineStatus
                            ? t("connectionOffline")
                            : t("connectionConnecting")}
                        </div>
                        <div
                          title={
                            connectionError && connectionError !== "offline"
                              ? connectionError
                              : undefined
                          }
                          className="text-[11px] text-(color:--text-secondary) truncate"
                        >
                          {t("connectionReconnectingHint")}
                        </div>
                      </div>
                    </div>
                    {showOfflineStatus && (
                      <button
                        type="button"
                        disabled={isRetryingConnection}
                        onClick={() => void retryConnection()}
                        className="h-6.5 px-2.5 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] text-(color:--text-primary) text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        {isRetryingConnection && (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        )}
                        <span>{t("connectionRetry")}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Built-in Rift Companion mod updates */}
                {outdatedCompanionCount > 0 && (
                  <div className="rounded-[11px] bg-tone-info/[0.09] border border-tone-info/22 px-2.5 py-2 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <ArrowUpCircle className="w-4 h-4 text-tone-info shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold text-(color:--text-primary) truncate">
                          {t("companionOutdatedNotifTitle")}
                        </div>
                        <div className="text-[11px] text-(color:--text-secondary) truncate">
                          {t("companionOutdatedNotifSub")} {outdatedCompanionCount}
                          {companionOverview?.bundledVersion
                            ? ` · v${companionOverview.bundledVersion}`
                            : ""}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={updateAllCompanionMutation.isPending}
                      onClick={() => updateAllCompanionMutation.mutate()}
                      className="h-6.5 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {updateAllCompanionMutation.isPending && (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      )}
                      <span>
                        {updateAllCompanionMutation.isPending
                          ? t("companionUpdatingBtn")
                          : t("companionUpdateAllBtn")}
                      </span>
                    </button>
                  </div>
                )}

                {/* Live unread player messages & friend requests */}
                {(incomingRequests.length > 0 ||
                  unreadConversations.length > 0) && (
                  <div className="space-y-1">
                    <div className="px-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-(color:--text-muted)">
                      {t("notificationsFromPlayers")}
                    </div>

                    {incomingRequests.map((player) => (
                      <div
                        key={`req-${player.id}`}
                        className="rounded-[11px] bg-(--bg-panel)/75 hover:bg-(--bg-panel) border border-(--border-subtle) px-2.5 py-2 flex items-center gap-2.5 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenPlayerProfile(player.id)}
                          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <MiniPlayerAvatar
                            avatarUrl={
                              player.customAvatarData || player.skinHeadData
                            }
                            username={player.username}
                            size={24}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-semibold text-(color:--text-primary) truncate">
                              {player.username}
                            </div>
                            <div className="text-[11px] text-(color:--text-muted) truncate">
                              {t("notificationsFriendRequest")}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => acceptFriendRequest(player.id)}
                            title={t("notificationsAccept")}
                            aria-label={t("notificationsAccept")}
                            className="w-6.5 h-6.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => declineFriendRequest(player.id)}
                            title={t("notificationsDecline")}
                            aria-label={t("notificationsDecline")}
                            className="w-6.5 h-6.5 rounded-lg bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}

                    {unreadConversations.map(({ peer, latest, count }) => (
                      <button
                        key={`msg-${peer.id}`}
                        type="button"
                        onClick={() => handleOpenPlayerChat(peer.id)}
                        className="w-full rounded-[11px] bg-(--bg-panel)/75 hover:bg-(--bg-panel) border border-(--border-subtle) px-2.5 py-2 flex items-center gap-2.5 text-left transition-colors cursor-pointer"
                      >
                        <MiniPlayerAvatar
                          avatarUrl={peer.customAvatarData || peer.skinHeadData}
                          username={peer.username}
                          size={24}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold text-(color:--text-primary) truncate">
                              {peer.username}
                            </span>
                            <span className="text-[10.5px] text-(color:--text-muted) shrink-0">
                              {formatShortRelativeTime(latest.createdAt, lang)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-[11.5px] text-(color:--text-secondary) truncate">
                              {formatMessagePreview(latest)}
                            </span>
                            <span className="h-4 min-w-[16px] px-1 rounded-full bg-tone-info text-on-info text-[10px] font-bold tabular-nums inline-flex items-center justify-center shrink-0">
                              {count > 9 ? "9+" : count}
                            </span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {/* Social activity notifications (likes, replies, mentions, reposts, follows) */}
                {socialNotifications.length > 0 && (
                  <div className="space-y-1">
                    <div className="px-1.5 flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-(color:--text-muted)">
                        {t("notificationsEvents")}
                      </span>
                      {unreadSocialEventsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => markSocialNotificationsRead()}
                          className="text-[10.5px] font-medium text-accent-text hover:underline cursor-pointer"
                        >
                          {t("notificationsMarkAllRead")}
                        </button>
                      )}
                    </div>

                    {socialNotifications.slice(0, 20).map((notif) => {
                      const actor = playersById.get(notif.actorId);
                      const actorName = actor?.username ?? notif.actorId;
                      return (
                        <button
                          key={notif.id}
                          type="button"
                          onClick={() => handleOpenSocialNotif(notif)}
                          className={`w-full rounded-[11px] px-2.5 py-2 flex items-start gap-2.5 text-left transition-colors cursor-pointer ${
                            notif.read
                              ? "hover:bg-ink/[0.04] border border-transparent"
                              : "bg-accent/[0.07] hover:bg-accent/[0.12] border border-accent/20"
                          }`}
                        >
                          <MiniPlayerAvatar
                            avatarUrl={
                              actor?.customAvatarData || actor?.skinHeadData
                            }
                            username={actorName}
                            size={22}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11.5px] text-(color:--text-primary) truncate">
                                <span className="font-semibold">{actorName}</span>{" "}
                                <span className="text-(color:--text-secondary)">
                                  {socialNotifLabel(notif.kind)}
                                </span>
                              </span>
                              <span className="text-[10px] text-(color:--text-muted) shrink-0">
                                {formatShortRelativeTime(notif.createdAt, lang)}
                              </span>
                            </div>
                            {notif.excerpt && (
                              <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5">
                                {notif.excerpt}
                              </div>
                            )}
                          </div>
                          {!notif.read && (
                            <span className="w-1.5 h-1.5 rounded-full bg-accent mt-2 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Recent activity / system & error history */}
                {activityItems.length > 0 && (
                  <div className="space-y-0.5">
                    {(incomingRequests.length > 0 ||
                      unreadConversations.length > 0) && (
                      <div className="px-1.5 pt-0.5 pb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-(color:--text-muted)">
                        {t("notificationsRecent")}
                      </div>
                    )}

                    {activityItems.map((item) => {
                      const isError = item.kind === "error";
                      const isPlayerItem =
                        item.kind === "message" ||
                        item.kind === "friend_request";

                      return (
                        <div
                          key={item.id}
                          className={`group rounded-[11px] px-2.5 py-2 flex items-start gap-2 transition-colors ${
                            isError
                              ? "bg-red-500/[0.06] border border-red-500/20 hover:bg-red-500/[0.09]"
                              : "hover:bg-ink/[0.04] border border-transparent"
                          }`}
                        >
                          {isPlayerItem ? (
                            <div className="mt-0.5">
                              <MiniPlayerAvatar
                                avatarUrl={item.avatarUrl}
                                username={item.title ?? "?"}
                                size={20}
                              />
                            </div>
                          ) : (
                            <span
                              className={`w-1.5 h-1.5 rounded-full mt-[6px] shrink-0 ${
                                isError ? "bg-tone-danger-icon" : "bg-tone-info/80"
                              }`}
                            />
                          )}

                          <div
                            onClick={() => {
                              if (isPlayerItem && item.playerId) {
                                if (item.kind === "message") {
                                  handleOpenPlayerChat(item.playerId);
                                } else {
                                  handleOpenPlayerProfile(item.playerId);
                                }
                              } else if (isError) {
                                setNotificationCenterOpen(false);
                                onInspectError(item);
                              }
                            }}
                            className={`flex-1 min-w-0 ${
                              isError || (isPlayerItem && item.playerId)
                                ? "cursor-pointer"
                                : ""
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[12px] truncate ${
                                  isError
                                    ? "text-tone-danger font-medium"
                                    : isPlayerItem
                                      ? "text-(color:--text-primary) font-semibold"
                                      : "text-(color:--text-primary)"
                                }`}
                              >
                                {isPlayerItem && item.title
                                  ? item.title
                                  : item.message}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                {item.count > 1 && (
                                  <span className="h-4 px-1.5 rounded-full bg-ink/[0.07] text-[10px] font-medium tabular-nums text-(color:--text-secondary) inline-flex items-center">
                                    ×{item.count}
                                  </span>
                                )}
                                <span className="text-[10.5px] text-(color:--text-muted)">
                                  {formatShortRelativeTime(
                                    new Date(item.createdAt).toISOString(),
                                    lang
                                  )}
                                </span>
                              </div>
                            </div>

                            {isPlayerItem && (
                              <div className="text-[11.5px] text-(color:--text-secondary) truncate mt-0.5">
                                {item.message}
                              </div>
                            )}

                            {isError && item.detail && (
                              <div className="text-[11px] font-mono text-tone-danger/70 truncate mt-0.5">
                                {item.detail}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                            {isError && (
                              <button
                                type="button"
                                onClick={() =>
                                  onCopyText(item.detail ?? item.message)
                                }
                                title={t("copy")}
                                aria-label={t("copy")}
                                className="w-5 h-5 rounded-md hover:bg-red-500/15 flex items-center justify-center text-tone-danger/75 hover:text-tone-danger-strong cursor-pointer"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeNotification(item.id)}
                              title={t("dismiss")}
                              aria-label={t("dismiss")}
                              className={`w-5 h-5 rounded-md flex items-center justify-center cursor-pointer ${
                                isError
                                  ? "hover:bg-red-500/15 text-tone-danger/70 hover:text-tone-danger-strong"
                                  : "hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary)"
                              }`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </ScrollArea>
            ) : (
              <div className="py-6 px-2 text-center text-[12px] text-(color:--text-muted)">
                {t("notificationsEmpty")}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
