import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AlertCircle,
  Copy,
  Download,
  Minus,
  Plus,
  WindowMaximize,
  X,
} from "@/shared/ui/icons";
import { BTN_SECONDARY_SM, MODAL_BACKDROP, MODAL_CARD } from "@/shared/ui/ui";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { applyAccentColor } from "@/shared/color";
import type { Instance, ModpackImportProgressEvent } from "@/shared/types";
import {
  applyUiScaleToRuntime,
  DEFAULT_UI_SCALE,
  formatUiScalePercent,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
} from "@/shared/zoom";
import { launchInstanceSession, type LaunchEventPayload } from "@/app/launch";
import { cancelActiveModpackImport } from "@/app/modpackImport";
import { useLauncherStore, useT, type ToastItem } from "@/app/store";
import { NavRail, isInstancesSectionMode } from "@/app/NavRail";
import {
  VersionSidebar,
  sortInstancesFavoritesFirst,
} from "@/app/VersionSidebar";
import { InstanceOverview } from "@/features/panel/InstanceOverview";
import { ModCatalogView } from "@/features/panel/ModCatalogView";
import { ConsoleView } from "@/features/panel/ConsoleView";
import { InstanceSettingsView } from "@/features/panel/InstanceSettingsView";
import { GlobalMcSettingsView } from "@/features/panel/GlobalMcSettingsView";
import { CreateInstanceView } from "@/features/panel/CreateInstanceView";
import { ModpackImportProgressView } from "@/features/panel/ModpackImportProgressView";
import { ProfileSettingsView } from "@/features/panel/ProfileSettingsView";
import { AuthView } from "@/features/panel/AuthView";
import { SkinsView } from "@/features/panel/SkinsView";
import { SkinsSidebar } from "@/features/panel/SkinsSidebar";
import { ScreenshotsView } from "@/features/panel/ScreenshotsView";
import { ScreenshotsSidebar } from "@/features/panel/ScreenshotsSidebar";
import { PlayersView } from "@/features/panel/PlayersView";
import { PlayersSidebar } from "@/features/players/PlayersSidebar";
import { useCompanionBridge } from "@/features/players/companionBridge";
import { useSocialStore } from "@/features/players/socialStore";
import { useUpdaterStore } from "@/shared/updater/updaterStore";

const EMPTY_INSTANCES: Instance[] = [];

