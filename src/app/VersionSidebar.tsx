import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  FolderOpen,
  Play,
  Plus,
  Settings,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
} from "@/shared/ui/icons";
import {
  SidebarFooter,
  SidebarHeader,
  SidebarIconButton,
  SidebarSearchInput,
  SidebarShell,
} from "@/shared/ui/SidebarPrimitives";
import {
  BTN_DANGER_SM,
  BTN_SECONDARY_SM,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  POPOVER_SURFACE,
  sidebarItemClass,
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
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { useConfirmShortcuts } from "@/shared/useConfirmShortcuts";
import { getFixedMenuCoords } from "@/shared/zoom";
import { useCompanionOverview } from "@/features/panel/useCompanionStatus";

interface VersionSidebarProps {
  instances: Instance[];
  isLoading: boolean;
  effectiveMode: RightPanelMode;
  activeAccount: Account | null;
}

export function sortInstancesFavoritesFirst(instances: Instance[]): Instance[] {
  return [...instances].sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite));
}

const LOADER_SHORT: Record<Instance["loader"], string> = {
  vanilla: "vanilla",
  fabric: "fabric",
  neoforge: "neoforge",
  forge: "forge",
  quilt: "quilt",
};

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
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);
  const openInstanceSettings = useLauncherStore((s) => s.openInstanceSettings);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const { data: globalMcPreset } = useQuery({
    queryKey: ["global-mc-options"],
    queryFn: riftApi.getGlobalMcOptions,
  });
  const globalMcCount = Object.keys(globalMcPreset?.options ?? {}).length;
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
  const deleteDialogRef = useRef<HTMLDivElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);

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

  const isCreating =
    (!isLoading || panelMode === "create_instance") &&
    effectiveMode === "create_instance";

  const openContextMenu = (e: React.MouseEvent, inst: Instance) => {
    e.preventDefault();
    const { x, y } = getFixedMenuCoords(e, 196, 272);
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
    <SidebarShell>
      {/* Context panel header */}
      <SidebarHeader
        title={t("instancesHeading")}
        count={instances.length > 0 ? instances.length : undefined}
        actions={
          <SidebarIconButton
            activeTone={isCreating ? "accent" : "none"}
            onClick={() => setPanelMode("create_instance")}
            title={`${t("newInstance")} (${newInstanceShortcut})`}
            aria-label={t("newInstance")}
          >
            <Plus className="w-3.5 h-3.5" />
          </SidebarIconButton>
        }
      />

      {showSearch && (
        <SidebarSearchInput
          value={search}
          onChange={setSearch}
          placeholder={t("searchInstances")}
        />
      )}

      <ScrollArea
        className="flex-1 min-h-0"
        viewportClassName="py-0.5 pr-1"
        contentClassName="gap-1.5"
        trackInset={4}
        fadeEdges
      >
        {activeImports.map((job) => {
          const isImportSelected =
            effectiveMode === "modpack_import" &&
            (selectedImportId === job.importId ||
              (!selectedImportId && activeImports[0]?.importId === job.importId));
          const pct = Math.max(
            2,
            Math.min(99, Math.round(job.progress.progress ?? 3))
          );

          return (
            <button
              key={job.importId}
              type="button"
              onClick={() => selectModpackImport(job.importId)}
              className={`relative overflow-hidden w-full px-2.5 py-2 text-left flex items-center gap-2.5 ${sidebarItemClass(isImportSelected)} ${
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
                  progress={pct}
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <span className="text-[13px] font-medium truncate leading-tight">
                    {job.title}
                  </span>
                  <span className="text-[10.5px] font-mono tabular-nums text-accent-text shrink-0">
                    {pct}%
                  </span>
                </div>
                <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5 leading-tight tabular-nums">
                  {getImportStageLabel(job)}
                </div>
              </div>

              {/* Subtle 2px bottom progress hairline */}
              <div className="pointer-events-none absolute bottom-0 inset-x-2.5 h-[2px] rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent-text/85 transition-[width] duration-200 ease-out"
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
                className="h-12 rounded-xl bg-white/[0.03] border border-white/[0.04] animate-pulse"
              />
            ))}
          </div>
        ) : (
          visibleInstances.map((inst) => {
            const isSelected =
              selectedId === inst.id &&
              panelMode !== "create_instance" &&
              panelMode !== "game_settings" &&
              panelMode !== "modpack_import" &&
              panelMode !== "profile_settings" &&
              panelMode !== "add_account" &&
              panelMode !== "skins" &&
              panelMode !== "screenshots" &&
              panelMode !== "players";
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

            return (
              <div
                key={inst.id}
                role="button"
                tabIndex={0}
                data-selected={isSelected}
                onClick={() => selectInstance(inst.id)}
                onDoubleClick={() => launchInstance(inst, true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectInstance(inst.id);
                  }
                }}
                onContextMenu={(e) => openContextMenu(e, inst)}
                className={`group relative w-full px-2.5 py-2 text-left flex items-center gap-2.5 ${sidebarItemClass(isSelected)} ${
                  isSelected
                    ? "text-(color:--text-primary)"
                    : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
                }`}
              >
                {/* Loader icon squircle + preparing progress / running / crash dot */}
                <div className="relative shrink-0">
                  <InstanceAvatar
                    instance={inst}
                    size="sm"
                    progress={isPreparing ? instSession.progress : undefined}
                  />
                  {isRunning && (
                    <span className="w-2.5 h-2.5 rounded-full bg-accent-text ring-2 ring-(color:--bg-panel) group-data-[selected=true]:ring-(color:--bg-selected) absolute -bottom-0.5 -right-0.5" />
                  )}
                  {hasCrash && (
                    <span className="w-2.5 h-2.5 rounded-full bg-red-400 ring-2 ring-(color:--bg-panel) group-data-[selected=true]:ring-(color:--bg-selected) absolute -bottom-0.5 -right-0.5" />
                  )}
                </div>

                <div
                  className={`min-w-0 flex-1 ${
                    !instSession
                      ? "group-hover:pr-9 group-focus-within:pr-9"
                      : ""
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-medium truncate leading-tight">
                      {inst.name}
                    </span>
                    {inst.isFavorite && (
                      <Star className="w-2.5 h-2.5 text-amber-400/80 fill-amber-400/80 shrink-0" />
                    )}
                    {hasCompanionUpdate && (
                      <span
                        title={t("companionUpdateBannerTitle")}
                        className="w-1.5 h-1.5 rounded-full bg-accent-text shrink-0"
                      />
                    )}
                  </div>
                  <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5 leading-tight tabular-nums">
                    {showVerInSub
                      ? `${inst.mcVersion} · ${LOADER_SHORT[inst.loader]}`
                      : LOADER_SHORT[inst.loader]}
                  </div>
                </div>

                {/* Hover quick launch button (text reserves right padding on hover so it never collides) */}
                {!instSession && (
                  <button
                    type="button"
                    onClick={(e) => handleQuickPlay(e, inst)}
                    title={t("play")}
                    aria-label={`${t("play")} ${inst.name}`}
                    className="pointer-events-none group-hover:pointer-events-auto focus-visible:pointer-events-auto absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-[9px] bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent btn-bevel flex items-center justify-center opacity-0 scale-95 group-hover:opacity-100 group-hover:scale-100 focus-visible:opacity-100 focus-visible:scale-100 transition-[opacity,transform,background-color] duration-150 cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </ScrollArea>

      {/* Global Minecraft settings preset pinned beside instances */}
      <SidebarFooter className="mt-1">
        <button
          type="button"
          onClick={openGameSettings}
          className={`w-full px-2.5 py-2 text-left flex items-center gap-2.5 ${sidebarItemClass(effectiveMode === "game_settings")} ${
            effectiveMode === "game_settings"
              ? "text-(color:--text-primary)"
              : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
          }`}
        >
          <div
            className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors ${
              effectiveMode === "game_settings"
                ? "bg-accent text-on-accent"
                : globalMcCount > 0
                  ? "bg-accent/15 text-accent-text"
                  : "bg-(--bg-control) text-(color:--text-muted)"
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-medium truncate leading-tight">
              {t("mcSettingsSidebarLabel")}
            </div>
            <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5 leading-tight tabular-nums">
              {globalMcCount > 0
                ? `${globalMcCount} ${t("mcSettingsSidebarCount")} · ${
                    globalMcPreset?.defaultMode === "sync"
                      ? t("mcSettingsModeSyncShort")
                      : globalMcPreset?.defaultMode === "once"
                        ? t("mcSettingsModeOnceShort")
                        : t("mcSettingsModeOffShort")
                  }`
                : t("mcSettingsSidebarEmpty")}
            </div>
          </div>
        </button>
      </SidebarFooter>

      {/* Right-click context menu */}
      {contextMenu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className={`fixed z-50 w-[196px] ${POPOVER_SURFACE}`}
          >
            {sessions[contextMenu.instance.id] ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const id = contextMenu.instance.id;
                    setContextMenu(null);
                    selectInstance(id);
                  }}
                  className={MENU_ITEM}
                >
                  <Play className="w-3.5 h-3.5 text-accent-text" />
                  <span>{t("open")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = contextMenu.instance.id;
                    setContextMenu(null);
                    stopInstanceSession(id);
                  }}
                  className={MENU_ITEM_DANGER}
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{t("stop")}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const inst = contextMenu.instance;
                  setContextMenu(null);
                  launchInstance(inst, true);
                }}
                className={MENU_ITEM}
              >
                <Play className="w-3.5 h-3.5 text-accent-text" />
                <span>{t("play")}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                favoriteMutation.mutate(id);
              }}
              className={MENU_ITEM}
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  contextMenu.instance.isFavorite
                    ? "text-amber-400 fill-amber-400"
                    : "text-(color:--text-muted)"
                }`}
              />
              <span className="truncate">
                {contextMenu.instance.isFavorite
                  ? t("removeFav")
                  : t("addFav")}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                openInstanceSettings(id, "general");
              }}
              className={MENU_ITEM}
            >
              <Settings className="w-3.5 h-3.5 text-(color:--text-muted)" />
              <span>{t("settings")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                openInstanceSettings(id, "minecraft");
              }}
              className={MENU_ITEM}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-accent-text/80" />
              <span className="truncate">{t("mcSettingsTabGame")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const path = contextMenu.instance.path;
                setContextMenu(null);
                void riftApi.openFolder(path);
              }}
              className={MENU_ITEM}
            >
              <FolderOpen className="w-3.5 h-3.5 text-(color:--text-muted)" />
              <span>{t("openFolder")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const id = contextMenu.instance.id;
                setContextMenu(null);
                duplicateMutation.mutate(id);
              }}
              className={MENU_ITEM}
            >
              <Copy className="w-3.5 h-3.5 text-(color:--text-muted)" />
              <span>{t("duplicate")}</span>
            </button>

            <div className={MENU_DIVIDER} />

            <button
              type="button"
              onClick={() => {
                const inst = contextMenu.instance;
                setContextMenu(null);
                setConfirmDeleteInst(inst);
              }}
              className={MENU_ITEM_DANGER}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t("delete")}</span>
            </button>
          </div>,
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
