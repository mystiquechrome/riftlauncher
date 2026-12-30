import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { Play, Plus, Star } from "@/shared/ui/icons";
import { SidebarSearchInput, SidebarShell } from "@/shared/ui/SidebarPrimitives";
import {
  BTN_DANGER_SM,
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
} from "@/shared/ui/ui";
import { riftApi } from "@/shared/api/rift";
import type { Account, Instance } from "@/shared/types";
import {
  useLauncherStore,
  useT,
  type ActiveModpackImport,
  type RightPanelMode,
} from "@/app/store";
import { launchInstanceSession, stopInstanceSession } from "@/app/launch";
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { useConfirmShortcuts } from "@/shared/useConfirmShortcuts";
import { getFixedPoint } from "@/shared/zoom";
import { useCompanionOverview } from "@/features/panel/useCompanionStatus";
import {
  beginInstancePointerDrag,
  useInstanceDragStore,
  wasInstanceRecentlyDragged,
} from "@/app/instanceDrag";

interface VersionSidebarProps {
  instances: Instance[];
  isLoading: boolean;
  effectiveMode: RightPanelMode;
  activeAccount: Account | null;
}

export function sortInstancesFavoritesFirst(instances: Instance[]): Instance[] {
  return [...instances].sort((a, b) => {
    const aHasOrder = a.sortOrder !== null && a.sortOrder !== undefined;
    const bHasOrder = b.sortOrder !== null && b.sortOrder !== undefined;
    if (aHasOrder && bHasOrder) {
      return a.sortOrder! - b.sortOrder!;
    }
    if (aHasOrder !== bHasOrder) {
      return aHasOrder ? -1 : 1;
    }
    return Number(b.isFavorite) - Number(a.isFavorite);
  });
}

const ROW_HEIGHT = 54;
const ROW_GAP = 6;
const ROW_STRIDE = ROW_HEIGHT + ROW_GAP;
const ROW_SIZE = "w-full h-[54px] shrink-0";

function instanceRowClass(selected: boolean): string {
  return `rounded-xl transition-colors duration-150 cursor-pointer ${
    selected ? "bg-(--bg-selected)" : "hover:bg-ink/[0.05]"
  }`;
}

interface ContextMenuState {
  instance: Instance;
  x: number;
  y: number;
}