export function App() {
  const { t } = useT();
  const selectedId = useLauncherStore((s) => s.selectedInstanceId);
  const selectedImportId = useLauncherStore((s) => s.selectedImportId);
  const modpackImports = useLauncherStore((s) => s.modpackImports);
  const panelMode = useLauncherStore((s) => s.panelMode);
  const sessions = useLauncherStore((s) => s.sessions);
  const selectInstance = useLauncherStore((s) => s.selectInstance);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const toggleProfileSettings = useLauncherStore(
    (s) => s.toggleProfileSettings
  );
  const closeProfileOverlay = useLauncherStore((s) => s.closeProfileOverlay);
  const closeGameSettings = useLauncherStore((s) => s.closeGameSettings);
  const closeConsole = useLauncherStore((s) => s.closeConsole);
  const setLanguage = useLauncherStore((s) => s.setLanguage);
  const accentColor = useLauncherStore((s) => s.accentColor);
  const setAccentColor = useLauncherStore((s) => s.setAccentColor);
  const uiScale = useLauncherStore((s) => s.uiScale);
  const zoomHudTick = useLauncherStore((s) => s.zoomHudTick);
  const hydrateUiScale = useLauncherStore((s) => s.hydrateUiScale);
  const zoomIn = useLauncherStore((s) => s.zoomIn);
  const zoomOut = useLauncherStore((s) => s.zoomOut);
  const resetUiScale = useLauncherStore((s) => s.resetUiScale);
  const toasts = useLauncherStore((s) => s.toasts);
  const dismissToast = useLauncherStore((s) => s.dismissToast);
  const pushToast = useLauncherStore((s) => s.pushToast);

  const updateStatus = useUpdaterStore((s) => s.status);
  const updateVersion = useUpdaterStore((s) => s.availableVersion);
  const updateWaitingForGame = useUpdaterStore((s) => s.waitingForGameExit);
  const updateDownloadedBytes = useUpdaterStore((s) => s.downloadedBytes);
  const updateTotalBytes = useUpdaterStore((s) => s.totalBytes);
  const updateDismissed = useUpdaterStore((s) => s.dismissedBanner);
  const checkForUpdate = useUpdaterStore((s) => s.checkForUpdate);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);
  const applyReadyUpdate = useUpdaterStore((s) => s.applyReadyUpdate);
  const dismissUpdateBanner = useUpdaterStore((s) => s.dismissBanner);

  const queryClient = useQueryClient();

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: riftApi.getSettings,
  });

  const { data: platform } = useQuery({
    queryKey: ["platform"],
    queryFn: riftApi.getPlatformInfo,
  });

  useEffect(() => {
    if (settings?.language === "en" || settings?.language === "ru") {
      setLanguage(settings.language);
    }
  }, [settings?.language, setLanguage]);

  const hydratedScaleRef = useRef(false);
  const hydratedAccentRef = useRef(false);

  useLayoutEffect(() => {
    if (!hydratedAccentRef.current && typeof settings?.accentColor === "string") {
      hydratedAccentRef.current = true;
      setAccentColor(settings.accentColor);
    }
  }, [settings, setAccentColor]);

  useLayoutEffect(() => {
    applyAccentColor(accentColor);
  }, [accentColor]);

  // Ensure initial UI scale is applied on mount (e.g. browser preview or fresh reload)
  useEffect(() => {
    void applyUiScaleToRuntime(useLauncherStore.getState().uiScale);
  }, []);

  // Silent automatic check & background download for Rift Launcher updates shortly after startup
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const timer = window.setTimeout(() => {
      void checkForUpdate({ silent: true, autoDownload: true });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [checkForUpdate]);

  // If an update finished downloading while Minecraft or an import was running,
  // automatically apply and relaunch as soon as all active sessions finish.
  const activeSessionCount = Object.keys(sessions).length;
  const activeImportCount = Object.keys(modpackImports).length;
  useEffect(() => {
    if (
      updateStatus === "ready" &&
      activeSessionCount === 0 &&
      activeImportCount === 0
    ) {
      void applyReadyUpdate();
    }
  }, [updateStatus, activeSessionCount, activeImportCount, applyReadyUpdate]);

  // Hydrate persisted UI scale from SQLite settings once on startup
  useEffect(() => {
    if (!hydratedScaleRef.current && typeof settings?.uiScale === "number") {
      hydratedScaleRef.current = true;
      hydrateUiScale(settings.uiScale);
    }
  }, [settings?.uiScale, hydrateUiScale]);

  // Listen for native macOS View menu zoom commands
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    void listen<"in" | "out" | "reset">("rift://zoom", (event) => {
      const store = useLauncherStore.getState();
      if (event.payload === "in") {
        store.zoomIn();
      } else if (event.payload === "out") {
        store.zoomOut();
      } else if (event.payload === "reset") {
        store.resetUiScale();
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Listen for real-time Minecraft download, launch, log, and exit events from Rust backend
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    void listen<LaunchEventPayload>("rift://launch-event", (event) => {
      const ev = event.payload;
      const store = useLauncherStore.getState();

      if (ev.kind === "progress") {
        store.updateSession(ev.instanceId, {
          stage: ev.stage,
          progress: ev.progress,
          currentFile: ev.currentFile ?? undefined,
          completedFiles: ev.completedFiles ?? undefined,
          totalFiles: ev.totalFiles ?? undefined,
          speedBytesPerSec: ev.speedBytesPerSec ?? undefined,
        });
      } else if (ev.kind === "log") {
        store.appendLog(ev.instanceId, ev.line);
      } else if (ev.kind === "started") {
        store.updateSession(ev.instanceId, {
          status: "running",
          stage: "running",
          progress: 100,
          currentFile: undefined,
          speedBytesPerSec: undefined,
          startedAt: Date.now(),
        });
        void queryClient.invalidateQueries({ queryKey: ["instances"] });
      } else if (ev.kind === "error") {
        store.pushToast(ev.message, "error");
      } else if (ev.kind === "offline_fallback_available") {
        store.setOfflineFallbackOffer(ev.instanceId, ev.reason);
      } else if (ev.kind === "exited") {
        store.stopSession(ev.instanceId, ev.exitCode);
        void queryClient.invalidateQueries({ queryKey: ["instances"] });
        void queryClient.invalidateQueries({ queryKey: ["storage-stats"] });
        void queryClient.invalidateQueries({
          queryKey: ["instance-mc-options", ev.instanceId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["instance-worlds", ev.instanceId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["instance-log-files", ev.instanceId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["all-screenshots"],
        });
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [queryClient]);

  // Listen globally for background modpack import progress so switching views never interrupts installs
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    void listen<ModpackImportProgressEvent>(
      "rift://modpack-import-progress",
      (event) => {
        useLauncherStore.getState().updateModpackImportProgress(event.payload);
      }
    ).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Global zoom shortcuts: ⌘+/⌘=, ⌘-, ⌘0
  useEffect(() => {
    const onZoomKeyDown = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      if (!meta || e.altKey) return;

      if (
        e.key === "+" ||
        e.key === "=" ||
        e.code === "Equal" ||
        e.code === "NumpadAdd"
      ) {
        e.preventDefault();
        useLauncherStore.getState().zoomIn();
        return;
      }

      if (
        e.key === "-" ||
        e.key === "_" ||
        e.code === "Minus" ||
        e.code === "NumpadSubtract"
      ) {
        e.preventDefault();
        useLauncherStore.getState().zoomOut();
        return;
      }

      if (
        !e.shiftKey &&
        (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")
      ) {
        e.preventDefault();
        useLauncherStore.getState().resetUiScale();
      }
    };

    window.addEventListener("keydown", onZoomKeyDown);
    return () => window.removeEventListener("keydown", onZoomKeyDown);
  }, []);

  const { data: loadedInstances, isLoading } = useQuery({
    queryKey: ["instances"],
    queryFn: riftApi.listInstances,
  });
  const instances = loadedInstances ?? EMPTY_INSTANCES;

  const sortedInstances = useMemo(
    () => sortInstancesFavoritesFirst(instances),
    [instances]
  );

  const { data: versions = [], isFetching: isLoadingVersions } = useQuery({
    queryKey: ["minecraft-versions"],
    queryFn: () => riftApi.getMinecraftVersions(false),
    staleTime: 1000 * 60 * 30,
  });

  const handleRefreshVersions = async () => {
    const fresh = await riftApi.getMinecraftVersions(true);
    queryClient.setQueryData(["minecraft-versions"], fresh);
  };

  const { data: accounts = [], isLoading: isLoadingAccounts } = useQuery({
    queryKey: ["accounts"],
    queryFn: riftApi.listAccounts,
  });

  // Reconcile selection without navigating away from an unrelated panel.
  useEffect(() => {
    if (loadedInstances) {
      useLauncherStore.getState().reconcileInstanceSelection(
        sortedInstances.map((instance) => instance.id)
      );
    }
  }, [loadedInstances, sortedInstances]);

  const selectedInstance =
    sortedInstances.find((i) => i.id === selectedId) ??
    sortedInstances[0] ??
    null;
  const activeAccount =
    accounts.find((a) => a.isActive) ?? accounts[0] ?? null;
  const hasAccounts = accounts.length > 0;
  const requiresAuth = !isLoadingAccounts && !hasAccounts;

  // Bridge live social, profile, and instance state to connected Rift Companion Mod instances
  useCompanionBridge(activeAccount, instances);

  // Connect live social & presence backend whenever the active account changes
  useEffect(() => {
    const social = useSocialStore.getState();
    if (activeAccount) {
      void social.connect(activeAccount);
    } else {
      social.disconnect();
    }
  }, [activeAccount?.id, activeAccount?.username, activeAccount?.uuid]);

  // Keep synced 2D skin head up-to-date for other players whenever the active account's skin changes
  const socialConnectionStatus = useSocialStore((s) => s.connectionStatus);
  useEffect(() => {
    if (socialConnectionStatus !== "connected" || !activeAccount?.skinUrl) {
      return;
    }
    void useSocialStore.getState().syncSkinHead(activeAccount.skinUrl);
  }, [socialConnectionStatus, activeAccount?.id, activeAccount?.skinUrl]);

  const activeModpackImports = useMemo(
    () => Object.values(modpackImports).sort((a, b) => b.startedAt - a.startedAt),
    [modpackImports]
  );
  const selectedModpackImport =
    (selectedImportId ? modpackImports[selectedImportId] : null) ??
    activeModpackImports[0] ??
    null;

  const effectiveMode =
    panelMode === "add_account"
      ? "add_account"
      : panelMode === "profile_settings"
        ? "profile_settings"
        : panelMode === "skins"
          ? "skins"
          : panelMode === "screenshots"
            ? "screenshots"
            : panelMode === "players"
              ? "players"
              : panelMode === "console"
                ? "console"
                : panelMode === "game_settings"
                  ? "game_settings"
                  : panelMode === "modpack_import" && selectedModpackImport
                    ? "modpack_import"
                    : panelMode === "create_instance" ||
                        (!selectedInstance && !selectedModpackImport)
                      ? "create_instance"
                      : !selectedInstance && selectedModpackImport
                        ? "modpack_import"
                        : panelMode === "instance_settings"
                          ? "instance_settings"
                          : panelMode === "add_mods"
                            ? "add_mods"
                            : "overview";

  const viewKey = isLoadingAccounts
    ? "loading-accounts"
    : requiresAuth
      ? "initial-auth"
      : effectiveMode === "modpack_import" && selectedModpackImport
        ? `modpack-import-${selectedModpackImport.importId}`
        : effectiveMode;
  const hasInstances = sortedInstances.length > 0;
  const showRail = hasAccounts;
  const showInstancesSidebar =
    hasAccounts &&
    isInstancesSectionMode(effectiveMode) &&
    (hasInstances ||
      activeModpackImports.length > 0 ||
      effectiveMode === "game_settings");
  const showSkinsSidebar = hasAccounts && effectiveMode === "skins";
  const showScreenshotsSidebar = hasAccounts && effectiveMode === "screenshots";
  const showPlayersSidebar = hasAccounts && effectiveMode === "players";
  const showSidebar =
    showInstancesSidebar ||
    showSkinsSidebar ||
    showScreenshotsSidebar ||
    showPlayersSidebar;

  // Account popover open state (shared with NavRail & global keyboard shortcuts)
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const latestToast = toasts[toasts.length - 1] ?? null;
  const [renderedToast, setRenderedToast] = useState<ToastItem | null>(null);
  const [detailToast, setDetailToast] = useState<ToastItem | null>(null);

  useEffect(() => {
    if (latestToast) {
      setRenderedToast(latestToast);
      return;
    }
    const timer = window.setTimeout(() => setRenderedToast(null), 160);
    return () => window.clearTimeout(timer);
  }, [latestToast]);

  const isToastVisible = Boolean(latestToast);

  const [zoomHudVisible, setZoomHudVisible] = useState(false);
  const [zoomHudRendered, setZoomHudRendered] = useState(false);
  const zoomHudHoveredRef = useRef(false);
  const zoomHudTimerRef = useRef<number | null>(null);

  const scheduleZoomHudHide = useCallback(() => {
    if (zoomHudTimerRef.current !== null) {
      window.clearTimeout(zoomHudTimerRef.current);
    }
    zoomHudTimerRef.current = window.setTimeout(() => {
      zoomHudTimerRef.current = null;
      if (!zoomHudHoveredRef.current) {
        setZoomHudVisible(false);
      }
    }, 1500);
  }, []);

  useEffect(() => {
    if (zoomHudTick === 0) return;
    setZoomHudRendered(true);
    setZoomHudVisible(true);
    scheduleZoomHudHide();
  }, [zoomHudTick, scheduleZoomHudHide]);

  useEffect(() => {
    if (isToastVisible) {
      zoomHudHoveredRef.current = false;
      setZoomHudVisible(false);
    }
  }, [isToastVisible]);

  useEffect(() => {
    if (zoomHudVisible) return;
    zoomHudHoveredRef.current = false;
    const timer = window.setTimeout(() => setZoomHudRendered(false), 160);
    return () => window.clearTimeout(timer);
  }, [zoomHudVisible]);

  useEffect(() => {
    return () => {
      if (zoomHudTimerRef.current !== null) {
        window.clearTimeout(zoomHudTimerRef.current);
      }
    };
  }, []);

  const isZoomHudShown = zoomHudVisible && !isToastVisible;
  const hideBrandTitle = Boolean(
    latestToast || renderedToast || zoomHudVisible || zoomHudRendered
  );

  // Global keyboard shortcuts: Esc, ⌘N, ⌘,, ⌘↵, ⌘1..9
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLoadingAccounts || requiresAuth) return;

      const meta = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (e.key === "Escape") {
        if (accountMenuOpen) {
          setAccountMenuOpen(false);
          return;
        }
        if (detailToast) {
          setDetailToast(null);
          return;
        }
        if (e.defaultPrevented) return;
        if (effectiveMode === "console") {
          closeConsole();
        } else if (effectiveMode === "players") {
          const social = useSocialStore.getState();
          if (social.subView === "pack_detail") {
            social.closePackDetail();
          }
        } else if (
          effectiveMode === "add_account" ||
          effectiveMode === "profile_settings"
        ) {
          closeProfileOverlay();
        } else if (effectiveMode === "game_settings") {
          closeGameSettings();
        } else if (
          effectiveMode === "instance_settings" ||
          effectiveMode === "add_mods"
        ) {
          setPanelMode("overview");
        } else if (
          (effectiveMode === "create_instance" ||
            effectiveMode === "modpack_import") &&
          sortedInstances.length > 0
        ) {
          setPanelMode("overview");
        }
        return;
      }

      if (!meta) return;

      if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        setAccountMenuOpen(false);
        setPanelMode("create_instance");
        return;
      }

      if (e.key === ",") {
        e.preventDefault();
        setAccountMenuOpen(false);
        toggleProfileSettings();
        return;
      }

      if (e.key === "Enter" && !isEditable) {
        if (
          effectiveMode === "overview" &&
          selectedInstance &&
          !sessions[selectedInstance.id]
        ) {
          e.preventDefault();
          const cachedMods =
            queryClient.getQueryData<
              Awaited<ReturnType<typeof riftApi.listInstanceMods>>
            >(["instance-mods", selectedInstance.id]) ?? [];
          launchInstanceSession(selectedInstance, activeAccount, cachedMods);
        }
        return;
      }

      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const targetInst = sortedInstances[idx];
        if (targetInst) {
          e.preventDefault();
          setAccountMenuOpen(false);
          selectInstance(targetInst.id);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isLoadingAccounts,
    requiresAuth,
    accountMenuOpen,
    detailToast,
    effectiveMode,
    selectedInstance,
    sessions,
    sortedInstances,
    activeAccount,
    queryClient,
    closeConsole,
    closeProfileOverlay,
    closeGameSettings,
    setPanelMode,
    toggleProfileSettings,
    selectInstance,
  ]);

  const handleCopyToast = async (toast: ToastItem) => {
    try {
      await navigator.clipboard.writeText(toast.detail ?? toast.message);
      pushToast(t("copied"));
    } catch {
      // ignore
    }
  };

  const settingsShortcut =
    platform?.os === "windows" || platform?.os === "linux" ? "Ctrl," : "⌘,";
  const modKeyPrefix =
    platform?.os === "windows" || platform?.os === "linux" ? "Ctrl+" : "⌘";
  const showCustomWindowControls =
    isTauriRuntime() &&
    (platform?.os === "windows" || platform?.os === "linux");

  const [isWindowMaximized, setIsWindowMaximized] = useState(false);

  useEffect(() => {
    if (!showCustomWindowControls) return;
    let active = true;
    let unlistenResize: (() => void) | undefined;
    const win = getCurrentWindow();

    const syncMax = () => {
      void win
        .isMaximized()
        .then((val) => {
          if (active) setIsWindowMaximized(val);
        })
        .catch(() => {});
    };
    syncMax();

    void win
      .onResized(() => {
        syncMax();
      })
      .then((fn) => {
        if (active) unlistenResize = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      active = false;
      unlistenResize?.();
    };
  }, [showCustomWindowControls]);

  const handleMinimizeWindow = () => {
    void getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximizeWindow = () => {
    void getCurrentWindow()
      .toggleMaximize()
      .then(() => getCurrentWindow().isMaximized())
      .then((val) => setIsWindowMaximized(val))
      .catch(() => {});
  };

  const handleCloseWindow = () => {
    void getCurrentWindow().close().catch(() => {});
  };

  return (
    <div className="h-full w-full bg-(--bg-canvas) flex flex-col overflow-hidden">
      {/* Headerless drag strip: macOS traffic lights on left, centered "rift" / toast / zoom HUD, Windows & Linux custom controls on right */}
      <div
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if (!showCustomWindowControls) return;
          const target = e.target as HTMLElement;
          if (target.closest("button")) return;
          handleToggleMaximizeWindow();
        }}
        style={{ height: "max(2.75rem, calc(44px / var(--app-zoom, 1)))" }}
        className="relative shrink-0 px-3.5 flex items-center justify-end"
      >
        <span
          data-tauri-drag-region
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[13px] font-medium tracking-tight text-(color:--text-secondary) transition-opacity ${
            hideBrandTitle ? "opacity-0 duration-0" : "opacity-100 duration-150"
          }`}
        >
          rift
        </span>

        {zoomHudRendered && !renderedToast && (
          <div
            className={`pointer-events-none absolute inset-0 z-40 flex items-center justify-center transition-opacity duration-150 ${
              isZoomHudShown ? "opacity-100" : "opacity-0"
            }`}
          >
            <div
              onMouseEnter={() => {
                zoomHudHoveredRef.current = true;
                if (zoomHudTimerRef.current !== null) {
                  window.clearTimeout(zoomHudTimerRef.current);
                  zoomHudTimerRef.current = null;
                }
              }}
              onMouseLeave={() => {
                zoomHudHoveredRef.current = false;
                scheduleZoomHudHide();
              }}
              className={`toast-enter h-7 px-1.5 rounded-full text-white/85 text-[12px] font-medium flex items-center gap-0.5 hover:bg-white/[0.04] transition-colors ${
                isZoomHudShown ? "pointer-events-auto" : "pointer-events-none"
              }`}
            >
              <button
                type="button"
                onClick={() => zoomOut()}
                disabled={uiScale <= MIN_UI_SCALE}
                title={`${t("zoomOut")} (${modKeyPrefix}−)`}
                aria-label={t("zoomOut")}
                className="w-5 h-5 rounded-md flex items-center justify-center text-white/45 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => resetUiScale()}
                disabled={uiScale === DEFAULT_UI_SCALE}
                title={
                  uiScale === DEFAULT_UI_SCALE
                    ? formatUiScalePercent(DEFAULT_UI_SCALE)
                    : `${t("zoomReset")} (${modKeyPrefix}0)`
                }
                aria-label={t("zoomReset")}
                className={`h-5 px-1.5 rounded-md tabular-nums text-[12px] leading-none transition-colors ${
                  uiScale === DEFAULT_UI_SCALE
                    ? "text-white/80 cursor-default"
                    : "text-white/90 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                }`}
              >
                {formatUiScalePercent(uiScale)}
              </button>
              <button
                type="button"
                onClick={() => zoomIn()}
                disabled={uiScale >= MAX_UI_SCALE}
                title={`${t("zoomIn")} (${modKeyPrefix}+)`}
                aria-label={t("zoomIn")}
                className="w-5 h-5 rounded-md flex items-center justify-center text-white/45 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {renderedToast && (
          <div
            className={`pointer-events-none absolute inset-0 z-40 flex items-center justify-center px-[max(140px,calc(150px/var(--app-zoom,1)))] transition-opacity duration-150 ${
              isToastVisible ? "opacity-100" : "opacity-0"
            }`}
          >
            {renderedToast.tone === "error" ? (
              <div
                key={renderedToast.id}
                className={`toast-enter status-aura-error status-error-group h-7 px-3.5 rounded-full text-red-200/95 text-[12.5px] font-medium flex items-center gap-1.5 max-w-[min(520px,100%)] transition-colors ${
                  isToastVisible ? "pointer-events-auto" : "pointer-events-none"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-red-400 shadow-[0_0_9px_rgba(248,113,113,0.95)] shrink-0" />
                <button
                  type="button"
                  onClick={() => setDetailToast(renderedToast)}
                  title={t("details")}
                  className="truncate leading-none hover:text-red-100 transition-colors cursor-pointer min-w-0"
                >
                  {renderedToast.message}
                </button>
                <div className="status-error-actions flex items-center gap-1 shrink-0">
                  <span className="w-px h-3 bg-red-300/20 mx-0.5 shrink-0" />
                  <button
                    type="button"
                    onClick={() => setDetailToast(renderedToast)}
                    className="h-5 px-1.5 rounded-md hover:bg-red-400/15 text-[11.5px] font-normal text-red-300/80 hover:text-red-100 transition-colors cursor-pointer shrink-0"
                  >
                    {t("details")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyToast(renderedToast)}
                    title={t("copy")}
                    aria-label={t("copy")}
                    className="w-5 h-5 rounded-md hover:bg-red-400/15 flex items-center justify-center text-red-300/65 hover:text-red-100 transition-colors cursor-pointer shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(renderedToast.id)}
                  title={t("dismiss")}
                  aria-label={t("dismiss")}
                  className="w-5 h-5 rounded-md hover:bg-red-400/15 flex items-center justify-center text-red-300/50 hover:text-red-100 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                key={renderedToast.id}
                type="button"
                onClick={() => dismissToast(renderedToast.id)}
                title={t("dismiss")}
                className={`toast-enter status-aura-neutral h-7 px-4 rounded-full text-[12.5px] font-medium text-white/88 hover:text-white flex items-center gap-1.5 max-w-[min(460px,100%)] transition-colors cursor-pointer ${
                  isToastVisible ? "pointer-events-auto" : "pointer-events-none"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-accent-text shadow-[0_0_8px_var(--accent)] shrink-0" />
                <span className="truncate leading-none">
                  {renderedToast.message}
                </span>
              </button>
            )}
          </div>
        )}

        {showCustomWindowControls && (
          <div className="relative z-50 flex items-center gap-1 -mr-1">
            <button
              type="button"
              onClick={handleMinimizeWindow}
              title={t("windowMinimize")}
              aria-label={t("windowMinimize")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleMaximizeWindow}
              title={isWindowMaximized ? t("windowRestore") : t("windowMaximize")}
              aria-label={isWindowMaximized ? t("windowRestore") : t("windowMaximize")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <WindowMaximize className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleCloseWindow}
              title={t("windowClose")}
              aria-label={t("windowClose")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-white hover:bg-danger/90 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main layout: Left NavRail + Context Panel + Main Workspace */}
      <div className="flex-1 min-h-0 px-3 pb-3 flex">
        <div
          aria-hidden={!showRail}
          inert={!showRail}
          className={`h-full shrink-0 transition-[width,margin,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            showRail
              ? "w-[50px] mr-2.5 opacity-100"
              : "w-0 mr-0 overflow-hidden opacity-0 pointer-events-none"
          }`}
        >
          <NavRail
            effectiveMode={effectiveMode}
            accounts={accounts}
            activeAccount={activeAccount}
            hasInstances={hasInstances}
            hasActiveImports={activeModpackImports.length > 0}
            settingsShortcut={settingsShortcut}
            accountMenuOpen={accountMenuOpen}
            setAccountMenuOpen={setAccountMenuOpen}
          />
        </div>

        <div
          aria-hidden={!showSidebar}
          inert={!showSidebar}
          className={`h-full shrink-0 overflow-hidden transition-[width,margin,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            showSidebar
              ? "w-[188px] min-[760px]:w-[218px] mr-2.5 opacity-100"
              : "w-0 mr-0 opacity-0 pointer-events-none"
          }`}
        >
          {showSkinsSidebar ? (
            <SkinsSidebar activeAccount={activeAccount} />
          ) : showScreenshotsSidebar ? (
            <ScreenshotsSidebar instances={instances} />
          ) : showPlayersSidebar ? (
            <PlayersSidebar activeAccount={activeAccount} />
          ) : (
            <VersionSidebar
              instances={instances}
              isLoading={isLoading}
              effectiveMode={effectiveMode}
              activeAccount={activeAccount}
            />
          )}
        </div>

        {/* Right panel */}
        <section className="@container flex-1 min-w-0 h-full rounded-2xl bg-(--bg-panel) overflow-hidden p-4">
          <div key={viewKey} className="h-full view-enter">
            {isLoadingAccounts ? (
              <div className="h-full flex flex-col gap-3 animate-pulse">
                <div className="pb-3.5 border-b border-(--border-subtle) flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-white/[0.04]" />
                    <div className="space-y-2">
                      <div className="h-4 w-36 rounded-md bg-white/[0.05]" />
                      <div className="h-3 w-44 rounded-md bg-white/[0.03]" />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="h-9 w-20 rounded-xl bg-white/[0.05]" />
                    <div className="w-9 h-9 rounded-xl bg-white/[0.03]" />
                    <div className="w-9 h-9 rounded-xl bg-white/[0.03]" />
                  </div>
                </div>
                <div className="flex-1 rounded-xl bg-white/[0.02]" />
              </div>
            ) : requiresAuth ? (
              <AuthView
                isInitial
                onAuthenticated={() =>
                  setPanelMode(
                    hasInstances ? "overview" : "create_instance"
                  )
                }
              />
            ) : (
              <>
                {effectiveMode === "add_account" && (
                  <AuthView
                    isInitial={false}
                    onCancel={closeProfileOverlay}
                    onAuthenticated={closeProfileOverlay}
                  />
                )}
                {effectiveMode === "profile_settings" && <ProfileSettingsView />}
                {effectiveMode === "skins" && (
                  <SkinsView activeAccount={activeAccount} />
                )}
                {effectiveMode === "screenshots" && (
                  <ScreenshotsView instances={instances} />
                )}
                {effectiveMode === "players" && (
                  <PlayersView
                    activeAccount={activeAccount}
                    accounts={accounts}
                    instances={instances}
                  />
                )}
                {effectiveMode === "console" && <ConsoleView />}
                {effectiveMode === "create_instance" && (
                  <CreateInstanceView
                    versions={versions}
                    isLoadingVersions={isLoadingVersions}
                    onRefreshVersions={handleRefreshVersions}
                    canGoBack={instances.length > 0}
                  />
                )}
                {effectiveMode === "modpack_import" &&
                  selectedModpackImport && (
                    <ModpackImportProgressView
                      title={selectedModpackImport.title}
                      subtitle={selectedModpackImport.subtitle}
                      iconSrc={selectedModpackImport.iconSrc}
                      loader={selectedModpackImport.loader}
                      progress={selectedModpackImport.progress}
                      cancelling={selectedModpackImport.cancelling}
                      canGoBack={instances.length > 0}
                      onBack={() => setPanelMode("overview")}
                      onCancel={() =>
                        cancelActiveModpackImport(selectedModpackImport.importId)
                      }
                    />
                  )}
                {effectiveMode === "game_settings" && (
                  <GlobalMcSettingsView instances={instances} />
                )}
                {effectiveMode === "instance_settings" && selectedInstance && (
                  <InstanceSettingsView
                    key={selectedInstance.id}
                    instance={selectedInstance}
                  />
                )}
                {effectiveMode === "add_mods" && selectedInstance && (
                  <ModCatalogView instance={selectedInstance} />
                )}
                {effectiveMode === "overview" && selectedInstance && (
                  <InstanceOverview instance={selectedInstance} />
                )}
              </>
            )}
          </div>
        </section>
      </div>

      {/* Floating auto-update status pill */}
      {!updateDismissed &&
        (updateStatus === "available" ||
          updateStatus === "downloading" ||
          updateStatus === "ready" ||
          updateStatus === "installing") &&
        updateVersion && (
          <div className="fixed bottom-4 right-4 z-50 w-[300px] rounded-2xl bg-[#181a1e]/95 backdrop-blur-xl border border-white/[0.1] shadow-[0_18px_48px_rgba(0,0,0,0.55)] p-3.5 space-y-2.5 popover-enter">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-white flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full bg-accent shrink-0 ${
                      updateStatus === "downloading" ||
                      updateStatus === "installing"
                        ? "animate-pulse"
                        : ""
                    }`}
                  />
                  <span className="truncate">Rift v{updateVersion}</span>
                </div>
                <div className="text-[11px] text-white/55 mt-0.5">
                  {updateStatus === "downloading"
                    ? updateTotalBytes
                      ? `${t("updateDownloading")} ${Math.min(
                          100,
                          Math.round(
                            (updateDownloadedBytes / updateTotalBytes) * 100
                          )
                        )}%`
                      : t("updateDownloading")
                    : updateStatus === "ready" && updateWaitingForGame
                      ? t("updateReadyWaitingGame")
                      : updateStatus === "installing" ||
                          updateStatus === "ready"
                        ? t("updateInstalling")
                        : t("updateBannerSubtitle")}
                </div>
              </div>
              {updateStatus === "available" && (
                <button
                  type="button"
                  onClick={dismissUpdateBanner}
                  aria-label={t("dismiss")}
                  className="w-6 h-6 rounded-lg flex items-center justify-center text-white/40 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {updateStatus === "available" ? (
              <button
                type="button"
                onClick={() => void installUpdate()}
                className="w-full h-8 rounded-xl bg-accent hover:bg-accent-hover text-on-accent text-[12px] font-semibold btn-bevel inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t("updateInstallRestartBtn")}</span>
              </button>
            ) : updateStatus === "ready" && updateWaitingForGame ? (
              <button
                type="button"
                onClick={() => void applyReadyUpdate({ force: true })}
                className="w-full h-7 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-white/85 hover:text-white text-[11.5px] font-medium inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                {t("updateRestartNowBtn")}
              </button>
            ) : (
              <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-accent transition-[width] duration-150"
                  style={{
                    width:
                      updateStatus === "installing" || updateStatus === "ready"
                        ? "100%"
                        : updateTotalBytes && updateTotalBytes > 0
                          ? `${Math.min(
                              100,
                              Math.round(
                                (updateDownloadedBytes / updateTotalBytes) * 100
                              )
                            )}%`
                          : "35%",
                  }}
                />
              </div>
            )}
          </div>
        )}

      {/* Error detail modal */}
      {detailToast &&
        createPortal(
          <div className={MODAL_BACKDROP}>
            <div
              role="dialog"
              aria-modal="true"
              className={`${MODAL_CARD} w-full max-w-[440px] border-red-400/25 p-4 space-y-3 popover-enter`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-red-300 text-[13.5px] font-semibold">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{detailToast.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailToast(null)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <pre className="max-h-48 overflow-auto rounded-xl bg-(--bg-recessed) border border-(--border-subtle) p-3 text-[11.5px] font-mono text-(color:--text-secondary) whitespace-pre-wrap break-words select-text">
                {detailToast.detail ?? detailToast.message}
              </pre>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyToast(detailToast)}
                  className={BTN_SECONDARY_SM}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{t("copy")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dismissToast(detailToast.id);
                    setDetailToast(null);
                  }}
                  className={BTN_SECONDARY_SM}
                >
                  {t("close")}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
