import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { FilterIcon } from "@solar-icons/react/linear/filter";
import { MagnifierIcon } from "@solar-icons/react/linear/magnifier";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Minus,
  Package,
  Play,
  Plus,
  Power,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  WifiOff,
  X,
} from "@/shared/ui/icons";
import { ContentEmptyState } from "@/shared/ui/ContentEmptyState";
import { resolveInstanceBanner } from "@/shared/ui/instanceBanner";
import {
  WALL_POST_TEXT_LAYOUT,
  sanitizeWallPostHtml,
} from "@/features/players/wallPostText";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_DANGER,
  BTN_DANGER_SM,
  BTN_PLAY,
  BTN_SECONDARY,
  BTN_SECONDARY_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
} from "@/shared/ui/ui";
import {
  SolarCompanionIcon,
  SolarFolderOpenIcon,
  SolarModsIcon,
  SolarResourcePacksIcon,
  SolarSettingsIcon,
  SolarShadersIcon,
  SolarTerminalIcon,
  SolarUploadIcon,
  SolarWorldsIcon,
  type SolarMenuIconProps,
} from "@/shared/ui/SolarMenuIcons";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  formatFileSize,
  formatPlaytime,
  formatRelativeDate,
  type TranslationKey,
} from "@/shared/i18n";
import type {
  InstalledMod,
  Instance,
  ModUpdateInfo,
  ModUpdateTarget,
} from "@/shared/types";
import {
  getLastLaunchOptions,
  launchInstanceSession,
  stopInstanceSession,
} from "@/app/launch";
import {
  useLauncherStore,
  useT,
  type InstanceOverviewTab,
} from "@/app/store";
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { formatElapsed } from "@/shared/time";
import { useConfirmShortcuts } from "@/shared/useConfirmShortcuts";
import {
  getFixedPoint,
  isZoomTransitionActive,
  subscribeZoomSettled,
} from "@/shared/zoom";
import { toggleContentSelection } from "@/features/panel/contentSelection";
import {
  InstalledPacksTab,
  WorldsTab,
} from "@/features/panel/InstanceContentTabs";
import {
  ConfirmMorphButton,
  ConfirmMorphIconButton,
  ConfirmMorphMenuItem,
} from "@/shared/ui/ConfirmMorphButton";
import {
  COMPANION_OVERVIEW_QUERY_KEY,
  formatCompanionVersionDiff,
  useCompanionMutations,
  useInstanceCompanionStatus,
} from "@/features/panel/useCompanionStatus";

interface InstanceOverviewProps {
  instance: Instance;
}

type ModFilter = "all" | "enabled" | "disabled";

const CONTENT_SECTION_CONFIG = {
  resourcepacks: {
    kind: "resourcepack",
    folder: "resourcepacks",
    browse: "resourcepacksBrowse",
    open: "openFolder",
  },
  shaderpacks: {
    kind: "shader",
    folder: "shaderpacks",
    browse: "shadersBrowse",
    open: "openFolder",
  },
  worlds: {
    kind: "world",
    folder: "saves",
    browse: "worldsBrowse",
    open: "openSaves",
  },
} as const;

const OVERVIEW_BUTTON_SIZE = 32;
const OVERVIEW_TOOL_SIZE = 28;
const OVERVIEW_GAP = 3;
const ACTION_GROUP_SPACING = 8 + 2 * OVERVIEW_GAP; // margin between groups plus both inset edges
const OVERVIEW_STYLE = {
  "--overview-button": `${OVERVIEW_BUTTON_SIZE}px`,
  "--overview-gap": `${OVERVIEW_GAP}px`,
} as React.CSSProperties;
const OVERVIEW_TOOL_STYLE = {
  "--overview-button": `${OVERVIEW_TOOL_SIZE}px`,
} as React.CSSProperties;

function actionWidth(count: number) {
  return count * OVERVIEW_TOOL_SIZE + Math.max(0, count - 1) * OVERVIEW_GAP;
}

const LAUNCH_BUTTON_SIZE = "h-[38px]! rounded-[11px]!";
const OVERVIEW_ICON_BUTTON =
  "overview-icon text-(color:--text-secondary) hover:text-(color:--text-primary)";
const FILTER_OPTION =
  "inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors text-(color:--text-secondary) hover:text-(color:--text-primary) aria-checked:text-accent-text aria-checked:font-medium";

function InstalledModIcon({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        onError={() => setFailed(true)}
        className="w-8 h-8 rounded-lg object-cover border border-(--border-subtle) shrink-0 bg-(--bg-recessed)"
      />
    );
  }

  return (
    <div className="w-8 h-8 rounded-lg bg-ink/[0.04] flex items-center justify-center shrink-0">
      <Package className="w-3.5 h-3.5 text-(color:--text-muted)/70" />
    </div>
  );
}

