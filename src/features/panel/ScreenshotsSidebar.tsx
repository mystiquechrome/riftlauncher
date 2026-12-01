import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, RefreshCw, Star } from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import { formatFileSize } from "@/shared/i18n";
import type { Instance } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  SidebarFooter,
  SidebarHeader,
  SidebarIconButton,
  SidebarSectionLabel,
  SidebarShell,
} from "@/shared/ui/SidebarPrimitives";
import { sidebarItemClass } from "@/shared/ui/ui";

interface ScreenshotsSidebarProps {
  instances: Instance[];
}

export function ScreenshotsSidebar({ instances }: ScreenshotsSidebarProps) {
  const { t } = useT();
  const screenshotsFilter = useLauncherStore((s) => s.screenshotsFilter);
  const setScreenshotsFilter = useLauncherStore((s) => s.setScreenshotsFilter);

  const {
    data: screenshots = [],
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["all-screenshots"],
    queryFn: riftApi.listAllScreenshots,
    staleTime: 1000 * 30,
  });

  const instanceMap = useMemo(() => {
    const map = new Map<string, Instance>();
    for (const inst of instances) map.set(inst.id, inst);
    return map;
  }, [instances]);

  const favoritesCount = useMemo(
    () => screenshots.filter((s) => s.isFavorite).length,
    [screenshots]
  );

  const totalBytes = useMemo(
    () => screenshots.reduce((sum, s) => sum + s.sizeBytes, 0),
    [screenshots]
  );

  const instanceGroups = useMemo(() => {
    const counts = new Map<
      string,
      {
        id: string;
        name: string;
        mcVersion: string;
        accent: string;
        loader: Instance["loader"];
        iconData: string | null;
        count: number;
      }
    >();

    for (const shot of screenshots) {
      const existing = counts.get(shot.instanceId);
      if (existing) {
        existing.count += 1;
      } else {
        const live = instanceMap.get(shot.instanceId);
        counts.set(shot.instanceId, {
          id: shot.instanceId,
          name: live?.name ?? shot.instanceName,
          mcVersion: live?.mcVersion ?? shot.mcVersion,
          accent: live?.iconAccent ?? shot.instanceAccent,
          loader: live?.loader ?? shot.instanceLoader,
          iconData: live?.iconData ?? null,
          count: 1,
        });
      }
    }

    return Array.from(counts.values()).sort((a, b) => b.count - a.count);
  }, [screenshots, instanceMap]);

  const activeFilterValid =
    screenshotsFilter === "all" ||
    screenshotsFilter === "favorites" ||
    instanceGroups.some((g) => g.id === screenshotsFilter);
  const effectiveFilter = activeFilterValid ? screenshotsFilter : "all";

  return (
    <SidebarShell>
      {/* Header */}
      <SidebarHeader
        title={t("screenshotsHeading")}
        count={screenshots.length > 0 ? screenshots.length : undefined}
        actions={
          <SidebarIconButton
            onClick={() => void refetch()}
            disabled={isFetching}
            title={t("refresh")}
            aria-label={t("refresh")}
          >
            <RefreshCw
              className={`w-3 h-3 ${isFetching ? "animate-spin" : ""}`}
            />
          </SidebarIconButton>
        }
      />

      {/* Primary filters */}
      <div className="space-y-1 shrink-0">
        <button
          type="button"
          onClick={() => setScreenshotsFilter("all")}
          className={`w-full h-9 px-2.5 flex items-center justify-between gap-2 text-[12.5px] ${sidebarItemClass(effectiveFilter === "all")} ${
            effectiveFilter === "all"
              ? "text-(color:--text-primary) font-medium"
              : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Camera
              className={`w-3.5 h-3.5 shrink-0 ${
                effectiveFilter === "all"
                  ? "text-accent-text"
                  : "text-(color:--text-muted)"
              }`}
            />
            <span className="truncate">{t("screenshotsAll")}</span>
          </span>
          <span className="text-[11px] font-mono tabular-nums text-(color:--text-muted)/70 shrink-0">
            {screenshots.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setScreenshotsFilter("favorites")}
          className={`w-full h-9 px-2.5 flex items-center justify-between gap-2 text-[12.5px] ${sidebarItemClass(effectiveFilter === "favorites")} ${
            effectiveFilter === "favorites"
              ? "text-(color:--text-primary) font-medium"
              : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Star
              className={`w-3.5 h-3.5 shrink-0 ${
                effectiveFilter === "favorites"
                  ? "text-amber-300 fill-amber-300"
                  : favoritesCount > 0
                    ? "text-amber-300/75"
                    : "text-(color:--text-muted)"
              }`}
            />
            <span className="truncate">{t("screenshotsFavorites")}</span>
          </span>
          <span className="text-[11px] font-mono tabular-nums text-(color:--text-muted)/70 shrink-0">
            {favoritesCount}
          </span>
        </button>
      </div>

      {/* Per-instance filter list */}
      {instanceGroups.length > 0 && (
        <>
          <SidebarSectionLabel
            label={t("screenshotsByInstance")}
            className="pt-3.5 shrink-0"
          />

          <ScrollArea
            className="flex-1 min-h-0"
            viewportClassName="pr-0.5"
            contentClassName="gap-1 pb-1"
            trackInset={4}
            fadeEdges
          >
            {instanceGroups.map((group) => {
              const selected = effectiveFilter === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setScreenshotsFilter(group.id)}
                  className={`w-full px-2 py-1.5 flex items-center gap-2 text-left ${sidebarItemClass(selected)} ${
                    selected
                      ? "text-(color:--text-primary)"
                      : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
                  }`}
                >
                  <InstanceAvatar
                    instance={{
                      name: group.name,
                      loader: group.loader,
                      iconAccent: group.accent,
                      iconData: group.iconData,
                    }}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-medium truncate leading-tight">
                      {group.name}
                    </div>
                    <div className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted)/75 truncate mt-0.5">
                      {group.mcVersion}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-(color:--text-muted)/75 shrink-0 pr-0.5">
                    {group.count}
                  </span>
                </button>
              );
            })}
          </ScrollArea>
        </>
      )}

      {instanceGroups.length === 0 && <div className="flex-1" />}

      {/* Quiet storage footer */}
      <SidebarFooter className="mt-1 px-1 flex items-center justify-between text-[11px] text-(color:--text-muted)/70 font-mono tabular-nums">
        <span>{t("screenshotsTotalLabel")}</span>
        <span>{formatFileSize(totalBytes)}</span>
      </SidebarFooter>
    </SidebarShell>
  );
}
