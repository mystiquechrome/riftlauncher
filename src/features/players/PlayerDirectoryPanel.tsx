import { useEffect, useRef, useState } from "react";
import { useLauncherStore, useT } from "@/app/store";
import {
  isAutoBannerPreset,
  resolveBannerBackground,
} from "@/features/players/demoArt";
import { extractSkinAccentColor } from "@/shared/color";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { useSocialStore } from "@/features/players/socialStore";
import type { PlayerProfile } from "@/features/players/types";
import type { TranslationKey } from "@/shared/i18n";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ListFilter,
  MessageCircle,
  Search,
  UserPlus,
  X,
} from "@/shared/ui/icons";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  BTN_ICON_SM,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SECONDARY_SM,
  SEARCH_INPUT_BASE,
} from "@/shared/ui/ui";

const FRIEND_FILTERS = {
  all: {
    label: "playersFriendsAll",
    matches: () => true,
  },
  online: {
    label: "playersStatusOnline",
    matches: (player) => player.presence !== "offline",
  },
  in_game: {
    label: "playersStatusInGame",
    matches: (player) => player.presence === "in_game",
  },
  favorite: {
    label: "playersFriendsFavorites",
    matches: (player) => player.isFavorite,
  },
} satisfies Record<
  string,
  { label: TranslationKey; matches: (player: PlayerProfile) => boolean }
>;

type FriendFilter = keyof typeof FRIEND_FILTERS;

function DirectoryCardBanner({ player }: { player: PlayerProfile }) {
  const auto = !player.bannerData && isAutoBannerPreset(player.bannerPreset);
  const [skinAccent, setSkinAccent] = useState<string | null>(null);

  useEffect(() => {
    if (!auto || !player.skinHeadData) {
      setSkinAccent(null);
      return;
    }
    let cancelled = false;
    void extractSkinAccentColor(player.skinHeadData).then((hex) => {
      if (!cancelled) setSkinAccent(hex);
    });
    return () => {
      cancelled = true;
    };
  }, [auto, player.skinHeadData]);

  return (
    <div
      aria-hidden="true"
      className="relative h-20 overflow-hidden"
      style={
        player.bannerData
          ? undefined
          : { background: resolveBannerBackground(player.bannerPreset, skinAccent) }
      }
    >
      {player.bannerData && (
        <img src={player.bannerData} alt="" className="size-full object-cover" />
      )}
      <div className="absolute inset-0 bg-linear-to-b from-transparent from-35% to-(--bg-control)" />
    </div>
  );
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

  const [query, setQuery] = useState("");
  const [completedQuery, setCompletedQuery] = useState("");
  const [filter, setFilter] = useState<FriendFilter>("all");
  const searchRef = useRef<HTMLInputElement>(null);
  const searchTerm = query.trim().toLowerCase();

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

  const visiblePlayers = players
    .filter((player) => {
      if (player.relation === "self" || player.id === "me") return false;
      if (adding && !searchTerm) {
        return player.relation === "incoming" || player.relation === "outgoing";
      }
      if (!player.username.toLowerCase().includes(searchTerm)) return false;
      return adding || (player.relation === "friend" && FRIEND_FILTERS[filter].matches(player));
    })
    .sort((a, b) => a.username.localeCompare(b.username, lang, { sensitivity: "base" }));

  const searchLabel = t(adding ? "playersDiscoverInputPlaceholder" : "playersFriendsSearch");
  let emptyLabel = adding ? null : t("playersNoFriendsTitle");
  if (searchTerm || filter !== "all") {
    emptyLabel = t(adding ? "playersNoMatches" : "playersFriendsNoMatches");
  }
  if (adding && authToken && searchTerm && searchTerm !== completedQuery) {
    emptyLabel = t("playersDirectorySearching");
  }

  function renderActions(player: PlayerProfile) {
    if (player.relation === "friend") {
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
          <span className="text-[12px] text-(color:--text-muted)">{t("playersRequestSent")}</span>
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
      const declineLabel = t("playersDeclineRequest");
      return (
        <>
          <button
            type="button"
            onClick={() => {
              acceptFriendRequest(player.id);
              pushToast(`${t("playersFriendAddedToast")} ${player.username}`);
            }}
            aria-label={`${t("playersAcceptRequest")} · ${player.username}`}
            className={BTN_SECONDARY_SM}
          >
            <Check aria-hidden="true" className="size-3.5" />
            {t("playersAcceptRequest")}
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

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={t(adding ? "playersAddFriend" : "playersFriends")}>
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 size-4 text-(color:--text-muted)/70" />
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
          <button type="button" onClick={openFriends} className={`${BTN_SECONDARY} shrink-0`}>
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            {t("playersFriends")}
          </button>
        ) : (
          <>
            <div className="relative w-34 shrink-0">
              <ListFilter aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2 text-(color:--text-muted)" />
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value as FriendFilter)}
                aria-label={t("playersFriendsFilter")}
                className={`${BTN_SECONDARY} w-full appearance-none pl-8! pr-7!`}
              >
                {Object.entries(FRIEND_FILTERS).map(([value, { label }]) => (
                  <option key={value} value={value}>{t(label)}</option>
                ))}
              </select>
              <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-(color:--text-muted)" />
            </div>
            <button type="button" onClick={openDiscover} className={`${BTN_PRIMARY} shrink-0`}>
              <UserPlus aria-hidden="true" className="size-4" />
              {t("playersAddFriend")}
            </button>
          </>
        )}
      </div>

      <ScrollArea
        className="mt-4 min-h-0 flex-1"
        viewportClassName="px-0.5"
        contentClassName="pb-3"
        fadeEdges
      >
        {visiblePlayers.length > 0 ? (
          <ul
            data-smooth-reflow="grid"
            className="grid grid-cols-1 gap-3 @[440px]:grid-cols-2 @[920px]:grid-cols-3 @[1300px]:grid-cols-4"
          >
            {visiblePlayers.map((player) => (
              <li
                key={player.id}
                className="overflow-hidden rounded-2xl border border-(--border-subtle) bg-(--bg-control) transition-colors hover:border-(--border-default)"
              >
                <DirectoryCardBanner player={player} />
                <div className="relative -mt-5 flex flex-wrap items-end justify-between gap-x-2 gap-y-2 px-3.5 pb-3.5">
                  <button
                    type="button"
                    onClick={() => openPlayerProfile(player.id)}
                    aria-label={`${t("playersOpenProfile")} · ${player.username}`}
                    className="group flex min-w-0 max-w-full flex-col items-start gap-1.5 rounded-xl text-left cursor-pointer"
                  >
                    <PlayerAvatar
                      username={player.username}
                      skinHeadData={player.skinHeadData}
                      customAvatarData={player.customAvatarData}
                      size="md"
                      className="ring-3 ring-(color:--bg-control)"
                    />
                    <span className="max-w-full truncate text-[14px] font-semibold text-(color:--text-primary) group-hover:underline">
                      {player.username}
                    </span>
                  </button>
                  <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                    {renderActions(player)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          emptyLabel && (
            <p role="status" className="py-12 text-center text-[13px] text-(color:--text-muted)">
              {emptyLabel}
            </p>
          )
        )}
      </ScrollArea>
    </section>
  );
}
