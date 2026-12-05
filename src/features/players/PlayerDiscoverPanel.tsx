import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Gamepad2,
  Layers,
  Search,
  UserCheck,
  UserPlus,
  X,
} from "@/shared/ui/icons";
import type { Account } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { BTN_SECONDARY_SM, INPUT_BASE } from "@/shared/ui/ui";
import { resolveBannerColor } from "@/features/players/demoArt";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { useSocialStore } from "@/features/players/socialStore";
import type { PlayerProfile } from "@/features/players/types";

interface PlayerDiscoverPanelProps {
  activeAccount: Account | null;
}

export function PlayerDiscoverPanel({ activeAccount }: PlayerDiscoverPanelProps) {
  const { t } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const players = useSocialStore((s) => s.players);
  const packs = useSocialStore((s) => s.packs);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const sendFriendRequest = useSocialStore((s) => s.sendFriendRequest);
  const cancelFriendRequest = useSocialStore((s) => s.cancelFriendRequest);
  const acceptFriendRequest = useSocialStore((s) => s.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((s) => s.declineFriendRequest);
  const searchPlayersRemote = useSocialStore((s) => s.searchPlayersRemote);

  const [query, setQuery] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void searchPlayersRemote(query);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query, searchPlayersRemote]);

  const incoming = useMemo(
    () => players.filter((p) => p.relation === "incoming"),
    [players]
  );
  const outgoing = useMemo(
    () => players.filter((p) => p.relation === "outgoing"),
    [players]
  );

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show crafted discoverable non-friend profiles upfront for easy testing
      return players.filter((p) => p.relation === "none" || p.relation === "outgoing");
    }
    return players.filter(
      (p) =>
        p.username.toLowerCase().includes(q) ||
        p.bio.toLowerCase().includes(q) ||
        (p.playingLabel?.toLowerCase().includes(q) ?? false)
    );
  }, [players, query]);

  const myUsername = activeAccount?.username ?? "player";

  const packCountFor = (player: PlayerProfile) =>
    packs.filter(
      (pk) =>
        pk.ownerId === player.id &&
        (pk.visibility === "public" ||
          (pk.visibility === "friends" && player.relation === "friend") ||
          (pk.visibility === "selected" &&
            player.relation === "friend" &&
            Boolean(pk.allowedFriendIds?.includes("me"))))
    ).length;

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Header */}
      <PanelHeader
        title={t("playersDiscoverTitle")}
        actions={
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(myUsername);
              pushToast(t("copied"));
            }}
            className={BTN_SECONDARY_SM}
          >
            <span className="hidden @[460px]:inline text-(color:--text-muted)">
              {t("playersDiscoverMyTag")}:
            </span>
            <span className="font-mono text-(color:--text-primary) max-w-[140px] truncate">
              {myUsername}
            </span>
            <Copy className="w-3.5 h-3.5 text-(color:--text-muted)" />
          </button>
        }
      />

      {/* Search bar */}
      <div className="mt-3.5 shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-(color:--text-muted)/70 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("playersDiscoverInputPlaceholder")}
            className={`w-full ${INPUT_BASE} h-10 pl-10 pr-9`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="w-6 h-6 rounded-md flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <ScrollArea
        className="flex-1 min-h-0 mt-4"
        viewportClassName="pr-1"
        contentClassName="gap-5 pb-3"
        fadeEdges
      >
        {/* Incoming requests */}
        {!query.trim() && incoming.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center gap-1.5 px-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-accent-text/80">
                {t("playersDiscoverIncoming")}
              </span>
              <span className="text-[11px] font-mono text-accent-text/65">
                {incoming.length}
              </span>
            </div>
            <div className="space-y-2">
              {incoming.map((player) => (
                <div
                  key={player.id}
                  className="rounded-2xl bg-accent/[0.05] border border-accent/20 p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => openPlayerProfile(player.id)}
                    className="flex items-center gap-3 min-w-[200px] flex-1 text-left cursor-pointer"
                  >
                    <PlayerAvatar
                      username={player.username}
                      skinHeadData={player.skinHeadData}
                      customAvatarData={player.customAvatarData}
                      size="md"
                      presence={player.presence}
                      showPresenceDot
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-semibold text-(color:--text-primary) hover:underline truncate">
                        {player.username}
                      </div>
                      <p className="text-[12px] text-(color:--text-muted) truncate">
                        {player.bio}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openPlayerProfile(player.id)}
                      className="h-8 px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[12px] text-(color:--text-secondary) cursor-pointer"
                    >
                      {t("playersDiscoverOpenProfile")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        acceptFriendRequest(player.id);
                        pushToast(
                          `${t("playersFriendAddedToast")} ${player.username}`
                        );
                      }}
                      className="h-8 px-3 rounded-xl bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{t("playersAcceptRequest")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => declineFriendRequest(player.id)}
                      className="w-8 h-8 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-white/60 hover:text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Featured / Search Results Directory */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-white/45">
              {query.trim()
                ? `${t("playersHeading")} · ${searchResults.length}`
                : t("playersDiscoverDirectory")}
            </span>
          </div>

          {searchResults.length === 0 ? (
            <div className="rounded-2xl bg-white/[0.02] border border-white/[0.055] py-10 text-center text-[12.5px] text-(color:--text-muted)">
              {t("playersNoMatches")}
            </div>
          ) : (
            <div className="grid grid-cols-1 @[540px]:grid-cols-2 @[920px]:grid-cols-3 @[1300px]:grid-cols-4 gap-3">
              {searchResults.map((player) => {
                const count = packCountFor(player);
                const bannerColor = resolveBannerColor(player.bannerPreset);

                return (
                  <div
                    key={player.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openPlayerProfile(player.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openPlayerProfile(player.id);
                      }
                    }}
                    className="group rounded-2xl bg-white/[0.025] hover:bg-white/[0.045] border border-white/[0.065] hover:border-white/[0.13] overflow-hidden flex flex-col text-left transition-colors cursor-pointer"
                  >
                    {/* Mini banner */}
                    <div
                      className="relative h-20 w-full overflow-hidden bg-(--bg-recessed)"
                      style={
                        player.bannerData
                          ? undefined
                          : { backgroundColor: bannerColor }
                      }
                    >
                      {player.bannerData && (
                        <img
                          src={player.bannerData}
                          alt=""
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      )}
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-(--bg-panel)/95" />
                    </div>

                    {/* Content */}
                    <div className="px-3.5 pb-3.5 -mt-6 relative flex-1 flex flex-col gap-2.5">
                      <div className="flex items-end justify-between gap-2">
                        <PlayerAvatar
                          username={player.username}
                          skinHeadData={player.skinHeadData}
                          customAvatarData={player.customAvatarData}
                          size="md"
                          presence={player.presence}
                          showPresenceDot
                          ringClass="ring-(color:--bg-panel)"
                          className="ring-[3px] ring-(color:--bg-panel)"
                        />

                        {player.relation === "friend" ? (
                          <span className="h-7 px-2.5 rounded-lg bg-white/[0.06] border border-white/[0.08] text-[11px] text-accent-text inline-flex items-center gap-1">
                            <UserCheck className="w-3 h-3" />
                            <span>{t("playersInFriends")}</span>
                          </span>
                        ) : player.relation === "outgoing" ? (
                          <div className="flex items-center gap-1">
                            <span className="h-7 px-2.5 rounded-lg bg-white/[0.05] border border-white/[0.08] text-[11px] text-(color:--text-muted) inline-flex items-center">
                              {t("playersRequestSent")}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                cancelFriendRequest(player.id);
                              }}
                              title={t("playersCancelRequest")}
                              aria-label={t("playersCancelRequest")}
                              className="w-7 h-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/60 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : player.relation === "incoming" ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              acceptFriendRequest(player.id);
                              pushToast(
                                `${t("playersFriendAddedToast")} ${player.username}`
                              );
                            }}
                            className="h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>{t("playersAcceptRequest")}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              sendFriendRequest(player.id);
                              pushToast(
                                `${t("playersRequestSentToast")} ${player.username}`
                              );
                            }}
                            className="h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>{t("playersAddFriend")}</span>
                          </button>
                        )}
                      </div>

                      <div>
                        <div className="text-[14px] font-semibold text-(color:--text-primary)">
                          {player.username}
                        </div>
                        <p className="text-[12px] text-(color:--text-secondary) line-clamp-2 mt-1 leading-relaxed">
                          {player.bio}
                        </p>
                      </div>

                      <div className="mt-auto pt-2 border-t border-white/[0.055] flex items-center justify-between gap-2 text-[11px] text-(color:--text-muted)">
                        <span className="inline-flex items-center gap-1 truncate">
                          {player.playingLabel ? (
                            <>
                              <Gamepad2 className="w-3 h-3 text-accent-text shrink-0" />
                              <span className="truncate text-accent-text/90">
                                {player.playingLabel.split("·")[0].trim()}
                              </span>
                            </>
                          ) : (
                            <span>
                              {player.presence === "online"
                                ? t("playersStatusOnline")
                                : player.presence === "dnd"
                                  ? t("playersStatusDnd")
                                  : t("playersStatusOffline")}
                            </span>
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1 shrink-0 tabular-nums">
                          <Layers className="w-3 h-3 text-white/35" />
                          <span>
                            {count} {t("playersStatPacks")}
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Outgoing summary if any */}
        {!query.trim() && outgoing.length > 0 && (
          <section className="space-y-1.5">
            <span className="px-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/40">
              {t("playersDiscoverOutgoing")} · {outgoing.length}
            </span>
          </section>
        )}
      </ScrollArea>
    </div>
  );
}
