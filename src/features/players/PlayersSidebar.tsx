import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BoxIcon } from "@solar-icons/react/linear/box";
import { MagnifierIcon } from "@solar-icons/react/linear/magnifier";
import { UsersGroupRoundedIcon } from "@solar-icons/react/linear/users-group-rounded";
import { VideocameraIcon } from "@solar-icons/react/linear/videocamera";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  BellOff,
  Check,
  Gamepad2,
  Star,
  X,
} from "@/shared/ui/icons";
import type { Account } from "@/shared/types";
import { getFixedPoint } from "@/shared/zoom";
import { useLauncherStore, useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { ConfirmMorphMenuItem } from "@/shared/ui/ConfirmMorphButton";
import { SidebarShell } from "@/shared/ui/SidebarPrimitives";
import {
  MENU_ITEM,
  MENU_ITEM_DANGER,
} from "@/shared/ui/ui";
import { MessageReceipt } from "./MessageReceipt";
import { PlayerAvatar, PRESENCE } from "@/features/players/PlayerAvatar";
import { DEMO_HEADS } from "@/features/players/demoArt";
import { useSocialStore } from "@/features/players/socialStore";
import { useInstanceDragStore } from "@/app/instanceDrag";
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
  const dragHoverTarget = useInstanceDragStore((s) => s.hoverTarget);

  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const openPlayerChat = useSocialStore((s) => s.openPlayerChat);
  const openFriends = useSocialStore((s) => s.openFriends);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const removeFriend = useSocialStore((s) => s.removeFriend);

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

  function closeSearch() {
    restoreSearchFocus.current = true;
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

  const renderFriendSubline = (friend: PlayerProfile) => {
    if (typingPeerIds[friend.id]) {
      return (
        <span className="text-tone-info">{t("playersTyping")}</span>
      );
    }
    const draft = draftsByPeer[friend.id]?.trim();
    if (draft) {
      return (
        <span>
          <span className="text-tone-danger font-medium">
            {lang === "ru" ? "черновик: " : "draft: "}
          </span>
          <span className="text-(color:--text-secondary)">{draft}</span>
        </span>
      );
    }
    const unread = unreadByPeer[friend.id] ?? 0;
    const lastMsg = lastMessageByPeer[friend.id];
    if (lastMsg) {
      const Attachment = lastMsg.sharedPackId ? BoxIcon : lastMsg.videoUrl ? VideocameraIcon : null;
      const preview =
        lastMsg.text ||
        (lastMsg.sharedPackId
          ? packs.find((p) => p.id === lastMsg.sharedPackId)?.name ?? t("playersPacksSection")
          : lastMsg.videoUrl
            ? t("playersChatVideoLabel")
            : lastMsg.sharedPostId
              ? t("playersWallSharedPost")
              : t("playersWallAttachImage"));
      return (
        <span className="flex items-center gap-1">
          {lastMsg.senderId === "me" && (
            <span className="sr-only">{lang === "ru" ? "вы: " : "you: "}</span>
          )}
          {Attachment && <Attachment aria-hidden="true" strokeWidth={1.8} className="size-3.5 shrink-0" />}
          <span className={`truncate ${unread > 0 ? "text-(color:--text-primary) font-medium" : ""}`}>
            {preview}
          </span>
        </span>
      );
    }
    if (friend.presence === "offline") {
      return <span>{formatShortRelativeTime(friend.lastSeenAt, lang)}</span>;
    }
    const status = PRESENCE[friend.presence];
    const game = friend.presence === "in_game" && friend.playingLabel?.split("·")[0].trim();
    return (
      <span className={status.text}>
        {game || t(status.label)}
      </span>
    );
  };

  return (
    <SidebarShell>
      <header className="players-sidebar-header" data-search-open={searchOpen}>
        <button
          type="button"
          onClick={() => openPlayerProfile("me")}
          inert={searchOpen}
          aria-current={isMyProfileSelected ? "true" : undefined}
          aria-label={profileLabel}
          title={profileLabel}
          className="h-full min-w-0 flex items-center gap-2 rounded-xl pl-1.5 pr-0.5 text-left hover:bg-ink/[0.04] transition-colors cursor-pointer"
        >
          <PlayerAvatar
            username={myUsername}
            account={activeAccount}
            skinHeadData={DEMO_HEADS.selfFallback}
            customAvatarData={myProfile.customAvatarData}
            size="sm"
            className="size-9! border-0"
            presence={myProfile.presence}
            showPresenceDot
          />
          <span className="truncate text-[13px] font-semibold text-(color:--text-primary)">
            {myUsername}
          </span>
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
              closeSearch();
            }
          }}
        >
          <MagnifierIcon aria-hidden="true" strokeWidth={1.8} className="players-sidebar-search-icon" />
          <button
            ref={searchButtonRef}
            type="button"
            hidden={searchOpen}
            aria-label={searchLabel}
            aria-controls={searchId}
            aria-expanded={searchOpen}
            title={searchLabel}
            onClick={() => setSearchOpen(true)}
            className="absolute inset-0 rounded-[inherit] cursor-pointer focus-visible:outline-none"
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
              onClick={closeSearch}
              aria-label={t("close")}
              title={t("close")}
              className="size-6 shrink-0 grid place-items-center rounded-[4px] hover:bg-(--bg-control) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        </div>

        <button
          type="button"
          inert={searchOpen}
          className="players-sidebar-friends grid place-items-center cursor-pointer transition-colors"
          onClick={openFriends}
          aria-current={isFriendsSelected ? "page" : undefined}
          title={t("playersFriends")}
          aria-label={t("playersFriends")}
        >
          <UsersGroupRoundedIcon aria-hidden="true" strokeWidth={1.8} />
        </button>
      </header>

      <ScrollArea
        className="flex-1 min-h-0 -mr-2"
        viewportClassName="py-0.5 pr-2"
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
                      className="w-5.5 h-5.5 rounded-md bg-ink/[0.07] text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.14] flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Friends and recent chats */}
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
            const showReceipt =
              unread === 0 &&
              lastMsg?.senderId === "me" &&
              !typingPeerIds[friend.id] &&
              !draftsByPeer[friend.id]?.trim();
            const showGameBadge =
              friend.presence === "in_game" &&
              Boolean(lastMsg) &&
              !typingPeerIds[friend.id];
            const isInstanceDropHovered =
              dragHoverTarget.kind === "friend_row" &&
              dragHoverTarget.friendId === friend.id;

            return (
              <div
                key={friend.id}
                role="button"
                tabIndex={0}
                data-selected={isSelected}
                data-drop-hovered={isInstanceDropHovered ? "true" : undefined}
                data-drop-target="friend-row"
                data-friend-id={friend.id}
                data-friend-username={friend.username}
                aria-current={isSelected ? "true" : undefined}
                onClick={() => openPlayerChat(friend.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openPlayerChat(friend.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const { x, y } = getFixedPoint(e);
                  setContextMenu({ player: friend, x, y });
                }}
                className={`players-sidebar-chat relative w-full flex items-center gap-2.5 rounded-xl pl-1.5 pr-2 py-2.5 cursor-pointer transition-colors ${
                  isInstanceDropHovered
                    ? "ring-inset ring-[1.5px] ring-accent/75"
                    : ""
                }`}
              >
                <PlayerAvatar
                  username={friend.username}
                  skinHeadData={friend.skinHeadData}
                  customAvatarData={friend.customAvatarData}
                  size="sm"
                  className="size-9! border-0"
                  presence={friend.presence}
                  showPresenceDot
                  ringClass="ring-(color:--chat-bg)"
                />

                <div className="min-w-0 flex-1">
                  {/* Top row: username + indicators | message time */}
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-[13px] font-medium text-(color:--text-primary) truncate leading-[17px]">
                        {friend.username}
                      </span>
                      {showGameBadge && (
                        <span
                          title={friend.playingLabel ?? t("playersStatusInGame")}
                          className="shrink-0 inline-flex"
                        >
                          <Gamepad2 className="w-3 h-3 text-tone-info" />
                        </span>
                      )}
                      {friend.isFavorite && (
                        <Star className="w-2.5 h-2.5 text-tone-warn-icon/85 fill-current shrink-0" />
                      )}
                      {friend.isMuted && (
                        <BellOff className="w-2.5 h-2.5 text-(color:--text-subtle) shrink-0" />
                      )}
                    </div>

                    {lastMsg && (
                      <span className="shrink-0 text-[10.5px] tabular-nums text-(color:--text-muted) leading-none">
                        {formatChatListTime(lastMsg.createdAt, lang)}
                      </span>
                    )}
                  </div>

                  {/* Bottom row: last message / status | unread badge or read receipt */}
                  <div className="flex items-center justify-between gap-2 mt-0.5 min-w-0">
                    <div className="text-[11.5px] text-(color:--text-muted) truncate leading-4 min-w-0 flex-1">
                      {renderFriendSubline(friend)}
                    </div>

                    {unread > 0 ? (
                      <span
                        className={`min-w-[17px] h-[17px] px-1 rounded-[6px] text-[10px] font-semibold tabular-nums flex items-center justify-center shrink-0 leading-none ${
                          friend.isMuted
                            ? "bg-ink/[0.12] text-(color:--text-secondary)"
                            : "bg-tone-info text-on-info"
                        }`}
                      >
                        {unread}
                      </span>
                    ) : (
                      showReceipt && <MessageReceipt message={lastMsg} />
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </ScrollArea>

      {/* Right-click context menu */}
      {contextMenu &&
        createPortal(
          <FixedMenu ref={menuRef} point={contextMenu}>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                openPlayerChat(id);
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.MessageCircle className="text-(color:--text-muted)" />
              <span>{t("playersMessage")}</span>
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                openPlayerProfile(id);
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.User className="text-(color:--text-muted)" />
              <span>{t("playersOpenProfile")}</span>
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                toggleFavoritePlayer(id);
              }}
              className={MENU_ITEM}
            >
              <Star
                className={
                  contextMenu.player.isFavorite
                    ? "text-tone-warn-icon fill-current"
                    : "text-(color:--text-muted)"
                }
              />
              <span>
                {contextMenu.player.isFavorite ? t("removeFav") : t("addFav")}
              </span>
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.player.id;
                setContextMenu(null);
                toggleMutePlayer(id);
              }}
              className={MENU_ITEM}
            >
              {contextMenu.player.isMuted ? (
                <MenuIcon.Bell className="text-(color:--text-muted)" />
              ) : (
                <MenuIcon.BellOff className="text-(color:--text-muted)" />
              )}
              <span>
                {contextMenu.player.isMuted
                  ? t("playersUnmute")
                  : t("playersMute")}
              </span>
            </button>
            <ConfirmMorphMenuItem
              role="menuitem"
              onConfirm={() => {
                const target = contextMenu.player;
                setContextMenu(null);
                removeFriend(target.id);
                pushToast(`${t("playersFriendRemovedToast")} ${target.username}`);
              }}
              label={t("playersRemoveFriend")}
              confirmLabel={lang === "ru" ? "точно удалить?" : "confirm remove?"}
              icon={<MenuIcon.UserMinus />}
              className={MENU_ITEM_DANGER}
            />
          </FixedMenu>,
          document.body
        )}
    </SidebarShell>
  );
}
