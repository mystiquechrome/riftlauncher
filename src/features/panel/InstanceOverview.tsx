import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  ListFilter,
  Loader2,
  Minus,
  Package,
  Play,
  Plus,
  Power,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  WifiOff,
  X,
} from "@/shared/ui/icons";
import { ContentEmptyState } from "@/shared/ui/ContentEmptyState";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_DANGER,
  BTN_DANGER_SM,
  BTN_ICON,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SECONDARY_SM,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  POPOVER_SURFACE,
  SEGMENT_TRACK,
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
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { useConfirmShortcuts } from "@/shared/useConfirmShortcuts";
import { getFixedMenuCoords } from "@/shared/zoom";
import { toggleContentSelection } from "@/features/panel/contentSelection";
import {
  ContentSearch,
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
  dismissCompanionInstallPrompt,
  formatCompanionVersionDiff,
  isCompanionInstallPromptDismissed,
  useCompanionMutations,
  useInstanceCompanionStatus,
} from "@/features/panel/useCompanionStatus";

interface InstanceOverviewProps {
  instance: Instance;
}

type ModFilter = "all" | "enabled" | "disabled";

const LOADER_LABELS: Record<Instance["loader"], string> = {
  vanilla: "vanilla",
  fabric: "fabric",
  neoforge: "neoforge",
  forge: "forge",
  quilt: "quilt",
};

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

const CONTENT_ACTION_BUTTON = "size-7 rounded-lg bg-white/[0.045] hover:bg-white/[0.1] text-white/62 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0";

