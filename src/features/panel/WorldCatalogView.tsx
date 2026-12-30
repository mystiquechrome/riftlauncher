import { useState } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLauncherStore, useT } from "@/app/store";
import { CatalogKindSwitcher } from "@/features/panel/CatalogKindSwitcher";
import { riftApi } from "@/shared/api/rift";
import type { TranslationKey } from "@/shared/i18n";
import type { Instance } from "@/shared/types";
import { Check, Download, ExternalLink, Loader2, Search } from "@/shared/ui/icons";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { SolarWorldsIcon } from "@/shared/ui/SolarMenuIcons";
import { BTN_PRIMARY, BTN_PRIMARY_SM, BTN_SECONDARY, BTN_SECONDARY_SM, SEARCH_INPUT_BASE } from "@/shared/ui/ui";
import worldCatalog from "../../../crates/rift-core/src/content/world_catalog.json";

const CATEGORY_LABELS = new Map<string, TranslationKey>([
  ["parkour", "catalogWorldsParkour"],
  ["exploration", "catalogWorldsExploration"],
  ["minigame", "catalogWorldsMinigame"],
]);

export function WorldCatalogView({ instance }: { instance: Instance }) {
  const { t } = useT();
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filterVersion, setFilterVersion] = useState(() =>
    worldCatalog.some((map) => map.versions.includes(instance.mcVersion))
  );
  const queryKey = ["instance-worlds", instance.id];
  const mutationKey = ["install-world-map", instance.id];
  const { data: worlds = [], isPending: loadingWorlds } = useQuery({
    queryKey,
    queryFn: () => riftApi.listInstanceWorlds(instance.id),
  });
  const installed = new Set(worlds.map((world) => world.catalogId));
  const [installing] = useMutationState({
    filters: { mutationKey, exact: true, status: "pending" },
    select: (mutation) => mutation.state.variables as string,
  });
  const download = useMutation({
    mutationKey,
    mutationFn: (mapId: string) => riftApi.downloadInstanceWorld(instance.id, mapId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey, exact: true });
      pushToast(t("worldsDownloadSuccess"));
    },
    onError: (error) => pushToast(error, "error"),
  });

  const text = search.trim().toLowerCase();
  const maps = worldCatalog.filter((map) => {
    const category = CATEGORY_LABELS.get(map.category);
    return (!filterVersion || map.versions.includes(instance.mcVersion)) &&
      [map.title, map.source, category && t(category)].some((value) => value?.toLowerCase().includes(text));
  });
  const tabs = <CatalogKindSwitcher vanilla={instance.loader === "vanilla"} />;

  return (
    <div className="flex h-full flex-col gap-3">
      <PanelHeader
        title={t("catalogTitleWorlds")}
        subtitle={instance.name}
        onBack={() => setPanelMode("overview")}
        backTitle={t("back")}
        center={tabs}
        bottom={<div className="flex justify-center">{tabs}</div>}
        bottomClassName="@xl:hidden"
      />

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <div className="relative min-w-36 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-(color:--text-muted)/70" />
          <input
            type="search"
            className={`${SEARCH_INPUT_BASE} w-full pl-8`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("catalogSearchWorlds")}
            aria-label={t("catalogSearchWorlds")}
          />
        </div>
        <button
          type="button"
          title={t("catalogWorldsVersion")}
          aria-label={`${t("catalogWorldsVersion")} (${instance.mcVersion})`}
          aria-pressed={filterVersion}
          className={filterVersion ? BTN_PRIMARY : BTN_SECONDARY}
          onClick={() => setFilterVersion((value) => !value)}
        >
          {filterVersion && <Check className="size-3.5" />}
          {instance.mcVersion}
        </button>
      </div>

      <ScrollArea className="min-h-0 flex-1 -mr-3" viewportClassName="pr-3 pb-2" trackInsetTop={6} trackInsetBottom={10} fadeEdges>
        {maps.length === 0 ? (
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-[12px] text-(color:--text-muted)">
            <p>{t("catalogWorldsNoResults")}</p>
            {filterVersion && (
              <button type="button" className={BTN_SECONDARY_SM} onClick={() => setFilterVersion(false)}>
                {t("catalogWorldsShowAll")}
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {maps.map((map) => {
              const isInstalled = installed.has(map.id);
              const isDownloading = installing === map.id;
              const actionLabel = t(isInstalled ? "catalogInstalled" : isDownloading ? "worldsDownloading" : "catalogInstall");
              const category = CATEGORY_LABELS.get(map.category);
              const versionLabel = map.versions.length > 1
                ? `${map.versions[0]}–${map.versions.at(-1)}`
                : map.versions[0];
              return (
                <article key={map.id} className="flex items-center gap-3 rounded-2xl border border-(--border-subtle) bg-ink/[0.025] p-2">
                  <div className="relative flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[7px] bg-ink/[0.06] text-(color:--text-muted)">
                    <SolarWorldsIcon active size={20} />
                    {map.cover && (
                      <img
                        src={map.cover}
                        alt=""
                        loading="lazy"
                        onError={(event) => { event.currentTarget.hidden = true; }}
                        className="absolute inset-0 size-full object-cover"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[13px] font-medium text-(color:--text-primary)" title={map.title}>{map.title}</h2>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-(color:--text-muted)">
                      <button
                        type="button"
                        className="inline-flex cursor-pointer items-center gap-1 hover:text-(color:--text-primary)"
                        onClick={() => void riftApi.openUrl(map.website).catch((error) => pushToast(error, "error"))}
                      >
                        {map.source}
                        <ExternalLink className="size-3" />
                      </button>
                      {category && <span>{t(category)}</span>}
                      <span className="font-mono">{versionLabel}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={isInstalled ? `${BTN_SECONDARY_SM} disabled:opacity-100!` : BTN_PRIMARY_SM}
                    aria-label={`${actionLabel} · ${map.title}`}
                    disabled={loadingWorlds || Boolean(installing) || isInstalled}
                    onClick={() => {
                      if (queryClient.isMutating({ mutationKey, exact: true }) === 0) download.mutate(map.id);
                    }}
                  >
                    {isInstalled ? <Check className="size-3.5 text-tone-success" />
                      : isDownloading ? <Loader2 className="size-3.5 animate-spin" />
                      : <Download className="size-3.5" />}
                    {actionLabel}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