export function InstanceOverview({ instance }: InstanceOverviewProps) {
  const { t, lang } = useT();
  const instanceOverviewTab = useLauncherStore((s) => s.instanceOverviewTab);
  const setInstanceOverviewTab = useLauncherStore(
    (s) => s.setInstanceOverviewTab
  );
  const openContentCatalog = useLauncherStore((s) => s.openContentCatalog);
  const openInstanceSettings = useLauncherStore((s) => s.openInstanceSettings);
  const openProjectInCatalog = useLauncherStore((s) => s.openProjectInCatalog);
  const openConsole = useLauncherStore((s) => s.openConsole);
  const dismissCrashBanner = useLauncherStore((s) => s.dismissCrashBanner);
  const clearOfflineFallbackOffer = useLauncherStore(
    (s) => s.clearOfflineFallbackOffer
  );
  const pushToast = useLauncherStore((s) => s.pushToast);
  const activeSession = useLauncherStore((s) => s.sessions[instance.id]);
  const lastRun = useLauncherStore((s) => s.lastRuns[instance.id]);
  const offlineFallbackOffer = useLauncherStore(
    (s) => s.offlineFallbackOffers[instance.id]
  );
  const queryClient = useQueryClient();

  const isVanilla = instance.loader === "vanilla";
  const { status: companionStatus } = useInstanceCompanionStatus(instance.id);
  const isCompanionInstalled = Boolean(companionStatus?.installed);
  const availableTabs = useMemo<InstanceOverviewTab[]>(() => {
    if (isVanilla) {
      return ["worlds", "resourcepacks"];
    }
    return isCompanionInstalled
      ? ["companion", "mods", "resourcepacks", "shaderpacks", "worlds"]
      : ["mods", "resourcepacks", "shaderpacks", "worlds"];
  }, [isVanilla, isCompanionInstalled]);
  const activeTab: InstanceOverviewTab = availableTabs.includes(
    instanceOverviewTab
  )
    ? instanceOverviewTab
    : availableTabs[0];

  const [contentSearchByTab, setContentSearchByTab] = useState<
    Partial<Record<InstanceOverviewTab, string>>
  >({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchExpandMode, setSearchExpandMode] = useState<"inline" | "overlay">("inline");
  const searchExpandModeRef = useRef(searchExpandMode);
  searchExpandModeRef.current = searchExpandMode;
  const [searchInlineWidth, setSearchInlineWidth] = useState(0);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchShouldFocusRef = useRef(false);
  const searchRestoreFocusRef = useRef(false);
  const modSearch = contentSearchByTab.mods ?? "";
  const activeSearch = contentSearchByTab[activeTab] ?? "";
  const [modFilter, setModFilter] = useState<ModFilter>("all");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterOverflowOpen, setFilterOverflowOpen] = useState(false);
  const [filterExpandMode, setFilterExpandMode] = useState<"inline" | "dock">("inline");
  const [filterInlineWidth, setFilterInlineWidth] = useState(0);
  const filterOverflowTimerRef = useRef<number | null>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const filterInlineInnerRef = useRef<HTMLDivElement>(null);
  const filterDockRef = useRef<HTMLDivElement>(null);
  const tabRowRef = useRef<HTMLDivElement>(null);

  const [modUpdatesByFile, setModUpdatesByFile] = useState<
    Record<string, ModUpdateInfo>
  >({});
  const [updatingModFile, setUpdatingModFile] = useState<string | null>(null);
  const [dismissedModpackUpdateId, setDismissedModpackUpdateId] = useState<
    string | null
  >(null);

  const [selectedModFiles, setSelectedModFiles] = useState<Set<string>>(
    () => new Set()
  );
  const [confirmBulkModalOpen, setConfirmBulkModalOpen] = useState(false);
  const lastClickedModRef = useRef<string | null>(null);
  const lastSelectionActionRef = useRef<"select" | "deselect">("select");
  const selectedModFilesRef = useRef(selectedModFiles);
  selectedModFilesRef.current = selectedModFiles;
  const modsViewportRef = useRef<HTMLDivElement>(null);
  const modRowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);
  const cancelBulkDeleteBtnRef = useRef<HTMLButtonElement>(null);

  const [modContextMenu, setModContextMenu] = useState<{
    mod: InstalledMod;
    x: number;
    y: number;
  } | null>(null);
  const modContextMenuRef = useRef<HTMLDivElement>(null);

  const [isDraggingMods, setIsDraggingMods] = useState(false);

  const { installOrUpdateMutation: companionInstallMutation } =
    useCompanionMutations();
  const [companionUpdatePhase, setCompanionUpdatePhase] = useState<
    "idle" | "updating" | "done"
  >("idle");
  const [companionUpdateProgress, setCompanionUpdateProgress] = useState(0);
  const companionProgressTimerRef = useRef<number | null>(null);
  const companionDoneTimerRef = useRef<number | null>(null);

  const clearCompanionUpdateTimers = () => {
    if (companionProgressTimerRef.current !== null) {
      window.clearInterval(companionProgressTimerRef.current);
      companionProgressTimerRef.current = null;
    }
    if (companionDoneTimerRef.current !== null) {
      window.clearTimeout(companionDoneTimerRef.current);
      companionDoneTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearCompanionUpdateTimers();
    setCompanionUpdatePhase("idle");
    setCompanionUpdateProgress(0);
    return clearCompanionUpdateTimers;
  }, [instance.id]);

  const handleCompanionTabUpdate = () => {
    if (companionUpdatePhase !== "idle" || companionInstallMutation.isPending) {
      return;
    }
    clearCompanionUpdateTimers();
    setCompanionUpdatePhase("updating");
    setCompanionUpdateProgress(12);

    const startedAt = Date.now();
    companionProgressTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      // Smooth ease-out curve up to 90% while the backend installs/updates
      const next = Math.min(90, Math.round(12 + 78 * (1 - Math.exp(-elapsed / 650))));
      setCompanionUpdateProgress((prev) => (next > prev ? next : prev));
    }, 60);

    companionInstallMutation
      .mutateAsync(instance.id)
      .then(() => {
        if (companionProgressTimerRef.current !== null) {
          window.clearInterval(companionProgressTimerRef.current);
          companionProgressTimerRef.current = null;
        }
        setCompanionUpdateProgress(100);
        setCompanionUpdatePhase("done");
        companionDoneTimerRef.current = window.setTimeout(() => {
          setCompanionUpdatePhase("idle");
          setCompanionUpdateProgress(0);
          companionDoneTimerRef.current = null;
        }, 650);
      })
      .catch(() => {
        clearCompanionUpdateTimers();
        setCompanionUpdatePhase("idle");
        setCompanionUpdateProgress(0);
      });
  };

  const [descExpanded, setDescExpanded] = useState(false);
  const [descClamped, setDescClamped] = useState(false);
  const descRef = useRef<HTMLDivElement>(null);

  // Live timer & two-click stop arming for inline running state
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [confirmStopArmed, setConfirmStopArmed] = useState(false);
  const stopArmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    cleanupDragListenersRef.current?.();
    setContentSearchByTab({});
    setSearchOpen(false);
    searchShouldFocusRef.current = false;
    searchRestoreFocusRef.current = false;
    setModFilter("all");
    setFilterMenuOpen(false);
    setSelectedModFiles(new Set());
    setConfirmBulkModalOpen(false);
    setModContextMenu(null);
    lastClickedModRef.current = null;
    lastSelectionActionRef.current = "select";
    setDescExpanded(false);
    setConfirmStopArmed(false);
    setModUpdatesByFile({});
    setUpdatingModFile(null);
    setDismissedModpackUpdateId(null);
  }, [instance.id]);

  const searchTarget = useLauncherStore((s) => s.searchTarget);
  useEffect(() => {
    if (searchTarget?.view !== "mods") return;
    setContentSearchByTab((prev) => ({ ...prev, mods: searchTarget.value }));
    setModFilter("all");
    setSearchOpen(true);
    useLauncherStore.setState({ searchTarget: null });
  }, [searchTarget]);

  useEffect(() => {
    return () => {
      cleanupDragListenersRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (activeSession?.status !== "running") {
      setConfirmStopArmed(false);
      return;
    }
    setNowTs(Date.now());
    const id = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeSession?.status, activeSession?.startedAt]);

  useEffect(() => {
    return () => {
      if (stopArmTimerRef.current !== null) {
        window.clearTimeout(stopArmTimerRef.current);
      }
    };
  }, []);

  const customDescription = instance.description?.trim() ?? "";
  const sanitizedDescriptionHtml = useMemo(
    () =>
      customDescription
        ? sanitizeWallPostHtml(instance.descriptionHtml)
        : null,
    [customDescription, instance.descriptionHtml]
  );
  const resolvedBanner = useMemo(
    () => resolveInstanceBanner(instance),
    [instance]
  );

  const handleDescriptionClick = () => {
    if (!descClamped && !descExpanded) return;
    const selection = window.getSelection();
    if (
      selection &&
      !selection.isCollapsed &&
      selection.toString().length > 0
    ) {
      return;
    }
    setDescExpanded((v) => !v);
  };

  useEffect(() => {
    if (!customDescription) {
      setDescClamped(false);
      return;
    }
    if (descExpanded) return;

    const el = descRef.current;
    if (!el) return;

    let deferredCheck = false;
    const checkOverflow = () => {
      setDescClamped(el.scrollHeight > el.clientHeight + 1);
    };

    checkOverflow();
    const observer = new ResizeObserver(() => {
      if (isZoomTransitionActive()) {
        deferredCheck = true;
        return;
      }
      checkOverflow();
    });
    observer.observe(el);
    const unsubZoom = subscribeZoomSettled(() => {
      if (deferredCheck) {
        deferredCheck = false;
        checkOverflow();
      }
    });
    return () => {
      observer.disconnect();
      unsubZoom();
    };
  }, [customDescription, sanitizedDescriptionHtml, descExpanded]);

  const { data: accounts = [] } = useQuery({
    queryKey: ["accounts"],
    queryFn: riftApi.listAccounts,
  });

  const { data: platform } = useQuery({
    queryKey: ["platform"],
    queryFn: riftApi.getPlatformInfo,
  });
  const modKeyPrefix =
    platform?.os === "windows" || platform?.os === "linux" ? "Ctrl+" : "⌘";

  const activeAccount =
    accounts.find((a) => a.isActive) ?? accounts[0] ?? null;

  const { data: mods = [], refetch: refetchMods } = useQuery({
    queryKey: ["instance-mods", instance.id],
    queryFn: () => riftApi.listInstanceMods(instance.id),
    enabled: !isVanilla,
  });

  const { data: resourcepacks = [] } = useQuery({
    queryKey: ["instance-resourcepacks", instance.id],
    queryFn: () => riftApi.listInstanceResourcepacks(instance.id),
  });

  const { data: shaderpacks = [] } = useQuery({
    queryKey: ["instance-shaderpacks", instance.id],
    queryFn: () => riftApi.listInstanceShaderpacks(instance.id),
    enabled: !isVanilla,
  });

  const { data: worlds = [] } = useQuery({
    queryKey: ["instance-worlds", instance.id],
    queryFn: () => riftApi.listInstanceWorlds(instance.id),
  });

  const { data: diskLogFiles = [] } = useQuery({
    queryKey: ["instance-log-files", instance.id],
    queryFn: () => riftApi.listInstanceLogFiles(instance.id),
    staleTime: 15_000,
  });

  const { data: lastCrashDiagnostics = [] } = useQuery({
    queryKey: [
      "last-crash-diag",
      instance.id,
      lastRun?.finishedAt ?? 0,
      lastRun?.logs.length ?? 0,
    ],
    queryFn: () =>
      riftApi.analyzeLogText((lastRun?.logs ?? []).slice(-600).join("\n")),
    enabled: Boolean(
      !activeSession &&
        lastRun &&
        lastRun.exitCode !== 0 &&
        !lastRun.crashDismissed &&
        lastRun.logs.length > 0
    ),
    staleTime: Infinity,
  });

  const { data: modpackUpdate } = useQuery({
    queryKey: ["modpack-update", instance.id, instance.modpackVersionId],
    queryFn: () => riftApi.checkModpackUpdate(instance.id),
    enabled: Boolean(instance.modpackProjectId),
    staleTime: 1000 * 60 * 15,
    retry: 0,
  });

  const checkModUpdatesMutation = useMutation({
    mutationFn: () => riftApi.checkInstanceModUpdates(instance.id),
    onSuccess: (updates) => {
      void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
      const next: Record<string, ModUpdateInfo> = {};
      for (const u of updates) {
        next[u.fileName] = u;
      }
      setModUpdatesByFile(next);
      if (updates.length === 0) {
        pushToast(t("modsUpToDateToast"));
      }
    },
    onError: (err) => pushToast(err, "error"),
  });

  const updateModsMutation = useMutation({
    mutationFn: (targets: ModUpdateTarget[]) =>
      riftApi.updateInstanceMods(instance.id, targets),
    onSuccess: (res, targets) => {
      queryClient.setQueryData(["instance-mods", instance.id], res.mods);
      setModUpdatesByFile((prev) => {
        const next = { ...prev };
        for (const target of targets) {
          delete next[target.fileName];
        }
        return next;
      });
      setUpdatingModFile(null);
      if (res.updatedCount > 0) {
        pushToast(`${t("modsUpdatedToast")} ${res.updatedCount}`);
      }
      if (res.failed.length > 0) {
        pushToast(res.failed[0], "error");
      }
    },
    onError: (err) => {
      setUpdatingModFile(null);
      pushToast(err, "error");
    },
  });

  const availableModUpdates = useMemo(() => {
    const fileSet = new Set(mods.map((m) => m.fileName));
    return Object.values(modUpdatesByFile).filter((u) =>
      fileSet.has(u.fileName)
    );
  }, [modUpdatesByFile, mods]);
  const checkModUpdatesLabel = t(
    checkModUpdatesMutation.isPending ? "checkingModUpdates" : "checkModUpdates"
  );
  const updateAllModsLabel =
    updatingModFile === "__all__"
      ? t("updatingMods")
      : `${t("updateAllMods")} (${availableModUpdates.length})`;

  // Auto-refresh mods when window regains focus (eliminates manual refresh button)
  useEffect(() => {
    if (isVanilla) return;
    const onFocus = () => {
      void refetchMods();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [isVanilla, refetchMods]);

  const toggleModMutation = useMutation({
    mutationFn: (fileName: string) =>
      riftApi.toggleInstanceMod(instance.id, fileName),
    onMutate: async (fileName) => {
      const previous = queryClient.getQueryData<InstalledMod[]>([
        "instance-mods",
        instance.id,
      ]);
      if (previous) {
        queryClient.setQueryData<InstalledMod[]>(
          ["instance-mods", instance.id],
          previous.map((m) => {
            if (m.fileName !== fileName) return m;
            const nextEnabled = !m.enabled;
            const nextFileName = nextEnabled
              ? m.fileName.replace(/\.disabled$/, "")
              : `${m.fileName}.disabled`;
            return { ...m, enabled: nextEnabled, fileName: nextFileName };
          })
        );
      }
      await queryClient.cancelQueries({
        queryKey: ["instance-mods", instance.id],
      });
      return { previous };
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-mods", instance.id], updated);
      void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
    },
    onError: (err, _fileName, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["instance-mods", instance.id], ctx.previous);
      }
      pushToast(err, "error");
    },
  });

  const installModsMutation = useMutation({
    mutationFn: (filePaths: string[]) =>
      riftApi.installInstanceMods(instance.id, filePaths),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-mods", instance.id], updated);
      void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
      pushToast(t("saved"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const deleteModMutation = useMutation({
    mutationFn: (fileName: string) =>
      riftApi.deleteInstanceMod(instance.id, fileName),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-mods", instance.id], updated);
      void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
    },
    onError: (err) => pushToast(err, "error"),
  });

  const deleteSelectedModsMutation = useMutation({
    mutationFn: (fileNames: string[]) =>
      riftApi.deleteInstanceMods(instance.id, fileNames),
    onSuccess: (updated, fileNames) => {
      queryClient.setQueryData(["instance-mods", instance.id], updated);
      void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
      setSelectedModFiles(new Set());
      setConfirmBulkModalOpen(false);
      pushToast(`${t("deletedToast")} ${fileNames.length} ${t("mods")}`);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const setModsEnabledMutation = useMutation({
    mutationFn: ({
      fileNames,
      enabled,
    }: {
      fileNames: string[];
      enabled: boolean;
    }) => riftApi.setInstanceModsEnabled(instance.id, fileNames, enabled),
    onSuccess: (updated) => {
      queryClient.setQueryData(["instance-mods", instance.id], updated);
      void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
    },
    onError: (err) => pushToast(err, "error"),
  });

  // Tauri window drag-and-drop listener for .jar mod installation (only when Mods tab is active)
  useEffect(() => {
    if (!isTauriRuntime() || isVanilla || activeTab !== "mods") {
      setIsDraggingMods(false);
      return;
    }
    let unlisten: (() => void) | undefined;
    let mounted = true;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!mounted) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDraggingMods(true);
        } else if (payload.type === "leave") {
          setIsDraggingMods(false);
        } else if (payload.type === "drop") {
          setIsDraggingMods(false);
          const jarPaths = payload.paths.filter((p) => {
            const lower = p.toLowerCase();
            return lower.endsWith(".jar") || lower.endsWith(".jar.disabled");
          });
          if (jarPaths.length > 0) {
            installModsMutation.mutate(jarPaths);
          }
        }
      })
      .then((fn) => {
        if (mounted) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [instance.id, isVanilla, activeTab]);

  // Keep selectedModFiles and anchor ref valid across enable/disable renames
  useEffect(() => {
    const valid = new Set(mods.map((m) => m.fileName));
    if (lastClickedModRef.current && !valid.has(lastClickedModRef.current)) {
      const f = lastClickedModRef.current;
      const toggled = f.endsWith(".disabled")
        ? f.replace(/\.disabled$/, "")
        : `${f}.disabled`;
      lastClickedModRef.current = valid.has(toggled) ? toggled : null;
    }

    setSelectedModFiles((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const f of prev) {
        if (valid.has(f)) {
          next.add(f);
        } else {
          const toggled = f.endsWith(".disabled")
            ? f.replace(/\.disabled$/, "")
            : `${f}.disabled`;
          if (valid.has(toggled)) {
            next.add(toggled);
          }
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [mods]);

  // Close filter popover on outside click / Escape / cursor moving far away
  useEffect(() => {
    if (!filterMenuOpen) return;
    const closeDistancePx = 96;
    const distToRect = (x: number, y: number, rect: DOMRect) => {
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const dy = Math.max(rect.top - y, 0, y - rect.bottom);
      return Math.hypot(dx, dy);
    };
    const onDown = (e: MouseEvent) => {
      if (!filterMenuRef.current?.contains(e.target as Node)) {
        closeFilterPopover();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeFilterPopover();
    };
    const onPointerMove = (e: PointerEvent) => {
      const anchor = filterMenuRef.current;
      if (!anchor) return;
      let dist = distToRect(e.clientX, e.clientY, anchor.getBoundingClientRect());
      if (filterExpandMode === "dock" && filterDockRef.current) {
        dist = Math.min(
          dist,
          distToRect(
            e.clientX,
            e.clientY,
            filterDockRef.current.getBoundingClientRect()
          )
        );
      }
      if (dist > closeDistancePx) {
        closeFilterPopover();
      }
    };
    const onMouseLeave = () => {
      closeFilterPopover();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointermove", onPointerMove);
    document.documentElement.addEventListener("mouseleave", onMouseLeave);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("mouseleave", onMouseLeave);
    };
  }, [filterMenuOpen, filterExpandMode]);

  useEffect(() => {
    return () => {
      if (filterOverflowTimerRef.current !== null) {
        window.clearTimeout(filterOverflowTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!modContextMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!modContextMenuRef.current?.contains(e.target as Node)) {
        setModContextMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setModContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [modContextMenu]);

  useEffect(() => {
    if (selectedModFiles.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !confirmBulkModalOpen &&
        !modContextMenu &&
        !document.querySelector('[data-armed="true"]')
      ) {
        setSelectedModFiles(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    selectedModFiles.size,
    confirmBulkModalOpen,
    modContextMenu,
  ]);

  const filteredMods = useMemo(() => {
    const q = modSearch.trim().toLowerCase();
    return mods.filter((m) => {
      if (modFilter === "enabled" && !m.enabled) return false;
      if (modFilter === "disabled" && m.enabled) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.fileName.toLowerCase().includes(q) ||
        (m.modId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [mods, modSearch, modFilter]);

  const modBaseKeyCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of filteredMods) {
      const base = m.fileName.replace(/\.disabled$/i, "");
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    return counts;
  }, [filteredMods]);

  const filteredModsRef = useRef(filteredMods);
  filteredModsRef.current = filteredMods;
  modRowRefs.current.length = filteredMods.length;

  const enabledModsCount = useMemo(
    () => mods.filter((m) => m.enabled).length,
    [mods]
  );
  const disabledModsCount = mods.length - enabledModsCount;

  const selectedModsList = useMemo(
    () => mods.filter((m) => selectedModFiles.has(m.fileName)),
    [mods, selectedModFiles]
  );
  const hasEnabledSelected = useMemo(
    () => selectedModsList.some((m) => m.enabled),
    [selectedModsList]
  );
  const hasDisabledSelected = useMemo(
    () => selectedModsList.some((m) => !m.enabled),
    [selectedModsList]
  );
  const allFilteredSelected = useMemo(
    () =>
      filteredMods.length > 0 &&
      filteredMods.every((m) => selectedModFiles.has(m.fileName)),
    [filteredMods, selectedModFiles]
  );

  useConfirmShortcuts({
    active: confirmBulkModalOpen && selectedModFiles.size > 0,
    cancelRef: cancelBulkDeleteBtnRef,
    onConfirm: () => {
      if (deleteSelectedModsMutation.isPending || selectedModFiles.size === 0)
        return;
      deleteSelectedModsMutation.mutate(Array.from(selectedModFiles));
    },
    onCancel: () => setConfirmBulkModalOpen(false),
  });

  const activeTabCount =
    activeTab === "mods"
      ? mods.length
      : activeTab === "resourcepacks"
        ? resourcepacks.length
        : activeTab === "shaderpacks"
          ? shaderpacks.length
          : activeTab === "worlds"
            ? worlds.length
            : 0;
  const showSearchControl =
    activeTab !== "companion" &&
    (activeSearch.length > 0 ||
      (activeTab === "mods" ? mods.length >= 4 : activeTabCount >= 3));
  const activeSearchPlaceholder =
    activeTab === "resourcepacks"
      ? t("resourcepacksSearchPlaceholder")
      : activeTab === "shaderpacks"
        ? t("shadersSearchPlaceholder")
        : activeTab === "worlds"
          ? t("worldsSearchPlaceholder")
          : t("modsSearchPlaceholder");
  const isSearchOpen = showSearchControl && (searchOpen || activeSearch.length > 0);
  const isSearchOverlayOpen = isSearchOpen && searchExpandMode === "overlay";
  const setActiveSearch = useCallback(
    (value: string) => {
      setContentSearchByTab((prev) => ({ ...prev, [activeTab]: value }));
    },
    [activeTab]
  );

  const measureSearchLayout = useCallback((liveOnly = false) => {
    const rowWidth = tabRowRef.current?.clientWidth ?? 0;
    const tabsWidth = tabListRef.current?.offsetWidth ?? 0;
    const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const baseButtons =
      activeTab === "mods"
        ? 3 + (availableModUpdates.length > 0 ? 1 : 0)
        : activeTab === "companion"
          ? 0
          : 2;
    const otherTrayPx =
      activeTabCount > 0 && baseButtons > 0
        ? actionWidth(baseButtons) + OVERVIEW_GAP
        : 0;
    const safetyPx = 1.5 * remPx;
    const freeForSearch = rowWidth - tabsWidth - ACTION_GROUP_SPACING - OVERVIEW_TOOL_SIZE - otherTrayPx - safetyPx;
    const minInlineDelta = 7 * remPx;
    const maxInlineWidth = 12.5 * remPx;

    if (rowWidth > 0 && freeForSearch >= minInlineDelta) {
      const nextWidth = Math.floor(Math.min(maxInlineWidth, OVERVIEW_TOOL_SIZE + freeForSearch));
      if (liveOnly && searchExpandModeRef.current === "inline") {
        searchContainerRef.current?.style.setProperty("--overview-search-width", `${nextWidth}px`);
        return;
      }
      setSearchExpandMode((prev) => (prev === "inline" ? prev : "inline"));
      setSearchInlineWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    } else {
      setSearchExpandMode((prev) => (prev === "overlay" ? prev : "overlay"));
      setSearchInlineWidth((prev) => (prev === 0 ? prev : 0));
    }
  }, [activeTab, activeTabCount, availableModUpdates.length]);

  useEffect(() => {
    if (!isSearchOpen) return;
    measureSearchLayout(false);
    const raf = window.requestAnimationFrame(() => measureSearchLayout(false));
    let deferredMeasure = false;
    const onResize = () => {
      if (isZoomTransitionActive()) {
        deferredMeasure = true;
        measureSearchLayout(true);
        return;
      }
      measureSearchLayout(false);
    };
    window.addEventListener("resize", onResize);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onResize);
      if (tabRowRef.current) ro.observe(tabRowRef.current);
      if (tabListRef.current) ro.observe(tabListRef.current);
    }

    const unsubZoom = subscribeZoomSettled(() => {
      if (deferredMeasure) {
        deferredMeasure = false;
        measureSearchLayout(false);
      }
    });

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
      unsubZoom();
    };
  }, [isSearchOpen, lang, activeTab, activeTabCount, measureSearchLayout]);

  useLayoutEffect(() => {
    if (isSearchOpen) {
      if (searchShouldFocusRef.current) {
        searchShouldFocusRef.current = false;
        searchInputRef.current?.focus({ preventScroll: true });
      }
    } else if (searchRestoreFocusRef.current) {
      searchRestoreFocusRef.current = false;
      searchTriggerRef.current?.focus({ preventScroll: true });
    }
  }, [isSearchOpen]);

  useEffect(() => {
    if (!showSearchControl && searchOpen) {
      setSearchOpen(false);
    }
  }, [showSearchControl, searchOpen]);

  useEffect(() => {
    if (!isSearchOpen || activeSearch.length > 0) return;
    const onPointerDown = (e: PointerEvent) => {
      if (searchContainerRef.current?.contains(e.target as Node)) return;
      setSearchOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [isSearchOpen, activeSearch.length]);

  const measureFilterLayout = useCallback(() => {
    const neededWidth = filterInlineInnerRef.current?.scrollWidth ?? 0;
    const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // Inline options replace the trigger, with 4px padding per side.
    const inlineDelta = Math.max(0, neededWidth + 8 - OVERVIEW_TOOL_SIZE);
    const rowWidth = tabRowRef.current?.clientWidth ?? 0;
    const tabsWidth = tabListRef.current?.offsetWidth ?? 0;
    const baseButtons = 3 + (availableModUpdates.length > 0 ? 1 : 0);
    const trayBaseWidth = actionWidth(baseButtons) + ACTION_GROUP_SPACING;
    const searchSlotWidth = !showSearchControl
      ? 0
      : isSearchOpen && searchExpandMode === "inline" && searchInlineWidth > 0
        ? searchInlineWidth + OVERVIEW_GAP
        : OVERVIEW_TOOL_SIZE + OVERVIEW_GAP;
    const fitsInline =
      neededWidth > 0 &&
      rowWidth - tabsWidth - trayBaseWidth - searchSlotWidth - 1.5 * remPx >= inlineDelta;

    if (fitsInline) {
      setFilterExpandMode((prev) => (prev === "inline" ? prev : "inline"));
      setFilterInlineWidth((prev) => (prev === inlineDelta ? prev : inlineDelta));
    } else {
      setFilterExpandMode((prev) => (prev === "dock" ? prev : "dock"));
      setFilterInlineWidth((prev) => (prev === 0 ? prev : 0));
    }
  }, [
    availableModUpdates.length,
    showSearchControl,
    isSearchOpen,
    searchExpandMode,
    searchInlineWidth,
  ]);

  useEffect(() => {
    if (!filterMenuOpen) return;
    measureFilterLayout();
    const raf = window.requestAnimationFrame(measureFilterLayout);
    const onResize = () => {
      measureFilterLayout();
    };
    window.addEventListener("resize", onResize);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onResize);
      if (tabRowRef.current) ro.observe(tabRowRef.current);
      if (tabListRef.current) ro.observe(tabListRef.current);
      if (filterInlineInnerRef.current) ro.observe(filterInlineInnerRef.current);
    }

    const unsubZoom = subscribeZoomSettled(() => {
      measureFilterLayout();
    });

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
      unsubZoom();
    };
  }, [
    filterMenuOpen,
    lang,
    mods.length,
    enabledModsCount,
    measureFilterLayout,
  ]);

  const openFilterPopover = () => {
    if (filterOverflowTimerRef.current !== null) {
      window.clearTimeout(filterOverflowTimerRef.current);
      filterOverflowTimerRef.current = null;
    }

    measureFilterLayout();
    setFilterOverflowOpen(true);
    setFilterMenuOpen(true);
  };

  const closeFilterPopover = () => {
    setFilterMenuOpen(false);
    if (filterOverflowTimerRef.current !== null) {
      window.clearTimeout(filterOverflowTimerRef.current);
    }
    filterOverflowTimerRef.current = window.setTimeout(() => {
      setFilterOverflowOpen(false);
      filterOverflowTimerRef.current = null;
    }, 220);
  };

  const openContentSearch = () => {
    if (filterMenuOpen) {
      closeFilterPopover();
    }
    searchShouldFocusRef.current = true;
    measureSearchLayout();
    setSearchOpen(true);
  };

  const closeContentSearch = (restoreFocus: boolean) => {
    searchRestoreFocusRef.current = restoreFocus;
    setActiveSearch("");
    setSearchOpen(false);
  };

  const toggleModSelection = (fileName: string, shiftKey = false) => {
    const next = toggleContentSelection(
      {
        files: selectedModFilesRef.current,
        anchor: lastClickedModRef.current,
        action: lastSelectionActionRef.current,
      },
      filteredModsRef.current,
      fileName,
      shiftKey
    );
    lastSelectionActionRef.current = next.action;
    lastClickedModRef.current = next.anchor;
    setSelectedModFiles(next.files);
  };

  const openModDescription = (mod: InstalledMod) => {
    openProjectInCatalog("mod", {
      instanceId: instance.id,
      source: mod.source === "curseforge" ? "curseforge" : "modrinth",
      projectId: mod.projectId,
      modId: mod.modId,
      displayName: mod.displayName,
      description: mod.description,
      iconUrl: mod.iconUrl,
      iconData: mod.iconData,
      tab: "overview",
    });
  };

  const handleModRowMouseDown = (
    e: React.MouseEvent<HTMLDivElement>,
    startIdx: number
  ) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button") || target.closest('[role="switch"]')) {
      return;
    }

    e.preventDefault();
    cleanupDragListenersRef.current?.();

    const initialSelection = new Set(selectedModFilesRef.current);
    const shiftAtStart = e.shiftKey;
    let currentIdx = startIdx;
    let hasDragged = false;
    let lastClientY = e.clientY;
    let rafId: number | null = null;

    const findRowIndexAtY = (clientY: number): number => {
      const list = filteredModsRef.current;
      if (list.length === 0) return 0;

      const firstEl = modRowRefs.current[0];
      if (firstEl && clientY < firstEl.getBoundingClientRect().top) {
        return 0;
      }

      for (let i = 0; i < list.length; i++) {
        const el = modRowRefs.current[i];
        if (!el) continue;
        if (clientY <= el.getBoundingClientRect().bottom) {
          return i;
        }
      }
      return list.length - 1;
    };

    const applyDragRange = (endIdx: number) => {
      const list = filteredModsRef.current;
      const [from, to] =
        startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
      const next = new Set(initialSelection);
      for (let i = from; i <= to; i++) {
        const m = list[i];
        if (m) next.add(m.fileName);
      }
      setSelectedModFiles(next);
    };

    const stopAutoScroll = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tickAutoScroll = () => {
      rafId = null;
      if (!hasDragged) return;
      const vp = modsViewportRef.current;
      if (!vp || vp.scrollHeight <= vp.clientHeight) return;

      const vpRect = vp.getBoundingClientRect();
      const edgeZone = 24;
      let delta = 0;
      if (lastClientY > vpRect.bottom - edgeZone) {
        const over = Math.min(48, lastClientY - (vpRect.bottom - edgeZone));
        delta = Math.max(3, Math.round(over * 0.28));
      } else if (lastClientY < vpRect.top + edgeZone) {
        const over = Math.min(48, vpRect.top + edgeZone - lastClientY);
        delta = -Math.max(3, Math.round(over * 0.28));
      }

      if (delta !== 0) {
        const prevTop = vp.scrollTop;
        vp.scrollTop += delta;
        if (vp.scrollTop !== prevTop) {
          const hoveredIdx = findRowIndexAtY(lastClientY);
          if (hoveredIdx !== currentIdx) {
            currentIdx = hoveredIdx;
            applyDragRange(hoveredIdx);
          }
        }
      }

      rafId = window.requestAnimationFrame(tickAutoScroll);
    };

    const onMouseMove = (moveEvent: MouseEvent) => {
      lastClientY = moveEvent.clientY;
      if ((moveEvent.buttons & 1) === 0) {
        finishDrag(moveEvent.shiftKey);
        return;
      }

      const hoveredIdx = findRowIndexAtY(moveEvent.clientY);
      if (!hasDragged && hoveredIdx !== startIdx) {
        hasDragged = true;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(tickAutoScroll);
        }
      }
      if (hasDragged && hoveredIdx !== currentIdx) {
        currentIdx = hoveredIdx;
        applyDragRange(hoveredIdx);
      }
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      stopAutoScroll();
      if (cleanupDragListenersRef.current === cleanup) {
        cleanupDragListenersRef.current = null;
      }
    };

    const finishDrag = (shiftOnEnd: boolean) => {
      cleanup();
      const list = filteredModsRef.current;
      if (hasDragged) {
        const endMod = list[currentIdx];
        if (endMod) {
          lastClickedModRef.current = endMod.fileName;
          lastSelectionActionRef.current = "select";
        }
      } else {
        const clickedMod = list[startIdx];
        if (clickedMod) {
          toggleModSelection(clickedMod.fileName, shiftAtStart || shiftOnEnd);
        }
      }
    };

    const onMouseUp = (upEvent: MouseEvent) => {
      if (upEvent.button !== 0) return;
      finishDrag(upEvent.shiftKey);
    };

    cleanupDragListenersRef.current = cleanup;
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const toggleSelectAllFiltered = () => {
    const next = new Set(selectedModFilesRef.current);
    if (allFilteredSelected) {
      for (const m of filteredMods) next.delete(m.fileName);
      lastSelectionActionRef.current = "deselect";
    } else {
      for (const m of filteredMods) next.add(m.fileName);
      lastSelectionActionRef.current = "select";
    }
    setSelectedModFiles(next);
  };

  const openModContextMenu = (e: React.MouseEvent, mod: InstalledMod) => {
    e.preventDefault();
    const { x, y } = getFixedPoint(e);
    setModContextMenu({ mod, x, y });
  };

  const displayTitle =
    instance.name === instance.mcVersion
      ? `Minecraft ${instance.mcVersion}`
      : instance.name;
  const showSeparateVersion = !displayTitle.includes(instance.mcVersion);

  const loaderSummary = instance.loaderVersion
    ? `${LOADER_VISUALS[instance.loader].label} ${instance.loaderVersion}`
    : LOADER_VISUALS[instance.loader].label;

  const metaItems: string[] = [loaderSummary];
  if (showSeparateVersion) {
    metaItems.push(instance.mcVersion);
  }
  if (instance.playtimeSeconds > 0) {
    metaItems.push(formatPlaytime(instance.playtimeSeconds, lang));
  }
  if (instance.lastPlayedAt) {
    metaItems.push(formatRelativeDate(instance.lastPlayedAt, lang));
  }

  const hasCrashedLastRun = Boolean(
    !activeSession &&
      lastRun &&
      lastRun.exitCode !== 0 &&
      !lastRun.crashDismissed
  );

  const handlePlay = () => {
    launchInstanceSession(instance, activeAccount, mods, true);
  };

  const handleStopClick = () => {
    if (!activeSession) return;
    if (activeSession.status === "preparing") {
      stopInstanceSession(instance.id);
      return;
    }
    if (!confirmStopArmed) {
      setConfirmStopArmed(true);
      if (stopArmTimerRef.current !== null) {
        window.clearTimeout(stopArmTimerRef.current);
      }
      stopArmTimerRef.current = window.setTimeout(() => {
        setConfirmStopArmed(false);
        stopArmTimerRef.current = null;
      }, 3200);
      return;
    }
    setConfirmStopArmed(false);
    stopInstanceSession(instance.id);
  };

  const handleAddLocalJarClick = async () => {
    try {
      const paths = await riftApi.pickModFiles();
      if (paths.length > 0) {
        installModsMutation.mutate(paths);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleCopyLastLog = async () => {
    if (!lastRun) return;
    try {
      await navigator.clipboard.writeText(lastRun.logs.join("\n"));
      pushToast(t("logsCopied"));
    } catch {
      pushToast(t("failedToCopy"), "error");
    }
  };

  const isPreparing = activeSession?.status === "preparing";
  const hasCrashReportsOnDisk = diskLogFiles.some((f) => f.kind === "crash");
  const showConsoleBtn = Boolean(
    activeSession || lastRun || diskLogFiles.length > 0
  );
  const topCrashDiagnosis = lastCrashDiagnostics[0] ?? null;

  const handleLaunchOfflineFallback = () => {
    const prevOpts = getLastLaunchOptions(instance.id);
    clearOfflineFallbackOffer(instance.id);
    launchInstanceSession(instance, activeAccount, mods, true, {
      ...prevOpts,
      allowOfflineFallback: true,
    });
  };

  const preparingSubtitle = useMemo(() => {
    if (!activeSession || activeSession.status !== "preparing") return "";
    const parts = [activeSession.stage];
    if (activeSession.speedBytesPerSec && activeSession.speedBytesPerSec > 0) {
      parts.push(
        `${formatFileSize(activeSession.speedBytesPerSec)}${t("speedPerSec")}`
      );
    }
    return parts.join(" · ");
  }, [activeSession, t]);

  const handleUpdateAllMods = () => {
    if (availableModUpdates.length === 0 || updateModsMutation.isPending) return;
    setUpdatingModFile("__all__");
    updateModsMutation.mutate(
      availableModUpdates.map((u) => ({
        source: u.source,
        fileName: u.fileName,
        projectId: u.projectId,
        versionId: u.latestVersionId,
        enabled: u.enabled,
      }))
    );
  };

  const handleUpdateSingleMod = (u: ModUpdateInfo) => {
    if (updateModsMutation.isPending) return;
    setUpdatingModFile(u.fileName);
    updateModsMutation.mutate([
      {
        source: u.source,
        fileName: u.fileName,
        projectId: u.projectId,
        versionId: u.latestVersionId,
        enabled: u.enabled,
      },
    ]);
  };

  const contentTabDefs = useMemo(() => {
    const map: Record<
      InstanceOverviewTab,
      {
        label: string;
        count: number;
        icon: React.ComponentType<SolarMenuIconProps>;
      }
    > = {
      mods: { label: t("tabMods"), count: mods.length, icon: SolarModsIcon },
      resourcepacks: {
        label: t("tabResourcepacks"),
        count: resourcepacks.length,
        icon: SolarResourcePacksIcon,
      },
      shaderpacks: {
        label: t("tabShaders"),
        count: shaderpacks.length,
        icon: SolarShadersIcon,
      },
      worlds: {
        label: t("tabWorlds"),
        count: worlds.length,
        icon: SolarWorldsIcon,
      },
      companion: {
        label: t("tabCompanion"),
        count: 0,
        icon: SolarCompanionIcon,
      },
    };
    return availableTabs.map((id) => ({ id, ...map[id] }));
  }, [
    availableTabs,
    t,
    mods.length,
    resourcepacks.length,
    shaderpacks.length,
    worlds.length,
  ]);

  const currentSection = activeTab === "mods" || activeTab === "companion"
    ? null
    : CONTENT_SECTION_CONFIG[activeTab];
  const buildSectionActions = (section: typeof currentSection) => section && {
    kind: section.kind,
    browseLabel: t(section.browse),
    folderLabel: t(section.open),
    openCatalog: () => openContentCatalog(section.kind),
    openFolder: () => void riftApi.openFolder(`${instance.path}/${section.folder}`)
      .catch((error) => pushToast(error, "error")),
  };
  const sectionActions = buildSectionActions(currentSection);
  const hasActiveContent = contentTabDefs.some((tab) => tab.id === activeTab && tab.count > 0);

  const tabListRef = useRef<HTMLDivElement | null>(null);
  const [tabMotion, setTabMotion] = useState<{
    instanceId: string;
    tab: InstanceOverviewTab;
    dir: "forward" | "backward" | "none";
  }>({ instanceId: instance.id, tab: activeTab, dir: "none" });

  type OverviewActionMode = "mods" | "section";
  const currentActionMode: OverviewActionMode | null = hasActiveContent
    ? sectionActions
      ? "section"
      : "mods"
    : null;
  const [retainedActionState, setRetainedActionState] = useState<{
    instanceId: string;
    mode: OverviewActionMode;
    section: typeof currentSection;
  } | null>(
    currentActionMode
      ? { instanceId: instance.id, mode: currentActionMode, section: currentSection }
      : null
  );
  const [actionsTrayAnimated, setActionsTrayAnimated] = useState(false);

  useEffect(() => {
    setActionsTrayAnimated(false);
    const raf = requestAnimationFrame(() => setActionsTrayAnimated(true));
    return () => cancelAnimationFrame(raf);
  }, [instance.id]);

  useEffect(() => {
    if (currentActionMode) {
      setRetainedActionState({
        instanceId: instance.id,
        mode: currentActionMode,
        section: currentSection,
      });
    } else if (retainedActionState && retainedActionState.instanceId !== instance.id) {
      setRetainedActionState(null);
    }
  }, [currentActionMode, instance.id, currentSection, retainedActionState?.instanceId]);

  const handleSelectTab = (nextTab: InstanceOverviewTab) => {
    if (nextTab === activeTab) return;
    const prevIdx = contentTabDefs.findIndex((tab) => tab.id === activeTab);
    const nextIdx = contentTabDefs.findIndex((tab) => tab.id === nextTab);
    const dir =
      prevIdx >= 0 && nextIdx >= 0
        ? nextIdx > prevIdx
          ? "forward"
          : "backward"
        : "none";
    setFilterMenuOpen(false);
    searchShouldFocusRef.current = false;
    setSearchOpen((contentSearchByTab[nextTab] ?? "").length > 0);
    setActionsTrayAnimated(true);
    setTabMotion({ instanceId: instance.id, tab: nextTab, dir });
    setInstanceOverviewTab(nextTab);
  };

  const displayedActionMode: OverviewActionMode | null =
    currentActionMode ??
    (retainedActionState?.instanceId === instance.id ? retainedActionState.mode : null);
  const prevActionSwapRef = useRef<{
    instanceId: string;
    mode: OverviewActionMode | null;
  }>({ instanceId: instance.id, mode: displayedActionMode });
  const animateActionSwapRef = useRef(false);
  if (prevActionSwapRef.current.instanceId !== instance.id) {
    animateActionSwapRef.current = false;
    prevActionSwapRef.current = { instanceId: instance.id, mode: displayedActionMode };
  } else if (prevActionSwapRef.current.mode !== displayedActionMode) {
    animateActionSwapRef.current =
      prevActionSwapRef.current.mode !== null && displayedActionMode !== null;
    prevActionSwapRef.current.mode = displayedActionMode;
  }
  const animateActionSwap = animateActionSwapRef.current;
  const displayedSectionActions =
    sectionActions ??
    (retainedActionState?.instanceId === instance.id
      ? buildSectionActions(retainedActionState.section)
      : null);
  const actionButtonCount =
    displayedActionMode === "section"
      ? 2
      : displayedActionMode === "mods"
        ? 3 + (availableModUpdates.length > 0 ? 1 : 0)
        : 0;
  const actionsTrayWidth = actionWidth(actionButtonCount);
  const activeTabDir =
    tabMotion.instanceId === instance.id && tabMotion.tab === activeTab
      ? tabMotion.dir
      : "none";

  const showModpackUpdateBanner = Boolean(
    modpackUpdate && modpackUpdate.latestVersionId !== dismissedModpackUpdateId
  );

  return (
    <div
      onDragOver={(e) => {
        if (isVanilla || activeTab !== "mods") return;
        e.preventDefault();
        setIsDraggingMods(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingMods(false);
      }}
      onDrop={(e) => {
        if (isVanilla || activeTab !== "mods") return;
        e.preventDefault();
        setIsDraggingMods(false);
        const files = Array.from(e.dataTransfer.files);
        const paths = files
          .map((f) => (f as File & { path?: string }).path ?? f.name)
          .filter((p) => {
            const l = p.toLowerCase();
            return l.endsWith(".jar") || l.endsWith(".jar.disabled");
          });
        if (paths.length > 0) {
          installModsMutation.mutate(paths);
        }
      }}
      className="relative h-full flex flex-col"
      style={OVERVIEW_STYLE}
    >
      {/* Drag-and-drop overlay for modded instances (Mods tab) */}
      {isDraggingMods && !isVanilla && activeTab === "mods" && (
        <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-accent-text/60 bg-(--bg-panel)/95 flex flex-col items-center justify-center gap-2 text-accent-text">
          <Upload className="w-6 h-6" />
          <span className="text-[13px] font-medium">{t("dropModsHint")}</span>
        </div>
      )}

      {resolvedBanner.kind !== "none" && (
        <div className="instance-cover" aria-hidden="true">
          {resolvedBanner.kind === "image" ? (
            <img
              src={resolvedBanner.src}
              data-pixelated={resolvedBanner.pixelated ? "true" : "false"}
              alt=""
              draggable={false}
            />
          ) : (
            <div
              className="instance-cover-fill"
              style={{ background: resolvedBanner.background }}
            />
          )}
        </div>
      )}

      {/* Offline fallback prompt when Microsoft auth servers are unreachable */}
      {offlineFallbackOffer && !activeSession && (
        <div className="mb-3 rounded-xl bg-amber-500/12 border border-amber-500/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 view-enter">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <WifiOff className="w-4 h-4 text-tone-warn-icon shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-tone-warn-strong">
                {t("offlineFallbackTitle")}
              </div>
              <div className="text-[11.5px] text-tone-warn/85 leading-relaxed">
                {t("offlineFallbackDesc")}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={handleLaunchOfflineFallback}
              className="h-7 px-3 rounded-lg btn-play text-[11.5px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>{t("offlineFallbackLaunchBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => clearOfflineFallbackOffer(instance.id)}
              aria-label={t("dismiss")}
              className="w-7 h-7 rounded-lg hover:bg-ink/[0.08] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Crash banner if the last launch exited with a non-zero code */}
      {hasCrashedLastRun && lastRun && (
        <div className="mb-3 rounded-xl bg-red-500/12 border border-red-500/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 view-enter">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-tone-danger-icon shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-tone-danger-strong truncate">
                {t("lastCrashTitle")} {lastRun.exitCode}
                {topCrashDiagnosis && (
                  <span className="text-tone-danger/90 font-normal">
                    {" "}
                    · {t(`diagTitle_${topCrashDiagnosis.code}` as TranslationKey)}
                  </span>
                )}
              </div>
              {topCrashDiagnosis && (
                <div className="text-[11px] text-tone-danger/80 truncate mt-0.5">
                  {t(`diagHint_${topCrashDiagnosis.code}` as TranslationKey)}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={() => openConsole(instance.id)}
              className="h-7 px-2.5 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] text-[11.5px] text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <SolarTerminalIcon size={12} />
              <span>{t("openLog")}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyLastLog()}
              className="h-7 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.12] text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>{t("copyLog")}</span>
            </button>
            <button
              type="button"
              onClick={() => dismissCrashBanner(instance.id)}
              aria-label={t("dismiss")}
              className="w-7 h-7 rounded-lg hover:bg-ink/[0.08] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Clean Hero Header with inline Preparing / Running state */}
      <PanelHeader
        className="instance-heading border-b-0! pb-1!"
        leading={
          resolvedBanner.kind !== "none" ? (
            <div className="instance-cover-avatar">
              <InstanceAvatar instance={instance} size="md" />
            </div>
          ) : (
            <InstanceAvatar instance={instance} size="md" />
          )
        }
        title={<span title={displayTitle}>{displayTitle}</span>}
        subtitle={
          isPreparing ? (
            <span className="text-(color:--text-secondary) truncate tabular-nums">
              {preparingSubtitle}
            </span>
          ) : (
            <span className="truncate tabular-nums" title={metaItems.join(" · ")}>
              <span className="text-(color:--text-secondary)">{loaderSummary}</span>
              {metaItems.slice(1).map((item, index) => (
                <span key={index}>
                  <span className="mx-1.5 text-(color:--text-muted)/50">·</span>
                  {item}
                </span>
              ))}
            </span>
          )
        }
        actions={
          <div className="flex items-center gap-3">
            <div className="overview-control-group">
              {showConsoleBtn && (
                <button
                  type="button"
                  onClick={() => openConsole(instance.id)}
                  title={t("console")}
                  aria-label={t("console")}
                  className={`relative ${OVERVIEW_ICON_BUTTON}`}
                >
                  <SolarTerminalIcon size={16} />
                  {(hasCrashedLastRun || hasCrashReportsOnDisk) && (
                    <span className="w-1.5 h-1.5 rounded-full bg-tone-danger-icon absolute top-1.5 right-1.5" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => riftApi.openFolder(instance.path)}
                title={t("instanceFolder")}
                aria-label={t("instanceFolder")}
                className={OVERVIEW_ICON_BUTTON}
              >
                <SolarFolderOpenIcon size={16} />
              </button>

              <button
                type="button"
                onClick={() => openInstanceSettings(instance.id, "general")}
                title={t("settings")}
                aria-label={t("settings")}
                className={OVERVIEW_ICON_BUTTON}
              >
                <SolarSettingsIcon size={16} />
              </button>
            </div>
            {!activeSession ? (
              <button
                type="button"
                onClick={handlePlay}
                title={`${t("play")} (${modKeyPrefix}↵)`}
                className={`${BTN_PLAY} ${LAUNCH_BUTTON_SIZE} min-w-[86px]`}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{t("play")}</span>
              </button>
            ) : isPreparing ? (
              <button
                type="button"
                onClick={handleStopClick}
                className={`${BTN_SECONDARY} ${LAUNCH_BUTTON_SIZE} tabular-nums`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-tone-info animate-pulse shrink-0" />
                <span>
                  {t("cancelLaunch")} · {Math.round(activeSession.progress)}%
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStopClick}
                title={confirmStopArmed ? t("confirmStopDesc") : t("stop")}
                className={`${BTN_DANGER} ${LAUNCH_BUTTON_SIZE} tabular-nums ${
                  confirmStopArmed ? "bg-danger-hover ring-1 ring-tone-danger/45" : ""
                }`}
              >
                <Square className="w-2.5 h-2.5 fill-current shrink-0" />
                <span>
                  {confirmStopArmed ? t("confirmStopShort") : t("stop")}
                </span>
                {!confirmStopArmed && (
                  <span className="text-on-danger/75 font-normal">
                    {formatElapsed(activeSession.startedAt, nowTs)}
                  </span>
                )}
              </button>
            )}
          </div>
        }
        bottom={
          customDescription ? (
            <div className={`group/desc relative ${descExpanded ? "pr-6" : ""}`}>
              {descExpanded ? (
                <ScrollArea
                  className="max-h-[140px]"
                  viewportClassName="max-h-[140px] pr-2"
                  trackInset={2}
                  fadeEdges
                >
                  {sanitizedDescriptionHtml ? (
                    <div
                      onClick={handleDescriptionClick}
                      className={`text-[12px] leading-[1.55] text-(color:--text-muted) ${WALL_POST_TEXT_LAYOUT} select-text cursor-pointer`}
                      dangerouslySetInnerHTML={{
                        __html: sanitizedDescriptionHtml,
                      }}
                    />
                  ) : (
                    <div
                      onClick={handleDescriptionClick}
                      className="text-[12px] leading-[1.55] text-(color:--text-muted) [overflow-wrap:anywhere] whitespace-pre-line select-text cursor-pointer"
                    >
                      {customDescription}
                    </div>
                  )}
                </ScrollArea>
              ) : sanitizedDescriptionHtml ? (
                <div
                  ref={descRef}
                  onClick={handleDescriptionClick}
                  className={`text-[12px] leading-[1.55] text-(color:--text-muted) ${WALL_POST_TEXT_LAYOUT} line-clamp-2 select-text ${
                    descClamped ? "instance-desc-clamped cursor-pointer" : ""
                  }`}
                  dangerouslySetInnerHTML={{
                    __html: sanitizedDescriptionHtml,
                  }}
                />
              ) : (
                <div
                  ref={descRef}
                  onClick={handleDescriptionClick}
                  className={`text-[12px] leading-[1.55] text-(color:--text-muted) [overflow-wrap:anywhere] whitespace-pre-line line-clamp-2 select-text ${
                    descClamped ? "instance-desc-clamped cursor-pointer" : ""
                  }`}
                >
                  {customDescription}
                </div>
              )}

              {(descClamped || descExpanded) && (
                <button
                  type="button"
                  onClick={() => setDescExpanded((v) => !v)}
                  aria-expanded={descExpanded}
                  aria-label={descExpanded ? t("showLess") : t("showMore")}
                  title={descExpanded ? t("showLess") : t("showMore")}
                  className="absolute bottom-0 right-0 text-[12px] h-[1.55em] w-5 inline-flex items-center justify-center rounded-md text-(color:--text-muted) group-hover/desc:text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                >
                  <ChevronDown
                    aria-hidden="true"
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                      descExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>
              )}
            </div>
          ) : undefined
        }
      />

      {/* Modpack update banner (when installed from Modrinth and newer version exists) */}
      {showModpackUpdateBanner && modpackUpdate && (
        <div className="mt-2.5 mb-1.5 rounded-xl bg-tone-info/[0.08] border border-tone-info/22 px-3 py-2 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2 shrink-0 view-enter">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowUpCircle className="w-3.5 h-3.5 text-tone-info shrink-0" />
            <span className="text-[12px] text-(color:--text-primary) truncate">
              {t("modpackUpdateBannerTitle")}:{" "}
              <span className="font-mono tabular-nums text-tone-info font-medium">
                {modpackUpdate.currentVersionName
                  ? `${modpackUpdate.currentVersionName} → ${modpackUpdate.latestVersionNumber}`
                  : modpackUpdate.latestVersionNumber}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0 ml-auto">
            <button
              type="button"
              onClick={() =>
                void riftApi.openUrl(
                  modpackUpdate.source === "curseforge"
                    ? modpackUpdate.websiteUrl ||
                        "https://www.curseforge.com/minecraft/modpacks"
                    : `https://modrinth.com/modpack/${modpackUpdate.projectId}/version/${modpackUpdate.latestVersionId}`
                )
              }
              className="h-6 px-2.5 rounded-md bg-tone-info/18 hover:bg-tone-info/28 text-[11px] font-medium text-tone-info flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span>{t("modpackUpdateOpenCatalog")}</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setDismissedModpackUpdateId(modpackUpdate.latestVersionId)
              }
              aria-label={t("dismiss")}
              className="w-6 h-6 rounded-md hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Section picker and installed content actions */}
      <div
        ref={tabRowRef}
        className="relative z-20 pt-0 pb-1 flex flex-nowrap items-center shrink-0"
      >
        <div
          ref={tabListRef}
          role="tablist"
          aria-hidden={isSearchOverlayOpen}
          inert={isSearchOverlayOpen}
          className={`relative overview-control-group transition-[opacity,transform] duration-150 ${
            isSearchOverlayOpen
              ? "opacity-0 scale-[0.985] pointer-events-none"
              : "opacity-100 scale-100"
          }`}
        >
          {contentTabDefs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const tabLabel = tab.count > 0 ? `${tab.label} (${tab.count})` : tab.label;
            const hasUpdatesBadge =
              tab.id === "mods" && availableModUpdates.length > 0;
            const isCompanionTab = tab.id === "companion";
            const companionHasUpdate =
              isCompanionTab && Boolean(companionStatus?.updateAvailable);
            const companionUpdateBusy =
              isCompanionTab && companionUpdatePhase !== "idle";
            const companionUpdateMode = companionHasUpdate || companionUpdateBusy;
            const companionTooltip =
              companionHasUpdate && companionStatus
                ? `${t("companionUpdateBannerTitle")}: ${formatCompanionVersionDiff(
                    companionStatus,
                    t("companionNewBuildTag")
                  )}`
                : tabLabel;

            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={companionTooltip}
                title={companionTooltip}
                disabled={companionUpdateBusy}
                onClick={() => {
                  if (companionHasUpdate) {
                    handleCompanionTabUpdate();
                    return;
                  }
                  handleSelectTab(tab.id);
                }}
                className={`group/tab relative z-[1] h-(--overview-button) min-w-(--overview-button) leading-none rounded-lg font-medium inline-flex items-center justify-center transition-[color,padding] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer select-none px-1.5 @[720px]:px-2 @[880px]:px-3 text-[11px] @[720px]:text-[11.5px] whitespace-nowrap shrink-0 overflow-hidden disabled:cursor-default ${
                  isActive
                    ? "text-accent-text"
                    : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
                }`}
              >
                <span
                  className={`inline-flex items-center justify-center transition-[opacity,transform] duration-150 ${
                    companionUpdateBusy
                      ? "opacity-0 scale-95"
                      : companionHasUpdate
                        ? "group-hover/tab:opacity-0 group-hover/tab:scale-95 group-focus-visible/tab:opacity-0 group-focus-visible/tab:scale-95"
                        : ""
                  }`}
                >
                  <Icon
                    active={isActive}
                    size={16}
                    className={`shrink-0 transition-[color,opacity,transform] duration-150 ${
                      isActive ? "text-accent-text scale-100" : "opacity-80"
                    }`}
                  />
                  <span
                    data-collapse={isCompanionInstalled ? "680" : "560"}
                    className="overview-tab-label"
                  >
                    <span>{tab.label}</span>
                  </span>
                  {hasUpdatesBadge && (
                    <span
                      title={`${availableModUpdates.length} ${t("modUpdatesAvailable")}`}
                      className="ml-1.5 w-1.5 h-1.5 rounded-full bg-tone-info shrink-0"
                    />
                  )}
                  {companionUpdateMode && (
                    <span className="ml-1.5 relative flex w-1.5 h-1.5 shrink-0">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-tone-info/60 animate-ping" />
                      <span className="relative inline-flex w-1.5 h-1.5 rounded-full bg-tone-info" />
                    </span>
                  )}
                </span>

                {companionUpdateMode && (
                  <span
                    aria-hidden={!companionUpdateBusy}
                    className={`absolute inset-0 inline-flex items-center justify-center gap-1 overflow-hidden transition-[opacity,transform] duration-150 ${
                      companionUpdatePhase === "done" ? "text-tone-success" : "text-tone-info"
                    } ${
                      companionUpdateBusy
                        ? "opacity-100 scale-100"
                        : "opacity-0 scale-95 pointer-events-none group-hover/tab:opacity-100 group-hover/tab:scale-100 group-focus-visible/tab:opacity-100 group-focus-visible/tab:scale-100 font-semibold"
                    }`}
                  >
                    {companionUpdateBusy && (
                      <span
                        style={{ width: `${companionUpdateProgress}%` }}
                        className="absolute bottom-0 left-0 h-0.5 rounded-full bg-current transition-[width] duration-150 ease-out"
                      />
                    )}
                    <span className="relative z-[1] inline-flex items-center justify-center gap-1">
                      {companionUpdatePhase === "updating" ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          <span className="hidden @[680px]:inline font-mono tabular-nums text-[11px]">
                            {companionUpdateProgress}%
                          </span>
                        </>
                      ) : companionUpdatePhase === "done" ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden @[680px]:inline font-mono tabular-nums text-[11px]">
                            100%
                          </span>
                        </>
                      ) : (
                        <>
                          <Download className="w-3 h-3 shrink-0" />
                          <span className="hidden @[680px]:inline">
                            {t("companionUpdateBtn")}
                          </span>
                        </>
                      )}
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex-1" />
        <div
          className={hasActiveContent || showSearchControl ? "overview-control-group ml-2" : "flex"}
          style={hasActiveContent || showSearchControl ? OVERVIEW_TOOL_STYLE : undefined}
        >
          {showSearchControl && (
            <div
              ref={searchContainerRef}
              role="search"
              data-open={isSearchOpen ? "true" : "false"}
              data-overlay={isSearchOverlayOpen ? "true" : "false"}
              data-has-value={activeSearch.length > 0 ? "true" : "false"}
              style={
                !isSearchOverlayOpen && isSearchOpen && searchInlineWidth > 0
                  ? ({ "--overview-search-width": `${searchInlineWidth}px` } as React.CSSProperties)
                  : undefined
              }
              className="overview-search shrink-0"
            >
              <button
                ref={searchTriggerRef}
                type="button"
                onClick={() => {
                  if (isSearchOpen) {
                    searchInputRef.current?.focus({ preventScroll: true });
                  } else {
                    openContentSearch();
                  }
                }}
                aria-label={activeSearchPlaceholder}
                aria-expanded={isSearchOpen}
                title={activeSearchPlaceholder}
                className="overview-search-trigger"
              >
                <MagnifierIcon aria-hidden="true" size={14} strokeWidth={1.85} />
              </button>

              <div
                aria-hidden={!isSearchOpen}
                inert={!isSearchOpen}
                className="overview-search-body"
              >
                <input
                  ref={searchInputRef}
                  type="text"
                  inputMode="search"
                  autoComplete="off"
                  aria-label={activeSearchPlaceholder}
                  placeholder={activeSearchPlaceholder}
                  value={activeSearch}
                  onChange={(event) => setActiveSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.stopPropagation();
                      closeContentSearch(true);
                    }
                  }}
                  className="min-w-0 flex-1 h-full bg-transparent text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/65 focus:outline-none pr-1"
                />
                <button
                  type="button"
                  onClick={() => closeContentSearch(true)}
                  title={t("close")}
                  aria-label={t("close")}
                  className="size-5 shrink-0 rounded-md text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              </div>
            </div>
          )}

          <div
            data-visible={hasActiveContent ? "true" : "false"}
            data-animated={actionsTrayAnimated ? "true" : "false"}
            data-search-overlay={isSearchOverlayOpen ? "true" : "false"}
            data-popover-open={
              hasActiveContent && (filterMenuOpen || filterOverflowOpen) ? "true" : "false"
            }
            data-inline-filter={filterExpandMode === "inline" ? "true" : "false"}
            aria-hidden={!hasActiveContent || isSearchOverlayOpen}
            inert={!hasActiveContent || isSearchOverlayOpen}
            style={{
              width: hasActiveContent
                ? filterMenuOpen && filterExpandMode === "inline" && filterInlineWidth > 0
                  ? actionsTrayWidth + filterInlineWidth
                  : actionsTrayWidth
                : "0px",
            }}
            className="overview-actions-tray"
          >
            {displayedActionMode && (
              <div className="overview-actions-inner">
                <div
                  key={displayedActionMode}
                  className={`flex items-center gap-(--overview-gap) shrink-0 ${
                    animateActionSwap ? "overview-actions-swap" : ""
                  }`}
                >
                  {displayedActionMode === "section" && displayedSectionActions ? (
                    <>
                      <button
                        type="button"
                        onClick={displayedSectionActions.openCatalog}
                        title={displayedSectionActions.browseLabel}
                        aria-label={displayedSectionActions.browseLabel}
                        className={OVERVIEW_ICON_BUTTON}
                      >
                        <Plus className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={displayedSectionActions.openFolder}
                        title={displayedSectionActions.folderLabel}
                        aria-label={displayedSectionActions.folderLabel}
                        className={OVERVIEW_ICON_BUTTON}
                      >
                        <SolarFolderOpenIcon size={14} />
                      </button>
                    </>
                  ) : (
                    <>
                      {(() => {
                        const filterOptions = [
                          {
                            id: "all" as const,
                            label: t("modsFilterAll"),
                            count: mods.length,
                            dotClass: "bg-ink/40",
                          },
                          {
                            id: "enabled" as const,
                            label: t("modsFilterEnabled"),
                            count: enabledModsCount,
                            dotClass: "bg-tone-success",
                          },
                          {
                            id: "disabled" as const,
                            label: t("modsFilterDisabled"),
                            count: disabledModsCount,
                            dotClass: "bg-ink/25",
                          },
                        ] as const;
                        const inlineOpen = filterMenuOpen && filterExpandMode === "inline";
                        const dockOpen = filterMenuOpen && filterExpandMode === "dock";

                        return (
                          <div
                            ref={filterMenuRef}
                            data-dock-open={dockOpen ? "true" : "false"}
                            className="mod-filter-anchor relative flex items-center"
                          >
                            <div
                              data-inline-open={inlineOpen ? "true" : "false"}
                              className="mod-filter-pill"
                            >
                              <div
                                aria-hidden={inlineOpen}
                                inert={inlineOpen}
                                className="mod-filter-trigger-wrap"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    filterMenuOpen
                                      ? closeFilterPopover()
                                      : openFilterPopover()
                                  }
                                  aria-expanded={filterMenuOpen}
                                  aria-haspopup="menu"
                                  aria-label={t("filter")}
                                  title={
                                    modFilter === "all"
                                      ? t("filter")
                                      : `${t("filter")}: ${t(
                                          modFilter === "enabled"
                                            ? "modsFilterEnabled"
                                            : "modsFilterDisabled"
                                        )}`
                                  }
                                  className={`relative overview-icon ${
                                    modFilter !== "all" || filterMenuOpen
                                      ? "text-accent-text"
                                      : "text-(color:--text-secondary) hover:text-(color:--text-primary)"
                                  }`}
                                >
                                  <FilterIcon aria-hidden="true" size={14} strokeWidth={1.85} />
                                  {modFilter !== "all" && !inlineOpen && (
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full absolute top-0.5 right-0.5 ${
                                        modFilter === "enabled"
                                          ? "bg-tone-success"
                                          : "bg-ink/55"
                                      }`}
                                    />
                                  )}
                                </button>
                              </div>

                              <div
                                role="menu"
                                aria-label={t("filter")}
                                aria-hidden={!inlineOpen}
                                inert={!inlineOpen}
                                className="mod-filter-inline-tray"
                              >
                                <div
                                  ref={filterInlineInnerRef}
                                  className="mod-filter-inline-inner"
                                >
                                  {filterOptions.map((opt) => {
                                    const active = modFilter === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        role="menuitemradio"
                                        aria-checked={active}
                                        onClick={() => setModFilter(opt.id)}
                                        className={`${FILTER_OPTION} h-6 px-2 rounded-lg text-[11.5px]`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                                        />
                                        <span>{opt.label}</span>
                                        <span className="text-[10.5px] tabular-nums text-(color:--text-muted)/75">
                                          {opt.count}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>

                            <div
                              role="menu"
                              aria-label={t("filter")}
                              aria-hidden={!dockOpen}
                              inert={!dockOpen}
                              className="mod-filter-dock-wrap"
                            >
                              <div ref={filterDockRef} className="mod-filter-dock">
                                {filterOptions.map((opt) => {
                                  const active = modFilter === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={active}
                                      onClick={() => {
                                        setModFilter(opt.id);
                                        closeFilterPopover();
                                      }}
                                      className={`${FILTER_OPTION} h-7 px-2.5 rounded-[9px] text-[12px]`}
                                    >
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                                      />
                                      <span>{opt.label}</span>
                                      <span className="text-[11px] tabular-nums text-(color:--text-muted)/75">
                                        {opt.count}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {availableModUpdates.length > 0 && (
                        <button
                          type="button"
                          disabled={updateModsMutation.isPending}
                          onClick={handleUpdateAllMods}
                          aria-label={updateAllModsLabel}
                          title={updateAllModsLabel}
                          className="overview-icon text-tone-info hover:text-(color:--text-primary) disabled:opacity-50"
                        >
                          {updatingModFile === "__all__" ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Download className="size-3.5" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={checkModUpdatesMutation.isPending}
                        onClick={() => checkModUpdatesMutation.mutate()}
                        aria-label={checkModUpdatesLabel}
                        title={checkModUpdatesLabel}
                        className={`${OVERVIEW_ICON_BUTTON} disabled:opacity-50`}
                      >
                        <RefreshCw
                          className={`size-3.5 ${
                            checkModUpdatesMutation.isPending ? "animate-spin" : ""
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => openContentCatalog("mod")}
                        aria-label={t("addMods")}
                        title={t("addMods")}
                        className={OVERVIEW_ICON_BUTTON}
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main content area */}
      <div
        key={`${instance.id}:${activeTab}`}
        data-dir={activeTabDir}
        className="overview-tab-panel flex-1 min-h-[min(9rem,25vh)] flex flex-col"
      >
        {activeTab === "companion" ? (
          <div
            role="tabpanel"
            aria-label={t("companionName")}
            className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center"
          >
            <SolarCompanionIcon active size={28} className="text-(color:--text-subtle)" />
            <p className="text-[13.5px] font-medium text-(color:--text-secondary)">
              {t("companionSettingsComingSoon")}
            </p>
          </div>
        ) : sectionActions ? (
          sectionActions.kind === "world" ? (
            <WorldsTab
              instance={instance}
              activeAccount={activeAccount}
              mods={mods}
              sectionActions={sectionActions}
              search={contentSearchByTab.worlds ?? ""}
              onClearSearch={() => closeContentSearch(false)}
            />
          ) : (
            <InstalledPacksTab
              key={`${instance.id}:${sectionActions.kind}`}
              instance={instance}
              kind={sectionActions.kind}
              mods={mods}
              sectionActions={sectionActions}
              search={contentSearchByTab[activeTab] ?? ""}
              onClearSearch={() => closeContentSearch(false)}
            />
          )
        ) : (
          <div className="flex-1 min-h-0 flex flex-col pt-2 mx-auto w-full max-w-[1160px]">

          {/* Flat mods list directly on panel surface (no nested bordered box) */}
          <div className="flex-1 min-h-0 flex flex-col">
            <ScrollArea
              className="flex-1 min-h-0 -mr-3"
              viewportClassName="pr-3"
              viewportRef={modsViewportRef}
              trackInset={4}
              fadeEdges
            >
              {mods.length === 0 ? (
                <ContentEmptyState
                  icon={<SolarModsIcon active size={28} />}
                  title={t("modsEmpty")}
                  primaryLabel={t("browseCatalog")}
                  iconOnly
                  onPrimaryAction={() => openContentCatalog("mod")}
                  secondaryAction={isTauriRuntime() ? {
                    icon: <SolarUploadIcon size={15} strokeWidth={2.1} />,
                    label: t("importLocal"),
                    onClick: () => void handleAddLocalJarClick(),
                    disabled: installModsMutation.isPending,
                  } : undefined}
                />
              ) : filteredMods.length === 0 ? (
                <div className="flex-1 min-h-[140px] flex flex-col items-center justify-center gap-2 text-[12px] text-(color:--text-muted) py-6">
                  <span>{t("modsNoneMatch")}</span>
                  {(modSearch || modFilter !== "all") && (
                    <button
                      type="button"
                      onClick={() => {
                        closeContentSearch(false);
                        setModFilter("all");
                      }}
                      className="h-7 px-2.5 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.1] text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                    >
                      {t("resetFilter")}
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {filteredMods.map((mod, idx) => {
                    const baseFileName = mod.fileName.replace(/\.disabled$/i, "");
                    const rowKey =
                      (modBaseKeyCounts.get(baseFileName) ?? 0) > 1
                        ? mod.fileName
                        : baseFileName;
                    const iconSrc = mod.iconData ?? mod.iconUrl;
                    const isSelected = selectedModFiles.has(mod.fileName);
                    const isCompanionMod = mod.modId === "riftcompanion";
                    const hasCompanionRowUpdate =
                      isCompanionMod && Boolean(companionStatus?.updateAvailable);
                    const modUpdate = modUpdatesByFile[mod.fileName];
                    const isUpdatingThis =
                      updatingModFile === mod.fileName ||
                      (updatingModFile === "__all__" && Boolean(modUpdate));
                    const cleanVersion =
                      mod.version &&
                      mod.version.trim().toLowerCase() !== "latest"
                        ? mod.version.trim()
                        : null;

                    return (
                      <div
                        key={rowKey}
                        ref={(el) => {
                          modRowRefs.current[idx] = el;
                        }}
                        onContextMenu={(e) => openModContextMenu(e, mod)}
                        onMouseDown={(e) => handleModRowMouseDown(e, idx)}
                        className={`group px-1.5 py-2.5 rounded-lg flex items-center gap-2.5 transition-colors select-none ${
                          isSelected
                            ? "bg-ink/[0.06] hover:bg-ink/[0.08]"
                            : "hover:bg-ink/[0.03]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openModDescription(mod)}
                          title={mod.displayName}
                          aria-label={`${mod.displayName} — ${t("catalogTabOverview")}`}
                          className={`rounded-lg shrink-0 cursor-pointer transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-(--focus-ring) ${
                            mod.enabled ? "" : "opacity-55"
                          }`}
                        >
                          <InstalledModIcon src={iconSrc} alt={mod.displayName} />
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => openModDescription(mod)}
                              className={`text-left text-[13.5px] font-medium truncate cursor-pointer hover:underline decoration-ink/35 underline-offset-2 focus-visible:outline-none focus-visible:underline ${
                                mod.enabled
                                  ? "text-(color:--text-primary)"
                                  : "text-(color:--text-muted) line-through hover:text-(color:--text-secondary)"
                              }`}
                            >
                              {mod.displayName}
                            </button>
                            {cleanVersion && (
                              <span
                                title={cleanVersion}
                                className="text-[11.5px] text-(color:--text-muted) tabular-nums max-w-[140px] truncate shrink-0"
                              >
                                {cleanVersion}
                              </span>
                            )}
                            {isCompanionMod && (
                              <span className="px-1.5 py-0.5 rounded bg-accent/14 text-accent-text text-[10px] font-medium leading-none shrink-0">
                                {t("companionBuiltinBadge")}
                              </span>
                            )}
                            {hasCompanionRowUpdate && companionStatus && (
                              <span className="text-[11px] font-mono tabular-nums text-tone-info max-w-[120px] truncate shrink-0">
                                →{" "}
                                {companionStatus.bundledVersion &&
                                companionStatus.bundledVersion !==
                                  companionStatus.installedVersion
                                  ? companionStatus.bundledVersion
                                  : t("companionNewBuildTag")}
                              </span>
                            )}
                            {modUpdate && (
                              <span
                                title={modUpdate.latestVersionNumber}
                                className="text-[11px] font-mono tabular-nums text-tone-info max-w-[120px] truncate shrink-0"
                              >
                                → {modUpdate.latestVersionNumber}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-(color:--text-muted) group-hover:text-(color:--text-secondary) transition-colors truncate mt-0.5">
                            {mod.fileName}
                          </div>
                        </div>

                        {hasCompanionRowUpdate && (
                          <button
                            type="button"
                            disabled={companionInstallMutation.isPending}
                            onClick={() =>
                              companionInstallMutation.mutate(instance.id)
                            }
                            title={t("companionUpdateBannerTitle")}
                            className="h-6 px-2 rounded-md bg-tone-info/16 hover:bg-tone-info/28 border border-tone-info/22 text-[11px] font-medium text-tone-info flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            {companionInstallMutation.isPending ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <ArrowUpCircle className="w-3 h-3" />
                            )}
                            <span>{t("updateModBtn")}</span>
                          </button>
                        )}

                        {modUpdate && !hasCompanionRowUpdate && (
                          <button
                            type="button"
                            disabled={updateModsMutation.isPending}
                            onClick={() => handleUpdateSingleMod(modUpdate)}
                            title={`${t("updateModBtn")} → ${modUpdate.latestVersionNumber}`}
                            className="h-6 px-2 rounded-md bg-tone-info/16 hover:bg-tone-info/28 border border-tone-info/22 text-[11px] font-medium text-tone-info flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            {isUpdatingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <ArrowUpCircle className="w-3 h-3" />
                            )}
                            <span>{t("updateModBtn")}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleModSelection(mod.fileName, e.shiftKey);
                          }}
                          aria-label={
                            isSelected ? t("deselectMod") : t("selectMod")
                          }
                          aria-pressed={isSelected}
                          className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                            isSelected
                              ? "bg-accent border-accent text-on-accent opacity-100"
                              : selectedModFiles.size > 0
                                ? "border-(--border-strong) hover:border-ink/50 bg-transparent text-transparent opacity-100"
                                : "border-(--border-default) hover:border-ink/50 bg-transparent text-transparent opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          }`}
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </button>

                        <ConfirmMorphIconButton
                          onConfirm={() => deleteModMutation.mutate(mod.fileName)}
                          disabled={deleteModMutation.isPending}
                          title={t("deleteMod")}
                          confirmTitle={t("delete")}
                          icon={<Trash2 className="w-3.5 h-3.5" />}
                          className="text-(color:--text-muted)/60 hover:text-tone-danger-icon hover:bg-red-500/12 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 opacity-100 scale-[1.04]"
                        />

                        <Switch
                          checked={mod.enabled}
                          tone="subtle"
                          onChange={() =>
                            toggleModMutation.mutate(mod.fileName)
                          }
                          ariaLabel={`${t(mod.enabled ? "disableMod" : "enableMod")} ${mod.displayName}`}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>

            {/* Bulk selection bar */}
            {selectedModFiles.size > 0 && (
              <div className="mt-2 pt-2 border-t border-(--border-subtle) flex flex-wrap items-center justify-between gap-2 shrink-0 view-enter">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    title={t("selectAllMods")}
                    aria-label={t("selectAllMods")}
                    className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      allFilteredSelected
                        ? "bg-accent border-accent text-on-accent"
                        : "bg-ink/[0.06] border-(--border-strong) text-(color:--text-primary) hover:border-ink/50"
                    }`}
                  >
                    {allFilteredSelected ? (
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    ) : (
                      <Minus className="w-2.5 h-2.5 stroke-[3]" />
                    )}
                  </button>
                  <span className="text-[12px] font-medium text-(color:--text-primary) tabular-nums truncate">
                    {selectedModFiles.size} {t("selectedModsLabel")}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {hasDisabledSelected && (
                    <button
                      type="button"
                      disabled={setModsEnabledMutation.isPending}
                      onClick={() =>
                        setModsEnabledMutation.mutate({
                          fileNames: selectedModsList
                            .filter((m) => !m.enabled)
                            .map((m) => m.fileName),
                          enabled: true,
                        })
                      }
                      className="h-7 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.12] text-[11.5px] text-(color:--text-primary) flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3 h-3 text-tone-success" />
                      <span>{t("enableMod")}</span>
                    </button>
                  )}
                  {hasEnabledSelected && (
                    <button
                      type="button"
                      disabled={setModsEnabledMutation.isPending}
                      onClick={() =>
                        setModsEnabledMutation.mutate({
                          fileNames: selectedModsList
                            .filter((m) => m.enabled)
                            .map((m) => m.fileName),
                          enabled: false,
                        })
                      }
                      className="h-7 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.12] text-[11.5px] text-(color:--text-primary) flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3 h-3 text-(color:--text-muted)" />
                      <span>{t("disableMod")}</span>
                    </button>
                  )}
                  <ConfirmMorphButton
                    onConfirm={() =>
                      deleteSelectedModsMutation.mutate(
                        Array.from(selectedModFiles)
                      )
                    }
                    disabled={deleteSelectedModsMutation.isPending}
                    label={t("delete")}
                    confirmLabel={`${t("delete")} (${selectedModFiles.size})`}
                    icon={<Trash2 className="w-3 h-3 shrink-0" />}
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedModFiles(new Set())}
                    title={t("clearSelection")}
                    aria-label={t("clearSelection")}
                    className="w-7 h-7 rounded-lg hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        )}
      </div>

      {/* Right-click context menu for installed mods */}
      {modContextMenu &&
        createPortal(
          (() => {
            const targetMod = modContextMenu.mod;
            const isBatch =
              selectedModFiles.size > 1 &&
              selectedModFiles.has(targetMod.fileName);
            const isModSelected = selectedModFiles.has(targetMod.fileName);

            return (
              <FixedMenu ref={modContextMenuRef} point={modContextMenu}>
                {isBatch ? (
                  <>
                    <div className="px-2.5 py-1 text-[10.5px] font-medium text-(color:--text-muted)/70 tabular-nums">
                      {selectedModFiles.size} {t("selectedModsLabel")}
                    </div>
                    {hasDisabledSelected && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          const files = selectedModsList
                            .filter((m) => !m.enabled)
                            .map((m) => m.fileName);
                          setModContextMenu(null);
                          setModsEnabledMutation.mutate({
                            fileNames: files,
                            enabled: true,
                          });
                        }}
                        className={MENU_ITEM}
                      >
                        <Power className="text-(color:--text-muted)" />
                        <span>
                          {t("enableMod")} ({selectedModFiles.size})
                        </span>
                      </button>
                    )}
                    {hasEnabledSelected && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          const files = selectedModsList
                            .filter((m) => m.enabled)
                            .map((m) => m.fileName);
                          setModContextMenu(null);
                          setModsEnabledMutation.mutate({
                            fileNames: files,
                            enabled: false,
                          });
                        }}
                        className={MENU_ITEM}
                      >
                        <Power className="text-(color:--text-muted)" />
                        <span>
                          {t("disableMod")} ({selectedModFiles.size})
                        </span>
                      </button>
                    )}
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        setSelectedModFiles(new Set());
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
                        setModContextMenu(null);
                        setConfirmBulkModalOpen(true);
                      }}
                      className={MENU_ITEM_DANGER}
                    >
                      <MenuIcon.Trash2 />
                      <span>
                        {t("delete")} ({selectedModFiles.size})
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        toggleModMutation.mutate(targetMod.fileName);
                      }}
                      className={MENU_ITEM}
                    >
                      <Power className="text-(color:--text-muted)" />
                      <span>
                        {targetMod.enabled ? t("disableMod") : t("enableMod")}
                      </span>
                    </button>

                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        toggleModSelection(targetMod.fileName);
                      }}
                      className={MENU_ITEM}
                    >
                      <Check className="text-(color:--text-muted)" />
                      <span>
                        {isModSelected ? t("deselectMod") : t("selectMod")}
                      </span>
                    </button>

                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        void riftApi.openFolder(`${instance.path}/mods`);
                      }}
                      className={MENU_ITEM}
                    >
                      <SolarFolderOpenIcon size={14} className="text-(color:--text-muted) shrink-0" />
                      <span>{t("modsFolder")}</span>
                    </button>

                    {targetMod.source === "modrinth" && targetMod.projectId && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setModContextMenu(null);
                          void riftApi.openUrl(
                            `https://modrinth.com/mod/${targetMod.projectId}`
                          );
                        }}
                        className={MENU_ITEM}
                      >
                        <MenuIcon.ExternalLink className="text-(color:--text-muted)" />
                        <span>{t("catalogOpenModrinth")}</span>
                      </button>
                    )}
                    {targetMod.source === "curseforge" && targetMod.projectId && (
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setModContextMenu(null);
                          void riftApi.openUrl(
                            `https://www.curseforge.com/minecraft/mc-mods/${targetMod.modId || targetMod.projectId}`
                          );
                        }}
                        className={MENU_ITEM}
                      >
                        <MenuIcon.ExternalLink className="text-(color:--text-muted)" />
                        <span>{t("catalogOpenCurseforge")}</span>
                      </button>
                    )}

                    <ConfirmMorphMenuItem
                      role="menuitem"
                      onConfirm={() => {
                        setModContextMenu(null);
                        deleteModMutation.mutate(targetMod.fileName, {
                          onSuccess: () => {
                            pushToast(
                              `${t("deletedToast")} ${targetMod.displayName}`
                            );
                          },
                        });
                      }}
                      label={t("delete")}
                      confirmLabel={t("confirmDeleteMod")}
                      icon={<MenuIcon.Trash2 />}
                      className={MENU_ITEM_DANGER}
                    />
                  </>
                )}
              </FixedMenu>
            );
          })(),
          document.body
        )}

      {/* Bulk delete confirmation modal (triggered from right-click menu) */}
      {confirmBulkModalOpen &&
        selectedModFiles.size > 0 &&
        createPortal(
          <div className={MODAL_BACKDROP}>
            <div
              role="dialog"
              aria-modal="true"
              className={`${MODAL_CARD} w-full max-w-[330px] p-4 space-y-3 popover-enter`}
            >
              <div>
                <h3 className="text-[14px] font-semibold text-(color:--text-primary)">
                  {t("confirmDeleteModsTitle")} ({selectedModFiles.size})
                </h3>
                <p className="text-[12px] text-(color:--text-muted) mt-1 leading-relaxed">
                  {t("confirmDeleteModsDesc")}
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  ref={cancelBulkDeleteBtnRef}
                  type="button"
                  onClick={() => setConfirmBulkModalOpen(false)}
                  className={BTN_SECONDARY_SM}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={deleteSelectedModsMutation.isPending}
                  onClick={() =>
                    deleteSelectedModsMutation.mutate(
                      Array.from(selectedModFiles)
                    )
                  }
                  className={BTN_DANGER_SM}
                >
                  {deleteSelectedModsMutation.isPending
                    ? t("deleting")
                    : t("confirmDelete")}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
