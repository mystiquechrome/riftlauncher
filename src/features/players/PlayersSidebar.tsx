import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronRight,
  Gamepad2,
  MessageCircle,
  Plus,
  RotateCcw,
  Star,
  User,
  UserMinus,
  X,
} from "@/shared/ui/icons";
import type { Account } from "@/shared/types";
import { getFixedMenuCoords } from "@/shared/zoom";
import { useLauncherStore, useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import {
  SidebarFooter,
  SidebarHeader,
  SidebarIconButton,
  SidebarSearchInput,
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
  const posts = useSocialStore((s) => s.posts);
  const messages = useSocialStore((s) => s.messages);
  const draftsByPeer = useSocialStore((s) => s.draftsByPeer);
  const selectedPlayerId = useSocialStore((s) => s.selectedPlayerId);
  const subView = useSocialStore((s) => s.subView);
  const typingPeerIds = useSocialStore((s) => s.typingPeerIds);

  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const openPlayerChat = useSocialStore((s) => s.openPlayerChat);
  const openDiscover = useSocialStore((s) => s.openDiscover);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const removeFriend = useSocialStore((s) => s.removeFriend);
  const connectionStatus = useSocialStore((s) => s.connectionStatus);
  const connect = useSocialStore((s) => s.connect);
  const refreshBootstrap = useSocialStore((s) => s.refreshBootstrap);

  const [search, setSearch] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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

  const onlineCount = useMemo(
    () =>
      friends.filter((f) => f.presence === "in_game" || f.presence === "online")
        .length,
    [friends]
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

  const myMediaCount = useMemo(() => {
    let count = 0;
    for (const p of posts) {
      if (p.wallOwnerId === "me" || p.authorId === "me") {
        count += p.images.length + (p.videos?.length ?? 0);
      }
    }
    return count;
  }, [posts]);

  const myPacksCount = useMemo(
    () => packs.filter((p) => p.ownerId === "me" && p.visibility !== "private").length,
    [packs]
  );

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
  const isDiscoverSelected = subView === "discover";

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
            {lang === "ru" ? "Черновик: " : "Draft: "}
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
      {/* Header */}
      <SidebarHeader
        title={t("playersHeading")}
        count={onlineCount > 0 ? onlineCount : undefined}
        countAccent={onlineCount > 0}
        actions={
          <SidebarIconButton
            activeTone={isDiscoverSelected ? "accent" : "none"}
            onClick={openDiscover}
            title={t("playersFindPlayer")}
            aria-label={t("playersFindPlayer")}
          >
            <Plus className="w-3.5 h-3.5" />
          </SidebarIconButton>
        }
      />

      {/* Elevated "My Profile" hero tile — unmistakably distinct from chat rows */}
      <button
        type="button"
        onClick={() => openPlayerProfile("me")}
        className={`group w-full rounded-2xl p-2.5 mb-3 text-left border transition-all shrink-0 cursor-pointer ${
          isMyProfileSelected
            ? "border-accent/45 bg-accent/[0.08]"
            : "border-white/[0.09] hover:border-white/[0.17] bg-gradient-to-br from-white/[0.055] to-white/[0.015]"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <PlayerAvatar
            username={myUsername}
            account={activeAccount}
            skinHeadData={DEMO_HEADS.selfFallback}
            customAvatarData={myProfile.customAvatarData}
            size="md"
            presence={myProfile.presence}
            showPresenceDot
            ringClass={
              isMyProfileSelected
                ? "ring-(color:--bg-panel)"
                : "ring-(color:--bg-panel)"
            }
          />
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold text-(color:--text-primary) truncate leading-tight">
              {myUsername}
            </div>
            <div className="text-[11px] text-accent-text font-medium mt-0.5 truncate leading-tight">
              {t("playersSidebarYourProfile")}
            </div>
          </div>
          <span
            className={`w-6.5 h-6.5 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
              isMyProfileSelected
                ? "bg-accent/20 text-accent-text"
                : "bg-white/[0.06] group-hover:bg-white/[0.12] text-white/60 group-hover:text-white"
            }`}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </div>

        <div className="mt-2 pt-2 border-t border-white/[0.06] grid grid-cols-3 gap-1 text-center">
          <div className="rounded-lg py-1 bg-black/20">
            <div className="text-[11.5px] font-semibold tabular-nums text-(color:--text-primary) leading-tight">
              {friends.length}
            </div>
            <div className="text-[9.5px] text-(color:--text-muted) leading-tight mt-0.5 truncate px-0.5">
              {t("playersStatFriends")}
            </div>
          </div>
          <div className="rounded-lg py-1 bg-black/20">
            <div className="text-[11.5px] font-semibold tabular-nums text-(color:--text-primary) leading-tight">
              {myMediaCount}
            </div>
            <div className="text-[9.5px] text-(color:--text-muted) leading-tight mt-0.5 truncate px-0.5">
              {t("playersSidebarStatMedia")}
            </div>
          </div>
          <div className="rounded-lg py-1 bg-black/20">
            <div className="text-[11.5px] font-semibold tabular-nums text-(color:--text-primary) leading-tight">
              {myPacksCount}
            </div>
            <div className="text-[9.5px] text-(color:--text-muted) leading-tight mt-0.5 truncate px-0.5">
              {t("playersStatPacks")}
            </div>
          </div>
        </div>
      </button>

      {/* Clear section divider between My Profile and Telegram-style Chats */}
      <div className="flex items-center justify-between px-1.5 mb-1.5 shrink-0">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-(color:--text-muted)">
          {t("playersSidebarChatsHeading")}
        </span>
        {friends.length > 0 && (
          <span className="text-[10.5px] font-mono tabular-nums text-white/40">
            {friends.length}
          </span>
        )}
      </div>

      {/* Search chats/players */}
      {friends.length > 0 && (
        <SidebarSearchInput
          value={search}
          onChange={setSearch}
          placeholder={t("playersSearchPlaceholder")}
        />
      )}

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
            {!search.trim() && (
              <button
                type="button"
                onClick={openDiscover}
                className="mt-3 h-7.5 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[11.5px] leading-none font-medium text-(color:--text-primary) inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("playersFindPlayer")}</span>
              </button>
            )}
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
                ? "Подключение…"
                : "Connecting…"
              : lang === "ru"
                ? "Нет связи"
                : "Offline"}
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
          title={lang === "ru" ? "Обновить" : "Refresh"}
          className="text-[10.5px] text-(color:--text-muted)/75 hover:text-(color:--text-primary) flex items-center gap-1 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          <span>{lang === "ru" ? "Обновить" : "Sync"}</span>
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
              confirmLabel={lang === "ru" ? "Точно удалить?" : "Confirm remove?"}
              icon={<UserMinus className="w-3.5 h-3.5 shrink-0" />}
              className={MENU_ITEM_DANGER}
            />
          </div>,
          document.body
        )}
    </SidebarShell>
  );
}
