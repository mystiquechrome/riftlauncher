import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { DIALOG_EXIT_MS, prefersReducedMotion } from "@/shared/motion";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CpuIcon } from "@solar-icons/react/linear/cpu";
import { CupHotIcon } from "@solar-icons/react/linear/cup-hot";
import { GamepadIcon } from "@solar-icons/react/linear/gamepad";
import { MonitorIcon } from "@solar-icons/react/linear/monitor";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  AlertTriangle,
  Archive,
  ArrowUpCircle,
  Camera,
  Check,
  ChevronRight,
  FolderOpen,
  Loader2,
  Pipette,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from "@/shared/ui/icons";
import {
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  INPUT_SM,
  MODAL_BACKDROP,
  MODAL_CARD,
  SURFACE_CARD,
  checkboxClass,
} from "@/shared/ui/ui";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  formatFileSize,
  getFileManagerLabel,
  isLoaderCompatible,
} from "@/shared/i18n";
import type {
  ExportMrpackResult,
  Instance,
  JavaInstallation,
  MinecraftVersionSummary,
  ModLoader,
  RepairInstanceResult,
  RepairProgress,
  UpdateInstanceInput,
} from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { AccentColorPicker } from "@/shared/ui/AccentColorPicker";
import {
  InstanceAvatar,
  resizeImageToDataUrl,
} from "@/shared/ui/InstanceAvatar";
import {
  LOADER_VISUALS,
  LoaderIcon,
  isDefaultLoaderAccent,
  resolveLoaderAccent,
} from "@/shared/ui/LoaderIcon";
import { RangeSlider } from "@/shared/ui/RangeSlider";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InstanceMcSettingsTab } from "@/features/panel/InstanceMcSettingsTab";
import { InstanceDescriptionComposer } from "@/features/panel/InstanceDescriptionComposer";
import {
  ConfirmMorphButton,
  ConfirmMorphIconButton,
} from "@/shared/ui/ConfirmMorphButton";
import {
  formatCompanionVersionDiff,
  useCompanionMutations,
  useInstanceCompanionStatus,
} from "@/features/panel/useCompanionStatus";
import { processUploadedImage } from "@/features/players/demoArt";
import {
  sanitizeWallPostHtml,
  type WallPostText,
} from "@/features/players/wallPostText";
import {
  INSTANCE_BANNER_PRESETS,
  findInstanceBannerPreset,
  isAutoInstanceBannerPreset,
  isCustomInstanceBannerColor,
  resolveAdaptiveBannerGradient,
  resolveInstanceBanner,
  resolveInstanceBannerColor,
  resolveInstanceBannerPresetGradient,
  useInstanceAvatarPalette,
} from "@/shared/ui/instanceBanner";

const SETTINGS_SECTION_LABEL =
  "px-4 text-[11.5px] font-medium text-(color:--text-muted)/75";

const SETTINGS_GROUP_CARD =
  "flex flex-col gap-1 rounded-xl bg-transparent";

const SETTINGS_ROW =
  "group flex w-full min-h-12 cursor-pointer items-center gap-3 rounded-xl px-4 py-2 text-left text-[13px] transition-colors enabled:hover:bg-ink/[0.04] focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-55";

const SETTINGS_DRAWER_BODY =
  "mt-1.5 mb-0.5 rounded-xl bg-ink/[0.025] px-3.5 py-3";

const BORDERLESS_INPUT_SM =
  "h-8 px-2.5 rounded-xl bg-(--bg-recessed) hover:bg-ink/[0.05] focus:bg-ink/[0.06] text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

const ACTION_ROW_BTN =
  "h-9 px-3 rounded-xl bg-ink/[0.04] hover:bg-ink/[0.08] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12.5px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

type InlineSettingSection =
  | "mcVersion"
  | "loader"
  | "java"
  | "window"
  | "server"
  | "advanced";

interface InstanceSettingsViewProps {
  instance: Instance;
}

const LOADER_ITEMS: { value: ModLoader; label: string }[] = [
  { value: "vanilla", label: "Vanilla" },
  { value: "fabric", label: "Fabric" },
  { value: "neoforge", label: "NeoForge" },
  { value: "forge", label: "Forge" },
  { value: "quilt", label: "Quilt" },
];

const VERSION_TYPES = [
  { id: "release", label: "versionRelease" },
  { id: "snapshot", label: "versionSnapshot" },
  { id: "old_beta", label: "versionBeta" },
  { id: "old_alpha", label: "versionAlpha" },
] as const;

const JVM_PRESETS = [
  {
    label: "G1GC",
    args: "-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions",
  },
  {
    label: "ZGC",
    args: "-XX:+UseZGC -XX:+ZGenerational",
  },
  {
    label: "Aikar",
    args: "-XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50",
  },
];

function isInsideAccentPickerPopover(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('[data-accent-picker-popover="true"]'))
  );
}

function summarizeJavaLabel(
  path: string,
  managedJavas: {
    major: number;
    version: string | null;
    path: string | null;
    installed: boolean;
  }[],
  detectedJavas: JavaInstallation[] | null,
  globalJavaPath: string | null | undefined,
  automaticLabel: string
): string {
  const effective = path.trim() || globalJavaPath?.trim() || "";
  if (!effective) return automaticLabel;
  const managed = managedJavas.find((j) => j.installed && j.path === effective);
  if (managed) return `Java ${managed.major} · Temurin`;
  const detected = detectedJavas?.find((j) => j.path === effective);
  if (detected)
    return `Java ${detected.major ?? detected.version} · ${detected.vendor}`;
  const parts = effective.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? effective;
}

