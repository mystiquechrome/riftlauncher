import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useLauncherStore, useT } from "@/app/store";
import { PlayerAvatar, PRESENCE } from "@/features/players/PlayerAvatar";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";
import type { PlayerProfile } from "@/features/players/types";
import type { TranslationKey } from "@/shared/i18n";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  ChevronDown,
  Gamepad2,
  ListFilter,
  MessageCircle,
  Minus,
  Search,
  Star,
  Trash2,
  UserPlus,
  ViewCompact,
  ViewGrid,
  ViewList,
  X,
} from "@/shared/ui/icons";
import * as MenuIcon from "@/shared/ui/menuIcons";
import {
  ConfirmMorphButton,
  ConfirmMorphMenuItem,
} from "@/shared/ui/ConfirmMorphButton";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  BTN_DANGER_SM,
  BTN_ICON_SM,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  SEARCH_INPUT_BASE,
  SEGMENT_TRACK,
  segmentTabClass,
} from "@/shared/ui/ui";
import { getFixedPoint } from "@/shared/zoom";

const FRIENDS_VIEW_STORAGE_KEY = "rift.friendsViewMode.v1";

type FriendsViewMode = "list" | "compact" | "grid";

const FRIEND_FILTERS = {
  all: {
    label: "playersFriendsAll",
    dotClass: "bg-ink/40",
    matches: () => true,
  },
  online: {
    label: "playersStatusOnline",
    dotClass: "bg-tone-success",
    matches: (player) => player.presence !== "offline",
  },
  in_game: {
    label: "playersStatusInGame",
    dotClass: "bg-tone-info",
    matches: (player) => player.presence === "in_game",
  },
  favorite: {
    label: "playersFriendsFavorites",
    dotClass: "bg-tone-warn-icon",
    matches: (player) => player.isFavorite,
  },
} satisfies Record<
  string,
  {
    label: TranslationKey;
    dotClass: string;
    matches: (player: PlayerProfile) => boolean;
  }
>;

type FriendFilter = keyof typeof FRIEND_FILTERS;

interface FriendSelectionState {
  ids: Set<string>;
  anchor: string | null;
  action: "select" | "deselect";
}

const EMPTY_SELECTION: FriendSelectionState = {
  ids: new Set(),
  anchor: null,
  action: "select",
};

interface ContextMenuState {
  player: PlayerProfile;
  x: number;
  y: number;
}

