import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AlertCircle,
  Copy,
  Minus,
  WindowMaximize,
  X,
} from "@/shared/ui/icons";
import { BTN_SECONDARY_SM, MODAL_BACKDROP, MODAL_CARD } from "@/shared/ui/ui";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  applyThemeToDocument,
  applyWindowTransparencyToDocument,
  normalizeAppTheme,
  resolveTheme,
  subscribeSystemTheme,
} from "@/shared/theme";
import type { Instance, ModpackImportProgressEvent } from "@/shared/types";
import { applyUiScaleToRuntime } from "@/shared/zoom";
import { observeSmoothReflowRoot } from "@/shared/smoothReflow";
import { launchInstanceSession, type LaunchEventPayload } from "@/app/launch";
import { cancelActiveModpackImport } from "@/app/modpackImport";
import { useLauncherStore, useT } from "@/app/store";
import { NavRail, isInstancesSectionMode } from "@/app/NavRail";
import { TitlebarDownloads } from "./TitlebarDownloads";
import { TitlebarHistory } from "./TitlebarHistory";
import { AuthZoomHud, TitlebarSearch } from "./TitlebarSearch";
import { TitlebarNotificationCenter } from "@/app/TitlebarNotificationCenter";
import {
  VersionSidebar,
  sortInstancesFavoritesFirst,
} from "@/app/VersionSidebar";
import { InstanceDragOverlay } from "@/app/InstanceDragOverlay";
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
import { FeedView } from "@/features/panel/FeedView";
import { PlayersSidebar } from "@/features/players/PlayersSidebar";
import { useCompanionBridge } from "@/features/players/companionBridge";
import { useCompanionUpdateNotifier } from "@/features/panel/useCompanionStatus";
import { useSocialStore } from "@/features/players/socialStore";
import {
  computeNavMotion,
  getModeDepth,
  getNavSection,
  getPendingNavMotion,
  getSidebarKind,
  type NavSnapshot,
  type ViewMotion,
} from "@/shared/viewTransition";
import {
  startAutoUpdateLoop,
  useUpdaterStore,
} from "@/shared/updater/updaterStore";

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
  const theme = useLauncherStore((s) => s.theme);
  const resolvedTheme = useLauncherStore((s) => s.resolvedTheme);
  const setTheme = useLauncherStore((s) => s.setTheme);
  const setResolvedTheme = useLauncherStore((s) => s.setResolvedTheme);
  const windowTransparency = useLauncherStore((s) => s.windowTransparency);
  const setWindowTransparency = useLauncherStore((s) => s.setWindowTransparency);
  const hydrateUiScale = useLauncherStore((s) => s.hydrateUiScale);
  const toasts = useLauncherStore((s) => s.toasts);
  const dismissToast = useLauncherStore((s) => s.dismissToast);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const notificationCenterOpen = useLauncherStore(
    (s) => s.notificationCenterOpen
  );
  const setNotificationCenterOpen = useLauncherStore(
    (s) => s.setNotificationCenterOpen
  );

  const updateStatus = useUpdaterStore((s) => s.status);
  const applyReadyUpdate = useUpdaterStore((s) => s.applyReadyUpdate);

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
  const workspaceSectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = workspaceSectionRef.current;
    if (!el) return;
    return observeSmoothReflowRoot(el);
  }, []);
  const hydratedThemeRef = useRef(false);
  const hydratedTransparencyRef = useRef(false);

  useLayoutEffect(() => {
    if (!hydratedThemeRef.current && settings?.theme) {
      const normalized = normalizeAppTheme(settings.theme);
      if (normalized) {
        hydratedThemeRef.current = true;
        setTheme(normalized);
      }
    }
  }, [settings?.theme, setTheme]);

  useLayoutEffect(() => {
    if (
      !hydratedTransparencyRef.current &&
      typeof settings?.windowTransparency === "boolean"
    ) {
      hydratedTransparencyRef.current = true;
      setWindowTransparency(settings.windowTransparency);
    }
  }, [settings?.windowTransparency, setWindowTransparency]);

  useLayoutEffect(() => {
    applyWindowTransparencyToDocument(windowTransparency, platform?.os);
  }, [windowTransparency, platform?.os]);

  useEffect(() => {
    if (theme !== "system") return;
    setResolvedTheme(resolveTheme("system"));
    return subscribeSystemTheme((next) => {
      setResolvedTheme(next);
    });
  }, [theme, setResolvedTheme]);

  useLayoutEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  // Ensure initial UI scale is applied on mount (e.g. browser preview or fresh reload)
  useEffect(() => {
    void applyUiScaleToRuntime(useLauncherStore.getState().uiScale, { animate: false });
  }, []);

  // Silent automatic check & background download for Rift Launcher updates
  // (at startup, every 5 minutes, on reconnect, and with backoff retries on failure)
  useEffect(() => {
    return startAutoUpdateLoop();
  }, []);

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
  // Watch bundled Rift Companion JAR for new builds and alert when existing instances are outdated
  useCompanionUpdateNotifier();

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
              : panelMode === "feed"
                ? "feed"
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
    (hasInstances || activeModpackImports.length > 0);
  const showSkinsSidebar = hasAccounts && effectiveMode === "skins";
  const showScreenshotsSidebar = hasAccounts && effectiveMode === "screenshots";
  const showPlayersSidebar = hasAccounts && effectiveMode === "players";
  const showSidebar =
    showInstancesSidebar ||
    showSkinsSidebar ||
    showScreenshotsSidebar ||
    showPlayersSidebar;

  const sidebarKind = getSidebarKind(effectiveMode);
  const lastVisibleSidebarKindRef = useRef(sidebarKind);
  if (showSidebar) {
    lastVisibleSidebarKindRef.current = sidebarKind;
  }
  const renderedSidebarKind = lastVisibleSidebarKindRef.current;

  const sortedInstanceIds = useMemo(
    () => sortedInstances.map((inst) => inst.id),
    [sortedInstances]
  );
  const pendingNav = getPendingNavMotion();
  const nextNavSnapshot: NavSnapshot = {
    viewKey,
    section: getNavSection(effectiveMode),
    depth: getModeDepth(effectiveMode),
    instanceId: selectedInstance?.id ?? null,
    navSeq: pendingNav.seq,
  };

  const prevNavSnapshotRef = useRef<NavSnapshot | null>(null);
  const panelMotionRef = useRef<{ key: string; motion: ViewMotion }>({
    key: viewKey,
    motion: "fade",
  });
  const instanceMotionRef = useRef<{ key: string | null; motion: ViewMotion }>({
    key: nextNavSnapshot.instanceId,
    motion: "none",
  });

  const computedMotion = computeNavMotion(
    prevNavSnapshotRef.current,
    nextNavSnapshot,
    sortedInstanceIds,
    pendingNav
  );

  // Latch each surface's motion until its own key changes so unrelated re-renders
  // (query updates, session ticks, toasts) never strip an in-flight animation.
  if (panelMotionRef.current.key !== viewKey) {
    panelMotionRef.current = { key: viewKey, motion: computedMotion.panelMotion };
    instanceMotionRef.current = {
      key: nextNavSnapshot.instanceId,
      motion: "none",
    };
  } else if (instanceMotionRef.current.key !== nextNavSnapshot.instanceId) {
    instanceMotionRef.current = {
      key: nextNavSnapshot.instanceId,
      motion: computedMotion.instanceMotion,
    };
  }

  const panelMotion = panelMotionRef.current.motion;
  const instanceMotion = instanceMotionRef.current.motion;

  useLayoutEffect(() => {
    prevNavSnapshotRef.current = nextNavSnapshot;
  });

  // Account popover open state (shared with NavRail & global keyboard shortcuts)
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const [detailError, setDetailError] = useState<{
    id: string;
    message: string;
    detail?: string;
  } | null>(null);

  const [tool, setTool] = useState<"search" | "downloads" | null>(null);
  const searchOpen = tool === "search";
  const isToastVisible = toasts.length > 0 && !notificationCenterOpen && !searchOpen;

  const openSearch = useCallback(() => {
    setAccountMenuOpen(false);
    setNotificationCenterOpen(false);
    setTool("search");
  }, [setNotificationCenterOpen]);

  useEffect(() => {
    setTool(null);
  }, [activeAccount?.id]);

  // Close open titlebar popovers when zoom HUD triggers without re-rendering App on every zoom tick.
  useEffect(() => {
    let prevTick = useLauncherStore.getState().zoomHudTick;
    return useLauncherStore.subscribe((state) => {
      if (state.zoomHudTick !== prevTick) {
        prevTick = state.zoomHudTick;
        setTool((curr) => (curr === null ? curr : null));
      }
    });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.code === "KeyK" && hasAccounts &&
          !document.querySelector('[aria-modal="true"]')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        openSearch();
      } else if (event.key === "Escape" && (tool || notificationCenterOpen)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setTool(null);
        setNotificationCenterOpen(false);
      }
    };
    const closeOutside = (event: Event) => {
      const target = (event.target as Element).closest?.("[data-titlebar-tool]");
      if (target?.getAttribute("data-titlebar-tool") === "search") return;
      if (tool && target?.getAttribute("data-titlebar-tool") !== tool) setTool(null);
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside, true);
    };
  }, [hasAccounts, tool, notificationCenterOpen, setNotificationCenterOpen, openSearch]);

  // Global keyboard shortcuts: Esc, ⌘N, ⌘,, ⌘↵, ⌘1..9
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLoadingAccounts || requiresAuth || e.defaultPrevented) return;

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
        if (detailError) {
          setDetailError(null);
          return;
        }
        if (effectiveMode === "console") {
          closeConsole();
        } else if (effectiveMode === "feed") {
          const launcher = useLauncherStore.getState();
          if (launcher.feedPostId) {
            launcher.setFeedPostId(null);
          }
        } else if (effectiveMode === "players") {
          const social = useSocialStore.getState();
          if (social.subView === "pack_detail") {
            social.closePackDetail();
          } else if (social.subView === "post_detail") {
            social.closePostDetail();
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
    detailError,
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

  const handleCopyText = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        pushToast(t("copied"));
      } catch {
        // ignore
      }
    },
    [pushToast, t]
  );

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
      {/* Tauri handles drag and double-click maximize on the exposed surface. */}
      <div
        data-tauri-drag-region
        data-mac={platform?.os === "macos" || !platform}
        className="rift-titlebar"
      >
        {activeAccount && loadedInstances && (
          <TitlebarHistory key={"history-" + activeAccount.id} mode={effectiveMode}
            instanceId={selectedInstance?.id ?? null} instances={sortedInstances} />
        )}
        {activeAccount && (
          <TitlebarSearch
            key={activeAccount.id}
            mac={platform?.os === "macos"}
            open={searchOpen}
            hidden={!searchOpen && isToastVisible}
            toastVisible={isToastVisible}
            modKeyPrefix={modKeyPrefix}
            onOpen={openSearch}
            onClose={() => setTool(null)}
            instances={sortedInstances}
            selected={selectedInstance}
            account={activeAccount}
          />
        )}
        <div className="titlebar-actions">
          {activeAccount && (
            <TitlebarDownloads instances={sortedInstances} open={tool === "downloads"}
              onToggle={() => {
                setNotificationCenterOpen(false);
                setTool(tool === "downloads" ? null : "downloads");
              }} />
          )}
          <TitlebarNotificationCenter
            searchOpen={searchOpen}
            onInspectError={(item) => setDetailError(item)}
            onCopyText={(text) => void handleCopyText(text)}
          />
        </div>

        {!activeAccount && (
          <AuthZoomHud
            toastVisible={isToastVisible}
            searchOpen={searchOpen}
            modKeyPrefix={modKeyPrefix}
          />
        )}

        {showCustomWindowControls && (
          <div className="titlebar-controls flex items-center gap-1">
            <button
              type="button"
              onClick={handleMinimizeWindow}
              title={t("windowMinimize")}
              aria-label={t("windowMinimize")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleMaximizeWindow}
              title={isWindowMaximized ? t("windowRestore") : t("windowMaximize")}
              aria-label={isWindowMaximized ? t("windowRestore") : t("windowMaximize")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer"
            >
              <WindowMaximize className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleCloseWindow}
              title={t("windowClose")}
              aria-label={t("windowClose")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-on-danger hover:bg-danger/90 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main layout: Left NavRail + Context Panel + Main Workspace */}
      <div className="workspace flex-1 min-h-0 px-3 pb-3 flex">
        <div className={showRail ? "h-full w-[50px] mr-2.5 shrink-0" : "hidden"}>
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

        {/* Keep the last sidebar mounted to preserve its scroll position in settings. */}
        <div
          aria-hidden={!showSidebar}
          inert={!showSidebar}
          className={`h-full shrink-0 ${showSidebar ? "mr-2.5" : "invisible w-0 overflow-hidden"}`}
        >
          <div className="w-[212px] h-full rounded-2xl bg-(--bg-panel) panel-surface overflow-hidden">
            {renderedSidebarKind === "skins" ? (
              <SkinsSidebar activeAccount={activeAccount} />
            ) : renderedSidebarKind === "screenshots" ? (
              <ScreenshotsSidebar instances={instances} />
            ) : renderedSidebarKind === "players" ? (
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
        </div>

        {/* Right panel */}
        <section
          ref={workspaceSectionRef}
          className={`@container flex-1 min-w-0 h-full rounded-2xl bg-(--bg-panel) panel-surface overflow-hidden ${
            effectiveMode === "players" || effectiveMode === "feed" ? "" : "p-4"
          }`}
        >
          <div
            key={viewKey}
            data-view-motion={panelMotion === "none" ? undefined : panelMotion}
            className="h-full"
          >
            {isLoadingAccounts ? (
              <div className="h-full flex flex-col gap-3 animate-pulse">
                <div className="pb-3.5 border-b border-(--border-subtle) flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-ink/[0.05]" />
                    <div className="space-y-2">
                      <div className="h-4 w-36 rounded-md bg-ink/[0.06]" />
                      <div className="h-3 w-44 rounded-md bg-ink/[0.04]" />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="h-9 w-20 rounded-xl bg-ink/[0.06]" />
                    <div className="w-9 h-9 rounded-xl bg-ink/[0.04]" />
                    <div className="w-9 h-9 rounded-xl bg-ink/[0.04]" />
                  </div>
                </div>
                <div className="flex-1 rounded-xl bg-ink/[0.025]" />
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
                {effectiveMode === "feed" && (
                  <FeedView activeAccount={activeAccount} />
                )}
                {effectiveMode === "console" && <ConsoleView />}
                {effectiveMode === "create_instance" && (
                  <CreateInstanceView
                    versions={versions}
                    isLoadingVersions={isLoadingVersions}
                    onRefreshVersions={handleRefreshVersions}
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
                  <div
                    key={selectedInstance.id}
                    data-view-motion={instanceMotion === "none" ? undefined : instanceMotion}
                    className="h-full"
                  >
                    <InstanceSettingsView instance={selectedInstance} />
                  </div>
                )}
                {effectiveMode === "add_mods" && selectedInstance && (
                  <ModCatalogView instance={selectedInstance} />
                )}
                {effectiveMode === "overview" && selectedInstance && (
                  <InstanceOverview
                    instance={selectedInstance}
                    instanceMotion={instanceMotion}
                  />
                )}
              </>
            )}
          </div>
        </section>
      </div>

      {/* Error detail modal */}
      <InstanceDragOverlay />
      {detailError &&
        createPortal(
          <div className={MODAL_BACKDROP} style={{ zIndex: 85 }}>
            <div
              role="dialog"
              aria-modal="true"
              className={`${MODAL_CARD} w-full max-w-[440px] border-red-400/25 p-4 space-y-3 popover-enter`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-tone-danger text-[13.5px] font-semibold">
                  <AlertCircle className="w-4 h-4 text-tone-danger-icon shrink-0" />
                  <span>{detailError.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailError(null)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <pre className="max-h-48 overflow-auto rounded-xl bg-(--bg-recessed) border border-(--border-subtle) p-3 text-[11.5px] font-mono text-(color:--text-secondary) whitespace-pre-wrap break-words select-text">
                {detailError.detail ?? detailError.message}
              </pre>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(
                      detailError.detail ?? detailError.message
                    )
                  }
                  className={BTN_SECONDARY_SM}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{t("copy")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dismissToast(detailError.id);
                    setDetailError(null);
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
