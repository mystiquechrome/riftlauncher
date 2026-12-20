import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  BellOff,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Gamepad2,
  Layers,
  Loader2,
  MoreHorizontal,
  RotateCcw,
  Search,
  Star,
  User,
  UserMinus,
  X,
} from "@/shared/ui/icons";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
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
import { PlayerDirectoryPanel } from "@/features/players/PlayerDirectoryPanel";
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
  const myUserId = useSocialStore((s) => s.myUserId);
  const isRetryingConnection = useSocialStore((s) => s.isRetrying);

  const retryConnection = useSocialStore((s) => s.retryConnection);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const removeFriend = useSocialStore((s) => s.removeFriend);

  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [chatSearchIdx, setChatSearchIdx] = useState(0);
  const [chatSearchJumpTick, setChatSearchJumpTick] = useState(0);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [chatMenuPos, setChatMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const chatMenuBtnRef = useRef<HTMLButtonElement>(null);
  const chatMenuPortalRef = useRef<HTMLDivElement>(null);
  const chatSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setAttachmentsOpen(false);
    setChatSearchOpen(false);
    setChatSearchQuery("");
    setChatSearchIdx(0);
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

  const selectedChatMatches = useMemo(() => {
    if (!selectedRemotePlayer) return [];
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: string[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.peerId === selectedRemotePlayer.id && m.text.toLowerCase().includes(q)) {
        out.push(m.id);
      }
    }
    return out;
  }, [messages, selectedRemotePlayer, chatSearchQuery]);

  const clampedSearchIdx =
    selectedChatMatches.length > 0
      ? Math.min(chatSearchIdx, selectedChatMatches.length - 1)
      : 0;
  const activeSearchMatchId =
    chatSearchOpen && selectedChatMatches.length > 0
      ? selectedChatMatches[clampedSearchIdx]
      : null;

  const isChatViewActive = Boolean(
    selectedRemotePlayer &&
      selectedRemotePlayer.relation === "friend" &&
      subView === "chat"
  );

  const openChatSearch = () => {
    setAttachmentsOpen(false);
    setChatSearchOpen(true);
    window.requestAnimationFrame(() => {
      chatSearchInputRef.current?.focus();
      chatSearchInputRef.current?.select();
    });
  };

  const closeChatSearch = () => {
    setChatSearchOpen(false);
    setChatSearchQuery("");
    setChatSearchIdx(0);
    chatSearchInputRef.current?.blur();
  };

  useEffect(() => {
    if (!isChatViewActive) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setAttachmentsOpen(false);
        setChatSearchOpen(true);
        window.requestAnimationFrame(() => {
          chatSearchInputRef.current?.focus();
          chatSearchInputRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isChatViewActive]);

  const stepSearchMatch = (delta: number) => {
    if (selectedChatMatches.length === 0) return;
    setChatSearchIdx(
      (idx) =>
        (Math.min(idx, selectedChatMatches.length - 1) +
          delta +
          selectedChatMatches.length) %
        selectedChatMatches.length
    );
    setChatSearchJumpTick((n) => n + 1);
  };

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

  if (connectionStatus === "error" && !myUserId && activeAccount) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6">
        <div className="w-11 h-11 rounded-2xl bg-red-500/12 border border-red-400/25 text-red-300 flex items-center justify-center mb-3.5">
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

  if (subView === "friends" || subView === "discover") {
    return <PlayerDirectoryPanel key={subView} adding={subView === "discover"} />;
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
    return <PlayerDirectoryPanel />;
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
    <div className="relative -m-4 h-[calc(100%+2rem)] flex flex-col min-h-0">
      {/* Floating transparent chat header: no divider or bar background */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 px-4 pt-4 pb-2">
        <div className="flex items-center justify-between gap-3 min-h-[40px]">
          <div className="min-w-0 flex-1 flex">
            <button
              type="button"
              onClick={() => openPlayerProfile(selectedRemotePlayer.id)}
              aria-label={t("playersOpenProfile")}
              className="pointer-events-auto group flex items-center gap-3 min-w-0 max-w-full text-left transition-opacity active:opacity-75 cursor-pointer"
            >
              <div className="shrink-0">
                <PlayerAvatar
                  username={selectedRemotePlayer.username}
                  skinHeadData={selectedRemotePlayer.skinHeadData}
                  customAvatarData={selectedRemotePlayer.customAvatarData}
                  size="md"
                  presence={selectedRemotePlayer.presence}
                  showPresenceDot
                />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h1 className="text-[16px] font-semibold tracking-tight text-(color:--text-primary) truncate leading-tight">
                    {selectedRemotePlayer.username}
                  </h1>
                  <ChevronRight className="w-3.5 h-3.5 text-(color:--text-muted) opacity-0 -translate-x-0.5 group-hover:opacity-75 group-hover:translate-x-0 transition-all duration-150 shrink-0" />
                </div>
                <div className="mt-0.5 text-[12px] text-(color:--text-muted) truncate leading-tight flex items-center gap-1.5">
                  {isTyping ? (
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
                    <span className="truncate">
                      {t("playersLastSeen")}{" "}
                      {formatShortRelativeTime(selectedRemotePlayer.lastSeenAt, lang)}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>

          {isChat && (
            <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
              <div
                data-open={chatSearchOpen && !attachmentsOpen ? "true" : "false"}
                className="chat-search-morph shrink-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (chatSearchOpen && !attachmentsOpen) {
                      chatSearchInputRef.current?.focus();
                    } else {
                      openChatSearch();
                    }
                  }}
                  title={
                    lang === "ru"
                      ? "поиск по чату (⌘F / Ctrl+F)"
                      : "search chat (⌘F / Ctrl+F)"
                  }
                  aria-label={lang === "ru" ? "поиск по чату" : "search chat"}
                  aria-expanded={chatSearchOpen && !attachmentsOpen}
                  className={`w-[30px] h-[30px] shrink-0 inline-flex items-center justify-center transition-colors cursor-pointer ${
                    chatSearchOpen && !attachmentsOpen
                      ? "text-accent-text"
                      : "text-(color:--text-muted) hover:text-(color:--text-primary)"
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                </button>

                <div
                  aria-hidden={!chatSearchOpen || attachmentsOpen}
                  inert={!chatSearchOpen || attachmentsOpen}
                  className="chat-search-morph-body"
                >
                  <input
                    ref={chatSearchInputRef}
                    type="text"
                    value={chatSearchQuery}
                    onChange={(e) => {
                      setChatSearchQuery(e.target.value);
                      setChatSearchIdx(0);
                      setChatSearchJumpTick((n) => n + 1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        closeChatSearch();
                      } else if (e.key === "Enter" && selectedChatMatches.length > 0) {
                        e.preventDefault();
                        stepSearchMatch(e.shiftKey ? -1 : 1);
                      }
                    }}
                    placeholder={lang === "ru" ? "поиск…" : "search…"}
                    className="flex-1 min-w-0 h-full bg-transparent text-[12px] text-(color:--text-primary) placeholder:text-white/32 focus:outline-none pr-1"
                  />

                  {chatSearchQuery.trim() && (
                    <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted) px-1 shrink-0 select-none">
                      {selectedChatMatches.length > 0
                        ? `${clampedSearchIdx + 1}/${selectedChatMatches.length}`
                        : "0/0"}
                    </span>
                  )}

                  {chatSearchQuery.trim() && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={selectedChatMatches.length === 0}
                        onClick={() => stepSearchMatch(1)}
                        title={lang === "ru" ? "предыдущее" : "previous match"}
                        aria-label={lang === "ru" ? "предыдущее" : "previous match"}
                        className="w-5.5 h-5.5 rounded-md hover:bg-white/[0.1] disabled:opacity-30 text-white/70 hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <ChevronUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={selectedChatMatches.length === 0}
                        onClick={() => stepSearchMatch(-1)}
                        title={lang === "ru" ? "следующее" : "next match"}
                        aria-label={lang === "ru" ? "следующее" : "next match"}
                        className="w-5.5 h-5.5 rounded-md hover:bg-white/[0.1] disabled:opacity-30 text-white/70 hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={closeChatSearch}
                    title={t("close")}
                    aria-label={t("close")}
                    className="w-5.5 h-5.5 rounded-md hover:bg-white/[0.1] text-white/45 hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {(totalAttachmentsForSelected > 0 || attachmentsOpen) && (
                <button
                  type="button"
                  onClick={() => {
                    setAttachmentsOpen((v) => {
                      const next = !v;
                      if (next) closeChatSearch();
                      return next;
                    });
                  }}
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
                    chatSearchOpen && !attachmentsOpen ? "hidden @[520px]:inline-flex" : ""
                  } ${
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
                    <ConfirmMorphMenuItem
                      onConfirm={() => {
                        setChatMenuOpen(false);
                        removeFriend(selectedRemotePlayer.id);
                        pushToast(
                          `${t("playersFriendRemovedToast")} ${selectedRemotePlayer.username}`
                        );
                      }}
                      label={t("playersRemoveFriend")}
                      confirmLabel={lang === "ru" ? "точно удалить?" : "confirm remove?"}
                      icon={<UserMinus className="w-3.5 h-3.5 shrink-0" />}
                      className={MENU_ITEM_DANGER}
                    />
                  </div>,
                  document.body
                )}
            </div>
          )}
        </div>
      </header>

      {/* Main chat area */}
      <div
        key={`${selectedRemotePlayer.id}-chat`}
        className="flex-1 min-h-0 view-enter"
      >
        <PlayerChatPanel
          peerId={selectedRemotePlayer.id}
          activeAccount={activeAccount}
          localInstances={instances}
          attachmentsOpen={attachmentsOpen}
          onAttachmentsOpenChange={setAttachmentsOpen}
          searchQuery={chatSearchOpen && !attachmentsOpen ? chatSearchQuery : ""}
          activeSearchMatchId={activeSearchMatchId}
          searchJumpTick={chatSearchJumpTick}
        />
      </div>
    </div>
  );
}
