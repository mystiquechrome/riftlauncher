import { useEffect, useMemo, useRef, useState } from "react";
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
  Search,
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
  INPUT_XS,
  MENU_DIVIDER,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  POPOVER_SURFACE,
  POPOVER_SURFACE_STATIC,
  SEGMENT_TRACK,
  segmentTabClass,
} from "@/shared/ui/ui";
import {
  SolarFolderOpenIcon,
  SolarModsIcon,
  SolarResourcePacksIcon,
  SolarSettingsIcon,
  SolarShadersIcon,
  SolarTerminalIcon,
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
  InstalledPacksTab,
  WorldsTab,
} from "@/features/panel/InstanceContentTabs";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import {
  COMPANION_OVERVIEW_QUERY_KEY,
  dismissCompanionInstallPrompt,
  dismissCompanionUpdateForBuild,
  formatCompanionVersionDiff,
  isCompanionInstallPromptDismissed,
  isCompanionUpdateDismissed,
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
  const activeSession = useLauncherStore((s) => s.sessions[instance.id]);
  const lastRun = useLauncherStore((s) => s.lastRuns[instance.id]);
  const offlineFallbackOffer = useLauncherStore(
    (s) => s.offlineFallbackOffers[instance.id]
  );
  const queryClient = useQueryClient();

  const isVanilla = instance.loader === "vanilla";
  const availableTabs: InstanceOverviewTab[] = isVanilla
    ? ["worlds", "resourcepacks"]
    : ["mods", "resourcepacks", "shaderpacks", "worlds"];
  const activeTab: InstanceOverviewTab = availableTabs.includes(
    instanceOverviewTab
  )
    ? instanceOverviewTab
    : availableTabs[0];

  const [modSearch, setModSearch] = useState("");
  const [modFilter, setModFilter] = useState<ModFilter>("all");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const filterHoverTimerRef = useRef<number | null>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);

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
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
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
    setConfirmDeleteSelected(false);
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
      setConfirmDeleteSelected(false);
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
        setFilterMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFilterMenuOpen(false);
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
        !modContextMenu
      ) {
        if (confirmDeleteSelected) {
          setConfirmDeleteSelected(false);
        } else {
          setSelectedModFiles(new Set());
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    selectedModFiles.size,
    confirmDeleteSelected,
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

  const openFilterPopover = () => {
    if (filterHoverTimerRef.current !== null) {
      window.clearTimeout(filterHoverTimerRef.current);
      filterHoverTimerRef.current = null;
    }
    setFilterMenuOpen(true);
  };

  const scheduleCloseFilterPopover = () => {
    if (filterHoverTimerRef.current !== null) {
      window.clearTimeout(filterHoverTimerRef.current);
    }
    filterHoverTimerRef.current = window.setTimeout(() => {
      setFilterMenuOpen(false);
      filterHoverTimerRef.current = null;
    }, 150);
  };

  const toggleModSelection = (fileName: string, shiftKey = false) => {
    setConfirmDeleteSelected(false);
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
      setConfirmDeleteSelected(false);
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
    setConfirmDeleteSelected(false);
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

  const showModpackUpdateBanner = Boolean(
    modpackUpdate && modpackUpdate.latestVersionId !== dismissedModpackUpdateId
  );

  const showCompanionUpdateBanner = Boolean(
    companionDismissTick >= 0 &&
      companionStatus?.updateAvailable &&
      !isCompanionUpdateDismissed(instance.id, companionStatus.bundledSha256)
  );
  const showCompanionInstallBanner = Boolean(
    !showCompanionUpdateBanner &&
      companionStatus?.supported &&
      !companionStatus.installed &&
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
                  `https://modrinth.com/modpack/${modpackUpdate.projectId}/version/${modpackUpdate.latestVersionId}`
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

      {/* Built-in Rift Companion update banner */}
      {showCompanionUpdateBanner && companionStatus && (
        <div className="mt-2.5 rounded-xl bg-accent/[0.08] border border-accent-text/24 px-3 py-2 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2 shrink-0 view-enter">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowUpCircle className="w-3.5 h-3.5 text-accent-text shrink-0" />
            <span className="text-[12px] text-white/88 truncate">
              {t("companionUpdateBannerTitle")}:{" "}
              <span className="font-mono tabular-nums text-accent-text font-medium">
                {formatCompanionVersionDiff(
                  companionStatus,
                  t("companionNewBuildTag")
                )}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0 ml-auto">
            <button
              type="button"
              disabled={companionInstallMutation.isPending}
              onClick={() => companionInstallMutation.mutate(instance.id)}
              className="h-6 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
            >
              {companionInstallMutation.isPending ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Download className="w-3 h-3" />
              )}
              <span>
                {companionInstallMutation.isPending
                  ? t("companionUpdatingBtn")
                  : t("companionUpdateBtn")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                dismissCompanionUpdateForBuild(
                  instance.id,
                  companionStatus.bundledSha256
                );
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

      {/* Segmented instance content tab bar */}
      <div className="pt-3 pb-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-1 @[580px]:gap-x-2 shrink-0">
        <div />

        <div
          role="tablist"
          className={`${SEGMENT_TRACK} gap-0.5 max-w-full`}
        >
          {contentTabDefs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const hasUpdatesBadge =
              tab.id === "mods" &&
              (availableModUpdates.length > 0 ||
                Boolean(companionStatus?.updateAvailable));

            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setInstanceOverviewTab(tab.id)}
                className={`${segmentTabClass(isActive, "custom")} px-2 @[520px]:px-3 text-[11px] @[520px]:text-[11.5px] whitespace-nowrap shrink-0`}
              >
                <Icon
                  active={isActive}
                  size={15}
                  className={`hidden @[480px]:block shrink-0 ${
                    isActive ? "text-accent-text" : "opacity-65"
                  }`}
                />
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`text-[10.5px] font-mono tabular-nums ${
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
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-end min-w-0">
          {isVanilla && isRunning && activeSession && (
            <span className="hidden @[580px]:inline text-[11.5px] text-accent-text/85 font-mono tabular-nums shrink-0 truncate">
              {t("running")} · {formatElapsed(activeSession.startedAt, nowTs)}
            </span>
          )}
        </div>
      </div>

      {/* Main content area */}
      {activeTab === "resourcepacks" ? (
        <InstalledPacksTab
          key={`${instance.id}:resourcepack`}
          instance={instance}
          kind="resourcepack"
          mods={mods}
        />
      ) : activeTab === "shaderpacks" ? (
        <InstalledPacksTab
          key={`${instance.id}:shader`}
          instance={instance}
          kind="shader"
          mods={mods}
        />
      ) : activeTab === "worlds" ? (
        <WorldsTab
          instance={instance}
          activeAccount={activeAccount}
          mods={mods}
        />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col pt-3 mx-auto w-full max-w-[1160px] view-enter">
          {/* Quiet mods toolbar (hidden when empty) */}
          {mods.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pb-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[12.5px] font-medium text-white/65">
                  {t("mods")}
                </span>
                <span className="text-[11.5px] text-white/30 tabular-nums">
                  {enabledModsCount}/{mods.length}
                </span>

                <div
                  ref={filterMenuRef}
                  onMouseEnter={openFilterPopover}
                  onMouseLeave={scheduleCloseFilterPopover}
                  className="relative flex items-center"
                >
                  <button
                    type="button"
                    onClick={() => setFilterMenuOpen((v) => !v)}
                    aria-expanded={filterMenuOpen}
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
                    className={`relative w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                      modFilter !== "all" || filterMenuOpen
                        ? "text-white/90 bg-white/[0.06]"
                        : "text-white/35 hover:text-white/85 hover:bg-white/[0.05]"
                    }`}
                  >
                    <ListFilter className="w-3.5 h-3.5" />
                    {modFilter !== "all" && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full absolute top-1 right-1 ${
                          modFilter === "enabled"
                            ? "bg-accent-text"
                            : "bg-white/55"
                        }`}
                      />
                    )}
                  </button>

                  {filterMenuOpen && (
                    <div className="absolute left-0 top-full pt-1 z-40">
                      <div className={`w-[144px] ${POPOVER_SURFACE_STATIC}`}>
                        {(
                          [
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
                          ] as const
                        ).map((opt) => {
                          const active = modFilter === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setModFilter(opt.id);
                                setFilterMenuOpen(false);
                              }}
                              className={`w-full px-2.5 h-7 rounded-lg flex items-center justify-between text-[12px] transition-colors cursor-pointer ${
                                active
                                  ? "bg-white/[0.09] text-white font-medium"
                                  : "text-white/75 hover:text-white hover:bg-white/[0.06]"
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${opt.dotClass}`}
                                />
                                <span>{opt.label}</span>
                              </span>
                              <span className="text-[11px] tabular-nums text-white/38">
                                {opt.count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 justify-end ml-auto">
                {(mods.length >= 4 || modSearch.length > 0) && (
                  <div className="relative w-[132px] @[460px]:w-[168px]">
                    <Search className="w-3 h-3 text-white/28 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={modSearch}
                      onChange={(e) => setModSearch(e.target.value)}
                      placeholder={t("modsSearchPlaceholder")}
                      className={`w-full ${INPUT_XS} pl-7 pr-6`}
                    />
                    {modSearch && (
                      <button
                        type="button"
                        onClick={() => setModSearch("")}
                        aria-label={t("clear")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-white/35 hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                {availableModUpdates.length > 0 && (
                  <button
                    type="button"
                    disabled={updateModsMutation.isPending}
                    onClick={handleUpdateAllMods}
                    className="h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-[11.5px] leading-none font-medium btn-bevel inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {updatingModFile === "__all__" ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3" />
                    )}
                    <span>
                      {updatingModFile === "__all__"
                        ? t("updatingMods")
                        : `${t("updateAllMods")} (${availableModUpdates.length})`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={checkModUpdatesMutation.isPending}
                  onClick={() => checkModUpdatesMutation.mutate()}
                  title={t("checkModUpdates")}
                  className="h-7 px-2 rounded-lg bg-white/[0.045] hover:bg-white/[0.1] text-[11.5px] text-white/62 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${
                      checkModUpdatesMutation.isPending ? "animate-spin" : ""
                    }`}
                  />
                  <span className="hidden @[620px]:inline">
                    {checkModUpdatesMutation.isPending
                      ? t("checkingModUpdates")
                      : t("checkModUpdates")}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => openContentCatalog("mod")}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[12px] text-white/85 hover:text-white flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("addShort")}</span>
                </button>
              </div>
            </div>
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
                  onImportLocal={
                    isTauriRuntime()
                      ? () => void handleAddLocalJarClick()
                      : undefined
                  }
                  importLocalLabel={t("importLocal")}
                  importLocalPending={installModsMutation.isPending}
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
                <div className="divide-y divide-white/[0.045]">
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
                  {confirmDeleteSelected ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSelected(false)}
                        className="h-7 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[11.5px] text-white/80 transition-colors cursor-pointer"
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
                        className="h-7 px-2.5 rounded-lg bg-danger hover:bg-danger-hover disabled:opacity-50 text-[11.5px] font-medium text-white flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>
                          {t("delete")} ({selectedModFiles.size})
                        </span>
                      </button>
                    </>
                  ) : (
                    <>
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
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSelected(true)}
                        className="h-7 px-2.5 rounded-lg bg-red-500/14 hover:bg-red-500/24 text-[11.5px] font-medium text-red-300 flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{t("delete")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedModFiles(new Set());
                          setConfirmDeleteSelected(false);
                        }}
                        title={t("clearSelection")}
                        aria-label={t("clearSelection")}
                        className="w-7 h-7 rounded-lg hover:bg-white/[0.08] text-white/45 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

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
                        setConfirmDeleteSelected(false);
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

                    <div className={MENU_DIVIDER} />

                    <button
                      type="button"
                      onClick={() => {
                        setModContextMenu(null);
                        deleteModMutation.mutate(targetMod.fileName, {
                          onSuccess: () => {
                            pushToast(
                              `${t("deletedToast")} ${targetMod.displayName}`
                            );
                          },
                        });
                      }}
                      className={MENU_ITEM_DANGER}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t("delete")}</span>
                    </button>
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