function loadFriendsViewMode(): FriendsViewMode {
  try {
    const saved = window.localStorage.getItem(FRIENDS_VIEW_STORAGE_KEY);
    if (saved === "list" || saved === "compact" || saved === "grid") {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return "grid";
}

function toggleFriendSelection(
  current: FriendSelectionState,
  visible: readonly PlayerProfile[],
  id: string,
  shiftKey: boolean
): FriendSelectionState {
  let range = [id];
  if (shiftKey && current.anchor) {
    const start = visible.findIndex((p) => p.id === current.anchor);
    const end = visible.findIndex((p) => p.id === id);
    if (start >= 0 && end >= 0) {
      range = visible
        .slice(Math.min(start, end), Math.max(start, end) + 1)
        .map((p) => p.id);
    }
  }

  const ids = new Set(current.ids);
  const deselect =
    range.every((item) => ids.has(item)) ||
    (current.action === "deselect" && range.some((item) => ids.has(item)));

  for (const item of range) {
    if (deselect) ids.delete(item);
    else ids.add(item);
  }
  return { ids, anchor: id, action: deselect ? "deselect" : "select" };
}

export function PlayerDirectoryPanel({ adding = false }: { adding?: boolean }) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const players = useSocialStore((s) => s.players);
  const authToken = useSocialStore((s) => s.authToken);
  const openFriends = useSocialStore((s) => s.openFriends);
  const openDiscover = useSocialStore((s) => s.openDiscover);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const openPlayerChat = useSocialStore((s) => s.openPlayerChat);
  const searchPlayersRemote = useSocialStore((s) => s.searchPlayersRemote);
  const sendFriendRequest = useSocialStore((s) => s.sendFriendRequest);
  const cancelFriendRequest = useSocialStore((s) => s.cancelFriendRequest);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);
  const toggleFavoritePlayer = useSocialStore((s) => s.toggleFavoritePlayer);
  const toggleMutePlayer = useSocialStore((s) => s.toggleMutePlayer);
  const removeFriend = useSocialStore((s) => s.removeFriend);

  const [query, setQuery] = useState("");
  const [completedQuery, setCompletedQuery] = useState("");
  const [filter, setFilter] = useState<FriendFilter>("all");
  const [viewMode, setViewMode] = useState<FriendsViewMode>(loadFriendsViewMode);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [confirmBulkRemoveOpen, setConfirmBulkRemoveOpen] = useState(false);
  const [selection, setSelection] = useState<FriendSelectionState>(EMPTY_SELECTION);

  const sectionRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const cancelBulkRemoveBtnRef = useRef<HTMLButtonElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const didDragRef = useRef(false);

  const searchTerm = query.trim().toLowerCase();

  const updateViewMode = useCallback((next: FriendsViewMode) => {
    setViewMode(next);
    try {
      window.localStorage.setItem(FRIENDS_VIEW_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (!adding || !searchTerm || !authToken) return;

    let active = true;
    const timer = window.setTimeout(async () => {
      await searchPlayersRemote(searchTerm);
      if (active) setCompletedQuery(searchTerm);
    }, 220);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [adding, authToken, searchTerm, searchPlayersRemote]);

  useEffect(() => {
    return () => dragCleanupRef.current?.();
  }, []);

  useEffect(() => {
    if (adding) {
      setSelection(EMPTY_SELECTION);
      setFilterMenuOpen(false);
      setConfirmBulkRemoveOpen(false);
    }
    setContextMenu(null);
  }, [adding]);

  const allFriends = useMemo(
    () => players.filter((p) => p.relation === "friend"),
    [players]
  );

  const incomingRequests = useMemo(
    () =>
      players
        .filter((p) => p.relation === "incoming")
        .sort((a, b) =>
          a.username.localeCompare(b.username, lang, { sensitivity: "base" })
        ),
    [players, lang]
  );

  const visibleIncomingRequests = useMemo(() => {
    if (adding || filter !== "all") return [];
    if (!searchTerm) return incomingRequests;
    return incomingRequests.filter((p) =>
      p.username.toLowerCase().includes(searchTerm)
    );
  }, [adding, filter, incomingRequests, searchTerm]);

  const filterCounts = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(FRIEND_FILTERS).map(([key, def]) => [
          key,
          allFriends.filter((p) => def.matches(p)).length,
        ])
      ) as Record<FriendFilter, number>,
    [allFriends]
  );

  const visiblePlayers = useMemo(
    () =>
      players
        .filter((player) => {
          if (player.relation === "self" || player.id === "me") return false;
          if (adding && !searchTerm) {
            return player.relation === "incoming" || player.relation === "outgoing";
          }
          if (!player.username.toLowerCase().includes(searchTerm)) return false;
          return (
            adding ||
            (player.relation === "friend" && FRIEND_FILTERS[filter].matches(player))
          );
        })
        .sort((a, b) =>
          a.username.localeCompare(b.username, lang, { sensitivity: "base" })
        ),
    [players, adding, searchTerm, filter, lang]
  );

  const selectedFriends = useMemo(
    () =>
      adding ? [] : allFriends.filter((p) => selection.ids.has(p.id)),
    [adding, allFriends, selection.ids]
  );

  const allVisibleSelected =
    !adding &&
    visiblePlayers.length > 0 &&
    visiblePlayers.every((p) => selection.ids.has(p.id));

  const hasNonFavoriteSelected = selectedFriends.some((p) => !p.isFavorite);
  const hasFavoriteSelected = selectedFriends.some((p) => p.isFavorite);
  const hasUnmutedSelected = selectedFriends.some((p) => !p.isMuted);
  const hasMutedSelected = selectedFriends.some((p) => p.isMuted);

  const clearSelection = useCallback(() => {
    setSelection(EMPTY_SELECTION);
  }, []);

  const toggleSelectAllVisible = useCallback(() => {
    setSelection((current) => {
      const ids = new Set(current.ids);
      const allSelected =
        visiblePlayers.length > 0 && visiblePlayers.every((p) => ids.has(p.id));
      for (const p of visiblePlayers) {
        if (allSelected) ids.delete(p.id);
        else ids.add(p.id);
      }
      return {
        ...current,
        ids,
        action: allSelected ? "deselect" : "select",
      };
    });
  }, [visiblePlayers]);

  useEffect(() => {
    if (!filterMenuOpen) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !filterTriggerRef.current?.contains(target) &&
        !filterMenuRef.current?.contains(target)
      ) {
        setFilterMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setFilterMenuOpen(false);
        filterTriggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [filterMenuOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const onDown = (event: MouseEvent) => {
      if (!contextMenuRef.current?.contains(event.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!confirmBulkRemoveOpen) return;
    cancelBulkRemoveBtnRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setConfirmBulkRemoveOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmBulkRemoveOpen]);

  useEffect(() => {
    if (adding) return;
    const onKey = (event: KeyboardEvent) => {
      if (confirmBulkRemoveOpen || contextMenu || filterMenuOpen) return;
      const target = event.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (event.key === "Escape" && selectedFriends.length > 0 && !event.defaultPrevented) {
        event.preventDefault();
        clearSelection();
        return;
      }

      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "a" &&
        !isEditable &&
        visiblePlayers.length > 0 &&
        sectionRef.current?.contains(document.activeElement ?? sectionRef.current)
      ) {
        event.preventDefault();
        setSelection({
          ids: new Set(visiblePlayers.map((p) => p.id)),
          anchor: visiblePlayers[visiblePlayers.length - 1]?.id ?? null,
          action: "select",
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    adding,
    clearSelection,
    confirmBulkRemoveOpen,
    contextMenu,
    filterMenuOpen,
    selectedFriends.length,
    visiblePlayers,
  ]);

  const handleCopyUsernames = useCallback(
    async (names: string[]) => {
      if (names.length === 0) return;
      try {
        await navigator.clipboard.writeText(names.join("\n"));
        pushToast(t("copied"));
      } catch {
        pushToast(t("failedToCopy"), "error");
      }
    },
    [pushToast, t]
  );

  const handleBatchFavorite = useCallback(
    (targets: PlayerProfile[], favorite: boolean) => {
      for (const player of targets) {
        if (player.isFavorite !== favorite) {
          toggleFavoritePlayer(player.id);
        }
      }
    },
    [toggleFavoritePlayer]
  );

  const handleBatchMute = useCallback(
    (targets: PlayerProfile[], muted: boolean) => {
      for (const player of targets) {
        if (player.isMuted !== muted) {
          toggleMutePlayer(player.id);
        }
      }
    },
    [toggleMutePlayer]
  );

  const handleBatchRemove = useCallback(
    (targets: PlayerProfile[]) => {
      if (targets.length === 0) return;
      for (const player of targets) {
        removeFriend(player.id);
      }
      setConfirmBulkRemoveOpen(false);
      clearSelection();
      pushToast(
        targets.length === 1
          ? `${t("playersFriendRemovedToast")} ${targets[0].username}`
          : `${t("playersFriendRemovedToast")} ${targets.length}`
      );
    },
    [clearSelection, pushToast, removeFriend, t]
  );

  const handleListMouseDown = (event: ReactMouseEvent<HTMLUListElement>) => {
    if (adding || event.button !== 0) return;
    dragCleanupRef.current?.();
    didDragRef.current = false;

    const target = event.target as Element;
    const button = target.closest("button");
    const card = target.closest<HTMLElement>("[data-friend-card]");
    if (!card || (button && !button.hasAttribute("data-friend-profile"))) return;

    const cards = Array.from(event.currentTarget.children);
    const start = cards.indexOf(card);
    if (start < 0) return;

    const initialIds = selection.ids;
    const startPlayer = visiblePlayers[start];
    const dragAction: "select" | "deselect" =
      startPlayer && initialIds.has(startPlayer.id) ? "deselect" : "select";
    const startX = event.clientX;
    const startY = event.clientY;
    let x = startX;
    let y = startY;
    let end = -1;
    let frame = 0;

    const updateRange = () => {
      const viewport = viewportRef.current?.getBoundingClientRect();
      if (!viewport) return;
      const pointerY = Math.max(viewport.top, Math.min(viewport.bottom, y));
      let closest = start;
      let distance = Infinity;
      cards.forEach((element, index) => {
        const rect = element.getBoundingClientRect();
        const dx = Math.max(rect.left - x, x - rect.right, 0);
        const dy = Math.max(rect.top - pointerY, pointerY - rect.bottom, 0);
        const score = dx * dx + dy * dy;
        if (score < distance) {
          closest = index;
          distance = score;
        }
      });
      if (closest === end) return;
      end = closest;

      const ids = new Set(initialIds);
      for (const player of visiblePlayers.slice(
        Math.min(start, end),
        Math.max(start, end) + 1
      )) {
        if (dragAction === "deselect") ids.delete(player.id);
        else ids.add(player.id);
      }
      setSelection({
        ids,
        anchor: visiblePlayers[end]?.id ?? null,
        action: dragAction,
      });
    };

    const scroll = () => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const { top, bottom } = viewport.getBoundingClientRect();
      const delta =
        Math.max(0, y - (bottom - 24)) - Math.max(0, top + 24 - y);
      if (delta) {
        const previous = viewport.scrollTop;
        viewport.scrollTop +=
          Math.sign(delta) * Math.max(3, Math.min(14, Math.abs(delta) / 4));
        if (viewport.scrollTop !== previous) updateRange();
      }
      frame = window.requestAnimationFrame(scroll);
    };

    const move = (mouse: MouseEvent) => {
      if (!(mouse.buttons & 1)) {
        cleanup();
        return;
      }
      x = mouse.clientX;
      y = mouse.clientY;
      if (!didDragRef.current) {
        if (Math.hypot(x - startX, y - startY) < 5) return;
        didDragRef.current = true;
        setContextMenu(null);
        frame = window.requestAnimationFrame(scroll);
      }
      updateRange();
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", cleanup);
      window.removeEventListener("blur", cleanup);
      window.cancelAnimationFrame(frame);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", cleanup);
    window.addEventListener("blur", cleanup);
  };

  const handleListClickCapture = (event: ReactMouseEvent<HTMLUListElement>) => {
    if (adding) return;
    if (event.detail > 0 && didDragRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const target = event.target as Element;
    const id = target.closest<HTMLElement>("[data-friend-card]")?.dataset.friendCard;
    const button = target.closest("button");
    if (!id) return;
    if (button && !(event.shiftKey && button.hasAttribute("data-friend-profile"))) {
      return;
    }
    event.stopPropagation();
    setContextMenu(null);
    setSelection((current) =>
      toggleFriendSelection(current, visiblePlayers, id, event.shiftKey)
    );
  };

  const openCardContextMenu = (
    event: ReactMouseEvent<HTMLLIElement>,
    player: PlayerProfile
  ) => {
    event.preventDefault();
    setFilterMenuOpen(false);
    const { x, y } = getFixedPoint(event);
    setContextMenu({ player, x, y });
  };

  const renderPresenceLine = (player: PlayerProfile, compact = false) => {
    if (player.relation !== "friend") {
      if (player.relation === "incoming") {
        return (
          <span className="truncate text-(color:--text-muted)">
            {t("notificationsFriendRequest")}
          </span>
        );
      }
      if (player.relation === "outgoing") {
        return (
          <span className="truncate text-(color:--text-muted)">
            {t("playersRequestSent")}
          </span>
        );
      }
      return null;
    }

    if (player.presence === "offline") {
      return (
        <span className="truncate text-(color:--text-muted)">
          {formatShortRelativeTime(player.lastSeenAt, lang)}
        </span>
      );
    }

    const status = PRESENCE[player.presence];
    const game =
      player.presence === "in_game" && player.playingLabel
        ? compact
          ? player.playingLabel.split("·")[0].trim()
          : player.playingLabel
        : null;

    return (
      <span className={`inline-flex min-w-0 items-center gap-1 ${status.text}`}>
        {player.presence === "in_game" && (
          <Gamepad2 aria-hidden="true" className="size-3 shrink-0" />
        )}
        <span className="truncate">{game || t(status.label)}</span>
      </span>
    );
  };

  function renderActions(player: PlayerProfile, subtle = false) {
    if (player.relation === "friend") {
      if (subtle) {
        return (
          <button
            type="button"
            onClick={() => openPlayerChat(player.id)}
            aria-label={`${t("playersMessage")} · ${player.username}`}
            title={t("playersMessage")}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-(color:--text-muted) opacity-0 transition-all hover:bg-ink/[0.08] hover:text-(color:--text-primary) group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
          >
            <MessageCircle aria-hidden="true" className="size-3.5" />
          </button>
        );
      }
      return (
        <button
          type="button"
          onClick={() => openPlayerChat(player.id)}
          aria-label={`${t("playersMessage")} · ${player.username}`}
          className={BTN_SECONDARY_SM}
        >
          <MessageCircle aria-hidden="true" className="size-3.5" />
          {t("playersMessage")}
        </button>
      );
    }

    if (player.relation === "outgoing") {
      const cancelLabel = t("playersCancelRequest");
      return (
        <>
          <span className="text-[12px] text-(color:--text-muted)">
            {t("playersRequestSent")}
          </span>
          <button
            type="button"
            onClick={() => cancelFriendRequest(player.id)}
            aria-label={`${cancelLabel} · ${player.username}`}
            title={cancelLabel}
            className={BTN_ICON_SM}
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </>
      );
    }

    if (player.relation === "incoming") {
      const acceptLabel = t("playersAcceptRequest");
      const declineLabel = t("playersDeclineRequest");
      const iconOnly = effectiveViewMode !== "list";
      const iconBtnSize = effectiveViewMode === "compact" ? "size-6.5" : "size-7";
      if (iconOnly) {
        return (
          <>
            <button
              type="button"
              onClick={() => {
                acceptFriendRequest(player.id);
                pushToast(`${t("playersFriendAddedToast")} ${player.username}`);
              }}
              aria-label={`${acceptLabel} · ${player.username}`}
              title={acceptLabel}
              className={`${iconBtnSize} shrink-0 rounded-lg bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent inline-flex items-center justify-center transition-colors btn-bevel cursor-pointer`}
            >
              <Check aria-hidden="true" className="size-3.5" strokeWidth={2.4} />
            </button>
            <button
              type="button"
              onClick={() => declineFriendRequest(player.id)}
              aria-label={`${declineLabel} · ${player.username}`}
              title={declineLabel}
              className={`${iconBtnSize} shrink-0 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.12] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer`}
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </>
        );
      }
      return (
        <>
          <button
            type="button"
            onClick={() => {
              acceptFriendRequest(player.id);
              pushToast(`${t("playersFriendAddedToast")} ${player.username}`);
            }}
            aria-label={`${acceptLabel} · ${player.username}`}
            className="h-8 px-2.5 rounded-xl bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[12px] leading-none font-semibold inline-flex items-center justify-center gap-1.5 transition-colors btn-bevel cursor-pointer"
          >
            <Check aria-hidden="true" className="size-3.5" strokeWidth={2.4} />
            {acceptLabel}
          </button>
          <button
            type="button"
            onClick={() => declineFriendRequest(player.id)}
            aria-label={`${declineLabel} · ${player.username}`}
            title={declineLabel}
            className={BTN_ICON_SM}
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </>
      );
    }

    return (
      <button
        type="button"
        onClick={() => {
          sendFriendRequest(player.id);
          pushToast(`${t("playersRequestSentToast")} ${player.username}`);
        }}
        aria-label={`${t("playersAddFriend")} · ${player.username}`}
        className={BTN_SECONDARY_SM}
      >
        <UserPlus aria-hidden="true" className="size-3.5" />
        {t("playersAddFriend")}
      </button>
    );
  }

  const searchLabel = t(
    adding ? "playersDiscoverInputPlaceholder" : "playersFriendsSearch"
  );
  let emptyLabel = adding ? null : t("playersNoFriendsTitle");
  if (searchTerm || filter !== "all") {
    emptyLabel = t(adding ? "playersNoMatches" : "playersFriendsNoMatches");
  }
  if (adding && authToken && searchTerm && searchTerm !== completedQuery) {
    emptyLabel = t("playersDirectorySearching");
  }

  const activeFilterDef = FRIEND_FILTERS[filter];
  const effectiveViewMode: FriendsViewMode = adding ? "grid" : viewMode;

  const listClassName =
    effectiveViewMode === "grid"
      ? "grid grid-cols-1 gap-2 @[460px]:grid-cols-2 @[820px]:grid-cols-3 @[1180px]:grid-cols-4 select-none pb-2"
      : "flex flex-col gap-0.5 select-none pb-2";

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="flex h-full min-h-0 flex-col focus:outline-none"
      aria-label={t(adding ? "playersAddFriend" : "playersFriends")}
    >
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 size-4 text-(color:--text-muted)/70"
          />
          <input
            ref={searchRef}
            type="text"
            inputMode="search"
            autoComplete="off"
            autoFocus={adding}
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={`${SEARCH_INPUT_BASE} w-full pl-9 pr-9`}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              aria-label={t("clear")}
              title={t("clear")}
              className="absolute top-1/2 right-[5px] grid size-6 -translate-y-1/2 place-items-center rounded-md text-(color:--text-muted) hover:bg-(--bg-control) hover:text-(color:--text-primary) cursor-pointer"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </div>

        {adding ? (
          <button
            type="button"
            onClick={openFriends}
            className={`${BTN_SECONDARY} shrink-0`}
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            {t("playersFriends")}
          </button>
        ) : (
          <>
            <button
              ref={filterTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={filterMenuOpen}
              aria-label={t("playersFriendsFilter")}
              onClick={() => {
                setContextMenu(null);
                setFilterMenuOpen((open) => !open);
              }}
              className={`${BTN_SECONDARY} shrink-0 gap-2 ${
                filterMenuOpen || filter !== "all"
                  ? "border-(--border-default) bg-(--bg-selected) text-(color:--text-primary)"
                  : ""
              }`}
            >
              <ListFilter
                aria-hidden="true"
                className={`size-3.5 shrink-0 ${
                  filter !== "all" ? "text-accent-text" : "text-(color:--text-muted)"
                }`}
              />
              <span className="hidden @[560px]:inline truncate max-w-[120px]">
                {t(activeFilterDef.label)}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 shrink-0 text-(color:--text-muted) transition-transform duration-150 ${
                  filterMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            <div
              role="group"
              aria-label={t("contentViewLabel")}
              className={`${SEGMENT_TRACK} h-9 shrink-0 hidden @[460px]:inline-flex`}
            >
              {(
                [
                  { id: "list", label: t("contentViewList"), icon: ViewList },
                  {
                    id: "compact",
                    label: t("contentViewCompact"),
                    icon: ViewCompact,
                  },
                  { id: "grid", label: t("contentViewGrid"), icon: ViewGrid },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={viewMode === id}
                  aria-label={label}
                  title={label}
                  onClick={() => updateViewMode(id)}
                  className={`${segmentTabClass(viewMode === id, "custom")} w-7 px-0`}
                >
                  <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.9} />
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={openDiscover}
              className={`${BTN_PRIMARY} shrink-0`}
            >
              <UserPlus aria-hidden="true" className="size-4" />
              <span className="hidden @[640px]:inline">{t("playersAddFriend")}</span>
            </button>
          </>
        )}
      </div>

      <ScrollArea
        className="mt-3.5 min-h-0 flex-1 -mr-3"
        viewportClassName="pl-0.5 pr-3"
        viewportRef={viewportRef}
        contentClassName="pb-2"
        trackInsetTop={6}
        trackInsetBottom={10}
        fadeEdges
      >
        {visibleIncomingRequests.length > 0 && (
          <div className={visiblePlayers.length > 0 ? "mb-4" : ""}>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
                {t("playersIncomingRequests")}
              </span>
              <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted)/65">
                {visibleIncomingRequests.length}
              </span>
            </div>
            <ul className={listClassName}>
              {visibleIncomingRequests.map((player) => {
                const statusLine = renderPresenceLine(
                  player,
                  effectiveViewMode === "compact"
                );
                if (effectiveViewMode === "compact") {
                  return (
                    <li
                      key={player.id}
                      onContextMenu={(e) => openCardContextMenu(e, player)}
                      className="group flex h-10 items-center gap-2.5 rounded-lg px-2 transition-colors hover:bg-ink/[0.04]"
                    >
                      <button
                        type="button"
                        onClick={() => openPlayerProfile(player.id)}
                        aria-label={`${t("playersOpenProfile")} · ${player.username}`}
                        className="flex min-w-0 max-w-[52%] shrink-0 items-center gap-2 rounded-md text-left cursor-pointer hover:opacity-90"
                      >
                        <PlayerAvatar
                          username={player.username}
                          skinHeadData={player.skinHeadData}
                          customAvatarData={player.customAvatarData}
                          size="xs"
                          presence={player.presence}
                          showPresenceDot
                          ringClass="ring-(color:--bg-panel)"
                        />
                        <span className="truncate text-[12.5px] font-medium text-(color:--text-primary) group-hover:underline decoration-ink/30 underline-offset-2">
                          {player.username}
                        </span>
                      </button>
                      <div className="hidden @[500px]:flex min-w-0 flex-1 items-center text-[11.5px]">
                        {statusLine}
                      </div>
                      <span className="flex-1 @[500px]:hidden" />
                      <div className="flex shrink-0 items-center gap-1">
                        {renderActions(player)}
                      </div>
                    </li>
                  );
                }
                if (effectiveViewMode === "list") {
                  return (
                    <li
                      key={player.id}
                      onContextMenu={(e) => openCardContextMenu(e, player)}
                      className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-ink/[0.035]"
                    >
                      <button
                        type="button"
                        onClick={() => openPlayerProfile(player.id)}
                        aria-label={`${t("playersOpenProfile")} · ${player.username}`}
                        className="inline-flex shrink-0 rounded-xl cursor-pointer hover:opacity-85"
                      >
                        <PlayerAvatar
                          username={player.username}
                          skinHeadData={player.skinHeadData}
                          customAvatarData={player.customAvatarData}
                          size="md"
                          presence={player.presence}
                          showPresenceDot
                          ringClass="ring-(color:--bg-panel)"
                        />
                      </button>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => openPlayerProfile(player.id)}
                          className="truncate text-left text-[13.5px] font-medium text-(color:--text-primary) hover:underline decoration-ink/30 underline-offset-2 cursor-pointer"
                        >
                          {player.username}
                        </button>
                        {statusLine && (
                          <div className="mt-0.5 flex min-w-0 items-center text-[11.5px]">
                            {statusLine}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {renderActions(player)}
                      </div>
                    </li>
                  );
                }
                return (
                  <li
                    key={player.id}
                    onContextMenu={(e) => openCardContextMenu(e, player)}
                    className="group flex items-center gap-2.5 rounded-xl bg-ink/[0.032] px-3 py-2.5 transition-colors hover:bg-ink/[0.055]"
                  >
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(player.id)}
                      aria-label={`${t("playersOpenProfile")} · ${player.username}`}
                      className="inline-flex shrink-0 rounded-xl cursor-pointer hover:opacity-85"
                    >
                      <PlayerAvatar
                        username={player.username}
                        skinHeadData={player.skinHeadData}
                        customAvatarData={player.customAvatarData}
                        size="md"
                        presence={player.presence}
                        showPresenceDot
                        ringClass="ring-(color:--bg-panel)"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openPlayerProfile(player.id)}
                        className="truncate text-left text-[13px] font-semibold text-(color:--text-primary) hover:underline decoration-ink/30 underline-offset-2 cursor-pointer"
                      >
                        {player.username}
                      </button>
                      {statusLine && (
                        <div className="mt-0.5 flex min-w-0 items-center text-[11px]">
                          {statusLine}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {renderActions(player)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {visiblePlayers.length > 0 ? (
          <>
            {visibleIncomingRequests.length > 0 && (
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
                  {t(activeFilterDef.label)}
                </span>
                <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted)/65">
                  {visiblePlayers.length}
                </span>
              </div>
            )}
            <ul
              data-smooth-reflow={effectiveViewMode === "grid" ? "grid" : undefined}
              onMouseDown={handleListMouseDown}
              onClickCapture={handleListClickCapture}
              className={listClassName}
            >
            {visiblePlayers.map((player) => {
              const isSelected = !adding && selection.ids.has(player.id);
              const statusLine = renderPresenceLine(
                player,
                effectiveViewMode === "compact"
              );

              if (effectiveViewMode === "compact") {
                return (
                  <li
                    key={player.id}
                    data-friend-card={player.id}
                    onContextMenu={(e) => openCardContextMenu(e, player)}
                    className={`group flex h-10 items-center gap-2.5 rounded-lg px-2 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-ink/[0.09] hover:bg-ink/[0.11]"
                        : "hover:bg-ink/[0.04]"
                    }`}
                  >
                    <button
                      type="button"
                      data-friend-profile
                      onClick={() => openPlayerProfile(player.id)}
                      aria-label={`${t("playersOpenProfile")} · ${player.username}`}
                      className="flex min-w-0 max-w-[52%] shrink-0 items-center gap-2 rounded-md text-left cursor-pointer hover:opacity-90"
                    >
                      <PlayerAvatar
                        username={player.username}
                        skinHeadData={player.skinHeadData}
                        customAvatarData={player.customAvatarData}
                        size="xs"
                        presence={player.relation === "friend" ? player.presence : null}
                        showPresenceDot={player.relation === "friend"}
                        ringClass="ring-(color:--bg-panel)"
                      />
                      <span className="truncate text-[12.5px] font-medium text-(color:--text-primary) group-hover:underline decoration-ink/30 underline-offset-2">
                        {player.username}
                      </span>
                    </button>

                    {player.isFavorite && (
                      <Star
                        aria-hidden="true"
                        className="size-3 shrink-0 fill-current text-tone-warn-icon/85"
                      />
                    )}
                    {player.isMuted && (
                      <BellOff
                        aria-hidden="true"
                        className="size-3 shrink-0 text-(color:--text-subtle)"
                      />
                    )}

                    <div className="hidden @[500px]:flex min-w-0 flex-1 items-center text-[11.5px]">
                      {statusLine}
                    </div>
                    <span className="flex-1 @[500px]:hidden" />

                    <div className="flex shrink-0 items-center gap-1">
                      {renderActions(player, true)}
                    </div>
                  </li>
                );
              }

              if (effectiveViewMode === "list") {
                return (
                  <li
                    key={player.id}
                    data-friend-card={player.id}
                    onContextMenu={(e) => openCardContextMenu(e, player)}
                    className={`group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-ink/[0.08] hover:bg-ink/[0.1]"
                        : "hover:bg-ink/[0.035]"
                    }`}
                  >
                    <button
                      type="button"
                      data-friend-profile
                      onClick={() => openPlayerProfile(player.id)}
                      aria-label={`${t("playersOpenProfile")} · ${player.username}`}
                      className="inline-flex shrink-0 rounded-xl cursor-pointer hover:opacity-85"
                    >
                      <PlayerAvatar
                        username={player.username}
                        skinHeadData={player.skinHeadData}
                        customAvatarData={player.customAvatarData}
                        size="md"
                        presence={player.relation === "friend" ? player.presence : null}
                        showPresenceDot={player.relation === "friend"}
                        ringClass="ring-(color:--bg-panel)"
                      />
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button
                          type="button"
                          data-friend-profile
                          onClick={() => openPlayerProfile(player.id)}
                          className="truncate text-left text-[13.5px] font-medium text-(color:--text-primary) hover:underline decoration-ink/30 underline-offset-2 cursor-pointer"
                        >
                          {player.username}
                        </button>
                        {player.isFavorite && (
                          <Star
                            aria-hidden="true"
                            className="size-3 shrink-0 fill-current text-tone-warn-icon/85"
                          />
                        )}
                        {player.isMuted && (
                          <BellOff
                            aria-hidden="true"
                            className="size-3 shrink-0 text-(color:--text-subtle)"
                          />
                        )}
                      </div>
                      {statusLine && (
                        <div className="mt-0.5 flex min-w-0 items-center text-[11.5px]">
                          {statusLine}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {renderActions(player)}
                    </div>
                  </li>
                );
              }

              return (
                <li
                  key={player.id}
                  data-friend-card={player.id}
                  onContextMenu={(e) => openCardContextMenu(e, player)}
                  className={`group flex items-center gap-2.5 rounded-xl px-3 py-2.5 transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-ink/[0.09] hover:bg-ink/[0.11]"
                      : "bg-ink/[0.032] hover:bg-ink/[0.055]"
                  }`}
                >
                  <button
                    type="button"
                    data-friend-profile
                    onClick={() => openPlayerProfile(player.id)}
                    aria-label={`${t("playersOpenProfile")} · ${player.username}`}
                    className="inline-flex shrink-0 rounded-xl cursor-pointer hover:opacity-85"
                  >
                    <PlayerAvatar
                      username={player.username}
                      skinHeadData={player.skinHeadData}
                      customAvatarData={player.customAvatarData}
                      size="md"
                      presence={player.relation === "friend" ? player.presence : null}
                      showPresenceDot={player.relation === "friend"}
                      ringClass="ring-(color:--bg-panel)"
                    />
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1">
                      <button
                        type="button"
                        data-friend-profile
                        onClick={() => openPlayerProfile(player.id)}
                        className="truncate text-left text-[13px] font-semibold text-(color:--text-primary) hover:underline decoration-ink/30 underline-offset-2 cursor-pointer"
                      >
                        {player.username}
                      </button>
                      {player.isFavorite && (
                        <Star
                          aria-hidden="true"
                          className="size-2.5 shrink-0 fill-current text-tone-warn-icon/85"
                        />
                      )}
                      {player.isMuted && (
                        <BellOff
                          aria-hidden="true"
                          className="size-2.5 shrink-0 text-(color:--text-subtle)"
                        />
                      )}
                    </div>
                    {statusLine && (
                      <div className="mt-0.5 flex min-w-0 items-center text-[11px]">
                        {statusLine}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {renderActions(player, player.relation === "friend")}
                  </div>
                </li>
              );
            })}
          </ul>
          </>
        ) : (
          visibleIncomingRequests.length === 0 &&
          emptyLabel && (
            <div className="flex min-h-[160px] flex-col items-center justify-center gap-2 py-10 text-center">
              <p role="status" className="text-[13px] text-(color:--text-muted)">
                {emptyLabel}
              </p>
              {!adding && (searchTerm || filter !== "all") && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                  className="h-7 rounded-lg bg-ink/[0.05] px-2.5 text-[11.5px] text-(color:--text-secondary) transition-colors hover:bg-ink/[0.1] hover:text-(color:--text-primary) cursor-pointer"
                >
                  {t("resetFilter")}
                </button>
              )}
            </div>
          )
        )}
      </ScrollArea>

      {/* Bulk selection bar */}
      {!adding && selectedFriends.length > 0 && (
        <div className="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-(--border-subtle) pt-2 view-enter">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleSelectAllVisible}
              title={t("selectAllMods")}
              aria-label={t("selectAllMods")}
              aria-pressed={allVisibleSelected}
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors cursor-pointer ${
                allVisibleSelected
                  ? "border-accent bg-accent text-on-accent"
                  : "border-(--border-strong) bg-ink/[0.06] text-(color:--text-primary) hover:border-ink/50"
              }`}
            >
              {allVisibleSelected ? (
                <Check className="h-2.5 w-2.5 stroke-[3]" />
              ) : (
                <Minus className="h-2.5 w-2.5 stroke-[3]" />
              )}
            </button>
            <span className="truncate text-[12px] font-medium tabular-nums text-(color:--text-primary)">
              {selectedFriends.length} {t("selectedModsLabel")}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {hasNonFavoriteSelected && (
              <button
                type="button"
                onClick={() => handleBatchFavorite(selectedFriends, true)}
                className="flex h-7 items-center gap-1.5 rounded-lg bg-ink/[0.06] px-2.5 text-[11.5px] text-(color:--text-primary) transition-colors hover:bg-ink/[0.12] cursor-pointer"
              >
                <Star aria-hidden="true" className="size-3 text-tone-warn-icon" />
                <span>{t("addFav")}</span>
              </button>
            )}
            {hasFavoriteSelected && (
              <button
                type="button"
                onClick={() => handleBatchFavorite(selectedFriends, false)}
                className="flex h-7 items-center gap-1.5 rounded-lg bg-ink/[0.06] px-2.5 text-[11.5px] text-(color:--text-primary) transition-colors hover:bg-ink/[0.12] cursor-pointer"
              >
                <Star
                  aria-hidden="true"
                  className="size-3 fill-current text-tone-warn-icon"
                />
                <span>{t("removeFav")}</span>
              </button>
            )}
            {hasUnmutedSelected && (
              <button
                type="button"
                onClick={() => handleBatchMute(selectedFriends, true)}
                className="flex h-7 items-center gap-1.5 rounded-lg bg-ink/[0.06] px-2.5 text-[11.5px] text-(color:--text-primary) transition-colors hover:bg-ink/[0.12] cursor-pointer"
              >
                <BellOff aria-hidden="true" className="size-3 text-(color:--text-muted)" />
                <span>{t("playersMute")}</span>
              </button>
            )}
            {hasMutedSelected && (
              <button
                type="button"
                onClick={() => handleBatchMute(selectedFriends, false)}
                className="flex h-7 items-center gap-1.5 rounded-lg bg-ink/[0.06] px-2.5 text-[11.5px] text-(color:--text-primary) transition-colors hover:bg-ink/[0.12] cursor-pointer"
              >
                <Bell aria-hidden="true" className="size-3 text-(color:--text-muted)" />
                <span>{t("playersUnmute")}</span>
              </button>
            )}
            <ConfirmMorphButton
              onConfirm={() => handleBatchRemove(selectedFriends)}
              label={t("delete")}
              confirmLabel={`${t("delete")} (${selectedFriends.length})`}
              icon={<Trash2 className="h-3 w-3 shrink-0" />}
            />
            <button
              type="button"
              onClick={clearSelection}
              title={t("clearSelection")}
              aria-label={t("clearSelection")}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-(color:--text-muted) transition-colors hover:bg-ink/[0.08] hover:text-(color:--text-primary) cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Filter dropdown menu */}
      {filterMenuOpen &&
        !adding &&
        createPortal(
          <FixedMenu
            ref={filterMenuRef}
            anchorRef={filterTriggerRef}
            align="right"
            aria-label={t("playersFriendsFilter")}
            className="z-50 min-w-[180px]"
          >
            {(Object.entries(FRIEND_FILTERS) as [FriendFilter, (typeof FRIEND_FILTERS)[FriendFilter]][]).map(
              ([value, def]) => {
                const active = filter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      setFilter(value);
                      setFilterMenuOpen(false);
                      filterTriggerRef.current?.focus();
                    }}
                    className={`${MENU_ITEM} justify-between gap-3 ${
                      active ? "bg-ink/[0.05]" : ""
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`size-2 shrink-0 rounded-full ${def.dotClass}`}
                      />
                      <span className="truncate">{t(def.label)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className="text-[11px] tabular-nums text-(color:--text-muted)">
                        {filterCounts[value]}
                      </span>
                      <Check
                        aria-hidden="true"
                        className={`size-3.5 ${
                          active ? "text-accent-text opacity-100" : "opacity-0"
                        }`}
                      />
                    </span>
                  </button>
                );
              }
            )}
          </FixedMenu>,
          document.body
        )}

      {/* Right-click context menu for friends / players */}
      {contextMenu &&
        createPortal(
          (() => {
            const target = contextMenu.player;
            const isFriend = target.relation === "friend";
            const isBatch =
              !adding &&
              isFriend &&
              selectedFriends.length > 1 &&
              selection.ids.has(target.id);
            const isSelected = !adding && selection.ids.has(target.id);

            return (
              <FixedMenu ref={contextMenuRef} point={contextMenu}>
                {isBatch ? (
                  <>
                    <div className="px-2.5 py-1 text-[10.5px] font-medium tabular-nums text-(color:--text-muted)/70">
                      {selectedFriends.length} {t("selectedModsLabel")}
                    </div>
                    {hasNonFavoriteSelected && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          handleBatchFavorite(selectedFriends, true);
                        }}
                        className={MENU_ITEM}
                      >
                        <Star className="text-(color:--text-muted)" />
                        <span>
                          {t("addFav")} ({selectedFriends.length})
                        </span>
                      </button>
                    )}
                    {hasFavoriteSelected && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          handleBatchFavorite(selectedFriends, false);
                        }}
                        className={MENU_ITEM}
                      >
                        <Star className="fill-current text-tone-warn-icon" />
                        <span>
                          {t("removeFav")} ({selectedFriends.length})
                        </span>
                      </button>
                    )}
                    {hasUnmutedSelected && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          handleBatchMute(selectedFriends, true);
                        }}
                        className={MENU_ITEM}
                      >
                        <MenuIcon.BellOff className="text-(color:--text-muted)" />
                        <span>
                          {t("playersMute")} ({selectedFriends.length})
                        </span>
                      </button>
                    )}
                    {hasMutedSelected && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          handleBatchMute(selectedFriends, false);
                        }}
                        className={MENU_ITEM}
                      >
                        <MenuIcon.Bell className="text-(color:--text-muted)" />
                        <span>
                          {t("playersUnmute")} ({selectedFriends.length})
                        </span>
                      </button>
                    )}
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        const names = selectedFriends.map((p) => p.username);
                        setContextMenu(null);
                        void handleCopyUsernames(names);
                      }}
                      className={MENU_ITEM}
                    >
                      <MenuIcon.Copy className="text-(color:--text-muted)" />
                      <span>
                        {t("copyNames")} ({selectedFriends.length})
                      </span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        clearSelection();
                      }}
                      className={MENU_ITEM}
                    >
                      <X className="text-(color:--text-muted)" />
                      <span>{t("clearSelection")}</span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        setConfirmBulkRemoveOpen(true);
                      }}
                      className={MENU_ITEM_DANGER}
                    >
                      <MenuIcon.UserMinus />
                      <span>
                        {t("playersRemoveFriend")} ({selectedFriends.length})
                      </span>
                    </button>
                  </>
                ) : isFriend ? (
                  <>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        openPlayerChat(target.id);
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
                        setContextMenu(null);
                        openPlayerProfile(target.id);
                      }}
                      className={MENU_ITEM}
                    >
                      <MenuIcon.User className="text-(color:--text-muted)" />
                      <span>{t("playersOpenProfile")}</span>
                    </button>
                    {!adding && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          setSelection((current) =>
                            toggleFriendSelection(
                              current,
                              visiblePlayers,
                              target.id,
                              false
                            )
                          );
                        }}
                        className={MENU_ITEM}
                      >
                        <Check className="text-(color:--text-muted)" />
                        <span>
                          {isSelected ? t("deselectMod") : t("selectMod")}
                        </span>
                      </button>
                    )}
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        toggleFavoritePlayer(target.id);
                      }}
                      className={MENU_ITEM}
                    >
                      <Star
                        className={
                          target.isFavorite
                            ? "fill-current text-tone-warn-icon"
                            : "text-(color:--text-muted)"
                        }
                      />
                      <span>
                        {target.isFavorite ? t("removeFav") : t("addFav")}
                      </span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        toggleMutePlayer(target.id);
                      }}
                      className={MENU_ITEM}
                    >
                      {target.isMuted ? (
                        <MenuIcon.Bell className="text-(color:--text-muted)" />
                      ) : (
                        <MenuIcon.BellOff className="text-(color:--text-muted)" />
                      )}
                      <span>
                        {target.isMuted ? t("playersUnmute") : t("playersMute")}
                      </span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        void handleCopyUsernames([target.username]);
                      }}
                      className={MENU_ITEM}
                    >
                      <MenuIcon.Copy className="text-(color:--text-muted)" />
                      <span>{t("copyName")}</span>
                    </button>
                    <ConfirmMorphMenuItem
                      role="menuitem"
                      onConfirm={() => {
                        setContextMenu(null);
                        removeFriend(target.id);
                        setSelection((current) => {
                          if (!current.ids.has(target.id)) return current;
                          const ids = new Set(current.ids);
                          ids.delete(target.id);
                          return { ...current, ids };
                        });
                        pushToast(
                          `${t("playersFriendRemovedToast")} ${target.username}`
                        );
                      }}
                      label={t("playersRemoveFriend")}
                      confirmLabel={lang === "ru" ? "точно удалить?" : "confirm remove?"}
                      icon={<MenuIcon.UserMinus />}
                      className={MENU_ITEM_DANGER}
                    />
                  </>
                ) : (
                  <>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        openPlayerProfile(target.id);
                      }}
                      className={MENU_ITEM}
                    >
                      <MenuIcon.User className="text-(color:--text-muted)" />
                      <span>{t("playersOpenProfile")}</span>
                    </button>
                    {target.relation === "incoming" && (
                      <>
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            acceptFriendRequest(target.id);
                            pushToast(
                              `${t("playersFriendAddedToast")} ${target.username}`
                            );
                          }}
                          className={MENU_ITEM}
                        >
                          <Check className="text-(color:--text-muted)" />
                          <span>{t("playersAcceptRequest")}</span>
                        </button>
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            declineFriendRequest(target.id);
                          }}
                          className={MENU_ITEM_DANGER}
                        >
                          <X />
                          <span>{t("playersDeclineRequest")}</span>
                        </button>
                      </>
                    )}
                    {target.relation === "outgoing" && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          cancelFriendRequest(target.id);
                        }}
                        className={MENU_ITEM_DANGER}
                      >
                        <X />
                        <span>{t("playersCancelRequest")}</span>
                      </button>
                    )}
                    {target.relation === "none" && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          sendFriendRequest(target.id);
                          pushToast(
                            `${t("playersRequestSentToast")} ${target.username}`
                          );
                        }}
                        className={MENU_ITEM}
                      >
                        <MenuIcon.UserPlus className="text-(color:--text-muted)" />
                        <span>{t("playersAddFriend")}</span>
                      </button>
                    )}
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        void handleCopyUsernames([target.username]);
                      }}
                      className={MENU_ITEM}
                    >
                      <MenuIcon.Copy className="text-(color:--text-muted)" />
                      <span>{t("copyName")}</span>
                    </button>
                  </>
                )}
              </FixedMenu>
            );
          })(),
          document.body
        )}

      {/* Bulk remove friends confirmation modal */}
      {confirmBulkRemoveOpen &&
        selectedFriends.length > 0 &&
        createPortal(
          <div className={MODAL_BACKDROP}>
            <div
              role="dialog"
              aria-modal="true"
              className={`${MODAL_CARD} w-full max-w-[330px] p-4 space-y-3 popover-enter`}
            >
              <div>
                <h3 className="text-[14px] font-semibold text-(color:--text-primary)">
                  {t("playersConfirmRemoveFriendsTitle")} ({selectedFriends.length})
                </h3>
                <p className="mt-1 text-[12px] leading-relaxed text-(color:--text-muted)">
                  {t("playersConfirmRemoveFriendsDesc")}
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  ref={cancelBulkRemoveBtnRef}
                  type="button"
                  onClick={() => setConfirmBulkRemoveOpen(false)}
                  className={BTN_SECONDARY_SM}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => handleBatchRemove(selectedFriends)}
                  className={BTN_DANGER_SM}
                >
                  {t("confirmDelete")}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