export function InstanceSettingsView({ instance }: InstanceSettingsViewProps) {
  const { t, lang } = useT();
  const resolvedTheme = useLauncherStore((s) => s.resolvedTheme);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const selectInstance = useLauncherStore((s) => s.selectInstance);
  const activeTab = useLauncherStore((s) => s.instanceSettingsTab);
  const setActiveTab = useLauncherStore((s) => s.setInstanceSettingsTab);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const bannerBtnRef = useRef<HTMLButtonElement>(null);
  const bannerPopoverRef = useRef<HTMLDivElement>(null);
  const avatarBtnRef = useRef<HTMLButtonElement>(null);
  const avatarPopoverRef = useRef<HTMLDivElement>(null);
  const serverInputRef = useRef<HTMLInputElement>(null);

  // Core editable fields
  const [name, setName] = useState(instance.name);
  const [descValue, setDescValue] = useState<WallPostText>(() => ({
    text: instance.description ?? "",
    formattedHtml: sanitizeWallPostHtml(instance.descriptionHtml),
  }));
  const [iconAccent, setIconAccent] = useState(instance.iconAccent);
  const [iconData, setIconData] = useState<string | null>(instance.iconData);
  const [bannerPreset, setBannerPreset] = useState<string | null>(
    instance.bannerPreset ?? null
  );
  const [bannerData, setBannerData] = useState<string | null>(
    instance.bannerData ?? null
  );
  const [mcVersion, setMcVersion] = useState(instance.mcVersion);
  const [loader, setLoader] = useState<ModLoader>(instance.loader);
  const [loaderVersion, setLoaderVersion] = useState(
    instance.loaderVersion ?? ""
  );

  // Popovers & inline drawer disclosure states
  const [bannerMenuOpen, setBannerMenuOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [openSection, setOpenSection] = useState<InlineSettingSection | null>(
    null
  );
  const [descComposerOpen, setDescComposerOpen] = useState(false);

  const closeAllOverlays = useCallback(() => {
    setBannerMenuOpen(false);
    setAvatarMenuOpen(false);
    setOpenSection(null);
  }, []);

  const toggleSection = useCallback((section: InlineSettingSection) => {
    setBannerMenuOpen(false);
    setAvatarMenuOpen(false);
    setOpenSection((prev) => (prev === section ? null : section));
  }, []);

  // Export .mrpack modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportName, setExportName] = useState(instance.name);
  const [exportVersionId, setExportVersionId] = useState("1.0.0");
  const [exportSummary, setExportSummary] = useState(instance.description ?? "");
  const [exportIncludeConfig, setExportIncludeConfig] = useState(true);
  const [exportIncludeResourcepacks, setExportIncludeResourcepacks] =
    useState(true);
  const [exportIncludeShaderpacks, setExportIncludeShaderpacks] =
    useState(true);
  const [exportIncludeOptionsTxt, setExportIncludeOptionsTxt] = useState(true);
  const [exportIncludeServersDat, setExportIncludeServersDat] = useState(false);
  const [exportIncludeSaves, setExportIncludeSaves] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastExportResult, setLastExportResult] =
    useState<ExportMrpackResult | null>(null);

  // Repair & verify instance modal state
  const [repairModalOpen, setRepairModalOpen] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [repairProgress, setRepairProgress] = useState<RepairProgress | null>(
    null
  );
  const [repairResult, setRepairResult] =
    useState<RepairInstanceResult | null>(null);

  // Memory override (null = inherit global launcher default)
  const [customMemoryMb, setCustomMemoryMb] = useState<number | null>(
    instance.memoryMb
  );

  // Launch & runtime fields
  const [quickPlayServer, setQuickPlayServer] = useState(
    instance.quickPlayServer ?? ""
  );
  const [closeOnLaunch, setCloseOnLaunch] = useState<boolean | null>(
    instance.closeOnLaunch ?? null
  );
  const [jvmArgs, setJvmArgs] = useState(instance.jvmArgs ?? "");
  const [javaPath, setJavaPath] = useState(instance.javaPath ?? "");
  const [detectedJavas, setDetectedJavas] = useState<JavaInstallation[] | null>(
    null
  );
  const [detectingJava, setDetectingJava] = useState(false);
  const [preLaunchHook, setPreLaunchHook] = useState(
    instance.preLaunchHook ?? ""
  );
  const [postExitHook, setPostExitHook] = useState(instance.postExitHook ?? "");
  const [envVars, setEnvVars] = useState(instance.envVars ?? "");

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: riftApi.getSettings,
  });

  const { data: platform } = useQuery({
    queryKey: ["platform"],
    queryFn: riftApi.getPlatformInfo,
  });

  const { data: managedJavas = [] } = useQuery({
    queryKey: ["managed-javas"],
    queryFn: riftApi.listManagedJavas,
    staleTime: 30_000,
  });

  const { data: mcVersions = [], isFetching: loadingMcVersions } = useQuery({
    queryKey: ["minecraft-versions"],
    queryFn: () => riftApi.getMinecraftVersions(false),
    staleTime: 1000 * 60 * 15,
  });

  const { data: installedMods = [] } = useQuery({
    queryKey: ["instance-mods", instance.id],
    queryFn: () => riftApi.listInstanceMods(instance.id),
    staleTime: 15_000,
  });

  const { status: companionStatus } = useInstanceCompanionStatus(instance.id);
  const {
    installOrUpdateMutation: companionInstallMutation,
    removeMutation: companionRemoveMutation,
  } = useCompanionMutations();

  const { data: loaderVersions = [], isFetching: loadingLoaderVersions } =
    useQuery({
      queryKey: ["loader-versions", loader, mcVersion],
      queryFn: () => riftApi.getLoaderVersions(loader, mcVersion),
      enabled: loader !== "vanilla",
      staleTime: 1000 * 60 * 15,
    });

  const installedManagedJavas = useMemo(
    () => managedJavas.filter((j) => j.installed && j.path),
    [managedJavas]
  );

  const selectedMcVersionMeta = useMemo(
    () => mcVersions.find((v) => v.id === mcVersion),
    [mcVersions, mcVersion]
  );

  const handleRefreshMcVersions = useCallback(async () => {
    const fresh = await riftApi.getMinecraftVersions(true);
    queryClient.setQueryData(["minecraft-versions"], fresh);
  }, [queryClient]);

  const handleSelectMcVersion = useCallback(
    (nextVersion: string) => {
      if (nextVersion === mcVersion) return;
      const nextMeta = mcVersions.find((v) => v.id === nextVersion);
      setMcVersion(nextVersion);
      setLoaderVersion("");
      const compat = isLoaderCompatible(loader, nextVersion, nextMeta, lang);
      if (!compat.compatible) {
        const fabricOk = isLoaderCompatible("fabric", nextVersion, nextMeta, lang);
        setLoader(fabricOk.compatible ? "fabric" : "vanilla");
      }
    },
    [mcVersion, mcVersions, loader, lang]
  );

  const handleSelectLoader = useCallback(
    (nextLoader: ModLoader) => {
      if (nextLoader === loader) return;
      setLoader(nextLoader);
      setLoaderVersion("");
    },
    [loader]
  );

  const globalMemoryMb = settings?.defaultMemoryMb ?? 4096;
  const displayedMemoryMb = customMemoryMb ?? globalMemoryMb;
  const systemRamMb = platform?.totalMemoryMb ?? 16384;
  const maxRamMb = useMemo(() => {
    const cap = Math.min(
      32768,
      Math.max(4096, Math.floor((systemRamMb * 0.85) / 512) * 512)
    );
    return Math.max(cap, displayedMemoryMb);
  }, [systemRamMb, displayedMemoryMb]);

  const recommendedMaxMb = useMemo(
    () =>
      Math.min(
        maxRamMb,
        Math.max(
          4096,
          Math.min(8192, Math.floor((systemRamMb * 0.5) / 512) * 512)
        )
      ),
    [maxRamMb, systemRamMb]
  );

  const memoryUnit = lang === "ru" ? "гб" : "gb";
  const memoryLabel = (displayedMemoryMb / 1024).toLocaleString(lang);

  const normalizedDescText = descValue.text.trim() || null;
  const normalizedDescHtml = normalizedDescText
    ? sanitizeWallPostHtml(descValue.formattedHtml)
    : null;

  // Build normalized payload for autosave diffing
  const currentPayload = useMemo<UpdateInstanceInput>(
    () => ({
      id: instance.id,
      name: name.trim() || instance.name,
      mcVersion,
      loader,
      loaderVersion: loader === "vanilla" ? "" : loaderVersion.trim(),
      memoryMb: customMemoryMb,
      jvmArgs: jvmArgs.trim() || null,
      javaPath: javaPath.trim() || null,
      windowWidth: null,
      windowHeight: null,
      fullscreen: false,
      preLaunchHook: preLaunchHook.trim() || null,
      postExitHook: postExitHook.trim() || null,
      envVars: envVars.trim() || null,
      quickPlayServer: quickPlayServer.trim() || null,
      closeOnLaunch,
      iconAccent,
      iconData,
      bannerPreset: bannerPreset?.trim() || null,
      bannerData,
      description: normalizedDescText,
      descriptionHtml: normalizedDescHtml,
    }),
    [
      instance.id,
      instance.name,
      mcVersion,
      loader,
      name,
      loaderVersion,
      customMemoryMb,
      jvmArgs,
      javaPath,
      preLaunchHook,
      postExitHook,
      envVars,
      quickPlayServer,
      closeOnLaunch,
      iconAccent,
      iconData,
      bannerPreset,
      bannerData,
      normalizedDescText,
      normalizedDescHtml,
    ]
  );

  const initialPayloadJson = useMemo(() => {
    const initDesc = instance.description?.trim() || null;
    return JSON.stringify({
      id: instance.id,
      name: instance.name,
      mcVersion: instance.mcVersion,
      loader: instance.loader,
      loaderVersion:
        instance.loader === "vanilla"
          ? ""
          : (instance.loaderVersion ?? "").trim(),
      memoryMb: instance.memoryMb,
      jvmArgs: instance.jvmArgs?.trim() || null,
      javaPath: instance.javaPath?.trim() || null,
      windowWidth: null,
      windowHeight: null,
      fullscreen: false,
      preLaunchHook: instance.preLaunchHook?.trim() || null,
      postExitHook: instance.postExitHook?.trim() || null,
      envVars: instance.envVars?.trim() || null,
      quickPlayServer: instance.quickPlayServer?.trim() || null,
      closeOnLaunch: instance.closeOnLaunch ?? null,
      iconAccent: instance.iconAccent,
      iconData: instance.iconData,
      bannerPreset: instance.bannerPreset?.trim() || null,
      bannerData: instance.bannerData ?? null,
      description: initDesc,
      descriptionHtml: initDesc
        ? sanitizeWallPostHtml(instance.descriptionHtml)
        : null,
    });
  }, [instance]);

  const lastSavedJsonRef = useRef<string>(initialPayloadJson);
  const lastQueuedJsonRef = useRef<string>(initialPayloadJson);
  const latestPayloadRef = useRef<UpdateInstanceInput>(currentPayload);
  const latestPayloadJsonRef = useRef<string>(JSON.stringify(currentPayload));
  const debounceTimerRef = useRef<number | null>(null);
  const deletedRef = useRef(false);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  latestPayloadRef.current = currentPayload;
  latestPayloadJsonRef.current = JSON.stringify(currentPayload);

  const enqueueSave = useCallback(
    (payload: UpdateInstanceInput, payloadJson: string) => {
      lastQueuedJsonRef.current = payloadJson;
      const save = saveQueueRef.current.then(async () => {
        if (deletedRef.current || payloadJson === lastSavedJsonRef.current)
          return;
        try {
          await riftApi.updateInstance(payload);
          lastSavedJsonRef.current = payloadJson;
          void queryClient.invalidateQueries({ queryKey: ["instances"] });
        } catch (err) {
          pushToast(err, "error");
        }
      });
      saveQueueRef.current = save.catch(() => {});
      return save;
    },
    [queryClient, pushToast]
  );

  // Debounced autosave whenever any setting changes
  useEffect(() => {
    const nextJson = latestPayloadJsonRef.current;
    if (
      nextJson === lastSavedJsonRef.current &&
      nextJson === lastQueuedJsonRef.current
    )
      return;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void enqueueSave(latestPayloadRef.current, latestPayloadJsonRef.current);
    }, 360);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [currentPayload, enqueueSave]);

  // Flush unsaved edits immediately when leaving settings
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (
        !deletedRef.current &&
        (latestPayloadJsonRef.current !== lastSavedJsonRef.current ||
          latestPayloadJsonRef.current !== lastQueuedJsonRef.current)
      ) {
        void enqueueSave(latestPayloadRef.current, latestPayloadJsonRef.current);
      }
    };
  }, [enqueueSave]);

  // Dismiss inline drawers & popovers when opening Minecraft & keys overlay
  useEffect(() => {
    if (activeTab !== "general") {
      closeAllOverlays();
    }
  }, [activeTab, closeAllOverlays]);

  // Reset Minecraft & keys overlay state when leaving instance settings
  // (unless switching instances or drilling into global game settings).
  useEffect(() => {
    return () => {
      const state = useLauncherStore.getState();
      if (
        state.panelMode !== "instance_settings" &&
        state.panelMode !== "game_settings" &&
        state.instanceSettingsTab !== "general"
      ) {
        state.setInstanceSettingsTab("general");
      }
    };
  }, []);

  // Close banner popover on outside pointerdown / Escape
  useEffect(() => {
    if (!bannerMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        bannerBtnRef.current?.contains(target) ||
        bannerPopoverRef.current?.contains(target) ||
        isInsideAccentPickerPopover(target)
      ) {
        return;
      }
      setBannerMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setBannerMenuOpen(false);
        bannerBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [bannerMenuOpen]);

  // Close avatar popover on outside pointerdown / Escape
  useEffect(() => {
    if (!avatarMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        avatarBtnRef.current?.contains(target) ||
        avatarPopoverRef.current?.contains(target) ||
        isInsideAccentPickerPopover(target)
      ) {
        return;
      }
      setAvatarMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setAvatarMenuOpen(false);
        avatarBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [avatarMenuOpen]);

  // Collapse open inline section on Escape & autofocus quick-play server input
  useEffect(() => {
    if (!openSection) return;
    let raf: number | null = null;
    if (openSection === "server") {
      raf = window.requestAnimationFrame(() => {
        serverInputRef.current?.focus({ preventScroll: true });
      });
    }
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !exportModalOpen &&
        !repairModalOpen &&
        !bannerMenuOpen &&
        !avatarMenuOpen &&
        !descComposerOpen
      ) {
        e.preventDefault();
        setOpenSection(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      if (raf !== null) window.cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [
    openSection,
    exportModalOpen,
    repairModalOpen,
    bannerMenuOpen,
    avatarMenuOpen,
    descComposerOpen,
  ]);

  // Close Export / Repair modals on Escape
  useEffect(() => {
    if (!exportModalOpen && !repairModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (exportModalOpen && !exporting) {
          e.preventDefault();
          setExportModalOpen(false);
        } else if (repairModalOpen && !repairing) {
          e.preventDefault();
          setRepairModalOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [exportModalOpen, exporting, repairModalOpen, repairing]);

  const deleteMutation = useMutation({
    mutationFn: () => riftApi.deleteInstance(instance.id),
    onSuccess: () => {
      deletedRef.current = true;
      queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast(`${t("deletedToast")} ${instance.name}`);
      setPanelMode("overview");
    },
    onError: (err) => pushToast(err, "error"),
  });

  const duplicateMutation = useMutation({
    mutationFn: () => riftApi.duplicateInstance(instance.id),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast(`${t("duplicatedToast")} ${created.name}`);
      selectInstance(created.id);
      setPanelMode("overview");
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleIconPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setIconData(dataUrl);
      setAvatarMenuOpen(false);
    } catch (err) {
      pushToast(err, "error");
    }
    e.target.value = "";
  };

  const handleBannerPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await processUploadedImage(file, {
        width: 960,
        height: 300,
        fit: "cover",
      });
      setBannerData(dataUrl);
      setBannerPreset(null);
      setBannerMenuOpen(false);
    } catch (err) {
      pushToast(err, "error");
    }
    e.target.value = "";
  };

  const handleScanSystemJava = async () => {
    if (detectingJava) return;
    setDetectingJava(true);
    try {
      const found = await riftApi.detectJavaInstallations();
      if (found.length === 0) {
        setDetectedJavas([]);
        pushToast(t("noJavaFound"));
      } else {
        setDetectedJavas(found);
      }
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setDetectingJava(false);
    }
  };

  const handleBrowseJava = async () => {
    try {
      const picked = await riftApi.pickJavaBinary();
      if (picked) {
        setJavaPath(picked);
        setOpenSection(null);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleOpenExportModal = () => {
    setExportName(name.trim() || instance.name);
    setExportSummary(descValue.text.trim());
    setLastExportResult(null);
    setExportModalOpen(true);
  };

  const handleRunExportMrpack = async () => {
    if (exporting) return;
    try {
      const targetName = (exportName.trim() || instance.name).replace(
        /[^\w.-]+/g,
        "-"
      );
      const outputPath = await riftApi.pickSaveMrpackPath(targetName);
      if (!outputPath) return;
      setExporting(true);
      const res = await riftApi.exportInstanceMrpack({
        instanceId: instance.id,
        outputPath,
        name: exportName.trim() || instance.name,
        versionId: exportVersionId.trim() || "1.0.0",
        summary: exportSummary.trim() || null,
        includeConfig: exportIncludeConfig,
        includeResourcepacks: exportIncludeResourcepacks,
        includeShaderpacks: exportIncludeShaderpacks,
        includeOptionsTxt: exportIncludeOptionsTxt,
        includeServersDat: exportIncludeServersDat,
        includeSaves: exportIncludeSaves,
      });
      setLastExportResult(res);
      pushToast(
        `${t("exportMrpackSuccess")} ${res.outputPath.split(/[\\/]/).pop() ?? ""}`
      );
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setExporting(false);
    }
  };

  const handleOpenRepairModal = () => {
    setRepairProgress(null);
    setRepairResult(null);
    setRepairModalOpen(true);
  };

  const handleRunRepair = async () => {
    if (repairing) return;
    setRepairing(true);
    setRepairResult(null);
    setRepairProgress({
      stage: t("repairRunning"),
      progress: 4,
      currentFile: null,
      completedFiles: null,
      totalFiles: null,
    });
    try {
      const res = await riftApi.repairInstance(instance.id, (p) => {
        setRepairProgress(p);
      });
      setRepairResult(res);
      void queryClient.invalidateQueries({ queryKey: ["storage-stats"] });
      pushToast(t("repairSuccessToast"));
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setRepairing(false);
    }
  };

  const displayName = name.trim() || instance.name;
  const fileManagerLabel = getFileManagerLabel(platform?.os);
  const accentColor = resolveLoaderAccent(loader, iconAccent);

  const avatarPalette = useInstanceAvatarPalette({
    loader,
    iconAccent,
    iconData,
  });

  const resolvedBanner = useMemo(
    () =>
      resolveInstanceBanner(
        {
          loader,
          iconAccent,
          bannerPreset,
          bannerData,
        },
        {
          theme: resolvedTheme,
          avatarPalette,
        }
      ),
    [loader, iconAccent, bannerPreset, bannerData, resolvedTheme, avatarPalette]
  );
  const hasBanner = resolvedBanner.kind !== "none";

  const adaptiveBannerGradient = useMemo(
    () => resolveAdaptiveBannerGradient(avatarPalette, resolvedTheme),
    [avatarPalette, resolvedTheme]
  );
  const activeBannerPresetId = useMemo(
    () => (bannerData ? null : findInstanceBannerPreset(bannerPreset)?.id ?? null),
    [bannerData, bannerPreset]
  );
  const isAdaptiveBannerActive = isAutoInstanceBannerPreset(
    bannerPreset,
    bannerData
  );

  const javaSummary = useMemo(
    () =>
      summarizeJavaLabel(
        javaPath,
        managedJavas,
        detectedJavas,
        settings?.customJavaPath,
        t("automatic")
      ),
    [javaPath, managedJavas, detectedJavas, settings?.customJavaPath, t]
  );

  const advancedSummary = useMemo(() => {
    const parts: string[] = [];
    const trimmedJvm = jvmArgs.trim();
    if (trimmedJvm) {
      const preset = JVM_PRESETS.find((p) => p.args === trimmedJvm);
      parts.push(preset ? preset.label : "JVM");
    }
    const hooksCount =
      (preLaunchHook.trim() ? 1 : 0) + (postExitHook.trim() ? 1 : 0);
    if (hooksCount > 0) {
      parts.push(
        lang === "ru"
          ? `${hooksCount} ${hooksCount === 1 ? "хук" : "хука"}`
          : `${hooksCount} ${hooksCount === 1 ? "hook" : "hooks"}`
      );
    }
    const envLines = envVars
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean).length;
    if (envLines > 0) {
      parts.push(`${envLines} env`);
    }
    return parts.length > 0 ? parts.join(" · ") : t("instanceAdvancedDefault");
  }, [jvmArgs, preLaunchHook, postExitHook, envVars, lang, t]);

  const versionOrLoaderChanged =
    mcVersion !== instance.mcVersion || loader !== instance.loader;

  const modpackBadge = useMemo(() => {
    if (!instance.modpackSource) return null;
    const src =
      instance.modpackSource.toLowerCase() === "curseforge"
        ? "CurseForge"
        : "Modrinth";
    return instance.modpackVersionName
      ? `${src} · ${instance.modpackVersionName}`
      : src;
  }, [instance.modpackSource, instance.modpackVersionName]);

  const mcVersionTypeLabel = useMemo(() => {
    switch (selectedMcVersionMeta?.releaseType) {
      case "snapshot":
        return t("versionSnapshot");
      case "old_beta":
        return t("versionBeta");
      case "old_alpha":
        return t("versionAlpha");
      default:
        return t("versionRelease");
    }
  }, [selectedMcVersionMeta?.releaseType, t]);

  const loaderVersionButtonLabel = loaderVersion.trim()
    ? loaderVersion.trim()
    : loadingLoaderVersions
      ? t("loaderLoading")
      : t("loaderLatest");

  const mcSettingsOpen = activeTab === "minecraft";
  const mcSettingsSummary = useMemo(() => {
    if (instance.mcOptionsMode === "sync") return t("mcSettingsModeSyncShort");
    if (instance.mcOptionsMode === "once") return t("mcSettingsModeOnceShort");
    return t("mcSettingsModeOff");
  }, [instance.mcOptionsMode, t]);

  const windowOverrideLabel = useMemo(() => {
    if (closeOnLaunch === true) return t("launchOverrideHide");
    if (closeOnLaunch === false) return t("launchOverrideKeep");
    return t("launchOverrideDefault");
  }, [closeOnLaunch, t]);

  const handleCloseMcSettings = useCallback(() => {
    setActiveTab("general");
  }, [setActiveTab]);

  return (
    <div className="h-full flex flex-col">
      {/* Hidden file pickers for avatar & banner */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleIconPick(e)}
        className="hidden"
      />
      <input
        ref={bannerInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleBannerPick(e)}
        className="hidden"
      />

      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3"
        contentClassName="@container pb-6"
        trackInsetTop={6}
        trackInsetBottom={10}
        fadeEdges
      >
        <div className="mx-auto w-full max-w-[820px] pt-0.5 space-y-6">
            {/* Top Identity Hero — wider than the centered settings cards below */}
            <section className="space-y-3">
              <div
                className={`group/banner relative h-[clamp(116px,calc(116px+(100cqw-480px)*0.16),136px)] rounded-[18px] overflow-hidden transition-colors ${
                  hasBanner
                    ? "ring-1 ring-inset ring-ink/[0.06]"
                    : "border border-dashed border-(--border-default) bg-ink/[0.025] hover:border-(--border-strong) hover:bg-ink/[0.04]"
                }`}
              >
                {hasBanner &&
                  (resolvedBanner.kind === "image" ? (
                    <img
                      src={resolvedBanner.src}
                      alt=""
                      draggable={false}
                      className="w-full h-full object-cover select-none"
                    />
                  ) : (
                    <div
                      className="instance-banner-dither relative w-full h-full"
                      style={{ background: resolvedBanner.background }}
                    />
                  ))}

                <button
                  ref={bannerBtnRef}
                  type="button"
                  onClick={() => {
                    const next = !bannerMenuOpen;
                    closeAllOverlays();
                    setBannerMenuOpen(next);
                  }}
                  title={hasBanner ? t("instanceBanner") : t("instanceBannerAdd")}
                  aria-label={hasBanner ? t("instanceBanner") : t("instanceBannerAdd")}
                  aria-expanded={bannerMenuOpen}
                  aria-haspopup="dialog"
                  className={`absolute inset-0 z-10 flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none ${
                    hasBanner
                      ? bannerMenuOpen
                        ? "bg-transparent"
                        : "bg-black/0 hover:bg-black/10 focus-visible:bg-black/10"
                      : ""
                  }`}
                >
                  <span
                    className={`grid size-9 place-items-center rounded-xl transition-all ${
                      hasBanner
                        ? `bg-black/50 backdrop-blur-sm border border-white/15 text-white/95 ${
                            bannerMenuOpen
                              ? "opacity-100 scale-100"
                              : "opacity-0 scale-95 group-hover/banner:opacity-100 group-hover/banner:scale-100 group-focus-within/banner:opacity-100 group-focus-within/banner:scale-100"
                          }`
                        : "text-(color:--text-muted) group-hover/banner:text-(color:--text-primary) group-hover/banner:bg-ink/[0.06]"
                    }`}
                  >
                    {hasBanner ? (
                      <MenuIcon.Image className="size-4" />
                    ) : (
                      <MenuIcon.ImagePlus className="size-4" />
                    )}
                  </span>
                </button>
              </div>

              <div className="flex items-end justify-between gap-3 px-1.5">
                <div className="flex items-end gap-3 min-w-0 flex-1">
                  <button
                    ref={avatarBtnRef}
                    type="button"
                    onClick={() => {
                      const next = !avatarMenuOpen;
                      closeAllOverlays();
                      setAvatarMenuOpen(next);
                    }}
                    title={t("instanceIconCustomize")}
                    aria-label={t("instanceIconCustomize")}
                    aria-expanded={avatarMenuOpen}
                    aria-haspopup="dialog"
                    className="group relative z-10 shrink-0 -mt-8 rounded-xl bg-(--bg-panel) ring-[3px] ring-(--bg-panel) cursor-pointer focus-visible:outline-offset-4"
                  >
                    <div className="relative rounded-xl overflow-hidden border border-(--border-subtle) group-hover:border-(--border-strong) transition-colors">
                      <InstanceAvatar
                        instance={{
                          name: displayName,
                          loader,
                          iconAccent: accentColor,
                          iconData,
                        }}
                        size="md"
                        framed
                      />
                      <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                        <Camera className="w-4 h-4" />
                      </span>
                    </div>
                    {!iconData && !isDefaultLoaderAccent(accentColor) && (
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-(--bg-panel)"
                        style={{ backgroundColor: accentColor }}
                      />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 pb-0.5">
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t("name")}
                      aria-label={t("name")}
                      className="block -ml-1.5 w-full min-w-0 rounded-lg px-1.5 py-0.5 text-[17px] font-semibold tracking-tight text-(color:--text-primary) hover:bg-ink/[0.04] focus:bg-ink/[0.06] focus:outline-none transition-colors"
                    />
                    <div className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-(color:--text-muted) tabular-nums">
                      <span>
                        {LOADER_VISUALS[loader].label} · Minecraft {mcVersion}
                      </span>
                      {modpackBadge && (
                        <span className="text-(color:--text-muted)/70 truncate">
                          · {modpackBadge}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Description Input — borderless, tucked 10px inside hero edges */}
              <div className="relative mx-2.5">
                <input
                  type="text"
                  value={descValue.text}
                  onChange={(e) =>
                    setDescValue({
                      text: e.target.value,
                      formattedHtml: null,
                    })
                  }
                  placeholder={t("instanceDescriptionHint")}
                  aria-label={t("instanceDescriptionHint")}
                  className="w-full h-8 px-3 pr-9 rounded-xl bg-(--bg-recessed) hover:bg-ink/[0.05] focus:bg-ink/[0.06] text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setDescComposerOpen(true)}
                  title={t("instanceDescriptionExpand")}
                  aria-label={t("instanceDescriptionExpand")}
                  className="absolute right-1 top-1/2 -translate-y-1/2 grid size-6.5 place-items-center rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
                >
                  <MenuIcon.Maximize2 className="size-3.5" />
                </button>
              </div>
            </section>

            {/* Slightly narrower centered settings column (borderless, lowercase) */}
            <div className="@container mx-auto w-[calc(100%-2rem)] max-w-[740px] min-w-0 space-y-5">
              {/* Group 1: version & runtime */}
              <section className="space-y-1">
                <div className={SETTINGS_SECTION_LABEL}>
                  {t("instanceSectionRuntime")}
                </div>
                <div className={SETTINGS_GROUP_CARD}>
                  {/* ram slider row */}
                  <div className="px-4 py-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <CpuIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                        <span className="text-[13px] text-(color:--text-primary)">
                          ram
                        </span>
                      </div>
                      <span
                        className={`text-[13px] font-medium tabular-nums ${
                          customMemoryMb !== null
                            ? "text-accent-text"
                            : "text-(color:--text-primary)"
                        }`}
                      >
                        {memoryLabel} {memoryUnit}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <RangeSlider
                        min={1024}
                        max={maxRamMb}
                        step={512}
                        value={displayedMemoryMb}
                        recommendedRange={[2048, recommendedMaxMb]}
                        onChange={setCustomMemoryMb}
                        ariaLabel={t("customMemory")}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-x-2 text-[11.5px] text-(color:--text-muted)">
                        <span className="tabular-nums">
                          {t("recommendedZone")} 2–{recommendedMaxMb / 1024}{" "}
                          {memoryUnit}
                        </span>
                        {customMemoryMb === null ? (
                          <span>{t("launcherDefault")}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setCustomMemoryMb(null)}
                            className="cursor-pointer hover:text-(color:--text-primary) transition-colors"
                          >
                            {t("resetChanges")}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* version — inline expandable picker */}
                  <div>
                    <button
                      type="button"
                      aria-expanded={openSection === "mcVersion"}
                      onClick={() => toggleSection("mcVersion")}
                      className={`${SETTINGS_ROW} ${
                        openSection === "mcVersion" ? "bg-ink/[0.045]" : ""
                      }`}
                    >
                      <MenuIcon.Package className="size-4 shrink-0 text-(color:--text-muted)" />
                      <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                        {t("instanceVersionRow")}
                      </span>
                      <span className="min-w-0 truncate text-right font-mono text-[12.5px] tabular-nums text-(color:--text-secondary)">
                        {mcVersion}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                          openSection === "mcVersion" ? "rotate-90" : ""
                        }`}
                      />
                    </button>

                    <div
                      className="settings-collapse"
                      data-open={openSection === "mcVersion"}
                    >
                      <div className="settings-collapse-inner">
                        <div className={SETTINGS_DRAWER_BODY}>
                          <InstanceMcVersionInlinePicker
                            open={openSection === "mcVersion"}
                            versions={mcVersions}
                            selected={selectedMcVersionMeta}
                            selectedId={mcVersion}
                            isLoading={loadingMcVersions}
                            modsCount={installedMods.length}
                            onRefresh={handleRefreshMcVersions}
                            onSelect={(ver) => {
                              handleSelectMcVersion(ver);
                              setOpenSection(null);
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* loader & build version — inline expandable picker */}
                  <div>
                    <button
                      type="button"
                      aria-expanded={openSection === "loader"}
                      onClick={() => toggleSection("loader")}
                      className={`${SETTINGS_ROW} ${
                        openSection === "loader" ? "bg-ink/[0.045]" : ""
                      }`}
                    >
                      <MenuIcon.Layers className="size-4 shrink-0 text-(color:--text-muted)" />
                      <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                        {t("loader")}
                      </span>
                      <span className="inline-flex min-w-0 max-w-[56%] items-center justify-end gap-1.5 text-[12.5px] text-(color:--text-secondary)">
                        <LoaderIcon loader={loader} className="size-4 shrink-0" />
                        <span className="font-medium text-(color:--text-primary) truncate">
                          {LOADER_VISUALS[loader].label}
                        </span>
                        {loader !== "vanilla" && (
                          <>
                            <span
                              aria-hidden="true"
                              className="text-(color:--text-muted)"
                            >
                              ·
                            </span>
                            <span
                              className={`truncate text-(color:--text-muted) ${
                                loaderVersion.trim()
                                  ? "font-mono tabular-nums"
                                  : ""
                              }`}
                            >
                              {loaderVersionButtonLabel}
                            </span>
                          </>
                        )}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                          openSection === "loader" ? "rotate-90" : ""
                        }`}
                      />
                    </button>

                    <div
                      className="settings-collapse"
                      data-open={openSection === "loader"}
                    >
                      <div className="settings-collapse-inner">
                        <div className={`${SETTINGS_DRAWER_BODY} space-y-2.5`}>
                          <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-(--bg-recessed)/70">
                            {LOADER_ITEMS.map((item) => {
                              const compat = isLoaderCompatible(
                                item.value,
                                mcVersion,
                                selectedMcVersionMeta,
                                lang
                              );
                              const visual = LOADER_VISUALS[item.value];
                              const active = loader === item.value;
                              return (
                                <button
                                  key={item.value}
                                  type="button"
                                  disabled={!compat.compatible}
                                  aria-pressed={active}
                                  aria-label={item.label}
                                  title={
                                    !compat.compatible
                                      ? compat.reason
                                      : undefined
                                  }
                                  onClick={() => handleSelectLoader(item.value)}
                                  style={
                                    active
                                      ? {
                                          backgroundColor: `color-mix(in srgb, ${visual.accent} 18%, var(--bg-panel))`,
                                        }
                                      : undefined
                                  }
                                  className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-[10.5px] leading-none transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                                    active
                                      ? "text-(color:--text-primary) font-medium"
                                      : "text-(color:--text-muted) enabled:hover:bg-ink/[0.06] enabled:hover:text-(color:--text-primary)"
                                  }`}
                                >
                                  <LoaderIcon
                                    loader={item.value}
                                    className="size-5 shrink-0"
                                  />
                                  <span className="truncate max-w-full">
                                    {item.label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>

                          {loader === "vanilla" ? (
                            <div className="px-3 py-2 rounded-xl bg-(--bg-recessed)/60 flex items-center justify-between gap-2 text-[12px]">
                              <span className="text-(color:--text-secondary) truncate">
                                vanilla · {mcVersionTypeLabel}
                              </span>
                              <span className="font-mono tabular-nums text-(color:--text-primary) shrink-0">
                                {mcVersion}
                              </span>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="px-1 text-[11.5px] text-(color:--text-muted)">
                                {LOADER_VISUALS[loader].label.toLowerCase()} ·{" "}
                                {t("loaderBuildVersion")}
                              </div>
                              <ScrollArea
                                className="max-h-[196px] rounded-xl bg-(--bg-recessed)/60"
                                viewportClassName="max-h-[196px]"
                                contentClassName="p-1.5 space-y-0.5"
                                trackInset={6}
                                fadeEdges
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLoaderVersion("");
                                    setOpenSection(null);
                                  }}
                                  className={`w-full px-2.5 h-8 rounded-lg flex items-center justify-between text-[12px] cursor-pointer transition-colors ${
                                    !loaderVersion.trim()
                                      ? "bg-ink/[0.085] text-(color:--text-primary) font-medium"
                                      : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-2">
                                    <span className="flex w-3.5 shrink-0 items-center">
                                      {!loaderVersion.trim() && (
                                        <Check className="size-3.5 text-accent-text" />
                                      )}
                                    </span>
                                    <span>{t("loaderLatest")}</span>
                                  </span>
                                  <span className="text-[10.5px] text-(color:--text-muted)/75">
                                    auto
                                  </span>
                                </button>

                                {loadingLoaderVersions ? (
                                  <div className="py-5 text-center text-[11.5px] text-(color:--text-muted)">
                                    {t("loaderLoading")}
                                  </div>
                                ) : loaderVersions.length === 0 ? (
                                  <div className="py-5 px-2 text-center text-[11.5px] text-(color:--text-muted)">
                                    {t("loaderNoneFound")}
                                  </div>
                                ) : (
                                  loaderVersions.map((lv) => {
                                    const active =
                                      loaderVersion.trim() === lv.version;
                                    return (
                                      <button
                                        key={lv.version}
                                        type="button"
                                        onClick={() => {
                                          setLoaderVersion(lv.version);
                                          setOpenSection(null);
                                        }}
                                        className={`w-full px-2.5 h-8 rounded-lg flex items-center justify-between text-[12px] font-mono tabular-nums cursor-pointer transition-colors ${
                                          active
                                            ? "bg-ink/[0.085] text-(color:--text-primary) font-medium"
                                            : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                                        }`}
                                      >
                                        <span className="inline-flex items-center gap-2 min-w-0">
                                          <span className="flex w-3.5 shrink-0 items-center">
                                            {active && (
                                              <Check className="size-3.5 text-accent-text" />
                                            )}
                                          </span>
                                          <span className="truncate">
                                            {lv.version}
                                          </span>
                                        </span>
                                        {lv.stable && (
                                          <span className="text-[10px] font-sans text-tone-success shrink-0">
                                            {t("loaderStable")}
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })
                                )}
                              </ScrollArea>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {versionOrLoaderChanged && installedMods.length > 0 && (
                    <div className="rounded-xl px-4 py-2.5 bg-amber-500/[0.07] flex items-center gap-2 text-[11.5px] text-tone-warn">
                      <AlertTriangle className="size-3.5 text-tone-warn-icon shrink-0" />
                      <span>
                        {t("changeVersionWarning")} ({installedMods.length}{" "}
                        {t("changeVersionModsCount")})
                      </span>
                    </div>
                  )}

                  {/* java runtime — inline expandable picker */}
                  <div>
                    <button
                      type="button"
                      aria-expanded={openSection === "java"}
                      title={javaPath.trim() || javaSummary}
                      onClick={() => toggleSection("java")}
                      className={`${SETTINGS_ROW} ${
                        openSection === "java" ? "bg-ink/[0.045]" : ""
                      }`}
                    >
                      <CupHotIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                      <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                        java
                      </span>
                      <span
                        className={`min-w-0 max-w-[56%] truncate text-right text-[12.5px] ${
                          javaPath.trim()
                            ? "text-accent-text font-medium"
                            : "text-(color:--text-muted)"
                        }`}
                      >
                        {javaSummary}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                          openSection === "java" ? "rotate-90" : ""
                        }`}
                      />
                    </button>

                    <div
                      className="settings-collapse"
                      data-open={openSection === "java"}
                    >
                      <div className="settings-collapse-inner">
                        <div className={`${SETTINGS_DRAWER_BODY} space-y-2.5`}>
                          <div className="space-y-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setJavaPath("");
                                setOpenSection(null);
                              }}
                              className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                !javaPath.trim()
                                  ? "bg-ink/[0.085] text-(color:--text-primary)"
                                  : "hover:bg-ink/[0.055] text-(color:--text-secondary)"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-[12.5px] font-medium text-(color:--text-primary)">
                                  {t("automatic")}
                                </div>
                                <div className="text-[11px] text-(color:--text-muted) truncate">
                                  {settings?.customJavaPath ||
                                    t("javaAutomaticHint")}
                                </div>
                              </div>
                              {!javaPath.trim() && (
                                <Check className="size-3.5 text-accent-text shrink-0" />
                              )}
                            </button>

                            {installedManagedJavas.length > 0 && (
                              <div className="pt-2 space-y-0.5">
                                <div className="px-2.5 py-0.5 text-[11px] font-medium text-(color:--text-muted)">
                                  {t("javaManagedGroup").toLowerCase()}
                                </div>
                                {installedManagedJavas.map((rt) => {
                                  const active = javaPath.trim() === rt.path;
                                  return (
                                    <button
                                      key={rt.major}
                                      type="button"
                                      onClick={() => {
                                        if (rt.path) setJavaPath(rt.path);
                                        setOpenSection(null);
                                      }}
                                      className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                        active
                                          ? "bg-ink/[0.085]"
                                          : "hover:bg-ink/[0.055]"
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <div className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                                          java {rt.major} ·{" "}
                                          {(rt.vendor ?? "temurin").toLowerCase()}
                                        </div>
                                        <div className="text-[11px] font-mono text-(color:--text-muted) truncate">
                                          {rt.version ?? rt.recommendedFor}
                                        </div>
                                      </div>
                                      {active && (
                                        <Check className="size-3.5 text-accent-text shrink-0" />
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            <div className="pt-2 space-y-0.5">
                              <div className="px-2.5 py-0.5 flex items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-(color:--text-muted)">
                                  {t("javaSystemGroup").toLowerCase()}
                                </span>
                                <button
                                  type="button"
                                  disabled={detectingJava}
                                  onClick={() => void handleScanSystemJava()}
                                  className="text-[11.5px] text-accent-text hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {detectingJava && (
                                    <Loader2 className="size-3 animate-spin" />
                                  )}
                                  <span>
                                    {detectingJava
                                      ? t("detecting")
                                      : t("javaScanSystem")}
                                  </span>
                                </button>
                              </div>

                              {detectedJavas && detectedJavas.length > 0 ? (
                                detectedJavas.map((j) => {
                                  const active = javaPath.trim() === j.path;
                                  return (
                                    <button
                                      key={j.path}
                                      type="button"
                                      onClick={() => {
                                        setJavaPath(j.path);
                                        setOpenSection(null);
                                      }}
                                      className={`w-full px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                                        active
                                          ? "bg-ink/[0.085]"
                                          : "hover:bg-ink/[0.055]"
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2 text-[12px]">
                                        <span className="text-(color:--text-primary) font-medium truncate">
                                          java {j.major ?? j.version} ·{" "}
                                          {j.vendor.toLowerCase()}
                                        </span>
                                        <span className="text-[10.5px] font-mono text-(color:--text-muted) tabular-nums shrink-0">
                                          {j.version}
                                        </span>
                                      </div>
                                      <div className="text-[10.5px] font-mono text-(color:--text-muted)/75 truncate mt-0.5">
                                        {j.path}
                                      </div>
                                    </button>
                                  );
                                })
                              ) : detectedJavas &&
                                detectedJavas.length === 0 ? (
                                <div className="px-2.5 py-1.5 text-[11.5px] text-(color:--text-muted)">
                                  {t("noJavaFound")}
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 pt-2 border-t border-(--border-subtle)">
                            <input
                              type="text"
                              aria-label={t("javaPathInstance")}
                              value={javaPath}
                              onChange={(e) => setJavaPath(e.target.value)}
                              placeholder="/path/to/java"
                              spellCheck={false}
                              className={`flex-1 min-w-0 ${BORDERLESS_INPUT_SM} font-mono text-[11.5px]`}
                            />
                            {isTauriRuntime() && (
                              <button
                                type="button"
                                onClick={() => void handleBrowseJava()}
                                className="h-8 px-2.5 rounded-xl bg-ink/[0.05] hover:bg-ink/[0.09] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                              >
                                <MenuIcon.FolderOpen className="size-3.5 text-(color:--text-muted)" />
                                <span>{t("browse")}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* Group 2: launch & game */}
              <section className="space-y-1">
                <div className={SETTINGS_SECTION_LABEL}>
                  {t("instanceSectionLaunch")}
                </div>
                <div className={SETTINGS_GROUP_CARD}>
                  {/* launcher window override — inline expandable picker */}
                  <div>
                    <button
                      type="button"
                      aria-expanded={openSection === "window"}
                      onClick={() => toggleSection("window")}
                      className={`${SETTINGS_ROW} ${
                        openSection === "window" ? "bg-ink/[0.045]" : ""
                      }`}
                    >
                      <MonitorIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                      <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                        {t("hideOnLaunchOverrideLabel")}
                      </span>
                      <span
                        className={`min-w-0 max-w-[52%] truncate text-right text-[12.5px] ${
                          closeOnLaunch !== null
                            ? "text-(color:--text-primary) font-medium"
                            : "text-(color:--text-muted)"
                        }`}
                      >
                        {windowOverrideLabel}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                          openSection === "window" ? "rotate-90" : ""
                        }`}
                      />
                    </button>

                    <div
                      className="settings-collapse"
                      data-open={openSection === "window"}
                    >
                      <div className="settings-collapse-inner">
                        <div className={`${SETTINGS_DRAWER_BODY} space-y-0.5`}>
                          {(
                            [
                              {
                                id: "default",
                                value: null,
                                label: t("launchOverrideDefault"),
                              },
                              {
                                id: "hide",
                                value: true,
                                label: t("launchOverrideHide"),
                              },
                              {
                                id: "keep",
                                value: false,
                                label: t("launchOverrideKeep"),
                              },
                            ] as const
                          ).map((opt) => {
                            const active = closeOnLaunch === opt.value;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setCloseOnLaunch(opt.value);
                                  setOpenSection(null);
                                }}
                                className={`w-full px-2.5 h-8 rounded-lg text-left flex items-center justify-between gap-2 text-[12.5px] transition-colors cursor-pointer ${
                                  active
                                    ? "bg-ink/[0.085] text-(color:--text-primary) font-medium"
                                    : "text-(color:--text-secondary) hover:bg-ink/[0.055] hover:text-(color:--text-primary)"
                                }`}
                              >
                                <span className="truncate">{opt.label}</span>
                                {active && (
                                  <Check className="size-3.5 text-accent-text shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* auto-join server (quick play) — inline expandable editor */}
                  <div>
                    <button
                      type="button"
                      aria-expanded={openSection === "server"}
                      onClick={() => toggleSection("server")}
                      className={`${SETTINGS_ROW} ${
                        openSection === "server" ? "bg-ink/[0.045]" : ""
                      }`}
                    >
                      <Server className="size-4 shrink-0 text-(color:--text-muted)" />
                      <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                        {t("quickPlayServerLabel")}
                      </span>
                      <span
                        className={`min-w-0 max-w-[52%] truncate text-right text-[12.5px] ${
                          quickPlayServer.trim()
                            ? "font-mono text-(color:--text-primary)"
                            : "text-(color:--text-muted)"
                        }`}
                      >
                        {quickPlayServer.trim() || t("quickPlayServerNotSet")}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                          openSection === "server" ? "rotate-90" : ""
                        }`}
                      />
                    </button>

                    <div
                      className="settings-collapse"
                      data-open={openSection === "server"}
                    >
                      <div className="settings-collapse-inner">
                        <div className={`${SETTINGS_DRAWER_BODY} space-y-2`}>
                          <p className="text-[11.5px] text-(color:--text-muted)">
                            {t("quickPlayServerHint")}
                          </p>
                          <div className="relative">
                            <input
                              ref={serverInputRef}
                              id="instance-quick-play-server"
                              type="text"
                              value={quickPlayServer}
                              onChange={(e) =>
                                setQuickPlayServer(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  setOpenSection(null);
                                }
                              }}
                              placeholder={t("quickPlayServerPlaceholder")}
                              spellCheck={false}
                              className={`w-full ${BORDERLESS_INPUT_SM} pr-7 font-mono text-[12px]`}
                            />
                            {quickPlayServer && (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickPlayServer("");
                                  serverInputRef.current?.focus();
                                }}
                                aria-label={t("clear")}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
                              >
                                <X className="size-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* game settings — opens floating window-in-window overlay */}
                  <button
                    type="button"
                    onClick={() => {
                      closeAllOverlays();
                      setActiveTab("minecraft");
                    }}
                    aria-haspopup="dialog"
                    aria-expanded={mcSettingsOpen}
                    className={SETTINGS_ROW}
                  >
                    <GamepadIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                    <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                      {t("instanceGameSettingsRow")}
                    </span>
                    <span className="min-w-0 max-w-[52%] truncate text-right text-[12.5px] text-(color:--text-muted) tabular-nums">
                      {mcSettingsSummary}
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-(color:--text-muted)/75"
                    />
                  </button>

                  {/* built-in companion (installed or supported) */}
                  {companionStatus &&
                    (companionStatus.installed || companionStatus.supported) && (
                    <div className="min-h-12 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <Sparkles
                          className={`size-4 shrink-0 mt-0.5 ${
                            companionStatus.supported
                              ? "text-accent-text"
                              : "text-(color:--text-muted)/70"
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13px] text-(color:--text-primary)">
                              {t("companionName").toLowerCase()}
                            </span>
                            <span className="text-[11.5px] font-mono tabular-nums text-(color:--text-muted)">
                              {companionStatus.installed
                                ? companionStatus.installedVersion
                                  ? `v${companionStatus.installedVersion}`
                                  : t("companionSettingsInstalled")
                                : companionStatus.bundledVersion
                                  ? `v${companionStatus.bundledVersion} · ${t("companionSettingsNotInstalled")}`
                                  : t("companionSettingsNotInstalled")}
                            </span>
                            {companionStatus.installed &&
                              companionStatus.updateAvailable && (
                              <span className="text-[11.5px] font-mono tabular-nums text-tone-info">
                                →{" "}
                                {formatCompanionVersionDiff(
                                  companionStatus,
                                  t("companionNewBuildTag")
                                )}
                              </span>
                            )}
                          </div>
                          {!companionStatus.installed && (
                            <div className="text-[11.5px] text-(color:--text-muted) mt-0.5">
                              {t("companionSettingsDesc")}
                            </div>
                          )}
                          {companionStatus.installed && !companionStatus.supported && (
                            <div className="text-[11.5px] text-(color:--text-muted) mt-0.5">
                              {companionStatus.unsupportedReason ===
                              "requires_fabric"
                                ? t("companionSettingsRequiresFabric")
                                : companionStatus.unsupportedReason ===
                                    "not_bundled"
                                  ? t("companionSettingsNotBundled")
                                  : `${t("companionSettingsUnsupportedMc")} ${companionStatus.supportedMcVersions.join(", ")}`}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                        {companionStatus.supported &&
                          (!companionStatus.installed ||
                            companionStatus.updateAvailable) && (
                            <button
                              type="button"
                              disabled={companionInstallMutation.isPending}
                              onClick={() =>
                                companionInstallMutation.mutate(instance.id)
                              }
                              className="h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-[11.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {companionInstallMutation.isPending ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : companionStatus.installed ? (
                                <ArrowUpCircle className="w-3.5 h-3.5" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {companionStatus.installed
                                  ? companionInstallMutation.isPending
                                    ? t("companionUpdatingBtn")
                                    : t("companionUpdateBtn")
                                  : companionInstallMutation.isPending
                                    ? t("companionAddingBtn")
                                    : t("companionAddBtn")}
                              </span>
                            </button>
                          )}

                        {companionStatus.installed && (
                          <ConfirmMorphIconButton
                            onConfirm={() =>
                              companionRemoveMutation.mutate(instance.id)
                            }
                            disabled={companionRemoveMutation.isPending}
                            title={t("companionRemoveBtn")}
                            confirmTitle={t("delete")}
                            icon={<Trash2 className="w-3.5 h-3.5" />}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {/* advanced — inline expandable row */}
                  <div>
                    <button
                      type="button"
                      aria-expanded={openSection === "advanced"}
                      onClick={() => toggleSection("advanced")}
                      className={`${SETTINGS_ROW} ${
                        openSection === "advanced" ? "bg-ink/[0.045]" : ""
                      }`}
                    >
                      <MenuIcon.SlidersHorizontal className="size-4 shrink-0 text-(color:--text-muted)" />
                      <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                        {t("instanceAdvancedRuntime")}
                      </span>
                      <span
                        className="min-w-0 max-w-[52%] truncate text-right text-[12.5px] text-(color:--text-muted) tabular-nums"
                        title={advancedSummary}
                      >
                        {advancedSummary}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                          openSection === "advanced" ? "rotate-90" : ""
                        }`}
                      />
                    </button>

                    <div
                      className="settings-collapse"
                      data-open={openSection === "advanced"}
                    >
                      <div className="settings-collapse-inner">
                        <div className={`${SETTINGS_DRAWER_BODY} space-y-3.5`}>
                          {/* jvm arguments */}
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="text-[12px] text-(color:--text-secondary)">
                                {t("jvmArguments").toLowerCase()}
                              </label>
                              <div className="flex items-center gap-1">
                                {JVM_PRESETS.map((preset) => (
                                  <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => setJvmArgs(preset.args)}
                                    className={`h-6 px-2 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                                      jvmArgs.trim() === preset.args
                                        ? "bg-ink/[0.12] text-(color:--text-primary)"
                                        : "text-(color:--text-muted) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                                    }`}
                                  >
                                    +{preset.label.toLowerCase()}
                                  </button>
                                ))}
                                {jvmArgs.trim() && (
                                  <button
                                    type="button"
                                    onClick={() => setJvmArgs("")}
                                    className="h-6 px-2 rounded-md text-[11px] text-(color:--text-muted) hover:text-tone-danger transition-colors cursor-pointer"
                                  >
                                    {t("clear")}
                                  </button>
                                )}
                              </div>
                            </div>
                            <input
                              type="text"
                              value={jvmArgs}
                              onChange={(e) => setJvmArgs(e.target.value)}
                              placeholder="-XX:+UseG1GC"
                              spellCheck={false}
                              className={`w-full ${BORDERLESS_INPUT_SM} font-mono text-[11.5px]`}
                            />
                          </div>

                          {/* pre-launch & post-exit hooks */}
                          <div
                            data-smooth-reflow="grid"
                            className="grid grid-cols-1 @[440px]:grid-cols-2 gap-2.5"
                          >
                            <div className="space-y-1">
                              <label className="block text-[11.5px] text-(color:--text-muted)">
                                {t("preLaunchHook")}
                              </label>
                              <input
                                type="text"
                                value={preLaunchHook}
                                onChange={(e) =>
                                  setPreLaunchHook(e.target.value)
                                }
                                placeholder="echo starting..."
                                spellCheck={false}
                                className={`w-full ${BORDERLESS_INPUT_SM} font-mono text-[11.5px]`}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[11.5px] text-(color:--text-muted)">
                                {t("postExitHook")}
                              </label>
                              <input
                                type="text"
                                value={postExitHook}
                                onChange={(e) =>
                                  setPostExitHook(e.target.value)
                                }
                                placeholder="echo exited"
                                spellCheck={false}
                                className={`w-full ${BORDERLESS_INPUT_SM} font-mono text-[11.5px]`}
                              />
                            </div>
                          </div>

                          {/* environment variables */}
                          <div className="space-y-1">
                            <label className="block text-[11.5px] text-(color:--text-muted)">
                              {t("envVars").toLowerCase()}
                            </label>
                            <textarea
                              rows={2}
                              value={envVars}
                              onChange={(e) => setEnvVars(e.target.value)}
                              placeholder="KEY=VALUE"
                              spellCheck={false}
                              className="w-full px-2.5 py-2 rounded-xl bg-(--bg-recessed) hover:bg-ink/[0.05] focus:bg-ink/[0.06] text-[11.5px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/50 outline-none resize-none transition-colors"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* 4 balanced borderless actions in one row */}
              <section className="grid grid-cols-2 @[460px]:grid-cols-4 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    closeAllOverlays();
                    handleOpenExportModal();
                  }}
                  className={ACTION_ROW_BTN}
                >
                  <MenuIcon.Archive className="size-3.5 shrink-0 text-(color:--text-muted)" />
                  <span className="truncate">{t("exportShort")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    closeAllOverlays();
                    handleOpenRepairModal();
                  }}
                  className={ACTION_ROW_BTN}
                >
                  <MenuIcon.Wrench className="size-3.5 shrink-0 text-(color:--text-muted)" />
                  <span className="truncate">{t("repairShort")}</span>
                </button>

                <button
                  type="button"
                  disabled={duplicateMutation.isPending}
                  onClick={() => {
                    closeAllOverlays();
                    duplicateMutation.mutate();
                  }}
                  className={ACTION_ROW_BTN}
                >
                  {duplicateMutation.isPending ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-(color:--text-muted)" />
                  ) : (
                    <MenuIcon.Copy className="size-3.5 shrink-0 text-(color:--text-muted)" />
                  )}
                  <span className="truncate">{t("duplicate")}</span>
                </button>

                <ConfirmMorphButton
                  onConfirm={() => deleteMutation.mutate()}
                  disabled={deleteMutation.isPending}
                  label={t("delete")}
                  confirmLabel={
                    deleteMutation.isPending
                      ? t("deleting")
                      : t("confirmDeleteShort")
                  }
                  icon={<MenuIcon.Trash2 className="size-3.5 shrink-0" />}
                  className="w-full h-9 px-3 rounded-xl bg-tone-danger-icon/[0.08] hover:bg-tone-danger-icon/[0.15] text-[12.5px] leading-none font-medium text-tone-danger-icon"
                  confirmClassName="w-full h-9 px-3 rounded-xl bg-tone-danger-icon/[0.22] hover:bg-tone-danger-icon/[0.28] text-[12.5px] leading-none font-medium text-tone-danger-strong"
                />
              </section>
            </div>
          </div>
        </ScrollArea>

      {/* Avatar & Icon Color Popover */}
      {avatarMenuOpen &&
        createPortal(
          <FixedMenu
            ref={avatarPopoverRef}
            anchorRef={avatarBtnRef}
            align="left"
            role="dialog"
            aria-label={t("instanceIconCustomize")}
            className="z-50 !w-[232px] !p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                {t("iconLabel")}
              </span>
              {iconData && (
                <button
                  type="button"
                  onClick={() => setIconData(null)}
                  className="text-[11px] text-(color:--text-muted) hover:text-tone-danger transition-colors cursor-pointer"
                >
                  {t("removeImage")}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`w-full ${BTN_SECONDARY_SM} justify-center`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t("chooseIcon")}</span>
            </button>

            {!iconData && (
              <div className="pt-2 border-t border-(--border-subtle) flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-(color:--text-muted)">
                  {t("color")}
                </span>
                <AccentColorPicker
                  value={accentColor}
                  onChange={setIconAccent}
                  size="sm"
                  placement="bottom-start"
                  ringOffsetClass="ring-offset-(--bg-menu)"
                />
              </div>
            )}
          </FixedMenu>,
          document.body
        )}

      {/* Banner Picker Popover */}
      {bannerMenuOpen &&
        createPortal(
          <FixedMenu
            ref={bannerPopoverRef}
            anchorRef={bannerBtnRef}
            align="center"
            role="dialog"
            aria-label={t("instanceBanner")}
            className="z-50 !rounded-[14px] !p-1.5"
          >
            <div className="flex items-center gap-1">
              {/* Adaptive gradient matching the instance avatar */}
              <button
                type="button"
                title={t("instanceBannerAuto")}
                aria-label={t("instanceBannerAuto")}
                aria-pressed={isAdaptiveBannerActive}
                onClick={() => {
                  setBannerData(null);
                  setBannerPreset(null);
                }}
                style={{ background: adaptiveBannerGradient }}
                className={`relative size-8 shrink-0 rounded-[9px] flex items-center justify-center transition-all cursor-pointer ${
                  isAdaptiveBannerActive
                    ? "ring-[1.5px] ring-ink/35 dark:ring-white/55 ring-offset-[1px] ring-offset-(--bg-menu)"
                    : "ring-1 ring-inset ring-ink/[0.08] opacity-90 hover:opacity-100 hover:scale-[1.04] active:scale-[0.97]"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] light:text-black/70 light:drop-shadow-none" />
              </button>

              {/* Four curated light/dark gradients */}
              {INSTANCE_BANNER_PRESETS.map((preset) => {
                const active = activeBannerPresetId === preset.id;
                const label = lang === "ru" ? preset.labelRu : preset.labelEn;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={active}
                    onClick={() => {
                      setBannerData(null);
                      setBannerPreset(preset.id);
                    }}
                    style={{
                      background: resolveInstanceBannerPresetGradient(
                        preset,
                        resolvedTheme
                      ),
                    }}
                    className={`size-8 shrink-0 rounded-[9px] transition-all cursor-pointer ${
                      active
                        ? "ring-[1.5px] ring-ink/35 dark:ring-white/55 ring-offset-[1px] ring-offset-(--bg-menu)"
                        : "ring-1 ring-inset ring-ink/[0.08] opacity-90 hover:opacity-100 hover:scale-[1.04] active:scale-[0.97]"
                    }`}
                  />
                );
              })}

              <div
                aria-hidden="true"
                className="w-px h-4.5 bg-(--border-subtle) mx-[1px] shrink-0"
              />

              {/* Custom gradient color */}
              <div className="size-8 shrink-0">
                <AccentColorPicker
                  value={resolveInstanceBannerColor(bannerPreset, avatarPalette)}
                  onChange={(hex) => {
                    setBannerData(null);
                    setBannerPreset(hex);
                  }}
                  placement="bottom-end"
                  customColorLabel={t("instanceBannerCustomColor")}
                  selectColorLabel={t("instanceBannerCustomColor")}
                  renderCustomTrigger={({ triggerRef, open, toggle }) => {
                    const customActive = isCustomInstanceBannerColor(
                      bannerPreset,
                      bannerData
                    );
                    const customBg = customActive
                      ? resolveInstanceBanner(
                          {
                            loader,
                            iconAccent,
                            bannerPreset,
                            bannerData: null,
                          },
                          { theme: resolvedTheme, avatarPalette }
                        )
                      : null;
                    return (
                      <button
                        ref={triggerRef}
                        type="button"
                        title={t("instanceBannerCustomColor")}
                        aria-label={t("instanceBannerCustomColor")}
                        aria-expanded={open}
                        aria-pressed={customActive}
                        onClick={toggle}
                        style={
                          customBg?.kind === "gradient"
                            ? { background: customBg.background }
                            : undefined
                        }
                        className={`relative size-8 rounded-[9px] overflow-hidden transition-all cursor-pointer flex items-center justify-center ${
                          customActive
                            ? "ring-[1.5px] ring-ink/35 dark:ring-white/55 ring-offset-[1px] ring-offset-(--bg-menu) text-white/90 light:text-black/70"
                            : open
                              ? "border border-(--border-strong) bg-ink/[0.1] text-(color:--text-primary)"
                              : "border border-(--border-default) bg-(--bg-recessed)/75 hover:bg-ink/[0.08] hover:border-(--border-strong) text-(color:--text-muted) hover:text-(color:--text-primary)"
                        }`}
                      >
                        <Pipette
                          className={`w-3.5 h-3.5 ${
                            customActive
                              ? "drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] light:drop-shadow-none"
                              : ""
                          }`}
                        />
                      </button>
                    );
                  }}
                />
              </div>

              {/* Custom image banner (same tile size as gradients) */}
              <button
                type="button"
                title={t("instanceBannerUpload")}
                aria-label={t("instanceBannerUpload")}
                aria-pressed={Boolean(bannerData)}
                onClick={() => bannerInputRef.current?.click()}
                className={`group/upload relative size-8 shrink-0 rounded-[9px] overflow-hidden transition-all cursor-pointer flex items-center justify-center ${
                  bannerData
                    ? "ring-[1.5px] ring-ink/35 dark:ring-white/55 ring-offset-[1px] ring-offset-(--bg-menu)"
                    : "border border-(--border-default) bg-(--bg-recessed)/75 hover:bg-ink/[0.08] hover:border-(--border-strong) text-(color:--text-muted) hover:text-(color:--text-primary)"
                }`}
              >
                {bannerData ? (
                  <>
                    <img
                      src={bannerData}
                      alt=""
                      draggable={false}
                      className="w-full h-full object-cover select-none"
                    />
                    <span className="absolute inset-0 bg-black/45 opacity-0 group-hover/upload:opacity-100 flex items-center justify-center text-white transition-opacity">
                      <MenuIcon.ImagePlus className="w-3.5 h-3.5" strokeWidth={1.85} />
                    </span>
                  </>
                ) : (
                  <MenuIcon.ImagePlus className="w-3.5 h-3.5" strokeWidth={1.85} />
                )}
              </button>

              {/* No banner */}
              <button
                type="button"
                title={t("instanceBannerNone")}
                aria-label={t("instanceBannerNone")}
                aria-pressed={!hasBanner}
                onClick={() => {
                  setBannerData(null);
                  setBannerPreset("none");
                }}
                className={`size-8 shrink-0 rounded-[9px] transition-all cursor-pointer flex items-center justify-center ${
                  !hasBanner
                    ? "ring-[1.5px] ring-ink/35 dark:ring-white/55 ring-offset-[1px] ring-offset-(--bg-menu) bg-(--bg-recessed) text-(color:--text-primary)"
                    : "border border-(--border-default) bg-(--bg-recessed)/75 hover:bg-ink/[0.08] hover:border-(--border-strong) text-(color:--text-muted) hover:text-(color:--text-primary)"
                }`}
              >
                <MenuIcon.EyeOff className="w-3.5 h-3.5" strokeWidth={1.85} />
              </button>
            </div>
          </FixedMenu>,
          document.body
        )}

      {/* Profile-style Description Composer Modal */}
      <InstanceDescriptionComposer
        open={descComposerOpen}
        value={descValue}
        instanceName={displayName}
        onClose={() => setDescComposerOpen(false)}
        onSave={setDescValue}
      />

      {/* Floating Window-in-Window Overlay for Minecraft & keys */}
      <InstanceMcSettingsWindow
        open={mcSettingsOpen}
        instance={instance}
        displayName={displayName}
        onClose={handleCloseMcSettings}
      />

      {/* Export .mrpack Modal */}
      {exportModalOpen &&
        createPortal(
          <div
            onClick={() => {
              if (!exporting) setExportModalOpen(false);
            }}
            className={MODAL_BACKDROP}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`${MODAL_CARD} w-full max-w-[420px] max-h-full overflow-y-auto rift-scroll-viewport p-4 space-y-3.5 popover-enter`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-(color:--text-primary) flex items-center gap-2">
                    <Archive className="w-4 h-4 text-accent-text" />
                    <span>{t("exportMrpackTitle")}</span>
                  </h3>
                  <p className="text-[11.5px] text-(color:--text-muted) mt-1 leading-relaxed">
                    {t("exportMrpackDesc")}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => setExportModalOpen(false)}
                  className="w-7 h-7 rounded-lg hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-[1fr_110px] gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-(color:--text-muted)">
                    {t("name")}
                  </label>
                  <input
                    type="text"
                    value={exportName}
                    onChange={(e) => setExportName(e.target.value)}
                    className={`w-full ${INPUT_SM}`}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-(color:--text-muted)">
                    {t("exportPackVersion")}
                  </label>
                  <input
                    type="text"
                    value={exportVersionId}
                    onChange={(e) => setExportVersionId(e.target.value)}
                    placeholder="1.0.0"
                    className={`w-full ${INPUT_SM} font-mono`}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-(color:--text-muted)">
                  {t("instanceDescriptionHint")}
                </label>
                <input
                  type="text"
                  value={exportSummary}
                  onChange={(e) => setExportSummary(e.target.value)}
                  placeholder={t("descriptionPlaceholder")}
                  className={`w-full ${INPUT_SM} text-[12px]`}
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-(color:--text-muted)/70">
                  {t("exportIncludeHeading")}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      {
                        label: t("exportIncludeConfig"),
                        checked: exportIncludeConfig,
                        toggle: () => setExportIncludeConfig((v) => !v),
                      },
                      {
                        label: t("exportIncludeResourcepacks"),
                        checked: exportIncludeResourcepacks,
                        toggle: () => setExportIncludeResourcepacks((v) => !v),
                      },
                      {
                        label: t("exportIncludeShaderpacks"),
                        checked: exportIncludeShaderpacks,
                        toggle: () => setExportIncludeShaderpacks((v) => !v),
                      },
                      {
                        label: t("exportIncludeOptions"),
                        checked: exportIncludeOptionsTxt,
                        toggle: () => setExportIncludeOptionsTxt((v) => !v),
                      },
                      {
                        label: t("exportIncludeServers"),
                        checked: exportIncludeServersDat,
                        toggle: () => setExportIncludeServersDat((v) => !v),
                      },
                      {
                        label: t("exportIncludeSaves"),
                        checked: exportIncludeSaves,
                        toggle: () => setExportIncludeSaves((v) => !v),
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.toggle}
                      className={`h-8 px-2.5 rounded-lg border text-[11.5px] flex items-center gap-2 transition-colors cursor-pointer ${
                        item.checked
                          ? "bg-ink/[0.07] border-(--border-default) text-(color:--text-primary)"
                          : "bg-ink/[0.02] border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-secondary)"
                      }`}
                    >
                      <span
                        className={`${checkboxClass(item.checked)} w-3.5 h-3.5 rounded-[4px]`}
                      >
                        {item.checked && (
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        )}
                      </span>
                      <span className="truncate font-mono">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {lastExportResult && (
                <div className="rounded-xl bg-tone-success/[0.09] border border-tone-success/25 px-3 py-2.5 flex items-center justify-between gap-2 text-[11.5px]">
                  <div className="min-w-0">
                    <div className="text-tone-success font-medium truncate">
                      {lastExportResult.outputPath.split(/[\\/]/).pop()}
                    </div>
                    <div className="text-(color:--text-muted) font-mono tabular-nums mt-0.5">
                      {lastExportResult.modrinthFilesCount} Modrinth ·{" "}
                      {lastExportResult.overrideFilesCount} overrides ·{" "}
                      {formatFileSize(lastExportResult.totalSizeBytes)}
                    </div>
                  </div>
                  {isTauriRuntime() && (
                    <button
                      type="button"
                      onClick={() =>
                        void riftApi.revealInFileManager(
                          lastExportResult.outputPath
                        )
                      }
                      className={BTN_SECONDARY_SM}
                    >
                      <FolderOpen className="w-3 h-3" />
                      <span>{fileManagerLabel}</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => setExportModalOpen(false)}
                  className={BTN_SECONDARY_SM}
                >
                  {lastExportResult ? t("done") : t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleRunExportMrpack()}
                  className={BTN_PRIMARY_SM}
                >
                  {exporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {exporting
                      ? t("exportingMrpack")
                      : t("exportChooseAndSave")}
                  </span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Repair & Verify Instance Modal */}
      {repairModalOpen &&
        createPortal(
          <div
            onClick={() => {
              if (!repairing) setRepairModalOpen(false);
            }}
            className={MODAL_BACKDROP}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`${MODAL_CARD} w-full max-w-[420px] max-h-full overflow-y-auto rift-scroll-viewport p-4 space-y-3.5 popover-enter`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-(color:--text-primary) flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-accent-text" />
                    <span>{t("repairInstanceTitle")}</span>
                  </h3>
                  <p className="text-[11.5px] text-(color:--text-muted) mt-1 leading-relaxed">
                    {t("repairInstanceDesc")}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={repairing}
                  onClick={() => setRepairModalOpen(false)}
                  className="w-7 h-7 rounded-lg hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {repairing && repairProgress && (
                <div className={`${SURFACE_CARD} p-3 space-y-2`}>
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="text-(color:--text-primary) truncate">
                      {repairProgress.stage}
                    </span>
                    <span className="font-mono tabular-nums text-(color:--text-muted) shrink-0">
                      {Math.round(repairProgress.progress)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-ink/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-tone-info transition-[width] duration-200"
                      style={{
                        width: `${Math.max(4, Math.min(100, repairProgress.progress))}%`,
                      }}
                    />
                  </div>
                  {(repairProgress.currentFile ||
                    (repairProgress.totalFiles ?? 0) > 0) && (
                    <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-(color:--text-muted)/75 tabular-nums">
                      <span className="truncate">
                        {repairProgress.currentFile ?? ""}
                      </span>
                      {repairProgress.totalFiles ? (
                        <span className="shrink-0">
                          {repairProgress.completedFiles ?? 0}/
                          {repairProgress.totalFiles}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              {repairResult && !repairing && (
                <div className="rounded-xl bg-tone-success/[0.08] border border-tone-success/25 p-3 space-y-2.5 view-enter">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-tone-success">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>{t("repairDoneTitle")}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11.5px]">
                    <div className="rounded-lg bg-(--bg-recessed) px-2.5 py-1.5 flex items-center justify-between">
                      <span className="text-(color:--text-muted)">
                        {t("repairVerifiedCount")}
                      </span>
                      <span className="font-mono tabular-nums text-(color:--text-primary)">
                        {repairResult.verifiedFiles}
                      </span>
                    </div>
                    <div className="rounded-lg bg-(--bg-recessed) px-2.5 py-1.5 flex items-center justify-between">
                      <span className="text-(color:--text-muted)">
                        {t("repairRedownloadedCount")}
                      </span>
                      <span className="font-mono tabular-nums text-(color:--text-primary)">
                        {repairResult.repairedFiles}
                      </span>
                    </div>
                    <div className="rounded-lg bg-(--bg-recessed) px-2.5 py-1.5 flex items-center justify-between">
                      <span className="text-(color:--text-muted)">
                        {t("repairCorruptedCount")}
                      </span>
                      <span className="font-mono tabular-nums text-(color:--text-primary)">
                        {repairResult.removedCorruptedFiles}
                      </span>
                    </div>
                    <div className="rounded-lg bg-(--bg-recessed) px-2.5 py-1.5 flex items-center justify-between">
                      <span className="text-(color:--text-muted)">
                        {t("repairCacheClearedCount")}
                      </span>
                      <span className="font-mono tabular-nums text-(color:--text-primary)">
                        {repairResult.clearedCacheFiles}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={repairing}
                  onClick={() => setRepairModalOpen(false)}
                  className={BTN_SECONDARY_SM}
                >
                  {repairResult ? t("done") : t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={repairing}
                  onClick={() => void handleRunRepair()}
                  className={BTN_PRIMARY_SM}
                >
                  {repairing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {repairing ? t("repairRunning") : t("repairStartBtn")}
                  </span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

// ============================================================================
// Sub-dialog: Floating Window-in-Window for Minecraft & keys
// ============================================================================

type OverlayPhase = "closed" | "open" | "closing";

function InstanceMcSettingsWindow({
  open,
  instance,
  displayName,
  onClose,
}: {
  open: boolean;
  instance: Instance;
  displayName: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const [phase, setPhase] = useState<OverlayPhase>("closed");
  const cardRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const backdropMouseDownRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const cancelTimers = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelTimers(), [cancelTimers]);

  useLayoutEffect(() => {
    if (open) {
      cancelTimers();
      previousFocusRef.current ??= document.activeElement as HTMLElement | null;

      setPhase("open");
      return;
    }

    setPhase((current) => (current === "closed" ? "closed" : "closing"));
  }, [open, cancelTimers]);

  useLayoutEffect(() => {
    if (phase === "open") cardRef.current?.focus({ preventScroll: true });
  }, [phase]);

  useEffect(() => {
    if (phase !== "closing") return;
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
    }
    const delay = prefersReducedMotion() ? 0 : DIALOG_EXIT_MS;
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      setPhase("closed");
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    }, delay);
  }, [phase]);

  // Capture on `document` so `window`-level capture handlers
  // (e.g. keybind recorder, titlebar search) handle Escape first,
  // while still beating App's `window` bubble handler.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  const handleBackdropMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    backdropMouseDownRef.current = e.target === e.currentTarget;
  };

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (backdropMouseDownRef.current && e.target === e.currentTarget) {
      onClose();
    }
    backdropMouseDownRef.current = false;
  };

  if (phase === "closed") return null;

  return createPortal(
    <div
      data-state={phase}
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
      className="rift-titlebar-offset wall-composer-backdrop fixed inset-0 z-50 pt-[calc(var(--titlebar-height)+1rem)] pb-4 px-4 sm:px-6 flex items-center justify-center"
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-state={phase}
        onClick={(e) => e.stopPropagation()}
        style={{ background: "var(--bg-canvas)" }}
        className="wall-composer-card relative w-full max-w-[880px] h-full max-h-[640px] rounded-[22px] p-2.5 overflow-hidden flex flex-col focus:outline-none"
      >
        <InstanceMcSettingsTab
          instance={instance}
          displayName={displayName}
          titleId={titleId}
          onClose={onClose}
        />
      </div>
    </div>,
    document.body
  );
}

// ============================================================================
// Sub-component: Inline Minecraft version picker inside row drawer
// ============================================================================

function InstanceMcVersionInlinePicker({
  open,
  versions,
  selected,
  selectedId,
  isLoading,
  modsCount,
  onRefresh,
  onSelect,
}: {
  open: boolean;
  versions: MinecraftVersionSummary[];
  selected?: MinecraftVersionSummary;
  selectedId: string;
  isLoading: boolean;
  modsCount: number;
  onRefresh: () => Promise<void>;
  onSelect: (version: string) => void;
}) {
  const { t, lang } = useT();
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [enabledTypes, setEnabledTypes] = useState<string[]>([
    selected?.releaseType ?? "release",
  ]);
  const refresh = useMutation({ mutationFn: onRefresh });
  const busy = isLoading || refresh.isPending;

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(lang, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    [lang]
  );

  const results = useMemo(() => {
    const query = search.trim().toLowerCase();
    return versions.filter(
      (v) =>
        enabledTypes.includes(v.releaseType) &&
        v.id.toLowerCase().includes(query)
    );
  }, [versions, enabledTypes, search]);

  const toggleType = (id: string) => {
    setEnabledTypes((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  return (
    <div className="space-y-2.5">
      {modsCount > 0 && (
        <div className="rounded-xl bg-amber-500/[0.08] border border-amber-400/20 px-2.5 py-2 flex items-start gap-2 text-[11.5px] text-tone-warn leading-snug">
          <AlertTriangle className="size-3.5 text-tone-warn-icon shrink-0 mt-0.5" />
          <span>
            {t("changeVersionWarning")} ({modsCount}{" "}
            {t("changeVersionModsCount")})
          </span>
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <div className="flex h-8 flex-1 items-center gap-2 rounded-xl bg-(--bg-recessed) px-2.5">
          <Search className="size-3.5 shrink-0 text-(color:--text-muted)" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results.length > 0) {
                e.preventDefault();
                const q = search.trim().toLowerCase();
                const exact = results.find((v) => v.id.toLowerCase() === q);
                onSelect(exact?.id ?? results[0].id);
              }
            }}
            aria-label={t("searchVersion")}
            placeholder={t("searchVersion")}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus-visible:outline-none"
          />
          {search && (
            <button
              type="button"
              aria-label={t("clear")}
              onClick={() => {
                setSearch("");
                searchRef.current?.focus();
              }}
              className="cursor-pointer rounded text-(color:--text-muted) hover:text-(color:--text-primary)"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => refresh.mutate()}
          aria-label={t("refresh")}
          title={t("refresh")}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-(--bg-recessed) text-(color:--text-muted) hover:bg-ink/[0.06] hover:text-(color:--text-primary) transition-colors disabled:cursor-default disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {VERSION_TYPES.map((vt) => {
          const active = enabledTypes.includes(vt.id);
          return (
            <button
              key={vt.id}
              type="button"
              onClick={() => toggleType(vt.id)}
              className={`h-6.5 px-2.5 rounded-lg text-[11.5px] transition-colors cursor-pointer ${
                active
                  ? "bg-(--bg-selected) text-(color:--text-primary) font-medium"
                  : "text-(color:--text-muted) hover:bg-ink/[0.06] hover:text-(color:--text-secondary)"
              }`}
            >
              {t(vt.label)}
            </button>
          );
        })}
      </div>

      <ScrollArea
        className="max-h-[220px] rounded-xl bg-(--bg-recessed)/60"
        viewportClassName="max-h-[220px]"
        contentClassName="p-1.5 space-y-0.5"
        trackInset={6}
        fadeEdges
      >
        {results.length > 0 ? (
          results.map((ver) => {
            const active = ver.id === selectedId;
            const parsedDate = Date.parse(ver.releaseTime);
            return (
              <button
                key={ver.id}
                type="button"
                onClick={() => onSelect(ver.id)}
                className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[12.5px] transition-colors ${
                  active
                    ? "bg-ink/[0.085] text-(color:--text-primary) font-medium"
                    : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="flex w-3.5 shrink-0 items-center"
                >
                  {active && <Check className="size-3.5 text-accent-text" />}
                </span>
                <span className="font-mono tabular-nums truncate">
                  {ver.id}
                </span>
                {ver.isLatestRelease && (
                  <span className="px-1.5 py-0.5 rounded-md bg-accent/[0.14] text-accent-text text-[10px] font-medium">
                    {t("loaderLatest")}
                  </span>
                )}
                <span className="ml-auto text-[11px] text-(color:--text-muted) tabular-nums shrink-0">
                  {Number.isFinite(parsedDate)
                    ? dateFormat.format(parsedDate)
                    : ""}
                </span>
              </button>
            );
          })
        ) : (
          <p className="py-5 text-center text-[12px] text-(color:--text-muted)">
            {busy ? t("loaderLoading") : t("nothingFound")}
          </p>
        )}
      </ScrollArea>
    </div>
  );
}
