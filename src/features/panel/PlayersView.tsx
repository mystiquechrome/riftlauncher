import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  BellOff,
  Gamepad2,
  Layers,
  MoreHorizontal,
  RotateCcw,
  Star,
  User,
  UserMinus,
} from "@/shared/ui/icons";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_ICON_SM,
  BTN_PRIMARY,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  POPOVER_SURFACE,
} from "@/shared/ui/ui";
import type { Account, Instance } from "@/shared/types";
import { getFixedAnchorRect, getFixedViewportSize } from "@/shared/zoom";
import { useLauncherStore, useT } from "@/app/store";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { PlayerChatPanel } from "@/features/players/PlayerChatPanel";
import { PlayerDiscoverPanel } from "@/features/players/PlayerDiscoverPanel";
import { PlayerProfilePanel } from "@/features/players/PlayerProfilePanel";
import { SharedPackDetail } from "@/features/players/SharedPackDetail";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";

interface PlayersViewProps {
  activeAccount: Account | null;
  accounts: Account[];
  instances: Instance[];
}

export function PlayersView({
  activeAccount,
  instances,
}: PlayersViewProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const messages = useSocialStore((s) => s.messages);
  const selectedPlayerId = useSocialStore((s) => s.selectedPlayerId);
  const subView = useSocialStore((s) => s.subView);
  const selectedPackId = useSocialStore((s) => s.selectedPackId);
  const typingPeerIds = useSocialStore((s) => s.typingPeerIds);
  const connectionStatus = useSocialStore((s) => s.connectionStatus);
  const connectionError = useSocialStore((s) => s.connectionError);

  const connect = useSocialStore((s) => s.connect);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const removeFriend = useSocialStore((s) => s.removeFriend);

  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [chatMenuPos, setChatMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const chatMenuBtnRef = useRef<HTMLButtonElement>(null);
  const chatMenuPortalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAttachmentsOpen(false);
    setChatMenuOpen(false);
  }, [selectedPlayerId, subView]);

  useLayoutEffect(() => {
    if (!chatMenuOpen || !chatMenuBtnRef.current) return;

    const updatePos = () => {
      const el = chatMenuBtnRef.current;
      if (!el) return;
      const rect = getFixedAnchorRect(el);
      const vp = getFixedViewportSize();
      const menuWidth = 196;
      const menuHeight = 168;
      const margin = 10;

      const left = Math.min(
        vp.width - menuWidth - margin,
        Math.max(margin, rect.right - menuWidth)
      );
      const preferTop = rect.bottom + menuHeight + margin > vp.height;
      const top = preferTop
        ? Math.max(margin, rect.top - menuHeight - 6)
        : rect.bottom + 6;

      setChatMenuPos({ top, left });
    };

    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [chatMenuOpen]);

  useEffect(() => {
    if (!chatMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !chatMenuBtnRef.current?.contains(target) &&
        !chatMenuPortalRef.current?.contains(target)
      ) {
        setChatMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setChatMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [chatMenuOpen]);

  const selectedRemotePlayer = useMemo(
    () =>
      selectedPlayerId === "me"
        ? null
        : players.find((p) => p.id === selectedPlayerId) ?? null,
    [players, selectedPlayerId]
  );

  const totalAttachmentsForSelected = useMemo(() => {
    if (!selectedRemotePlayer) return 0;
    let count = 0;
    for (const m of messages) {
      if (m.peerId !== selectedRemotePlayer.id) continue;
      if (m.sharedPackId && packs.some((p) => p.id === m.sharedPackId)) {
        count += 1;
      }
      if (m.imageData || m.videoUrl) {
        count += 1;
      }
    }
    return count;
  }, [messages, packs, selectedRemotePlayer]);

  if (connectionStatus === "error" && activeAccount) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6">
        <div className="w-11 h-11 rounded-2xl bg-red-500/12 border border-red-400/25 text-red-300 flex items-center justify-center mb-3.5">
          <RotateCcw className="w-5 h-5" />
        </div>
        <h1 className="text-[16px] font-semibold text-(color:--text-primary)">
          {lang === "ru"
            ? "Не удалось подключиться к серверу Rift"
            : "Could not connect to Rift server"}
        </h1>
        {connectionError && (
          <p className="mt-1.5 text-[12px] text-(color:--text-muted) max-w-sm">
            {connectionError}
          </p>
        )}
        <button
          type="button"
          onClick={() => void connect(activeAccount)}
          className={`mt-4 ${BTN_PRIMARY}`}
        >
          {lang === "ru" ? "Повторить" : "Retry"}
        </button>
      </div>
    );
  }

  if (subView === "discover") {
    return <PlayerDiscoverPanel activeAccount={activeAccount} />;
  }

  if (subView === "pack_detail" && selectedPackId) {
    return (
      <SharedPackDetail
        packId={selectedPackId}
        activeAccount={activeAccount}
        localInstances={instances}
      />
    );
  }

  // Own profile view
  if (selectedPlayerId === "me") {
    return (
      <PlayerProfilePanel
        playerId="me"
        activeAccount={activeAccount}
        localInstances={instances}
      />
    );
  }

  if (!selectedRemotePlayer) {
    return <PlayerDiscoverPanel activeAccount={activeAccount} />;
  }

  const isTyping = Boolean(typingPeerIds[selectedRemotePlayer.id]);
  const isFriend = selectedRemotePlayer.relation === "friend";
  const activeSubView = isFriend && subView === "chat" ? "chat" : "profile";
  const isChat = activeSubView === "chat";

  // Remote profile uses Variant 2 full-bleed cinematic banner with built-in back pill
  if (!isChat) {
    return (
      <div
        key={`${selectedRemotePlayer.id}-profile`}
        className="h-full flex flex-col min-h-0 view-enter"
      >
        <PlayerProfilePanel
          playerId={selectedRemotePlayer.id}
          activeAccount={activeAccount}
          localInstances={instances}
        />
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Telegram-style header: click contact bar inside chat to open profile */}
      <PanelHeader
        onIdentityClick={() => openPlayerProfile(selectedRemotePlayer.id)}
        identityTitle={t("playersOpenProfile")}
        leading={
          <PlayerAvatar
            username={selectedRemotePlayer.username}
            skinHeadData={selectedRemotePlayer.skinHeadData}
            customAvatarData={selectedRemotePlayer.customAvatarData}
            size="md"
            presence={selectedRemotePlayer.presence}
            showPresenceDot
          />
        }
        title={selectedRemotePlayer.username}
        subtitle={
          isTyping ? (
            <span className="text-accent-text">{t("playersTyping")}</span>
          ) : selectedRemotePlayer.presence === "in_game" &&
            selectedRemotePlayer.playingLabel ? (
            <>
              <Gamepad2 className="w-3 h-3 text-accent-text shrink-0" />
              <span className="text-accent-text/90 truncate">
                {selectedRemotePlayer.playingLabel}
              </span>
            </>
          ) : selectedRemotePlayer.presence === "online" ? (
            <span className="text-emerald-300/85">
              {t("playersStatusOnline")}
            </span>
          ) : selectedRemotePlayer.presence === "dnd" ? (
            <span className="text-amber-300/90">
              {t("playersStatusDnd")}
            </span>
          ) : (
            <span>
              {t("playersLastSeen")}{" "}
              {formatShortRelativeTime(selectedRemotePlayer.lastSeenAt, lang)}
            </span>
          )
        }
        actions={
          isChat ? (
            <>
              {(totalAttachmentsForSelected > 0 || attachmentsOpen) && (
                <button
                  type="button"
                  onClick={() => setAttachmentsOpen((v) => !v)}
                  title={
                    attachmentsOpen
                      ? t("playersChatBackToMessages")
                      : `${t("playersChatAttachments")} (${totalAttachmentsForSelected})`
                  }
                  aria-label={
                    attachmentsOpen
                      ? t("playersChatBackToMessages")
                      : t("playersChatAttachments")
                  }
                  aria-pressed={attachmentsOpen}
                  className={`${BTN_ICON_SM} ${
                    attachmentsOpen
                      ? "!bg-accent/15 !border-accent/35 !text-accent-text"
                      : ""
                  }`}
                >
                  <Layers className="w-4 h-4" />
                </button>
              )}

              <button
                ref={chatMenuBtnRef}
                type="button"
                onClick={() => setChatMenuOpen((v) => !v)}
                aria-expanded={chatMenuOpen}
                aria-label={t("playersChatMore")}
                title={t("playersChatMore")}
                className={`${BTN_ICON_SM} ${
                  chatMenuOpen
                    ? "!bg-(--bg-selected) !border-(--border-default) !text-(color:--text-primary)"
                    : ""
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {chatMenuOpen &&
                chatMenuPos &&
                createPortal(
                  <div
                    ref={chatMenuPortalRef}
                    role="menu"
                    style={{ top: chatMenuPos.top, left: chatMenuPos.left }}
                    className={`fixed z-50 w-[196px] ${POPOVER_SURFACE}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setChatMenuOpen(false);
                        openPlayerProfile(selectedRemotePlayer.id);
                      }}
                      className={MENU_ITEM}
                    >
                      <User className="w-3.5 h-3.5 text-accent-text shrink-0" />
                      <span className="truncate">{t("playersOpenProfile")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChatMenuOpen(false);
                        toggleFavoritePlayer(selectedRemotePlayer.id);
                      }}
                      className={MENU_ITEM}
                    >
                      <Star
                        className={`w-3.5 h-3.5 shrink-0 ${
                          selectedRemotePlayer.isFavorite
                            ? "text-amber-400 fill-amber-400"
                            : "text-(color:--text-muted)"
                        }`}
                      />
                      <span className="truncate">
                        {selectedRemotePlayer.isFavorite
                          ? t("removeFav")
                          : t("addFav")}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChatMenuOpen(false);
                        toggleMutePlayer(selectedRemotePlayer.id);
                      }}
                      className={MENU_ITEM}
                    >
                      {selectedRemotePlayer.isMuted ? (
                        <Bell className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      ) : (
                        <BellOff className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      )}
                      <span className="truncate">
                        {selectedRemotePlayer.isMuted
                          ? t("playersUnmute")
                          : t("playersMute")}
                      </span>
                    </button>
                    <div className={MENU_DIVIDER} />
                    <button
                      type="button"
                      onClick={() => {
                        setChatMenuOpen(false);
                        removeFriend(selectedRemotePlayer.id);
                        pushToast(
                          `${t("playersFriendRemovedToast")} ${selectedRemotePlayer.username}`
                        );
                      }}
                      className={MENU_ITEM_DANGER}
                    >
                      <UserMinus className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t("playersRemoveFriend")}</span>
                    </button>
                  </div>,
                  document.body
                )}
            </>
          ) : undefined
        }
      />

      {/* Main chat area */}
      <div
        key={`${selectedRemotePlayer.id}-chat`}
        className="mt-3 flex-1 min-h-0 view-enter"
      >
        <PlayerChatPanel
          peerId={selectedRemotePlayer.id}
          activeAccount={activeAccount}
          localInstances={instances}
          attachmentsOpen={attachmentsOpen}
          onAttachmentsOpenChange={setAttachmentsOpen}
        />
      </div>
    </div>
  );
}