function formatElapsed(startedAt: number, now: number): string {
  const totalSec = Math.max(0, Math.floor((now - startedAt) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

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
        className="w-8 h-8 rounded-lg object-cover border border-white/[0.08] shrink-0 bg-black/20"
      />
    );
  }

  return (
    <div className="w-8 h-8 rounded-lg bg-white/[0.04] flex items-center justify-center shrink-0">
      <Package className="w-3.5 h-3.5 text-white/35" />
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
  const uiScale = useLauncherStore((s) => s.uiScale);
  const activeSession = useLauncherStore((s) => s.sessions[instance.id]);
  const lastRun = useLauncherStore((s) => s.lastRuns[instance.id]);
  const offlineFallbackOffer = useLauncherStore(
    (s) => s.offlineFallbackOffers[instance.id]
  );
  const queryClient = useQueryClient();

  const isVanilla = instance.loader === "vanilla";
  const availableTabs: InstanceOverviewTab[] = isVanilla
    ? ["worlds", "resourcepacks"]
    : ["companion", "mods", "resourcepacks", "shaderpacks", "worlds"];
  const activeTab: InstanceOverviewTab = availableTabs.includes(
    instanceOverviewTab
  )
    ? instanceOverviewTab
    : availableTabs[0];

  const [modSearch, setModSearch] = useState("");
  const [modFilter, setModFilter] = useState<ModFilter>("all");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterOverflowOpen, setFilterOverflowOpen] = useState(false);
  const [filterExpandMode, setFilterExpandMode] = useState<"inline" | "dock">("inline");
  const [filterInlineWidth, setFilterInlineWidth] = useState(0);
  const filterHoverTimerRef = useRef<number | null>(null);
  const filterOverflowTimerRef = useRef<number | null>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const filterInlineInnerRef = useRef<HTMLDivElement>(null);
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
  const [companionDismissTick, setCompanionDismissTick] = useState(0);

  const { status: companionStatus } = useInstanceCompanionStatus(instance.id);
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
  const descRef = useRef<HTMLParagraphElement>(null);

  // Live timer & two-click stop arming for inline running state
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [confirmStopArmed, setConfirmStopArmed] = useState(false);
  const stopArmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    cleanupDragListenersRef.current?.();
    setModSearch("");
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

  useEffect(() => {
    if (!customDescription) {
      setDescClamped(false);
      return;
    }
    if (descExpanded) return;

    const el = descRef.current;
    if (!el) return;

    const checkOverflow = () => {
      setDescClamped(el.scrollHeight > el.clientHeight + 1);
    };

    checkOverflow();
    const observer = new ResizeObserver(checkOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [customDescription, descExpanded]);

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
      await queryClient.cancelQueries({
        queryKey: ["instance-mods", instance.id],
      });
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

  // Close filter popover on outside click / Escape
  useEffect(() => {
    if (!filterMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!filterMenuRef.current?.contains(e.target as Node)) {
        closeFilterPopover();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeFilterPopover();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [filterMenuOpen]);

  useEffect(() => {
    return () => {
      if (filterHoverTimerRef.current !== null) {
        window.clearTimeout(filterHoverTimerRef.current);
      }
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

  const measureFilterLayout = useCallback(() => {
    const neededWidth = filterInlineInnerRef.current?.scrollWidth ?? 0;
    const rowWidth = tabRowRef.current?.clientWidth ?? 0;
    const tabsWidth = tabListRef.current?.offsetWidth ?? 0;
    const baseButtons = 3 + (availableModUpdates.length > 0 ? 1 : 0);
    const trayBaseWidth = baseButtons * 28 + Math.max(0, baseButtons - 1) * 6 + 8;
    const fitsInline =
      neededWidth > 0 && rowWidth - tabsWidth - trayBaseWidth - 24 >= neededWidth;

    if (fitsInline) {
      setFilterExpandMode("inline");
      setFilterInlineWidth(neededWidth);
    } else {
      setFilterExpandMode("dock");
      setFilterInlineWidth(0);
    }
  }, [availableModUpdates.length]);

  useEffect(() => {
    if (!filterMenuOpen) return;
    measureFilterLayout();
    const raf = window.requestAnimationFrame(measureFilterLayout);
    const onResize = () => measureFilterLayout();
    window.addEventListener("resize", onResize);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measureFilterLayout);
      if (tabRowRef.current) ro.observe(tabRowRef.current);
      if (tabListRef.current) ro.observe(tabListRef.current);
      if (filterInlineInnerRef.current) ro.observe(filterInlineInnerRef.current);
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
  }, [
    filterMenuOpen,
    uiScale,
    lang,
    mods.length,
    enabledModsCount,
    measureFilterLayout,
  ]);

  const openFilterPopover = () => {
    if (filterHoverTimerRef.current !== null) {
      window.clearTimeout(filterHoverTimerRef.current);
      filterHoverTimerRef.current = null;
    }
    if (filterOverflowTimerRef.current !== null) {
      window.clearTimeout(filterOverflowTimerRef.current);
      filterOverflowTimerRef.current = null;
    }

    measureFilterLayout();
    setFilterOverflowOpen(true);
    setFilterMenuOpen(true);
  };

  const closeFilterPopover = () => {
    if (filterHoverTimerRef.current !== null) {
      window.clearTimeout(filterHoverTimerRef.current);
      filterHoverTimerRef.current = null;
    }
    setFilterMenuOpen(false);
    if (filterOverflowTimerRef.current !== null) {
      window.clearTimeout(filterOverflowTimerRef.current);
    }
    filterOverflowTimerRef.current = window.setTimeout(() => {
      setFilterOverflowOpen(false);
      filterOverflowTimerRef.current = null;
    }, 220);
  };

  const scheduleCloseFilterPopover = () => {
    if (filterHoverTimerRef.current !== null) {
      window.clearTimeout(filterHoverTimerRef.current);
    }
    filterHoverTimerRef.current = window.setTimeout(() => {
      filterHoverTimerRef.current = null;
      closeFilterPopover();
    }, 180);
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
    const { x, y } = getFixedMenuCoords(e, 194, 188);
    setModContextMenu({ mod, x, y });
  };

  const displayTitle =
    instance.name === instance.mcVersion
      ? `Minecraft ${instance.mcVersion}`
      : instance.name;
  const showSeparateVersion = !displayTitle.includes(instance.mcVersion);

  const loaderSummary = instance.loaderVersion
    ? `${LOADER_LABELS[instance.loader]} ${instance.loaderVersion}`
    : LOADER_LABELS[instance.loader];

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
  const isRunning = activeSession?.status === "running";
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

  const section = activeTab === "mods" || activeTab === "companion"
    ? null
    : CONTENT_SECTION_CONFIG[activeTab];
  const sectionActions = section && {
    kind: section.kind,
    browseLabel: t(section.browse),
    folderLabel: t(section.open),
    openCatalog: () => openContentCatalog(section.kind),
    openFolder: () => void riftApi.openFolder(`${instance.path}/${section.folder}`)
      .catch((error) => pushToast(error, "error")),
  };
  const hasActiveContent = contentTabDefs.some((tab) => tab.id === activeTab && tab.count > 0);

  const tabListRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<InstanceOverviewTab, HTMLButtonElement | null>>>({});
  const prevTabInstanceIdRef = useRef(instance.id);
  const prevMeasuredTabRef = useRef<InstanceOverviewTab>(activeTab);
  const [tabIndicator, setTabIndicator] = useState<{
    left: number;
    width: number;
    animated: boolean;
  } | null>(null);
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
    section: typeof sectionActions;
  } | null>(
    currentActionMode
      ? { instanceId: instance.id, mode: currentActionMode, section: sectionActions }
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
        section: sectionActions,
      });
    } else if (retainedActionState && retainedActionState.instanceId !== instance.id) {
      setRetainedActionState(null);
    }
  }, [currentActionMode, instance.id, sectionActions, retainedActionState?.instanceId]);

  const tabDepsSignature = contentTabDefs
    .map((tab) => `${tab.id}:${tab.count}`)
    .join("|");
  const hasModUpdatesDot = availableModUpdates.length > 0;
  const hasCompanionUpdateDot =
    Boolean(companionStatus?.updateAvailable) || companionUpdatePhase !== "idle";

  useLayoutEffect(() => {
    const measure = (animated: boolean) => {
      const btn = tabButtonRefs.current[activeTab];
      if (!btn) return;
      setTabIndicator((prev) => {
        const nextLeft = btn.offsetLeft;
        const nextWidth = btn.offsetWidth;
        if (
          prev &&
          prev.left === nextLeft &&
          prev.width === nextWidth &&
          prev.animated === animated
        ) {
          return prev;
        }
        return { left: nextLeft, width: nextWidth, animated };
      });
    };

    const sameInstance = prevTabInstanceIdRef.current === instance.id;
    const tabChanged = prevMeasuredTabRef.current !== activeTab;
    prevTabInstanceIdRef.current = instance.id;
    prevMeasuredTabRef.current = activeTab;

    measure(sameInstance && tabChanged);

    const el = tabListRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure(false));
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab, instance.id, tabDepsSignature, hasModUpdatesDot, hasCompanionUpdateDot]);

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
    (retainedActionState?.instanceId === instance.id ? retainedActionState.section : null);
  const actionButtonCount =
    displayedActionMode === "section"
      ? 2
      : displayedActionMode === "mods"
        ? 3 + (availableModUpdates.length > 0 ? 1 : 0)
        : 0;
  const actionsTrayWidth =
    actionButtonCount > 0
      ? `calc(${actionButtonCount} * 1.75rem + ${actionButtonCount - 1} * 0.375rem)`
      : "0px";
  const activeTabDir =
    tabMotion.instanceId === instance.id && tabMotion.tab === activeTab
      ? tabMotion.dir
      : "none";

  const showModpackUpdateBanner = Boolean(
    modpackUpdate && modpackUpdate.latestVersionId !== dismissedModpackUpdateId
  );

  const showCompanionInstallBanner = Boolean(
    companionDismissTick >= 0 &&
      companionStatus?.supported &&
      !companionStatus.installed &&
      !companionStatus.updateAvailable &&
      !isCompanionInstallPromptDismissed(instance.id)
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
    >
      {/* Drag-and-drop overlay for modded instances (Mods tab) */}
      {isDraggingMods && !isVanilla && activeTab === "mods" && (
        <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-accent-text/60 bg-(--bg-panel)/95 flex flex-col items-center justify-center gap-2 text-accent-text">
          <Upload className="w-6 h-6" />
          <span className="text-[13px] font-medium">{t("dropModsHint")}</span>
        </div>
      )}

      {/* Offline fallback prompt when Microsoft auth servers are unreachable */}
      {offlineFallbackOffer && !activeSession && (
        <div className="mb-3 rounded-xl bg-amber-500/[0.09] border border-amber-400/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 view-enter">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <WifiOff className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-amber-100">
                {t("offlineFallbackTitle")}
              </div>
              <div className="text-[11.5px] text-amber-200/70 leading-relaxed">
                {t("offlineFallbackDesc")}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={handleLaunchOfflineFallback}
              className="h-7 px-3 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/30 text-[11.5px] leading-none font-medium text-amber-100 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>{t("offlineFallbackLaunchBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => clearOfflineFallbackOffer(instance.id)}
              aria-label={t("dismiss")}
              className="w-7 h-7 rounded-lg hover:bg-white/[0.08] flex items-center justify-center text-white/45 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Crash banner if the last launch exited with a non-zero code */}
      {hasCrashedLastRun && lastRun && (
        <div className="mb-3 rounded-xl bg-red-500/[0.08] border border-red-400/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 view-enter">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-red-200 truncate">
                {t("lastCrashTitle")} {lastRun.exitCode}
                {topCrashDiagnosis && (
                  <span className="text-red-200/80 font-normal">
                    {" "}
                    · {t(`diagTitle_${topCrashDiagnosis.code}` as TranslationKey)}
                  </span>
                )}
              </div>
              {topCrashDiagnosis && (
                <div className="text-[11px] text-red-200/62 truncate mt-0.5">
                  {t(`diagHint_${topCrashDiagnosis.code}` as TranslationKey)}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={() => openConsole(instance.id)}
              className="h-7 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[11.5px] text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <SolarTerminalIcon size={12} />
              <span>{t("openLog")}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyLastLog()}
              className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>{t("copyLog")}</span>
            </button>
            <button
              type="button"
              onClick={() => dismissCrashBanner(instance.id)}
              aria-label={t("dismiss")}
              className="w-7 h-7 rounded-lg hover:bg-white/[0.08] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Clean Hero Header with inline Preparing / Running state */}
      <PanelHeader
        leading={<InstanceAvatar instance={instance} size="md" />}
        title={displayTitle}
        subtitle={
          isPreparing ? (
            <span className="text-(color:--text-secondary) truncate tabular-nums">
              {preparingSubtitle}
            </span>
          ) : (
            <div className="flex items-center gap-1.5 truncate tabular-nums">
              {metaItems.map((item, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 min-w-0"
                >
                  {idx > 0 && (
                    <span className="text-(color:--text-muted)/40 shrink-0">·</span>
                  )}
                  <span
                    className={
                      idx === 0
                        ? "text-(color:--text-secondary) truncate"
                        : "truncate"
                    }
                  >
                    {item}
                  </span>
                </span>
              ))}
            </div>
          )
        }
        actions={
          <>
            {!activeSession ? (
              <button
                type="button"
                onClick={handlePlay}
                title={`${t("play")} (${modKeyPrefix}↵)`}
                className={BTN_PRIMARY}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{t("play")}</span>
              </button>
            ) : isPreparing ? (
              <button
                type="button"
                onClick={handleStopClick}
                className={`${BTN_SECONDARY} tabular-nums`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
                <span>
                  {t("cancelLaunch")} · {Math.round(activeSession.progress)}%
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStopClick}
                title={confirmStopArmed ? t("confirmStopDesc") : t("stop")}
                className={`${BTN_DANGER} tabular-nums ${
                  confirmStopArmed ? "bg-red-600 hover:bg-red-500" : ""
                }`}
              >
                <Square className="w-2.5 h-2.5 fill-current shrink-0" />
                <span>
                  {confirmStopArmed ? t("confirmStopShort") : t("stop")}
                </span>
                {!confirmStopArmed && (
                  <span className="text-white/75 font-normal">
                    {formatElapsed(activeSession.startedAt, nowTs)}
                  </span>
                )}
              </button>
            )}

            {showConsoleBtn && (
              <button
                type="button"
                onClick={() => openConsole(instance.id)}
                title={t("console")}
                aria-label={t("console")}
                className={`relative ${BTN_ICON}`}
              >
                <SolarTerminalIcon size={17} />
                {(hasCrashedLastRun || hasCrashReportsOnDisk) && (
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400 absolute top-1.5 right-1.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => riftApi.openFolder(instance.path)}
              title={t("instanceFolder")}
              aria-label={t("instanceFolder")}
              className={BTN_ICON}
            >
              <SolarFolderOpenIcon size={17} />
            </button>

            <button
              type="button"
              onClick={() => openInstanceSettings(instance.id, "general")}
              title={t("settings")}
              aria-label={t("settings")}
              className={BTN_ICON}
            >
              <SolarSettingsIcon size={17} />
            </button>
          </>
        }
        bottom={
          customDescription ? (
            <div className="flex items-start gap-2.5">
              <div className="min-w-0 flex-1">
                {descExpanded ? (
                  <ScrollArea
                    className="max-h-[112px]"
                    viewportClassName="pr-2"
                    trackInset={2}
                    fadeEdges
                  >
                    <p className="text-[12px] leading-[1.55] text-(color:--text-muted) whitespace-pre-line select-text">
                      {customDescription}
                    </p>
                  </ScrollArea>
                ) : (
                  <p
                    ref={descRef}
                    className="text-[12px] leading-[1.55] text-(color:--text-muted) whitespace-pre-line line-clamp-2 select-text"
                  >
                    {customDescription}
                  </p>
                )}
              </div>

              {(descClamped || descExpanded) && (
                <button
                  type="button"
                  onClick={() => setDescExpanded((v) => !v)}
                  className="text-[11px] text-(color:--text-muted)/80 hover:text-(color:--text-primary) transition-colors shrink-0 pt-[1px] cursor-pointer"
                >
                  {descExpanded ? t("showLess") : t("showMore")}
                </button>
              )}
            </div>
          ) : undefined
        }
        progress={
          isPreparing && activeSession
            ? Math.min(100, Math.max(4, activeSession.progress))
            : null
        }
      />

      {/* Modpack update banner (when installed from Modrinth and newer version exists) */}
      {showModpackUpdateBanner && modpackUpdate && (
        <div className="mt-2.5 rounded-xl bg-accent/[0.08] border border-accent-text/22 px-3 py-2 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2 shrink-0 view-enter">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowUpCircle className="w-3.5 h-3.5 text-accent-text shrink-0" />
            <span className="text-[12px] text-white/85 truncate">
              {t("modpackUpdateBannerTitle")}:{" "}
              <span className="font-mono tabular-nums text-accent-text font-medium">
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
              className="h-6 px-2.5 rounded-lg bg-accent/18 hover:bg-accent/28 text-[11px] font-medium text-accent-text flex items-center gap-1 transition-colors cursor-pointer"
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
              className="w-6 h-6 rounded-lg hover:bg-white/[0.08] text-white/40 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Built-in Rift Companion install offer banner for compatible Fabric 26.3 instances */}
      {showCompanionInstallBanner && companionStatus && (
        <div className="mt-2.5 rounded-xl bg-white/[0.035] border border-white/[0.09] px-3 py-2 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2 shrink-0 view-enter">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-3.5 h-3.5 text-accent-text shrink-0" />
            <div className="min-w-0">
              <span className="text-[12px] font-medium text-white/88">
                {t("companionInstallPromptTitle")}
              </span>
              <span className="hidden @[520px]:inline text-[11.5px] text-white/45 ml-2">
                {t("companionInstallPromptDesc")}{" "}
                {companionStatus.supportedMcVersions.join(", ")}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0 ml-auto">
            <button
              type="button"
              disabled={companionInstallMutation.isPending}
              onClick={() => companionInstallMutation.mutate(instance.id)}
              className="h-6 px-2.5 rounded-lg bg-accent/18 hover:bg-accent/28 border border-accent-text/24 text-[11px] font-medium text-accent-text flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
            >
              {companionInstallMutation.isPending ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Plus className="w-3 h-3" />
              )}
              <span>
                {companionInstallMutation.isPending
                  ? t("companionAddingBtn")
                  : t("companionAddBtn")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                dismissCompanionInstallPrompt(instance.id);
                setCompanionDismissTick((n) => n + 1);
              }}
              aria-label={t("dismiss")}
              className="w-6 h-6 rounded-lg hover:bg-white/[0.08] text-white/40 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Section picker and installed content actions */}
      <div
        ref={tabRowRef}
        className="relative z-20 pt-3 pb-1 flex flex-nowrap items-center justify-center shrink-0"
      >
        <div
          ref={tabListRef}
          role="tablist"
          className={`relative ${SEGMENT_TRACK} gap-0.5 shrink-0`}
        >
          {tabIndicator && (
            <span
              aria-hidden="true"
              data-animated={tabIndicator.animated ? "true" : "false"}
              style={{
                transform: `translate3d(${tabIndicator.left}px, 0, 0)`,
                width: `${tabIndicator.width}px`,
              }}
              className="overview-tab-indicator"
            />
          )}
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
                ref={(el) => {
                  tabButtonRefs.current[tab.id] = el;
                }}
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
                className={`group/tab relative z-[1] h-7 leading-none rounded-[9px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer select-none px-1.5 @[720px]:px-2 @[880px]:px-3 text-[11px] @[720px]:text-[11.5px] whitespace-nowrap shrink-0 overflow-hidden disabled:cursor-default ${
                  isActive
                    ? "text-(color:--text-primary)"
                    : "text-(color:--text-muted) hover:text-(color:--text-secondary)"
                }`}
              >
                <span
                  className={`inline-flex items-center justify-center gap-1.5 transition-[opacity,transform] duration-150 ${
                    companionUpdateBusy
                      ? "opacity-0 scale-95"
                      : companionHasUpdate
                        ? "group-hover/tab:opacity-0 group-hover/tab:scale-95 group-focus-visible/tab:opacity-0 group-focus-visible/tab:scale-95"
                        : ""
                  }`}
                >
                  <Icon
                    active={isActive}
                    size={15}
                    className={`shrink-0 transition-[color,opacity,transform] duration-150 ${
                      isActive ? "text-accent-text scale-100" : "opacity-65 scale-[0.97]"
                    }`}
                  />
                  <span className="hidden @[560px]:inline">{tab.label}</span>
                  {tab.count > 0 && (
                    <span
                      className={`hidden @[820px]:inline text-[10.5px] font-mono tabular-nums transition-colors duration-150 ${
                        isActive ? "text-white/62" : "text-white/30"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                  {hasUpdatesBadge && (
                    <span
                      title={`${availableModUpdates.length} ${t("modUpdatesAvailable")}`}
                      className="w-1.5 h-1.5 rounded-full bg-accent-text shrink-0"
                    />
                  )}
                  {companionUpdateMode && (
                    <span className="relative flex w-1.5 h-1.5 shrink-0">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-accent-text/60 animate-ping" />
                      <span className="relative inline-flex w-1.5 h-1.5 rounded-full bg-accent-text" />
                    </span>
                  )}
                </span>

                {companionUpdateMode && (
                  <span
                    aria-hidden={!companionUpdateBusy}
                    className={`absolute inset-0 rounded-[9px] inline-flex items-center justify-center gap-1 overflow-hidden transition-[opacity,transform,background-color,border-color] duration-150 ${
                      companionUpdateBusy
                        ? "opacity-100 scale-100 bg-accent/14 border border-accent-text/30 text-accent-text"
                        : "opacity-0 scale-95 pointer-events-none group-hover/tab:opacity-100 group-hover/tab:scale-100 group-focus-visible/tab:opacity-100 group-focus-visible/tab:scale-100 bg-accent text-on-accent font-semibold"
                    }`}
                  >
                    {companionUpdateBusy && (
                      <span
                        style={{ width: `${companionUpdateProgress}%` }}
                        className="absolute inset-y-0 left-0 bg-accent/32 transition-[width] duration-150 ease-out"
                      />
                    )}
                    <span className="relative z-[1] inline-flex items-center justify-center gap-1">
                      {companionUpdatePhase === "updating" ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          <span className="hidden @[560px]:inline font-mono tabular-nums text-[11px]">
                            {companionUpdateProgress}%
                          </span>
                        </>
                      ) : companionUpdatePhase === "done" ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden @[560px]:inline font-mono tabular-nums text-[11px]">
                            100%
                          </span>
                        </>
                      ) : (
                        <>
                          <Download className="w-3 h-3 shrink-0" />
                          <span className="hidden @[560px]:inline">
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

        <div
          data-visible={hasActiveContent ? "true" : "false"}
          data-animated={actionsTrayAnimated ? "true" : "false"}
          data-popover-open={
            hasActiveContent && (filterMenuOpen || filterOverflowOpen) ? "true" : "false"
          }
          data-inline-filter={filterExpandMode === "inline" ? "true" : "false"}
          aria-hidden={!hasActiveContent}
          inert={!hasActiveContent}
          style={{
            width: hasActiveContent
              ? filterMenuOpen && filterExpandMode === "inline" && filterInlineWidth > 0
                ? `calc(${actionsTrayWidth} + ${filterInlineWidth}px)`
                : actionsTrayWidth
              : "0px",
            marginLeft: hasActiveContent ? "8px" : "0px",
          }}
          className="overview-actions-tray"
        >
          {displayedActionMode && (
            <div className="overview-actions-inner">
              <div
                key={displayedActionMode}
                className={`flex items-center gap-1.5 shrink-0 ${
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
                      className={CONTENT_ACTION_BUTTON}
                    >
                      <Plus className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={displayedSectionActions.openFolder}
                      title={displayedSectionActions.folderLabel}
                      aria-label={displayedSectionActions.folderLabel}
                      className={CONTENT_ACTION_BUTTON}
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
                          dotClass: "bg-white/40",
                        },
                        {
                          id: "enabled" as const,
                          label: t("modsFilterEnabled"),
                          count: enabledModsCount,
                          dotClass: "bg-accent-text",
                        },
                        {
                          id: "disabled" as const,
                          label: t("modsFilterDisabled"),
                          count: disabledModsCount,
                          dotClass: "bg-white/25",
                        },
                      ] as const;
                      const inlineOpen = filterMenuOpen && filterExpandMode === "inline";
                      const dockOpen = filterMenuOpen && filterExpandMode === "dock";

                      return (
                        <div
                          ref={filterMenuRef}
                          data-dock-open={dockOpen ? "true" : "false"}
                          onMouseEnter={openFilterPopover}
                          onMouseLeave={scheduleCloseFilterPopover}
                          className="mod-filter-anchor relative flex items-center"
                        >
                          <div
                            data-inline-open={inlineOpen ? "true" : "false"}
                            data-active={
                              modFilter !== "all" || dockOpen ? "true" : "false"
                            }
                            className="mod-filter-pill"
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
                              className={`relative size-6 rounded-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                modFilter !== "all" || filterMenuOpen
                                  ? "text-white/90"
                                  : "text-white/62 hover:text-white"
                              }`}
                            >
                              <ListFilter className="w-3.5 h-3.5" />
                              {modFilter !== "all" && !inlineOpen && (
                                <span
                                  className={`w-1.5 h-1.5 rounded-full absolute top-0.5 right-0.5 ${
                                    modFilter === "enabled"
                                      ? "bg-accent-text"
                                      : "bg-white/55"
                                  }`}
                                />
                              )}
                            </button>

                            <div
                              role="menu"
                              aria-label={t("filter")}
                              aria-hidden={!inlineOpen}
                              inert={!inlineOpen}
                              className="mod-filter-inline-tray"
                            >
                              <div
                                ref={filterInlineInnerRef}
                                className="mod-filter-inline-inner pl-1"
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
                                      className={`h-6 px-2 rounded-md inline-flex items-center gap-1.5 text-[11.5px] whitespace-nowrap transition-colors cursor-pointer ${
                                        active
                                          ? "bg-white/[0.11] text-white font-medium"
                                          : "text-white/65 hover:text-white hover:bg-white/[0.06]"
                                      }`}
                                    >
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                                      />
                                      <span>{opt.label}</span>
                                      <span className="text-[10.5px] tabular-nums text-white/38">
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
                            <div className="mod-filter-dock">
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
                                    className={`h-7 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap transition-colors cursor-pointer ${
                                      active
                                        ? "bg-white/[0.1] text-white font-medium"
                                        : "text-white/68 hover:text-white hover:bg-white/[0.06]"
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                                    />
                                    <span>{opt.label}</span>
                                    <span className="text-[11px] tabular-nums text-white/38">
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
                        className="size-7 rounded-lg bg-accent hover:bg-accent-hover text-on-accent btn-bevel inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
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
                      className={`${CONTENT_ACTION_BUTTON} disabled:opacity-50`}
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
                      className="size-7 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Plus className="size-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {isVanilla && isRunning && activeSession && (
          <span className="hidden @[580px]:flex items-center absolute right-0 top-3 bottom-1 text-[11.5px] text-accent-text/85 font-mono tabular-nums">
            {t("running")} · {formatElapsed(activeSession.startedAt, nowTs)}
          </span>
        )}
      </div>

      {/* Main content area */}
      <div
        key={`${instance.id}:${activeTab}`}
        data-dir={activeTabDir}
        className="overview-tab-panel flex-1 min-h-0 flex flex-col"
      >
        {activeTab === "companion" ? (
          <div
            role="tabpanel"
            aria-label={t("companionName")}
            className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center"
          >
            <SolarCompanionIcon active size={28} className="text-white/26" />
            <p className="text-[13.5px] font-medium text-white/68">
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
            />
          ) : (
            <InstalledPacksTab
              key={`${instance.id}:${sectionActions.kind}`}
              instance={instance}
              kind={sectionActions.kind}
              mods={mods}
              sectionActions={sectionActions}
            />
          )
        ) : (
          <div className="flex-1 min-h-0 flex flex-col pt-3 mx-auto w-full max-w-[1160px]">
          {mods.length > 0 && (mods.length >= 4 || modSearch.length > 0) && (
            <ContentSearch label={t("modsSearchPlaceholder")} value={modSearch} onChange={setModSearch} />
          )}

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
                  onPrimaryAction={() => openContentCatalog("mod")}
                  secondaryAction={isTauriRuntime() ? {
                    icon: <SolarUploadIcon size={15} strokeWidth={2.1} />,
                    label: t("importLocal"),
                    onClick: () => void handleAddLocalJarClick(),
                    disabled: installModsMutation.isPending,
                  } : undefined}
                />
              ) : filteredMods.length === 0 ? (
                <div className="flex-1 min-h-[140px] flex flex-col items-center justify-center gap-2 text-[12px] text-white/40 py-6">
                  <span>{t("modsNoneMatch")}</span>
                  {(modSearch || modFilter !== "all") && (
                    <button
                      type="button"
                      onClick={() => {
                        setModSearch("");
                        setModFilter("all");
                      }}
                      className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11.5px] text-white/75 hover:text-white transition-colors cursor-pointer"
                    >
                      {t("resetFilter")}
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {filteredMods.map((mod, idx) => {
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
                        key={mod.fileName}
                        ref={(el) => {
                          modRowRefs.current[idx] = el;
                        }}
                        onContextMenu={(e) => openModContextMenu(e, mod)}
                        onMouseDown={(e) => handleModRowMouseDown(e, idx)}
                        className={`group px-1.5 py-2.5 rounded-lg flex items-center gap-2.5 transition-colors select-none ${
                          isSelected
                            ? "bg-white/[0.06] hover:bg-white/[0.08]"
                            : "hover:bg-white/[0.03]"
                        } ${mod.enabled ? "opacity-100" : "opacity-50"}`}
                      >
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
                                ? "border-white/25 hover:border-white/50 bg-transparent text-transparent opacity-100"
                                : "border-white/22 hover:border-white/50 bg-transparent text-transparent opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          }`}
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </button>

                        <button
                          type="button"
                          onClick={() => openModDescription(mod)}
                          title={mod.displayName}
                          aria-label={`${mod.displayName} — ${t("catalogTabOverview")}`}
                          className="rounded-lg shrink-0 cursor-pointer transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                        >
                          <InstalledModIcon src={iconSrc} alt={mod.displayName} />
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => openModDescription(mod)}
                              className={`text-left text-[13.5px] font-medium truncate cursor-pointer hover:underline decoration-white/35 underline-offset-2 focus-visible:outline-none focus-visible:underline ${
                                mod.enabled
                                  ? "text-(color:--text-primary) hover:text-white"
                                  : "text-(color:--text-muted) line-through hover:text-(color:--text-secondary)"
                              }`}
                            >
                              {mod.displayName}
                            </button>
                            {cleanVersion && (
                              <span
                                title={cleanVersion}
                                className="text-[11.5px] text-white/35 tabular-nums max-w-[140px] truncate shrink-0"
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
                              <span className="text-[11px] font-mono tabular-nums text-accent-text max-w-[120px] truncate shrink-0">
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
                                className="text-[11px] font-mono tabular-nums text-accent-text max-w-[120px] truncate shrink-0"
                              >
                                → {modUpdate.latestVersionNumber}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-white/26 group-hover:text-white/40 transition-colors truncate mt-0.5">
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
                            className="h-6 px-2 rounded-md bg-accent/16 hover:bg-accent/28 border border-accent-text/22 text-[11px] font-medium text-accent-text flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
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
                            className="h-6 px-2 rounded-md bg-accent/16 hover:bg-accent/28 border border-accent-text/22 text-[11px] font-medium text-accent-text flex items-center gap-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            {isUpdatingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <ArrowUpCircle className="w-3 h-3" />
                            )}
                            <span>{t("updateModBtn")}</span>
                          </button>
                        )}

                        <ConfirmMorphIconButton
                          onConfirm={() => deleteModMutation.mutate(mod.fileName)}
                          disabled={deleteModMutation.isPending}
                          title={t("deleteMod")}
                          confirmTitle={t("delete")}
                          icon={<Trash2 className="w-3.5 h-3.5" />}
                          className="text-white/25 hover:text-red-400 hover:bg-red-500/10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          confirmClassName="bg-red-500/24 border border-red-400/50 text-red-200 hover:bg-red-500/35 opacity-100 scale-[1.04]"
                        />

                        <Switch
                          checked={mod.enabled}
                          tone="subtle"
                          onChange={() =>
                            toggleModMutation.mutate(mod.fileName)
                          }
                          ariaLabel={`Toggle ${mod.displayName}`}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>

            {/* Bulk selection bar */}
            {selectedModFiles.size > 0 && (
              <div className="mt-2 pt-2 border-t border-white/[0.065] flex flex-wrap items-center justify-between gap-2 shrink-0 view-enter">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    title={t("selectAllMods")}
                    aria-label={t("selectAllMods")}
                    className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      allFilteredSelected
                        ? "bg-accent border-accent text-on-accent"
                        : "bg-white/[0.06] border-white/30 text-white/80 hover:border-white/50"
                    }`}
                  >
                    {allFilteredSelected ? (
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    ) : (
                      <Minus className="w-2.5 h-2.5 stroke-[3]" />
                    )}
                  </button>
                  <span className="text-[12px] font-medium text-white/80 tabular-nums truncate">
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
                      className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11.5px] text-white/80 hover:text-white flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3 h-3 text-accent-text" />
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
                      className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11.5px] text-white/80 hover:text-white flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3 h-3 text-white/45" />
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
                    className="w-7 h-7 rounded-lg hover:bg-white/[0.08] text-white/45 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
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
              <div
                ref={modContextMenuRef}
                role="menu"
                style={{ top: modContextMenu.y, left: modContextMenu.x }}
                className={`fixed z-50 w-[194px] ${POPOVER_SURFACE}`}
              >
                {isBatch ? (
                  <>
                    <div className="px-2.5 py-1 text-[10.5px] font-medium text-(color:--text-muted)/70 tabular-nums">
                      {selectedModFiles.size} {t("selectedModsLabel")}
                    </div>
                    {hasDisabledSelected && (
                      <button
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
                        <Power className="w-3.5 h-3.5 text-accent-text" />
                        <span>
                          {t("enableMod")} ({selectedModFiles.size})
                        </span>
                      </button>
                    )}
                    {hasEnabledSelected && (
                      <button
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
                        <Power className="w-3.5 h-3.5 text-(color:--text-muted)" />
                        <span>
                          {t("disableMod")} ({selectedModFiles.size})
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        setSelectedModFiles(new Set());
                      }}
                      className={MENU_ITEM}
                    >
                      <X className="w-3.5 h-3.5 text-(color:--text-muted)" />
                      <span>{t("clearSelection")}</span>
                    </button>
                    <div className={MENU_DIVIDER} />
                    <button
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        setConfirmBulkModalOpen(true);
                      }}
                      className={MENU_ITEM_DANGER}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {t("delete")} ({selectedModFiles.size})
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        toggleModMutation.mutate(targetMod.fileName);
                      }}
                      className={MENU_ITEM}
                    >
                      <Power
                        className={`w-3.5 h-3.5 ${
                          targetMod.enabled ? "text-(color:--text-muted)" : "text-accent-text"
                        }`}
                      />
                      <span>
                        {targetMod.enabled ? t("disableMod") : t("enableMod")}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        toggleModSelection(targetMod.fileName);
                      }}
                      className={MENU_ITEM}
                    >
                      <Check
                        className={`w-3.5 h-3.5 ${
                          isModSelected ? "text-accent-text" : "text-(color:--text-muted)"
                        }`}
                      />
                      <span>
                        {isModSelected ? t("deselectMod") : t("selectMod")}
                      </span>
                    </button>

                    <button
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
                        type="button"
                        onClick={() => {
                          setModContextMenu(null);
                          void riftApi.openUrl(
                            `https://modrinth.com/mod/${targetMod.projectId}`
                          );
                        }}
                        className={MENU_ITEM}
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-(color:--text-muted)" />
                        <span>{t("catalogOpenModrinth")}</span>
                      </button>
                    )}
                    {targetMod.source === "curseforge" && targetMod.projectId && (
                      <button
                        type="button"
                        onClick={() => {
                          setModContextMenu(null);
                          void riftApi.openUrl(
                            `https://www.curseforge.com/minecraft/mc-mods/${targetMod.modId || targetMod.projectId}`
                          );
                        }}
                        className={MENU_ITEM}
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-(color:--text-muted)" />
                        <span>{t("catalogOpenCurseforge")}</span>
                      </button>
                    )}

                    <div className={MENU_DIVIDER} />

                    <ConfirmMorphMenuItem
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
                      icon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
                      className={MENU_ITEM_DANGER}
                    />
                  </>
                )}
              </div>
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
