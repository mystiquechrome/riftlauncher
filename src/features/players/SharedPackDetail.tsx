import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  EyeOff,
  Globe,
  Heart,
  Link2Off,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  Users,
  X,
} from "@/shared/ui/icons";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_ICON_SM,
  BTN_PRIMARY,
  BTN_PRIMARY_SM,
  BTN_SECONDARY,
  BTN_SECONDARY_SM,
  INPUT_SM,
  SEARCH_INPUT_SM,
  SEGMENT_TRACK,
  checkboxClass,
  segmentTabClass,
} from "@/shared/ui/ui";
import { riftApi } from "@/shared/api/rift";
import type { Account, Instance } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { PlayerAvatar } from "@/features/players/PlayerAvatar";
import { ShareToFriendModal } from "@/features/players/ShareToFriendPopover";
import { useSocialStore } from "@/features/players/socialStore";
import { formatShortRelativeTime } from "@/features/players/time";
import type { PackVisibility } from "@/features/players/types";

interface SharedPackDetailProps {
  packId: string;
  activeAccount: Account | null;
  localInstances: Instance[];
}

export function SharedPackDetail({
  packId,
  activeAccount,
  localInstances,
}: SharedPackDetailProps) {
  const { t, lang } = useT();
  const queryClient = useQueryClient();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const selectInstance = useLauncherStore((s) => s.selectInstance);
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);

  const { data: globalMcPreset } = useQuery({
    queryKey: ["global-mc-options"],
    queryFn: riftApi.getGlobalMcOptions,
  });
  const globalMcCount = Object.keys(globalMcPreset?.options ?? {}).length;

  const packs = useSocialStore((s) => s.packs);
  const players = useSocialStore((s) => s.players);
  const myProfile = useSocialStore((s) => s.myProfile);

  const closePackDetail = useSocialStore((s) => s.closePackDetail);
  const openPlayerProfile = useSocialStore((s) => s.openPlayerProfile);
  const togglePackLike = useSocialStore((s) => s.togglePackLike);
  const markPackInstalled = useSocialStore((s) => s.markPackInstalled);
  const syncInstalledPack = useSocialStore((s) => s.syncInstalledPack);
  const detachSyncedPack = useSocialStore((s) => s.detachSyncedPack);
  const updatePackVisibility = useSocialStore((s) => s.updatePackVisibility);
  const publishPackRevision = useSocialStore((s) => s.publishPackRevision);
  const unpublishPack = useSocialStore((s) => s.unpublishPack);

  const pack = packs.find((p) => p.id === packId) ?? null;

  const [modSearch, setModSearch] = useState("");
  const [applyPreset, setApplyPreset] = useState(true);
  const [isInstalling, setIsInstalling] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [updateNote, setUpdateNote] = useState("");
  const [alsoPostWall, setAlsoPostWall] = useState(true);

  const visibleMods = useMemo(() => {
    if (!pack) return [];
    const q = modSearch.trim().toLowerCase();
    if (!q) return pack.mods;
    return pack.mods.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.category?.toLowerCase().includes(q) ?? false)
    );
  }, [pack, modSearch]);

  const friends = useMemo(
    () => players.filter((p) => p.relation === "friend"),
    [players]
  );

  if (!pack) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-center">
        <p className="text-[13px] text-(color:--text-muted)">
          {t("playersNoPacksOther")}
        </p>
        <button
          type="button"
          onClick={closePackDetail}
          className="h-8 px-3 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] text-[12px] leading-none text-(color:--text-primary) inline-flex items-center justify-center cursor-pointer"
        >
          {t("back")}
        </button>
      </div>
    );
  }

  const isOwn = pack.ownerId === "me";
  const owner = isOwn ? null : players.find((p) => p.id === pack.ownerId) ?? null;
  const ownerName = isOwn
    ? activeAccount?.username ?? "player"
    : owner?.username ?? pack.ownerId;

  const isInstalled = Boolean(pack.syncedLocalInstanceId);
  const isSynced = Boolean(pack.syncedLocalInstanceId && pack.syncEnabled);
  const needsUpdate =
    isSynced &&
    Boolean(pack.syncedRevision && pack.syncedRevision !== pack.revision);

  const realLocalInstance = pack.syncedLocalInstanceId
    ? localInstances.find((i) => i.id === pack.syncedLocalInstanceId) ?? null
    : pack.localInstanceId
      ? localInstances.find((i) => i.id === pack.localInstanceId) ?? null
      : null;

  const handleInstall = async (withSync: boolean) => {
    if (isInstalling) return;
    setIsInstalling(true);
    try {
      const resolvedMcMode = applyPreset
        ? globalMcPreset?.defaultMode === "sync"
          ? "sync"
          : "once"
        : "off";
      const created = await riftApi.createInstance({
        name: pack.name,
        mcVersion: pack.mcVersion,
        loader: pack.loader,
        loaderVersion: pack.loaderVersion ?? null,
        iconAccent: pack.iconAccent,
        iconData: pack.iconData,
        description: pack.description,
        mcOptionsMode: resolvedMcMode,
      });
      await queryClient.invalidateQueries({ queryKey: ["instances"] });
      markPackInstalled(pack.id, created.id, withSync);
      pushToast(`${t("playersPackInstalledToast")} ${pack.name}`);
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setIsInstalling(false);
    }
  };

  const handleSync = () => {
    if (isSyncing) return;
    setIsSyncing(true);
    window.setTimeout(() => {
      syncInstalledPack(pack.id);
      setIsSyncing(false);
      pushToast(`${t("playersPackSyncedToast")} v${pack.revision}`);
    }, 650);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(`rift://pack/${ownerName}/${pack.id}`);
      pushToast(t("playersPackLinkCopied"));
    } catch {
      pushToast(t("failedToCopy"), "error");
    }
  };

  const visibilityOptions: Array<{
    value: PackVisibility;
    label: string;
    icon: typeof Globe;
  }> = [
    { value: "private", label: t("playersPackVisibilityPrivate"), icon: EyeOff },
    { value: "selected", label: t("playersPackVisibilitySelected"), icon: UserCheck },
    { value: "friends", label: t("playersPackVisibilityFriends"), icon: Users },
    { value: "public", label: t("playersPackVisibilityPublic"), icon: Globe },
  ];

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Top bar */}
      <PanelHeader
        onBack={closePackDetail}
        backTitle={t("back")}
        leading={
          <InstanceAvatar
            instance={{
              name: pack.name,
              loader: pack.loader,
              iconAccent: pack.iconAccent,
              iconData: pack.iconData,
            }}
            size="md"
          />
        }
        title={pack.name}
        titleBadge={
          <span className="px-2 py-0.5 rounded-md bg-ink/[0.06] border border-(--border-subtle) text-[11px] font-mono text-(color:--text-secondary) shrink-0">
            v{pack.revision}
          </span>
        }
        subtitle={
          <span className="inline-flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => openPlayerProfile(pack.ownerId)}
              className="inline-flex items-center gap-1.5 text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              <PlayerAvatar
                username={ownerName}
                account={isOwn ? activeAccount : null}
                skinHeadData={owner?.skinHeadData}
                customAvatarData={
                  isOwn ? myProfile.customAvatarData : owner?.customAvatarData
                }
                size="2xs"
              />
              <span className="font-medium">{ownerName}</span>
            </button>
            <span className="text-(color:--text-muted)/40">·</span>
            <span className="font-mono tabular-nums">
              {pack.mcVersion} · {pack.loader}
            </span>
            <span className="text-(color:--text-muted)/40">·</span>
            <span className="tabular-nums">
              {pack.modCount} {t("mods")}
            </span>
            <span className="text-(color:--text-muted)/40">·</span>
            <span>{formatShortRelativeTime(pack.updatedAt, lang)}</span>
          </span>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => togglePackLike(pack.id)}
              className={`h-8 px-2.5 rounded-xl border text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                pack.likedByMe
                  ? "dark:bg-[#f2a7b8]/15 dark:border-[#f2a7b8]/30 dark:text-[#f2a7b8] light:bg-[#c95c78]/12 light:border-[#c95c78]/30 light:text-[#a83e59]"
                  : "bg-(--bg-control) hover:bg-(--bg-selected) border-(--border-subtle) hover:border-(--border-default) text-(color:--text-secondary) hover:text-(color:--text-primary)"
              }`}
            >
              <Heart
                className={`w-3.5 h-3.5 ${pack.likedByMe ? "fill-current" : ""}`}
              />
              <span className="tabular-nums">{pack.likes}</span>
            </button>

            <button
              type="button"
              onClick={() => setShareOpen(true)}
              title={t("playersPackShareInChat")}
              className={BTN_SECONDARY_SM}
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden @[540px]:inline">
                {t("playersPackShareInChat")}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyLink()}
              title={t("playersPackCopyLink")}
              className={BTN_ICON_SM}
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </>
        }
      />

      <ScrollArea
        className="flex-1 min-h-0 mt-3"
        viewportClassName="pr-1"
        contentClassName="gap-4 pb-3 mx-auto w-full max-w-[1080px]"
        fadeEdges
      >
        {pack.description && (
          <p className="text-[12.5px] text-(color:--text-secondary) leading-relaxed max-w-[680px]">
            {pack.description}
          </p>
        )}

        {/* Sync / Install / Author management panel */}
        {isOwn ? (
          <div className="rounded-2xl bg-ink/[0.025] border border-(--border-subtle) p-3.5 space-y-3">
            <div
              data-smooth-reflow="flex"
              className="flex flex-col items-center gap-2.5 @[780px]:flex-row @[780px]:items-center @[780px]:justify-between"
            >
              <div className={`${SEGMENT_TRACK} flex-wrap justify-center`}>
                {visibilityOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = pack.visibility === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        updatePackVisibility(
                          pack.id,
                          opt.value,
                          opt.value === "selected"
                            ? (pack.allowedFriendIds?.length
                                ? pack.allowedFriendIds
                                : friends.slice(0, 1).map((f) => f.id))
                            : undefined
                        )
                      }
                      className={segmentTabClass(active, "sm")}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-center @[780px]:justify-end gap-2">
                {realLocalInstance && (
                  <button
                    type="button"
                    onClick={() => selectInstance(realLocalInstance.id)}
                    className="h-8 px-2.5 rounded-xl bg-ink/[0.05] hover:bg-ink/[0.1] border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                  >
                    {t("playersPackOpenLocal")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    unpublishPack(pack.id);
                    closePackDetail();
                  }}
                  className="h-8 px-2.5 rounded-xl bg-red-500/12 hover:bg-red-500/20 border border-red-500/25 text-[11.5px] text-tone-danger transition-colors cursor-pointer"
                >
                  {t("playersPackHideFromProfile")}
                </button>
              </div>
            </div>

            {pack.visibility === "selected" && (
              <div className="rounded-xl bg-(--bg-recessed) border border-(--border-subtle) p-2.5 space-y-2">
                <div className="text-[11px] text-(color:--text-muted)">
                  {t("playersPackSelectFriendsHint")}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {friends.map((f) => {
                    const checked = Boolean(pack.allowedFriendIds?.includes(f.id));
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          const current = pack.allowedFriendIds ?? [];
                          const next = checked
                            ? current.filter((id) => id !== f.id)
                            : [...current, f.id];
                          updatePackVisibility(pack.id, "selected", next);
                        }}
                        className={`h-7 px-2 rounded-lg border text-[11.5px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                          checked
                            ? "bg-accent/[0.15] border-accent/40 text-(color:--text-primary)"
                            : "bg-ink/[0.03] border-(--border-subtle) text-(color:--text-secondary) hover:bg-ink/[0.07]"
                        }`}
                      >
                        <PlayerAvatar
                          username={f.username}
                          skinHeadData={f.skinHeadData}
                          customAvatarData={f.customAvatarData}
                          size="2xs"
                        />
                        <span>{f.username}</span>
                        {checked && <Check className="w-3 h-3 text-accent-text" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Publish new revision for friends to sync */}
            <div className="pt-2.5 border-t border-(--border-subtle) space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={updateNote}
                  onChange={(e) => setUpdateNote(e.target.value)}
                  placeholder={t("playersPackUpdateNotePlaceholder")}
                  className={`flex-1 min-w-[160px] ${INPUT_SM}`}
                />
                <button
                  type="button"
                  onClick={() => {
                    publishPackRevision(pack.id, updateNote, alsoPostWall);
                    setUpdateNote("");
                    pushToast(`${t("playersPackPublishedToast")} ${pack.name}`);
                  }}
                  className={`${BTN_PRIMARY_SM} shrink-0`}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t("playersPackPublishUpdate")}</span>
                </button>
              </div>
              <label className="inline-flex items-center gap-2 text-[11.5px] text-(color:--text-muted) cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={alsoPostWall}
                  onChange={(e) => setAlsoPostWall(e.target.checked)}
                  className="sr-only"
                />
                <span className={checkboxClass(alsoPostWall)}>
                  {alsoPostWall && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                </span>
                <span>{t("playersPackAlsoPostWall")}</span>
              </label>
            </div>
          </div>
        ) : needsUpdate ? (
          <div className="rounded-2xl bg-tone-info/[0.07] border border-tone-info/25 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-(color:--text-primary)">
                  <Sparkles className="w-4 h-4 text-tone-info shrink-0" />
                  <span>
                    {t("playersPackUpdateAvailable")} v{pack.syncedRevision} → v
                    {pack.revision}
                  </span>
                </div>
                <p className="text-[12px] text-(color:--text-secondary) mt-1">
                  {pack.changelog}
                </p>
              </div>

              <button
                type="button"
                disabled={isSyncing}
                onClick={handleSync}
                className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-60 text-on-accent btn-bevel text-[12.5px] leading-none font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0"
              >
                {isSyncing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{t("playersPackSyncing")}</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {t("playersPackSyncNow")} v{pack.revision}
                    </span>
                  </>
                )}
              </button>
            </div>

            {pack.pendingDiff && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {pack.pendingDiff.added.map((item) => (
                  <span
                    key={`a-${item}`}
                    className="px-2 py-0.5 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-[11px] text-tone-success"
                  >
                    + {item}
                  </span>
                ))}
                {pack.pendingDiff.updated.map((item) => (
                  <span
                    key={`u-${item}`}
                    className="px-2 py-0.5 rounded-lg bg-sky-500/12 border border-sky-500/25 text-[11px] text-tone-info"
                  >
                    ~ {item}
                  </span>
                ))}
                {pack.pendingDiff.removed.map((item) => (
                  <span
                    key={`r-${item}`}
                    className="px-2 py-0.5 rounded-lg bg-red-500/12 border border-red-500/25 text-[11px] text-tone-danger"
                  >
                    − {item}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : isInstalled ? (
          <div className="rounded-2xl bg-ink/[0.03] border border-(--border-subtle) p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-tone-success/15 text-tone-success flex items-center justify-center">
                <Check className="w-4 h-4" />
              </div>
              <div className="text-[12.5px] font-medium text-(color:--text-primary)">
                {isSynced
                  ? `${t("playersPackSynced")} · v${pack.revision}`
                  : t("playersPackCopyInstalled")}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {realLocalInstance && (
                <button
                  type="button"
                  onClick={() => selectInstance(realLocalInstance.id)}
                  className="h-8.5 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[12px] font-medium transition-colors cursor-pointer"
                >
                  {t("playersPackOpenLocal")}
                </button>
              )}
              {isSynced && (
                <button
                  type="button"
                  onClick={() => {
                    detachSyncedPack(pack.id);
                    pushToast(t("playersPackDetachedToast"));
                  }}
                  className="h-8.5 px-3 rounded-xl bg-ink/[0.05] hover:bg-ink/[0.1] border border-(--border-subtle) text-[12px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Link2Off className="w-3.5 h-3.5" />
                  <span>{t("playersPackDetach")}</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-ink/[0.03] border border-(--border-subtle) p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isInstalling}
                onClick={() => void handleInstall(true)}
                className={BTN_PRIMARY}
              >
                {isInstalling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{t("playersPackInstallSync")}</span>
              </button>

              <button
                type="button"
                disabled={isInstalling}
                onClick={() => void handleInstall(false)}
                className={BTN_SECONDARY}
              >
                <Download className="w-3.5 h-3.5 text-(color:--text-muted)" />
                <span>{t("playersPackInstallCopy")}</span>
              </button>
            </div>

            <div className="pt-1.5 border-t border-(--border-subtle)">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 text-[11.5px] text-(color:--text-secondary) cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyPreset}
                    onChange={(e) => setApplyPreset(e.target.checked)}
                    className="sr-only"
                  />
                  <span className={checkboxClass(applyPreset)}>
                    {applyPreset && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <SlidersHorizontal className="w-3.5 h-3.5 text-accent-text/80 shrink-0" />
                  <span>{t("playersPackApplyGameOpts")}</span>
                  {globalMcCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent-text text-[10px] font-mono tabular-nums leading-none">
                      {globalMcCount}
                    </span>
                  )}
                </label>

                <button
                  type="button"
                  onClick={openGameSettings}
                  className="h-6 pl-2.5 pr-2 rounded-md bg-ink/[0.05] hover:bg-ink/[0.11] border border-(--border-subtle) text-[11px] leading-none text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <span>{t("mcSettingsConfigure")}</span>
                  <ArrowUpRight className="w-3 h-3 opacity-65 shrink-0" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Latest changelog */}
        {pack.changelog && !needsUpdate && (
          <div className="rounded-xl bg-(--bg-recessed) border border-(--border-subtle) px-3.5 py-2.5">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-(color:--text-muted)">
              {t("playersPackChangelog")} · v{pack.revision}
            </div>
            <p className="text-[12px] text-(color:--text-secondary) mt-1 leading-relaxed">
              {pack.changelog}
            </p>
          </div>
        )}

        {/* Mods list */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                {t("playersPackModsHeading")}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-(color:--text-muted)/70">
                {pack.modCount}
              </span>
            </div>

            <div className="relative w-36 @[480px]:w-48">
              <Search className="w-3.5 h-3.5 text-(color:--text-muted)/75 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={modSearch}
                onChange={(e) => setModSearch(e.target.value)}
                placeholder={t("modsSearchPlaceholder")}
                className={`w-full ${SEARCH_INPUT_SM} pl-8 pr-6`}
              />
              {modSearch && (
                <button
                  type="button"
                  onClick={() => setModSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted)/75 hover:text-(color:--text-primary) cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div
            data-smooth-reflow="grid"
            className="grid grid-cols-1 @[480px]:grid-cols-2 @[880px]:grid-cols-3 gap-1.5"
          >
            {visibleMods.map((mod) => (
              <div
                key={`${mod.name}-${mod.version}`}
                className="rounded-xl px-3 py-2 bg-ink/[0.025] border border-(--border-subtle) flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-ink/[0.045] flex items-center justify-center shrink-0">
                    <Package className="w-3.5 h-3.5 text-(color:--text-muted)" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                      {mod.name}
                    </div>
                    <div className="text-[11px] font-mono text-(color:--text-muted) truncate">
                      {mod.version}
                      {mod.category ? ` · ${mod.category}` : ""}
                    </div>
                  </div>
                </div>

                {mod.status === "added" && (
                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-tone-success text-[10px] font-medium shrink-0">
                    +{t("playersPackDiffAdded")}
                  </span>
                )}
                {mod.status === "updated" && (
                  <span className="px-1.5 py-0.5 rounded-md bg-sky-500/12 text-tone-info text-[10px] font-medium shrink-0">
                    ~{t("playersPackDiffUpdated")}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </ScrollArea>

      {shareOpen && (
        <ShareToFriendModal
          packId={pack.id}
          title={`${pack.name} · ${pack.mcVersion} ${pack.loader}`}
          onClose={() => setShareOpen(false)}
        />
      )}
    </div>
  );
}