export function VersionSidebar({
  instances,
  isLoading,
  effectiveMode,
  activeAccount,
}: VersionSidebarProps) {
  const { t } = useT();
  const selectedId = useLauncherStore((s) => s.selectedInstanceId);
  const selectedImportId = useLauncherStore((s) => s.selectedImportId);
  const modpackImports = useLauncherStore((s) => s.modpackImports);
  const panelMode = useLauncherStore((s) => s.panelMode);
  const sessions = useLauncherStore((s) => s.sessions);
  const lastRuns = useLauncherStore((s) => s.lastRuns);
  const selectInstance = useLauncherStore((s) => s.selectInstance);
  const selectModpackImport = useLauncherStore((s) => s.selectModpackImport);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const openInstanceSettings = useLauncherStore((s) => s.openInstanceSettings);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const { data: companionOverview } = useCompanionOverview();

  const activeImports = useMemo<ActiveModpackImport[]>(
    () =>
      Object.values(modpackImports).sort((a, b) => b.startedAt - a.startedAt),
    [modpackImports]
  );

  const getImportStageLabel = (job: ActiveModpackImport): string => {
    if (job.cancelling) return t("importCancelling");
    const p = job.progress;
    if (p.totalFiles > 0 && p.stage === "downloading_files") {
      return `${p.completedFiles}/${p.totalFiles} · ${t("modpackInstalling")}`;
    }
    switch (p.stage) {
      case "downloading_pack":
        return t("importStageDownloadingPack");
      case "extracting":
        return t("importStageExtracting");
      case "downloading_files":
        return t("importStageDownloadingFiles");
      case "resolving_metadata":
        return t("importStageMetadata");
      case "finalizing":
      case "done":
        return t("importStageFinalizing");
      default:
        return t("importStageResolving");
    }
  };

  const [search, setSearch] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [confirmDeleteInst, setConfirmDeleteInst] = useState<Instance | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listViewportRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const deleteDialogRef = useRef<HTMLDivElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);

  const draggingInstance = useInstanceDragStore((s) => s.draggingInstance);
  const reorderFromIndex = useInstanceDragStore((s) => s.reorderFromIndex);
  const reorderTargetIndex = useInstanceDragStore((s) => s.reorderTargetIndex);

  const sortedInstances = useMemo(
    () => sortInstancesFavoritesFirst(instances),
    [instances]
  );

  const showSearch = instances.length >= 8;
  const visibleInstances = useMemo(() => {
    const q = showSearch ? search.trim().toLowerCase() : "";
    if (!q) return sortedInstances;
    return sortedInstances.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.mcVersion.toLowerCase().includes(q) ||
        i.loader.toLowerCase().includes(q)
    );
  }, [sortedInstances, search, showSearch]);

  const isOverlayMode =
    effectiveMode === "profile_settings" ||
    effectiveMode === "game_settings" ||
    effectiveMode === "add_account";

  const liveImportPillId =
    effectiveMode === "modpack_import"
      ? selectedImportId && activeImports.some((job) => job.importId === selectedImportId)
        ? selectedImportId
        : activeImports[0]?.importId ?? null
      : null;
  const liveInstancePillId =
    panelMode !== "create_instance" &&
    panelMode !== "game_settings" &&
    panelMode !== "modpack_import" &&
    panelMode !== "profile_settings" &&
    panelMode !== "add_account" &&
    panelMode !== "skins" &&
    panelMode !== "screenshots" &&
    panelMode !== "players"
      ? selectedId
      : null;
  const liveIsCreating =
    (!isLoading || panelMode === "create_instance") &&
    effectiveMode === "create_instance";

  // Freeze sidebar selection while collapsing into settings overlays so the
  // active row doesn't blink/deselect mid-collapse.
  const frozenSelectionRef = useRef<{
    importId: string | null;
    instanceId: string | null;
    creating: boolean;
  }>({
    importId: liveImportPillId,
    instanceId: liveInstancePillId,
    creating: liveIsCreating,
  });
  if (!isOverlayMode) {
    frozenSelectionRef.current = {
      importId: liveImportPillId,
      instanceId: liveInstancePillId,
      creating: liveIsCreating,
    };
  }
  const activeImportPillId = frozenSelectionRef.current.importId;
  const activeInstancePillId = frozenSelectionRef.current.instanceId;
  const isCreating = frozenSelectionRef.current.creating;

  const prefetchInstanceContent = (inst: Instance) => {
    const tab = useLauncherStore.getState().instanceOverviewTab;
    if (inst.loader === "vanilla") {
      if (tab === "resourcepacks") {
        void queryClient.prefetchQuery({
          queryKey: ["instance-resourcepacks", inst.id],
          queryFn: () => riftApi.listInstanceResourcepacks(inst.id),
        });
      } else {
        void queryClient.prefetchQuery({
          queryKey: ["instance-worlds", inst.id],
          queryFn: () => riftApi.listInstanceWorlds(inst.id),
        });
      }
      return;
    }
    if (tab === "resourcepacks") {
      void queryClient.prefetchQuery({
        queryKey: ["instance-resourcepacks", inst.id],
        queryFn: () => riftApi.listInstanceResourcepacks(inst.id),
      });
    } else if (tab === "shaderpacks") {
      void queryClient.prefetchQuery({
        queryKey: ["instance-shaderpacks", inst.id],
        queryFn: () => riftApi.listInstanceShaderpacks(inst.id),
      });
    } else if (tab === "worlds") {
      void queryClient.prefetchQuery({
        queryKey: ["instance-worlds", inst.id],
        queryFn: () => riftApi.listInstanceWorlds(inst.id),
      });
    } else {
      void queryClient.prefetchQuery({
        queryKey: ["instance-mods", inst.id],
        queryFn: () => riftApi.listInstanceMods(inst.id),
      });
    }
  };

  useEffect(() => {
    if (!contextMenu) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  const favoriteMutation = useMutation({
    mutationFn: riftApi.toggleFavorite,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["instances"] });
    },
    onError: (err) => pushToast(err, "error"),
  });

  const reorderMutation = useMutation({
    mutationFn: riftApi.reorderInstances,
    onMutate: async (orderedIds: string[]) => {
      await queryClient.cancelQueries({ queryKey: ["instances"] });
      const previous = queryClient.getQueryData<Instance[]>(["instances"]);
      if (previous) {
        const rank = new Map(orderedIds.map((id, idx) => [id, idx]));
        let tail = orderedIds.length;
        const next = [...previous]
          .map((inst) => ({
            ...inst,
            sortOrder: rank.get(inst.id) ?? tail++,
          }))
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
        queryClient.setQueryData<Instance[]>(["instances"], next);
      }
      return { previous };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<Instance[]>(["instances"], updated);
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["instances"], ctx.previous);
      }
      pushToast(err, "error");
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: riftApi.duplicateInstance,
    onSuccess: (created) => {
      queryClient.setQueryData<Instance[]>(["instances"], (old) =>
        old ? [created, ...old.filter((instance) => instance.id !== created.id)] : [created]
      );
      selectInstance(created.id);
      void queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast(`${t("duplicatedToast")} ${created.name}`);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const deleteMutation = useMutation({
    mutationFn: riftApi.deleteInstance,
    onSuccess: (_void, deletedId) => {
      const deletedName =
        instances.find((i) => i.id === deletedId)?.name ?? "";
      queryClient.invalidateQueries({ queryKey: ["instances"] });
      setConfirmDeleteInst(null);
      pushToast(`${t("deletedToast")} ${deletedName}`);
    },
    onError: (err) => pushToast(err, "error"),
  });

  useEffect(() => {
    if (confirmDeleteInst) {
      deleteDialogRef.current?.focus();
    }
  }, [confirmDeleteInst]);

  useConfirmShortcuts({
    active: confirmDeleteInst !== null,
    isModal: true,
    cancelRef: cancelDeleteBtnRef,
    onConfirm: () => {
      if (!confirmDeleteInst || deleteMutation.isPending) return;
      deleteMutation.mutate(confirmDeleteInst.id);
    },
    onCancel: () => setConfirmDeleteInst(null),
  });

  const hasNoInstances = !isLoading && instances.length === 0;
  const forceShowAddButton = isCreating || hasNoInstances;
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const hideAddButton =
    !forceShowAddButton && (isLoading || draggingInstance !== null);
  const showAddButton = !hideAddButton && (forceShowAddButton || sidebarHovered);

  const openContextMenu = (e: React.MouseEvent, inst: Instance) => {
    e.preventDefault();
    const { x, y } = getFixedPoint(e);
    setContextMenu({ instance: inst, x, y });
  };

  const launchInstance = (inst: Instance, focusPanel: boolean) => {
    const cachedMods =
      queryClient.getQueryData<
        Awaited<ReturnType<typeof riftApi.listInstanceMods>>
      >(["instance-mods", inst.id]) ?? [];
    launchInstanceSession(inst, activeAccount, cachedMods, focusPanel);
  };

  const handleQuickPlay = (e: React.MouseEvent, inst: Instance) => {
    e.stopPropagation();
    launchInstance(inst, false);
  };

  const { data: platform } = useQuery({
    queryKey: ["platform"],
    queryFn: riftApi.getPlatformInfo,
  });
  const newInstanceShortcut =
    platform?.os === "windows" || platform?.os === "linux" ? "Ctrl+N" : "⌘N";

  return (
    <SidebarShell
      onPointerEnter={() => setSidebarHovered(true)}
      onPointerLeave={() => setSidebarHovered(false)}
    >
      {showSearch && (
        <SidebarSearchInput
          value={search}
          onChange={setSearch}
          placeholder={t("searchInstances")}
        />
      )}

      <ScrollArea
        className="min-h-0 -mr-1.5"
        viewportClassName="pr-1.5"
        contentClassName="gap-1.5"
        trackInsetTop={6}
        trackInsetBottom={10}
        fadeEdges
        viewportRef={listViewportRef}
      >
        {activeImports.map((job) => {
          const isImportSelected = activeImportPillId === job.importId;
          const pct = Math.max(
            2,
            Math.min(99, Math.round(job.progress.progress ?? 3))
          );

          return (
            <button
              key={job.importId}
              type="button"
              onClick={() => selectModpackImport(job.importId)}
              className={`relative overflow-hidden ${ROW_SIZE} px-2.5 text-left flex items-center gap-2.5 ${instanceRowClass(isImportSelected)} ${
                isImportSelected
                  ? "text-(color:--text-primary)"
                  : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
              }`}
            >
              <div className="relative shrink-0">
                <InstanceAvatar
                  instance={{
                    name: job.title,
                    loader: job.loader ?? "fabric",
                    iconAccent: job.iconAccent || "#3cc678",
                    iconData: job.iconSrc,
                  }}
                  size="sm"
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <span className="text-[13px] font-medium truncate leading-tight">
                    {job.title}
                  </span>
                  <span className="text-[10.5px] font-mono tabular-nums text-tone-info shrink-0">
                    {pct}%
                  </span>
                </div>
                <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5 leading-tight tabular-nums">
                  {getImportStageLabel(job)}
                </div>
              </div>

              {/* Subtle 2px bottom progress hairline */}
              <div className="pointer-events-none absolute bottom-0 inset-x-2.5 h-[2px] rounded-full bg-ink/[0.07] overflow-hidden">
                <div
                  className="h-full rounded-full bg-tone-info/85 transition-[width] duration-200 ease-out"
                  style={{ width: `${Math.max(5, pct)}%` }}
                />
              </div>
            </button>
          );
        })}

        {isLoading ? (
          <div className="space-y-1.5">
            {[1, 2].map((n) => (
              <div
                key={n}
                className={`${ROW_SIZE} rounded-xl bg-ink/[0.035] animate-pulse`}
              />
            ))}
          </div>
        ) : (
          visibleInstances.map((inst, idx) => {
            const isSelected = activeInstancePillId === inst.id;
            const instSession = sessions[inst.id];
            const isPreparing = instSession?.status === "preparing";
            const isRunning = instSession?.status === "running";
            const lastRun = lastRuns[inst.id];
            const hasCrash =
              !instSession &&
              Boolean(
                lastRun && lastRun.exitCode !== 0 && !lastRun.crashDismissed
              );
            const showVerInSub = !inst.name.includes(inst.mcVersion);
            const hasCompanionUpdate = Boolean(
              companionOverview?.instances[inst.id]?.updateAvailable
            );
            const isBeingDragged = draggingInstance?.id === inst.id;
            const isReorderingActive =
              draggingInstance !== null &&
              reorderFromIndex !== null &&
              reorderTargetIndex !== null;

            let shiftY = 0;
            if (isReorderingActive) {
              if (isBeingDragged) {
                shiftY = (reorderTargetIndex - reorderFromIndex) * ROW_STRIDE;
              } else if (
                reorderFromIndex < reorderTargetIndex &&
                idx > reorderFromIndex &&
                idx <= reorderTargetIndex
              ) {
                shiftY = -ROW_STRIDE;
              } else if (
                reorderFromIndex > reorderTargetIndex &&
                idx >= reorderTargetIndex &&
                idx < reorderFromIndex
              ) {
                shiftY = ROW_STRIDE;
              }
            }

            const canReorderList =
              !(showSearch && search.trim().length > 0) &&
              visibleInstances.length > 1;

            return (
              <div
                key={inst.id}
                role="button"
                tabIndex={0}
                data-selected={isSelected}
                data-instance-row-id={inst.id}
                title={inst.name}
                style={
                  shiftY !== 0
                    ? { transform: `translate3d(0, ${shiftY}px, 0)` }
                    : undefined
                }
                onPointerEnter={() => prefetchInstanceContent(inst)}
                onPointerDown={(e) => {
                  beginInstancePointerDrag({
                    instance: inst,
                    event: e,
                    canReorder: canReorderList,
                    orderedIds: visibleInstances.map((item) => item.id),
                    fromIndex: idx,
                    viewportEl: listViewportRef.current,
                    rowHeight: ROW_HEIGHT,
                    rowGap: ROW_GAP,
                    onCommitReorder: (nextIds) => reorderMutation.mutate(nextIds),
                  });
                }}
                onClick={() => {
                  if (wasInstanceRecentlyDragged()) return;
                  selectInstance(inst.id);
                }}
                onDoubleClick={() => {
                  if (wasInstanceRecentlyDragged()) return;
                  launchInstance(inst, true);
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectInstance(inst.id);
                  }
                }}
                onContextMenu={(e) => openContextMenu(e, inst)}
                className={`group relative ${ROW_SIZE} px-2.5 text-left flex items-center gap-2.5 select-none ${
                  draggingInstance !== null
                    ? "transition-[transform,opacity,border-color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    : ""
                } ${
                  isBeingDragged
                    ? isReorderingActive
                      ? "rounded-xl border border-dashed border-accent/55 bg-accent/[0.06] opacity-100"
                      : `${instanceRowClass(isSelected)} opacity-35`
                    : `${instanceRowClass(isSelected)} ${
                        isSelected
                          ? "text-(color:--text-primary)"
                          : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
                      }`
                }`}
              >
                <div
                  className={`contents ${
                    isBeingDragged && isReorderingActive ? "invisible" : ""
                  }`}
                >
                {/* Loader icon squircle + preparing progress / running / crash dot */}
                <div className={`relative shrink-0 ${isBeingDragged && isReorderingActive ? "opacity-0" : ""}`}>
                  <InstanceAvatar
                    instance={inst}
                    size="sm"
                    progress={isPreparing ? instSession.progress : undefined}
                  />
                  {isRunning && (
                    <span className="w-2.5 h-2.5 rounded-full bg-tone-success ring-2 ring-(color:--bg-panel) group-data-[selected=true]:ring-(color:--bg-selected) absolute -bottom-0.5 -right-0.5" />
                  )}
                  {hasCrash && (
                    <span className="w-2.5 h-2.5 rounded-full bg-tone-danger-icon ring-2 ring-(color:--bg-panel) group-data-[selected=true]:ring-(color:--bg-selected) absolute -bottom-0.5 -right-0.5" />
                  )}
                </div>

                <div
                  className={`min-w-0 flex-1 ${
                    !instSession && !draggingInstance
                      ? "group-hover:pr-9 group-focus-within:pr-9"
                      : ""
                  } ${isBeingDragged && isReorderingActive ? "opacity-0" : ""}`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-medium truncate leading-tight">
                      {inst.name}
                    </span>
                    {inst.isFavorite && (
                      <Star className="w-2.5 h-2.5 text-tone-warn-icon/85 fill-tone-warn-icon/85 shrink-0" />
                    )}
                    {hasCompanionUpdate && (
                      <span
                        title={t("companionUpdateBannerTitle")}
                        className="w-1.5 h-1.5 rounded-full bg-tone-info shrink-0"
                      />
                    )}
                  </div>
                  <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5 leading-tight tabular-nums">
                    {showVerInSub
                      ? `${inst.mcVersion} · ${LOADER_VISUALS[inst.loader].label}`
                      : LOADER_VISUALS[inst.loader].label}
                  </div>
                </div>

                {/* Hover quick launch button (text reserves right padding on hover so it never collides) */}
                {!instSession && !draggingInstance && (
                  <button
                    type="button"
                    onClick={(e) => handleQuickPlay(e, inst)}
                    title={t("play")}
                    aria-label={`${t("play")} ${inst.name}`}
                    className="pointer-events-none group-hover:pointer-events-auto focus-visible:pointer-events-auto absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] active:bg-ink/[0.18] backdrop-blur-md text-(color:--text-primary) flex items-center justify-center opacity-0 scale-95 group-hover:opacity-100 group-hover:scale-100 focus-visible:opacity-100 focus-visible:scale-100 transition-[opacity,transform,background-color] duration-150 cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
                  </button>
                )}
                </div>
              </div>
            );
          })
        )}
      </ScrollArea>

      <button
        ref={addBtnRef}
        type="button"
        data-visible={showAddButton ? "true" : "false"}
        onClick={() => setPanelMode("create_instance")}
        title={`${t("addInstance")} (${newInstanceShortcut})`}
        aria-current={isCreating ? "page" : undefined}
        style={
          showAddButton
            ? { opacity: 1, transform: "translate3d(0, 0, 0)" }
            : { opacity: 0, transform: "translate3d(0, 5px, 0)" }
        }
        className={`group w-full h-[46px] shrink-0 mt-1.5 px-2.5 flex items-center gap-2.5 rounded-xl text-left text-[13px] font-medium cursor-pointer transition-[opacity,transform,background-color,color] duration-150 ease-out motion-reduce:transition-none motion-reduce:transform-none focus-visible:opacity-100! focus-visible:translate-y-0! focus-visible:pointer-events-auto! ${
          showAddButton ? "pointer-events-auto" : "pointer-events-none"
        } ${
          isCreating
            ? "bg-(--bg-selected) text-(color:--text-primary)"
            : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.05]"
        }`}
      >
        <span
          className={`w-8 h-8 rounded-[9px] shrink-0 flex items-center justify-center transition-colors duration-150 ${
            isCreating
              ? "bg-ink/[0.08] text-(color:--text-primary)"
              : "bg-ink/[0.04] group-hover:bg-ink/[0.07]"
          }`}
        >
          <Plus className="size-4 shrink-0" />
        </span>
        <span className="truncate leading-tight">{t("addInstance")}</span>
      </button>

      {/* Right-click context menu */}
      {contextMenu &&
        createPortal(
          <FixedMenu ref={menuRef} point={contextMenu}>
            {sessions[contextMenu.instance.id] ? (
              <>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    const id = contextMenu.instance.id;
                    setContextMenu(null);
                    selectInstance(id);
                  }}
                  className={MENU_ITEM}
                >
                  <MenuIcon.Play className="text-play-icon" />
                  <span>{t("open")}</span>
                </button>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    const id = contextMenu.instance.id;
                    setContextMenu(null);
                    stopInstanceSession(id);
                  }}
                  className={MENU_ITEM_DANGER}
                >
                  <MenuIcon.Square />
                  <span>{t("stop")}</span>
                </button>
              </>
            ) : (
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  const inst = contextMenu.instance;
                  setContextMenu(null);
                  launchInstance(inst, true);
                }}
                className={MENU_ITEM}
              >
                <MenuIcon.Play className="text-play-icon" />
                <span>{t("play")}</span>
              </button>
            )}

            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                favoriteMutation.mutate(id);
              }}
              className={MENU_ITEM}
            >
              <Star
                className={
                  contextMenu.instance.isFavorite
                    ? "text-tone-warn-icon fill-tone-warn-icon"
                    : "text-(color:--text-muted)"
                }
              />
              <span>
                {contextMenu.instance.isFavorite
                  ? t("removeFav")
                  : t("addFav")}
              </span>
            </button>

            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                openInstanceSettings(id, "general");
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.Settings className="text-(color:--text-muted)" />
              <span>{t("settings")}</span>
            </button>

            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                openInstanceSettings(id, "minecraft");
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.SlidersHorizontal className="text-(color:--text-muted)" />
              <span>{t("mcSettingsTabGame")}</span>
            </button>

            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const path = contextMenu.instance.path;
                setContextMenu(null);
                void riftApi.openFolder(path);
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.FolderOpen className="text-(color:--text-muted)" />
              <span>{t("openFolder")}</span>
            </button>

            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                duplicateMutation.mutate(id);
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.Copy className="text-(color:--text-muted)" />
              <span>{t("duplicate")}</span>
            </button>


            <button
              role="menuitem"
              type="button"
              onClick={() => {
                const inst = contextMenu.instance;
                setContextMenu(null);
                setConfirmDeleteInst(inst);
              }}
              className={MENU_ITEM_DANGER}
            >
              <MenuIcon.Trash2 />
              <span>{t("delete")}</span>
            </button>
          </FixedMenu>,
          document.body
        )}

      {/* Delete instance confirmation modal from context menu */}
      {confirmDeleteInst &&
        createPortal(
          <div className={MODAL_BACKDROP}>
            <div
              ref={deleteDialogRef}
              role="dialog"
              aria-modal="true"
              tabIndex={-1}
              className={`${MODAL_CARD} w-full max-w-[340px] p-4 space-y-3 popover-enter focus:outline-none`}
            >
              <div>
                <h3 className="text-[14px] font-semibold text-(color:--text-primary)">
                  {t("confirmDeleteInstance")} · {confirmDeleteInst.name}
                </h3>
                <p className="text-[12px] text-(color:--text-muted) mt-1 leading-relaxed">
                  {t("confirmDeleteInstanceDesc")}
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  ref={cancelDeleteBtnRef}
                  type="button"
                  onClick={() => setConfirmDeleteInst(null)}
                  className={BTN_SECONDARY_SM}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(confirmDeleteInst.id)}
                  title="Enter"
                  aria-keyshortcuts="Enter"
                  className={BTN_DANGER_SM}
                >
                  {deleteMutation.isPending
                    ? t("deleting")
                    : t("confirmDelete")}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </SidebarShell>
  );
}
