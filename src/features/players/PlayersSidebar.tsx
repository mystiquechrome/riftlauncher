import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronRight,
  Gamepad2,
  MessageCircle,
  RotateCcw,
  Search,
  Star,
  User,
  UserMinus,
  Users,
  X,
} from "@/shared/ui/icons";
import type { Account } from "@/shared/types";
import { getFixedMenuCoords } from "@/shared/zoom";
import { useLauncherStore, useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import {
  SidebarFooter,
  SidebarIconButton,
  SidebarShell,
} from "@/shared/ui/SidebarPrimitives";
import {
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  POPOVER_SURFACE,
  sidebarItemClass,
} from "@/shared/ui/ui";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { DEMO_HEADS } from "@/features/players/demoArt";
import { useSocialStore } from "@/features/players/socialStore";
import {
  formatChatListTime,
  formatShortRelativeTime,
} from "@/features/players/time";
import type { PlayerPresence, PlayerProfile } from "@/features/players/types";

interface PlayersSidebarProps {
  activeAccount: Account | null;
}

interface ContextMenuState {
  player: PlayerProfile;
  x: number;
  y: number;
}

const PRESENCE_RANK: Record<PlayerPresence, number> = {
  in_game: 0,
  online: 1,
  dnd: 2,
  offline: 3,
};

export function PlayersSidebar({ activeAccount }: PlayersSidebarProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const myProfile = useSocialStore((s) => s.myProfile);
  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const messages = useSocialStore((s) => s.messages);
  const draftsByPeer = useSocialStore((s) => s.draftsByPeer);
  const selectedPlayerId = useSocialStore((s) => s.selectedPlayerId);
  const subView = useSocialStore((s) => s.subView);
  const typingPeerIds = useSocialStore((s) => s.typingPeerIds);

  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const openPlayerChat = useSocialStore((s) => s.openPlayerChat);
  const openFriends = useSocialStore((s) => s.openFriends);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const removeFriend = useSocialStore((s) => s.removeFriend);
  const connectionStatus = useSocialStore((s) => s.connectionStatus);
  const connect = useSocialStore((s) => s.connect);
  const refreshBootstrap = useSocialStore((s) => s.refreshBootstrap);

  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const restoreSearchFocus = useRef(false);
  const searchId = useId();

  useLayoutEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus({ preventScroll: true });
    } else if (restoreSearchFocus.current) {
      restoreSearchFocus.current = false;
      searchButtonRef.current?.focus({ preventScroll: true });
    }
  }, [searchOpen]);

  function closeSearch(restoreFocus: boolean) {
    restoreSearchFocus.current = restoreFocus;
    setSearchOpen(false);
    setSearch("");
  }

  useEffect(() => {
    if (!contextMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  const friends = useMemo(
    () => players.filter((p) => p.relation === "friend"),
    [players]
  );

  const incomingRequests = useMemo(
    () => players.filter((p) => p.relation === "incoming"),
    [players]
  );

  const unreadByPeer = useMemo(() => {
    const map: Record<string, number> = {};
    for (const m of messages) {
      if (m.senderId !== "me" && !m.read) {
        map[m.peerId] = (map[m.peerId] ?? 0) + 1;
      }
    }
    return map;
  }, [messages]);

  const lastMessageByPeer = useMemo(() => {
    const map: Record<string, (typeof messages)[number]> = {};
    for (const m of messages) {
      map[m.peerId] = m;
    }
    return map;
  }, [messages]);

  // Telegram-style chat list order:
  // 1. Pinned / favorite chats at the top
  // 2. Chats with messages sorted by most recent activity
  // 3. Empty chats sorted by online presence, then username
  const visibleFriends = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = friends.filter((f) => {
      if (!q) return true;
      const lastMsg = lastMessageByPeer[f.id];
      return (
        f.username.toLowerCase().includes(q) ||
        (f.playingLabel?.toLowerCase().includes(q) ?? false) ||
        (lastMsg?.text.toLowerCase().includes(q) ?? false)
      );
    });

    return [...list].sort((a, b) => {
      const favDiff = Number(b.isFavorite) - Number(a.isFavorite);
      if (favDiff !== 0) return favDiff;

      const lastA = lastMessageByPeer[a.id];
      const lastB = lastMessageByPeer[b.id];
      const activity = (lastB ? Date.parse(lastB.createdAt) : 0) -
        (lastA ? Date.parse(lastA.createdAt) : 0);
      if (activity !== 0) return activity;

      const presDiff = PRESENCE_RANK[a.presence] - PRESENCE_RANK[b.presence];
      if (presDiff !== 0) return presDiff;
      return a.username.localeCompare(b.username);
    });
  }, [friends, search, lastMessageByPeer]);

  const myUsername = activeAccount?.username ?? "player";
  const isMyProfileSelected =
    selectedPlayerId === "me" && subView === "profile";
  const isFriendsSelected = subView === "friends" || subView === "discover";
  const searchLabel = t("playersSidebarSearch");
  const profileLabel = `${t("playersOpenProfile")} ${myUsername}`;

  const presenceLabel = (p: PlayerPresence) => {
    switch (p) {
      case "in_game":
        return t("playersStatusInGame");
      case "online":
        return t("playersStatusOnline");
      case "dnd":
        return t("playersStatusDnd");
      default:
        return t("playersStatusOffline");
    }
  };

  const renderFriendSubline = (friend: PlayerProfile) => {
    if (typingPeerIds[friend.id]) {
      return (
        <span className="text-accent-text">{t("playersTyping")}</span>
      );
    }
    const draft = draftsByPeer[friend.id]?.trim();
    if (draft) {
      return (
        <span>
          <span className="text-rose-400/90 font-medium">
            {lang === "ru" ? "черновик: " : "draft: "}
          </span>
          <span className="text-(color:--text-secondary)">{draft}</span>
        </span>
      );
    }
    const unread = unreadByPeer[friend.id] ?? 0;
    const lastMsg = lastMessageByPeer[friend.id];
    if (lastMsg) {
      const prefix =
        lastMsg.senderId === "me" ? (lang === "ru" ? "вы: " : "you: ") : "";
      const preview =
        lastMsg.text ||
        (lastMsg.sharedPackId
          ? `📦 ${packs.find((p) => p.id === lastMsg.sharedPackId)?.name ?? t("playersPacksSection")}`
          : lastMsg.videoUrl
            ? `🎬 ${t("playersChatVideoLabel")}`
            : lastMsg.sharedPostId
              ? t("playersWallSharedPost")
              : t("playersWallAttachImage"));
      return (
        <span className={unread > 0 ? "text-white/85 font-medium" : ""}>
          {prefix && (
            <span className="text-(color:--text-secondary)">{prefix}</span>
          )}
          {preview}
        </span>
      );
    }
    if (friend.presence === "in_game" && friend.playingLabel) {
      return (
        <span className="text-accent-text/90">
          {friend.playingLabel.split("·")[0].trim()}
        </span>
      );
    }
    if (friend.presence === "online" || friend.presence === "dnd") {
      return <span>{presenceLabel(friend.presence)}</span>;
    }
    return <span>{formatShortRelativeTime(friend.lastSeenAt, lang)}</span>;
  };

  return (
    <SidebarShell>
      <header className="players-sidebar-header" data-search-open={searchOpen}>
        <button
          type="button"
          onClick={() => openPlayerProfile("me")}
          aria-current={isMyProfileSelected ? "true" : undefined}
          aria-label={profileLabel}
          title={profileLabel}
          className="group h-full min-w-0 flex items-center gap-1 rounded-xl pl-1 pr-0.5 text-left cursor-pointer"
        >
          <PlayerAvatar
            username={myUsername}
            account={activeAccount}
            skinHeadData={DEMO_HEADS.selfFallback}
            customAvatarData={myProfile.customAvatarData}
            size="sm"
            className="size-9!"
            presence={myProfile.presence}
            showPresenceDot
          />
          <span className="truncate text-[13px] font-semibold text-(color:--text-primary)">
            {myUsername}
          </span>
          <ChevronRight
            aria-hidden="true"
            className="size-2.5 text-(color:--text-muted) transition-colors group-hover:text-(color:--text-primary)"
          />
        </button>

        <div
          className="players-sidebar-search"
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              searchOpen &&
              !contextMenu &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              event.stopPropagation();
              closeSearch(true);
            }
          }}
        >
          <Search aria-hidden="true" className="players-sidebar-search-icon" />
          <button
            ref={searchButtonRef}
            type="button"
            hidden={searchOpen}
            aria-label={searchLabel}
            aria-controls={searchId}
            aria-expanded={searchOpen}
            title={searchLabel}
            onClick={() => setSearchOpen(true)}
            className="absolute inset-0 rounded-[inherit] cursor-pointer"
          />
          <div id={searchId} inert={!searchOpen} className="players-sidebar-search-body">
            <input
              ref={searchInputRef}
              type="text"
              inputMode="search"
              autoComplete="off"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="min-w-0 flex-1 h-full bg-transparent text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/75 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => closeSearch(true)}
              aria-label={t("close")}
              title={t("close")}
              className="size-6 shrink-0 grid place-items-center rounded-lg hover:bg-(--bg-control) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        </div>

        <SidebarIconButton
          className="players-sidebar-friends"
          activeTone={isFriendsSelected ? "selected" : "none"}
          onClick={() => {
            closeSearch(false);
            openFriends();
          }}
          aria-current={isFriendsSelected ? "page" : undefined}
          title={t("playersFriends")}
          aria-label={t("playersFriends")}
        >
          <Users aria-hidden="true" />
        </SidebarIconButton>
      </header>

      <ScrollArea
        className="flex-1 min-h-0"
        viewportClassName="py-0.5 pr-1"
        contentClassName="gap-1.5"
        trackInset={4}
        fadeEdges
      >
        {/* Incoming friend requests */}
        {incomingRequests.length > 0 && !search.trim() && (
          <div className="mb-1 space-y-1">
            <div className="px-1 flex items-center justify-between">
              <span className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-accent-text/80">
                {t("playersIncomingRequests")}
              </span>
              <span className="text-[10.5px] font-mono tabular-nums text-accent-text/75">
                {incomingRequests.length}
              </span>
            </div>
            {incomingRequests.map((req) => {
              const isSelected =
                selectedPlayerId === req.id &&
                (subView === "profile" || subView === "chat");
              return (
                <div
                  key={req.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openPlayerProfile(req.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openPlayerProfile(req.id);
                    }
                  }}
                  className={`w-full rounded-xl px-2 py-1.5 flex items-center gap-2 border transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-(--bg-selected) border-accent/35"
                      : "bg-accent/[0.06] border-accent/20 hover:bg-accent/[0.11]"
                  }`}
                >
                  <PlayerAvatar
                    username={req.username}
                    skinHeadData={req.skinHeadData}
                    customAvatarData={req.customAvatarData}
                    size="xs"
                    presence={req.presence}
                    showPresenceDot
                  />
                  <span className="text-[12px] font-medium text-(color:--text-primary) truncate flex-1">
                    {req.username}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        acceptFriendRequest(req.id);
                        pushToast(`${t("playersFriendAddedToast")} ${req.username}`);
                      }}
                      title={t("playersAcceptRequest")}
                      aria-label={t("playersAcceptRequest")}
                      className="w-5.5 h-5.5 rounded-md bg-accent text-on-accent flex items-center justify-center hover:bg-accent-hover transition-colors cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        declineFriendRequest(req.id);
                      }}
                      title={t("playersDeclineRequest")}
                      aria-label={t("playersDeclineRequest")}
                      className="w-5.5 h-5.5 rounded-md bg-white/[0.07] text-white/65 hover:text-white hover:bg-white/[0.14] flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Unified Telegram-style friends & chats list */}
        {visibleFriends.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-8">
            <div className="text-[12px] font-medium text-(color:--text-secondary)">
              {search.trim()
                ? t("playersNoMatches")
                : t("playersNoFriendsTitle")}
            </div>
          </div>
        ) : (
          visibleFriends.map((friend) => {
            const isSelected =
              selectedPlayerId === friend.id &&
              (subView === "profile" || subView === "chat");
            const unread = unreadByPeer[friend.id] ?? 0;
            const lastMsg = lastMessageByPeer[friend.id];
            const showGameBadge =
              friend.presence === "in_game" &&
              Boolean(lastMsg) &&
              !typingPeerIds[friend.id];

            return (
              <div
                key={friend.id}
                role="button"
                tabIndex={0}
                data-selected={isSelected}
                onClick={() => openPlayerChat(friend.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openPlayerChat(friend.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const { x, y } = getFixedMenuCoords(e, 188, 200);
                  setContextMenu({ player: friend, x, y });
                }}
                className={`group relative w-full px-2.5 py-2 text-left flex items-center gap-2.5 ${sidebarItemClass(isSelected)} ${
                  isSelected
                    ? "text-(color:--text-primary)"
                    : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
                }`}
              >
                <PlayerAvatar
                  username={friend.username}
                  skinHeadData={friend.skinHeadData}
                  customAvatarData={friend.customAvatarData}
                  size="sm"
                  presence={friend.presence}
                  showPresenceDot
                  ringClass="ring-(color:--bg-panel) group-data-[selected=true]:ring-(color:--bg-selected)"
                />

                <div className="min-w-0 flex-1">
                  {/* Top row: username + indicators | message time */}
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-[12.5px] font-medium text-(color:--text-primary) truncate leading-tight">
                        {friend.username}
                      </span>
                      {showGameBadge && (
                        <span
                          title={friend.playingLabel ?? t("playersStatusInGame")}
                          className="shrink-0 inline-flex"
                        >
                          <Gamepad2 className="w-3 h-3 text-accent-text/90" />
                        </span>
                      )}
                      {friend.isFavorite && (
                        <Star className="w-2.5 h-2.5 text-amber-400/80 fill-amber-400/80 shrink-0" />
                      )}
                      {friend.isMuted && (
                        <BellOff className="w-2.5 h-2.5 text-white/30 shrink-0" />
                      )}
                    </div>

                    {lastMsg && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        {lastMsg.senderId === "me" &&
                          (lastMsg.read ? (
                            <CheckCheck className="w-3 h-3 shrink-0 text-accent-text" />
                          ) : (
                            <Check className="w-3 h-3 shrink-0 text-white/40" />
                          ))}
                        <span className="text-[10px] tabular-nums text-(color:--text-muted)/75 leading-none">
                          {formatChatListTime(lastMsg.createdAt, lang)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Bottom row: last message / status | unread badge */}
                  <div className="flex items-center justify-between gap-2 mt-0.5 min-w-0">
                    <div className="text-[11px] text-(color:--text-muted) truncate leading-tight min-w-0 flex-1">
                      {renderFriendSubline(friend)}
                    </div>

                    {unread > 0 && (
                      <span
                        className={`min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-semibold tabular-nums flex items-center justify-center shrink-0 leading-none ${
                          friend.isMuted
                            ? "bg-white/[0.12] text-white/75"
                            : "bg-accent text-on-accent"
                        }`}
                      >
                        {unread}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </ScrollArea>

      {/* Live Rift backend connection status footer */}
      <SidebarFooter className="mt-1 flex items-center justify-between gap-2 px-1">
        <span className="text-[10.5px] text-(color:--text-muted)/75 flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              connectionStatus === "connected"
                ? "bg-emerald-400"
                : connectionStatus === "connecting"
                  ? "bg-amber-400 animate-pulse"
                  : "bg-red-400/80"
            }`}
          />
          {connectionStatus === "connected"
            ? lang === "ru"
              ? "Rift онлайн"
              : "Rift online"
            : connectionStatus === "connecting"
              ? lang === "ru"
                ? "подключение…"
                : "connecting…"
              : lang === "ru"
                ? "нет связи"
                : "offline"}
        </span>
        <button
          type="button"
          onClick={() => {
            if (connectionStatus === "connected") {
              void refreshBootstrap();
            } else if (activeAccount) {
              void connect(activeAccount);
            }
          }}
          title={lang === "ru" ? "обновить" : "refresh"}
          className="text-[10.5px] text-(color:--text-muted)/75 hover:text-(color:--text-primary) flex items-center gap-1 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          <span>{lang === "ru" ? "обновить" : "sync"}</span>
        </button>
      </SidebarFooter>

      {/* Right-click context menu */}
      {contextMenu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className={`fixed z-50 w-[188px] ${POPOVER_SURFACE}`}
          >
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                openPlayerChat(id);
              }}
              className={MENU_ITEM}
            >
              <MessageCircle className="w-3.5 h-3.5 text-accent-text" />
              <span>{t("playersMessage")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                openPlayerProfile(id);
              }}
              className={MENU_ITEM}
            >
              <User className="w-3.5 h-3.5 text-(color:--text-muted)" />
              <span>{t("playersOpenProfile")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                toggleFavoritePlayer(id);
              }}
              className={MENU_ITEM}
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  contextMenu.player.isFavorite
                    ? "text-amber-400 fill-amber-400"
                    : "text-(color:--text-muted)"
                }`}
              />
              <span className="truncate">
                {contextMenu.player.isFavorite ? t("removeFav") : t("addFav")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                toggleMutePlayer(id);
              }}
              className={MENU_ITEM}
            >
              {contextMenu.player.isMuted ? (
                <Bell className="w-3.5 h-3.5 text-(color:--text-muted)" />
              ) : (
                <BellOff className="w-3.5 h-3.5 text-(color:--text-muted)" />
              )}
              <span>
                {contextMenu.player.isMuted
                  ? t("playersUnmute")
                  : t("playersMute")}
              </span>
            </button>
            <div className={MENU_DIVIDER} />
            <ConfirmMorphMenuItem
              onConfirm={() => {
                const target = contextMenu.player;
                setContextMenu(null);
                removeFriend(target.id);
                pushToast(`${t("playersFriendRemovedToast")} ${target.username}`);
              }}
              label={t("playersRemoveFriend")}
              confirmLabel={lang === "ru" ? "точно удалить?" : "confirm remove?"}
              icon={<UserMinus className="w-3.5 h-3.5 shrink-0" />}
              className={MENU_ITEM_DANGER}
            />
          </div>,
          document.body
        )}
    </SidebarShell>
  );
}
