import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CpuIcon } from "@solar-icons/react/linear/cpu";
import { CupHotIcon } from "@solar-icons/react/linear/cup-hot";
import { MonitorIcon } from "@solar-icons/react/linear/monitor";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowUpCircle,
  Camera,
  Check,
  ChevronDown,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Pipette,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from "@/shared/ui/icons";
import {
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  INPUT_BASE,
  INPUT_SM,
  MENU_ITEM,
  MENU_ITEM_DANGER,
  MODAL_BACKDROP,
  MODAL_CARD,
  SEGMENT_TRACK,
  SURFACE_CARD,
  checkboxClass,
  segmentTabClass,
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
  resolveLoaderAccent,
} from "@/shared/ui/LoaderIcon";
import { RangeSlider } from "@/shared/ui/RangeSlider";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InstanceMcSettingsTab } from "@/features/panel/InstanceMcSettingsTab";
import { InstanceDescriptionComposer } from "@/features/panel/InstanceDescriptionComposer";
import {
  InstancePickerDialog,
  pickerIconButton,
} from "@/features/panel/InstancePickerDialog";
import {
  ConfirmMorphIconButton,
  ConfirmMorphMenuItem,
} from "@/shared/ui/ConfirmMorphButton";
import {
  formatCompanionVersionDiff,
  useCompanionMutations,
  useInstanceCompanionStatus,
} from "@/features/panel/useCompanionStatus";
import {
  BANNER_PRESETS,
  processUploadedImage,
  resolveBannerBackground,
  resolveBannerColor,
} from "@/features/players/demoArt";
import {
  sanitizeWallPostHtml,
  type WallPostText,
} from "@/features/players/wallPostText";
import {
  INSTANCE_BANNER_ART_PRESETS,
  defaultInstanceArtPreset,
  isCustomInstanceBannerColor,
  resolveInstanceBanner,
} from "@/shared/ui/instanceBanner";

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
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const selectInstance = useLauncherStore((s) => s.selectInstance);
  const activeTab = useLauncherStore((s) => s.instanceSettingsTab);
  const setActiveTab = useLauncherStore((s) => s.setInstanceSettingsTab);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const moreMenuBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuPortalRef = useRef<HTMLDivElement>(null);
  const bannerBtnRef = useRef<HTMLButtonElement>(null);
  const bannerPopoverRef = useRef<HTMLDivElement>(null);
  const avatarBtnRef = useRef<HTMLButtonElement>(null);
  const avatarPopoverRef = useRef<HTMLDivElement>(null);
  const loaderVersionBtnRef = useRef<HTMLButtonElement>(null);
  const loaderVersionPortalRef = useRef<HTMLDivElement>(null);
  const javaMenuBtnRef = useRef<HTMLButtonElement>(null);
  const javaMenuPortalRef = useRef<HTMLDivElement>(null);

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

  // Popovers & disclosure states
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [bannerMenuOpen, setBannerMenuOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [mcVersionDialogOpen, setMcVersionDialogOpen] = useState(false);
  const [loaderVersionMenuOpen, setLoaderVersionMenuOpen] = useState(false);
  const [javaMenuOpen, setJavaMenuOpen] = useState(false);
  const [descComposerOpen, setDescComposerOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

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

  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle"
  );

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

  const memoryUnit = lang === "ru" ? "ГБ" : "GB";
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
  const savedFadeTimerRef = useRef<number | null>(null);
  const deletedRef = useRef(false);
  const mountedRef = useRef(true);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  latestPayloadRef.current = currentPayload;
  latestPayloadJsonRef.current = JSON.stringify(currentPayload);

  const enqueueSave = useCallback(
    (payload: UpdateInstanceInput, payloadJson: string) => {
      lastQueuedJsonRef.current = payloadJson;
      const save = saveQueueRef.current.then(async () => {
        if (deletedRef.current || payloadJson === lastSavedJsonRef.current)
          return;
        if (mountedRef.current) setSaveState("saving");
        try {
          await riftApi.updateInstance(payload);
          lastSavedJsonRef.current = payloadJson;
          void queryClient.invalidateQueries({ queryKey: ["instances"] });
          if (mountedRef.current) {
            setSaveState("saved");
            if (savedFadeTimerRef.current !== null) {
              window.clearTimeout(savedFadeTimerRef.current);
            }
            savedFadeTimerRef.current = window.setTimeout(() => {
              setSaveState("idle");
            }, 1600);
          }
        } catch (err) {
          if (mountedRef.current) setSaveState("idle");
          pushToast(err, "error");
        }
      });
      saveQueueRef.current = save.catch(() => {});
      return save;
    },
    [queryClient, pushToast]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
      if (savedFadeTimerRef.current !== null) {
        window.clearTimeout(savedFadeTimerRef.current);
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

  // Dismiss tab-local popovers when switching to Minecraft tab
  useEffect(() => {
    if (activeTab !== "general") {
      setBannerMenuOpen(false);
      setAvatarMenuOpen(false);
      setLoaderVersionMenuOpen(false);
      setJavaMenuOpen(false);
      setMcVersionDialogOpen(false);
    }
  }, [activeTab]);

  // Close more menu on outside pointerdown / Escape
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !moreMenuBtnRef.current?.contains(target) &&
        !moreMenuPortalRef.current?.contains(target)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMoreMenuOpen(false);
        moreMenuBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [moreMenuOpen]);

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

  // Close loader version menu on outside pointerdown / Escape
  useEffect(() => {
    if (!loaderVersionMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        loaderVersionBtnRef.current?.contains(target) ||
        loaderVersionPortalRef.current?.contains(target)
      ) {
        return;
      }
      setLoaderVersionMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setLoaderVersionMenuOpen(false);
        loaderVersionBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [loaderVersionMenuOpen]);

  // Close unified Java picker popover on outside pointerdown / Escape
  useEffect(() => {
    if (!javaMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        javaMenuBtnRef.current?.contains(target) ||
        javaMenuPortalRef.current?.contains(target)
      ) {
        return;
      }
      setJavaMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setJavaMenuOpen(false);
        javaMenuBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [javaMenuOpen]);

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
        setJavaMenuOpen(false);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleOpenExportModal = () => {
    setMoreMenuOpen(false);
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
    setMoreMenuOpen(false);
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

  const resolvedBanner = useMemo(
    () =>
      resolveInstanceBanner({
        loader,
        bannerPreset,
        bannerData,
      }),
    [loader, bannerPreset, bannerData]
  );
  const hasBanner = resolvedBanner.kind !== "none";

  const activeArtPresetId = useMemo<"dusk" | "sunset" | null>(() => {
    if (bannerData) return null;
    const raw = (bannerPreset ?? "").trim().toLowerCase();
    if (raw === "none") return null;
    if (raw === "" || raw === "auto") return defaultInstanceArtPreset(loader);
    if (raw === "dusk" || raw === "sunset") return raw;
    return null;
  }, [bannerData, bannerPreset, loader]);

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

      {/* Anchored Settings Header */}
      <header className="relative pb-3.5 border-b border-(--border-subtle) shrink-0">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 min-h-[36px]">
          <div className="justify-self-start flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setPanelMode("overview")}
              title={`${t("back")} (Esc)`}
              aria-label={t("back")}
              className="w-8 h-8 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="text-[16px] font-semibold tracking-tight text-(color:--text-primary) truncate leading-tight">
              {t("settingsTitle")}
            </h1>
          </div>

          <div className="justify-self-center">
            <div className={SEGMENT_TRACK}>
              <button
                type="button"
                onClick={() => setActiveTab("general")}
                className={segmentTabClass(activeTab === "general")}
              >
                {t("mcSettingsTabInstance")}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("minecraft")}
                className={segmentTabClass(activeTab === "minecraft")}
              >
                <SlidersHorizontal
                  className={`w-3 h-3 shrink-0 ${
                    activeTab === "minecraft"
                      ? "text-accent-text"
                      : "opacity-65"
                  }`}
                />
                <span>{t("mcSettingsTabGame")}</span>
              </button>
            </div>
          </div>

          <div className="justify-self-end flex items-center gap-1.5">
            {activeTab === "general" && (
              <span
                className={`hidden @[580px]:inline text-[11.5px] mr-1 transition-colors ${
                  saveState === "saved"
                    ? "text-tone-success"
                    : "text-(color:--text-muted)/60"
                }`}
              >
                {saveState === "saving"
                  ? t("saving")
                  : saveState === "saved"
                    ? t("savedStatus")
                    : t("autosaveLabel")}
              </span>
            )}
            <button
              type="button"
              onClick={() => riftApi.openFolder(instance.path)}
              title={fileManagerLabel}
              aria-label={fileManagerLabel}
              className="profile-action !w-8 !h-8 !rounded-xl"
            >
              <MenuIcon.FolderOpen
                className="w-[17px] h-[17px]"
                strokeWidth={1.8}
              />
            </button>
            <button
              ref={moreMenuBtnRef}
              type="button"
              onClick={() => {
                setMoreMenuOpen((v) => !v);
                setBannerMenuOpen(false);
                setAvatarMenuOpen(false);
                setLoaderVersionMenuOpen(false);
                setJavaMenuOpen(false);
              }}
              title={t("instanceMoreActions")}
              aria-label={t("instanceMoreActions")}
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              className="profile-action !w-8 !h-8 !rounded-xl"
            >
              <MoreHorizontal className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      </header>

      {/* Overflow menu (Export .mrpack, Repair files, Duplicate, Delete) */}
      {moreMenuOpen &&
        createPortal(
          <FixedMenu
            ref={moreMenuPortalRef}
            anchorRef={moreMenuBtnRef}
            aria-label={t("instanceMoreActions")}
          >
            <button
              role="menuitem"
              type="button"
              onClick={handleOpenExportModal}
              className={MENU_ITEM}
            >
              <MenuIcon.Archive className="text-(color:--text-muted)" />
              <span>{t("exportMrpack")}</span>
            </button>
            <button
              role="menuitem"
              type="button"
              onClick={handleOpenRepairModal}
              className={MENU_ITEM}
            >
              <MenuIcon.Wrench className="text-(color:--text-muted)" />
              <span>{t("repairInstanceBtn")}</span>
            </button>
            <button
              role="menuitem"
              type="button"
              disabled={duplicateMutation.isPending}
              onClick={() => {
                setMoreMenuOpen(false);
                duplicateMutation.mutate();
              }}
              className={MENU_ITEM}
            >
              <MenuIcon.Copy className="text-(color:--text-muted)" />
              <span>{t("duplicate")}</span>
            </button>
            <div className="my-1 border-t border-(--border-subtle)" />
            <ConfirmMorphMenuItem
              role="menuitem"
              onConfirm={() => {
                setMoreMenuOpen(false);
                deleteMutation.mutate();
              }}
              disabled={deleteMutation.isPending}
              label={t("deleteInstance")}
              confirmLabel={
                deleteMutation.isPending
                  ? t("deleting")
                  : t("confirmDeleteShort")
              }
              icon={<MenuIcon.Trash2 />}
              className={MENU_ITEM_DANGER}
            />
          </FixedMenu>,
          document.body
        )}

      {activeTab === "minecraft" ? (
        <div className="flex-1 min-h-0 pt-3.5">
          <InstanceMcSettingsTab instance={instance} />
        </div>
      ) : (
        <ScrollArea
          className="flex-1 min-h-0"
          viewportClassName="pr-3.5"
          contentClassName="@container pb-6"
          trackInset={4}
          fadeEdges
        >
          <div className="mx-auto w-full max-w-[760px] pt-4 space-y-4">
            {/* Top Identity Hero — taller banner, no gray strip underneath, full-width description input */}
            <section className="space-y-3">
              {hasBanner && (
                <div className="relative h-[clamp(116px,calc(116px+(100cqw-480px)*0.16),136px)] rounded-[18px] overflow-hidden">
                  {resolvedBanner.kind === "image" ? (
                    <img
                      src={resolvedBanner.src}
                      alt=""
                      draggable={false}
                      className={`w-full h-full object-cover select-none ${
                        resolvedBanner.pixelated
                          ? "[image-rendering:pixelated]"
                          : ""
                      }`}
                    />
                  ) : (
                    <div
                      className="w-full h-full"
                      style={{ background: resolvedBanner.background }}
                    />
                  )}
                  <button
                    ref={bannerBtnRef}
                    type="button"
                    onClick={() => {
                      setBannerMenuOpen((v) => !v);
                      setAvatarMenuOpen(false);
                      setMoreMenuOpen(false);
                      setLoaderVersionMenuOpen(false);
                      setJavaMenuOpen(false);
                    }}
                    title={t("instanceBanner")}
                    aria-label={t("instanceBanner")}
                    aria-expanded={bannerMenuOpen}
                    aria-haspopup="dialog"
                    className="absolute right-2.5 top-2.5 z-10 grid size-7 place-items-center rounded-[10px] bg-black/45 text-white/90 hover:bg-black/70 cursor-pointer transition-colors"
                  >
                    <MenuIcon.Image className="size-4" />
                  </button>
                </div>
              )}

              <div
                className={`flex items-end justify-between gap-3 ${
                  hasBanner ? "px-1.5" : ""
                }`}
              >
                <div className="flex items-end gap-3 min-w-0 flex-1">
                  <button
                    ref={avatarBtnRef}
                    type="button"
                    onClick={() => {
                      setAvatarMenuOpen((v) => !v);
                      setBannerMenuOpen(false);
                      setMoreMenuOpen(false);
                      setLoaderVersionMenuOpen(false);
                      setJavaMenuOpen(false);
                    }}
                    title={t("instanceIconCustomize")}
                    aria-label={t("instanceIconCustomize")}
                    aria-expanded={avatarMenuOpen}
                    aria-haspopup="dialog"
                    className={`group relative shrink-0 rounded-xl bg-(--bg-panel) ring-[3px] ring-(--bg-panel) cursor-pointer focus-visible:outline-offset-4 ${
                      hasBanner ? "-mt-8" : ""
                    }`}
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
                      />
                      <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                        <Camera className="w-4 h-4" />
                      </span>
                    </div>
                    {!iconData && (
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

                {!hasBanner && (
                  <button
                    ref={bannerBtnRef}
                    type="button"
                    onClick={() => {
                      setBannerMenuOpen((v) => !v);
                      setAvatarMenuOpen(false);
                      setMoreMenuOpen(false);
                      setLoaderVersionMenuOpen(false);
                      setJavaMenuOpen(false);
                    }}
                    title={t("instanceBannerAdd")}
                    aria-label={t("instanceBannerAdd")}
                    aria-expanded={bannerMenuOpen}
                    aria-haspopup="dialog"
                    className="grid size-8 place-items-center rounded-xl text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] cursor-pointer transition-colors shrink-0"
                  >
                    <MenuIcon.ImagePlus className="size-4" />
                  </button>
                )}
              </div>

              {/* Full-width Description Input + Expand Editor Button */}
              <div className="relative">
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
                  className={`w-full ${INPUT_BASE} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setDescComposerOpen(true)}
                  title={t("instanceDescriptionExpand")}
                  aria-label={t("instanceDescriptionExpand")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 grid size-7 place-items-center rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
                >
                  <MenuIcon.Maximize2 className="size-3.5" />
                </button>
              </div>
            </section>

            {/* Clean Single-Column Settings List */}
            <div className="@container min-w-0 divide-y divide-(--border-subtle)">
              {/* 1. RAM — always open in 2 lines */}
              <section className="pb-3.5 pt-0.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CpuIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                    <span className="text-[13px] text-(color:--text-primary)">
                      RAM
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
              </section>

              {/* 2. Minecraft & Loader — single row with fused MC + loader/build pill */}
              <section className="py-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex items-center gap-2.5 min-w-0 shrink-0">
                    <MenuIcon.Layers className="size-4 shrink-0 text-(color:--text-muted)" />
                    <span className="text-[13px] text-(color:--text-primary)">
                      {t("changeVersionLoaderTitle")}
                    </span>
                  </div>

                  <div className="relative inline-flex items-center h-8 p-0.5 rounded-xl bg-(--bg-recessed) border border-(--border-default) max-w-full min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setLoaderVersionMenuOpen(false);
                        setJavaMenuOpen(false);
                        setMoreMenuOpen(false);
                        setBannerMenuOpen(false);
                        setAvatarMenuOpen(false);
                        setMcVersionDialogOpen(true);
                      }}
                      title={t("minecraftVersion")}
                      aria-label={`${t("minecraftVersion")}: ${mcVersion}`}
                      className="h-6.5 px-2.5 rounded-[9px] inline-flex items-center gap-1.5 text-[12px] text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer tabular-nums shrink-0"
                    >
                      <span className="text-(color:--text-muted) hidden @[460px]:inline">
                        Minecraft
                      </span>
                      <span className="font-mono">{mcVersion}</span>
                      <ChevronDown className="size-3 text-(color:--text-muted)" />
                    </button>

                    <span
                      aria-hidden="true"
                      className="w-px h-4 shrink-0 bg-(--border-default)"
                    />

                    <button
                      ref={loaderVersionBtnRef}
                      type="button"
                      onClick={() => {
                        setLoaderVersionMenuOpen((v) => !v);
                        setJavaMenuOpen(false);
                        setMoreMenuOpen(false);
                        setBannerMenuOpen(false);
                        setAvatarMenuOpen(false);
                      }}
                      aria-expanded={loaderVersionMenuOpen}
                      aria-haspopup="dialog"
                      className={`h-6.5 px-2.5 rounded-[9px] inline-flex items-center gap-1.5 text-[12px] text-(color:--text-primary) transition-colors cursor-pointer min-w-0 ${
                        loaderVersionMenuOpen
                          ? "bg-(--bg-selected)"
                          : "hover:bg-ink/[0.06]"
                      }`}
                    >
                      <LoaderIcon loader={loader} className="size-4 shrink-0" />
                      <span className="font-medium truncate">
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
                            className={`truncate text-(color:--text-secondary) ${
                              loaderVersion.trim()
                                ? "font-mono tabular-nums"
                                : ""
                            }`}
                          >
                            {loaderVersionButtonLabel}
                          </span>
                        </>
                      )}
                      <ChevronDown
                        className={`size-3 text-(color:--text-muted) shrink-0 transition-transform ${
                          loaderVersionMenuOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {versionOrLoaderChanged && installedMods.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[11.5px] text-tone-warn">
                    <AlertTriangle className="size-3.5 text-tone-warn-icon shrink-0" />
                    <span>
                      {t("changeVersionWarning")} ({installedMods.length}{" "}
                      {t("changeVersionModsCount")})
                    </span>
                  </div>
                )}
              </section>

              {/* Built-in Rift Companion (only when installed) */}
              {companionStatus?.installed && (
                <section className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <Sparkles
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        companionStatus.supported
                          ? "text-accent-text"
                          : "text-(color:--text-muted)/70"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13px] text-(color:--text-secondary)">
                          {t("companionName")}
                        </span>
                        <span className="text-[11.5px] font-mono tabular-nums text-(color:--text-muted)">
                          {companionStatus.installedVersion
                            ? `v${companionStatus.installedVersion}`
                            : t("companionSettingsInstalled")}
                        </span>
                        {companionStatus.updateAvailable && (
                          <span className="text-[11.5px] font-mono tabular-nums text-tone-info">
                            →{" "}
                            {formatCompanionVersionDiff(
                              companionStatus,
                              t("companionNewBuildTag")
                            )}
                          </span>
                        )}
                      </div>
                      {!companionStatus.supported && (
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
                      companionStatus.updateAvailable && (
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
                          ) : (
                            <ArrowUpCircle className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {companionInstallMutation.isPending
                              ? t("companionUpdatingBtn")
                              : t("companionUpdateBtn")}
                          </span>
                        </button>
                      )}

                    <ConfirmMorphIconButton
                      onConfirm={() =>
                        companionRemoveMutation.mutate(instance.id)
                      }
                      disabled={companionRemoveMutation.isPending}
                      title={t("companionRemoveBtn")}
                      confirmTitle={t("delete")}
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                    />
                  </div>
                </section>
              )}

              {/* 3. Auto-join server (Quick Play) */}
              <section className="py-3 flex flex-wrap items-center justify-between gap-3">
                <label
                  htmlFor="instance-quick-play-server"
                  className="flex items-center gap-2.5 text-[13px] text-(color:--text-primary) shrink-0"
                >
                  <Server className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span>{t("quickPlayServerLabel")}</span>
                </label>

                <div className="relative w-full @[420px]:w-[235px]">
                  <input
                    id="instance-quick-play-server"
                    type="text"
                    value={quickPlayServer}
                    onChange={(e) => setQuickPlayServer(e.target.value)}
                    placeholder={t("quickPlayServerPlaceholder")}
                    spellCheck={false}
                    className="w-full h-8 px-3 pr-7 rounded-xl bg-(--bg-recessed) border border-(--border-default) hover:border-(--border-strong) focus:border-(--border-strong) font-mono text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors"
                  />
                  {quickPlayServer && (
                    <button
                      type="button"
                      onClick={() => setQuickPlayServer("")}
                      aria-label={t("clear")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
              </section>

              {/* 4. Launcher window on launch */}
              <section className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-[13px] text-(color:--text-primary) shrink-0">
                  <MonitorIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span>{t("hideOnLaunchOverrideLabel")}</span>
                </div>

                <div className="inline-flex items-center h-8 p-0.5 rounded-xl bg-(--bg-recessed) border border-(--border-default)">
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
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCloseOnLaunch(opt.value)}
                      className={segmentTabClass(
                        closeOnLaunch === opt.value,
                        "sm"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </section>

              {/* 5. Java — single clean row with 1 selector button */}
              <section className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-[13px] text-(color:--text-primary) shrink-0">
                  <CupHotIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span>Java</span>
                </div>

                <div className="flex items-center gap-1.5 min-w-0">
                  {javaPath.trim() && (
                    <button
                      type="button"
                      onClick={() => setJavaPath("")}
                      title={t("resetChanges")}
                      aria-label={t("resetChanges")}
                      className="size-7.5 rounded-xl text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                  <div className="inline-flex items-center h-8 p-0.5 rounded-xl bg-(--bg-recessed) border border-(--border-default) max-w-[260px] min-w-0">
                    <button
                      ref={javaMenuBtnRef}
                      type="button"
                      onClick={() => {
                        setJavaMenuOpen((v) => !v);
                        setLoaderVersionMenuOpen(false);
                        setMoreMenuOpen(false);
                        setBannerMenuOpen(false);
                        setAvatarMenuOpen(false);
                      }}
                      title={javaPath.trim() || javaSummary}
                      aria-expanded={javaMenuOpen}
                      aria-haspopup="menu"
                      className={`h-6.5 px-2.5 rounded-[9px] text-[12px] text-(color:--text-primary) inline-flex items-center gap-1.5 transition-colors cursor-pointer min-w-0 ${
                        javaMenuOpen
                          ? "bg-(--bg-selected)"
                          : "hover:bg-ink/[0.06]"
                      }`}
                    >
                      <span
                        className={`truncate ${
                          javaPath.trim() ? "text-accent-text font-medium" : ""
                        }`}
                      >
                        {javaSummary}
                      </span>
                      <ChevronDown
                        className={`size-3 shrink-0 text-(color:--text-muted) transition-transform ${
                          javaMenuOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </section>

              {/* 6. Advanced — smoothly animated collapsible with symmetrical hover & clean top spacing */}
              <section className="py-1">
                <button
                  type="button"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="group flex w-[calc(100%+1.25rem)] -mx-2.5 h-11 items-center gap-2.5 px-2.5 rounded-xl text-left cursor-pointer hover:bg-ink/[0.04] transition-colors"
                >
                  <MenuIcon.SlidersHorizontal className="size-4 shrink-0 text-(color:--text-muted) group-hover:text-(color:--text-primary)" />
                  <span className="text-[13px] text-(color:--text-primary) shrink-0">
                    {t("instanceAdvancedRuntime")}
                  </span>
                  <span
                    className="ml-auto truncate text-[12px] text-(color:--text-muted) tabular-nums"
                    title={advancedSummary}
                  >
                    {advancedSummary}
                  </span>
                  <ChevronDown
                    className={`size-3.5 shrink-0 text-(color:--text-muted) transition-transform duration-200 ${
                      advancedOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                <div className="settings-collapse" data-open={advancedOpen}>
                  <div className="settings-collapse-inner">
                    <div className="pt-3 pb-3 space-y-3.5">
                      {/* JVM arguments */}
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-[12px] text-(color:--text-secondary)">
                            {t("jvmArguments")}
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
                                +{preset.label}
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
                          className={`w-full ${INPUT_SM} font-mono text-[11.5px]`}
                        />
                      </div>

                      {/* Pre-launch & post-exit hooks */}
                      <div data-smooth-reflow="grid" className="grid grid-cols-1 @[440px]:grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <label className="block text-[11.5px] text-(color:--text-muted)">
                            {t("preLaunchHook")}
                          </label>
                          <input
                            type="text"
                            value={preLaunchHook}
                            onChange={(e) => setPreLaunchHook(e.target.value)}
                            placeholder="echo starting..."
                            spellCheck={false}
                            className={`w-full ${INPUT_SM} font-mono text-[11.5px]`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11.5px] text-(color:--text-muted)">
                            {t("postExitHook")}
                          </label>
                          <input
                            type="text"
                            value={postExitHook}
                            onChange={(e) => setPostExitHook(e.target.value)}
                            placeholder="echo exited"
                            spellCheck={false}
                            className={`w-full ${INPUT_SM} font-mono text-[11.5px]`}
                          />
                        </div>
                      </div>

                      {/* Environment variables */}
                      <div className="space-y-1">
                        <label className="block text-[11.5px] text-(color:--text-muted)">
                          {t("envVars")}
                        </label>
                        <textarea
                          rows={2}
                          value={envVars}
                          onChange={(e) => setEnvVars(e.target.value)}
                          placeholder="KEY=VALUE"
                          spellCheck={false}
                          className="w-full px-2.5 py-2 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) hover:border-(--border-default) focus:border-(--border-strong) text-[11.5px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/50 outline-none resize-none transition-colors"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </ScrollArea>
      )}

      {/* Unified Loader & Build Picker Popover (portaled cleanly) */}
      {loaderVersionMenuOpen &&
        createPortal(
          <FixedMenu
            ref={loaderVersionPortalRef}
            anchorRef={loaderVersionBtnRef}
            align="right"
            role="dialog"
            aria-label={t("changeVersionLoaderTitle")}
            className="z-50 !w-[364px] !p-2 !rounded-2xl space-y-2"
          >
            <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-ink/[0.04] border border-(--border-subtle)">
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
                    title={!compat.compatible ? compat.reason : undefined}
                    onClick={() => handleSelectLoader(item.value)}
                    style={
                      active
                        ? {
                            backgroundColor: `color-mix(in srgb, ${visual.accent} 18%, var(--bg-control))`,
                            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${visual.accent} 42%, transparent)`,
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
                    <span className="truncate max-w-full">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {loader === "vanilla" ? (
              <div className="px-2.5 py-2 rounded-xl bg-ink/[0.03] border border-(--border-subtle) flex items-center justify-between gap-2 text-[12px]">
                <span className="text-(color:--text-secondary) truncate">
                  Vanilla · {mcVersionTypeLabel}
                </span>
                <span className="font-mono tabular-nums text-(color:--text-primary) shrink-0">
                  {mcVersion}
                </span>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="px-2 text-[11.5px] text-(color:--text-muted)">
                  {LOADER_VISUALS[loader].label} · {t("loaderBuildVersion")}
                </div>
                <ScrollArea
                  className="max-h-[196px]"
                  viewportClassName="max-h-[196px]"
                  contentClassName="space-y-0.5"
                  trackInset={2}
                  fadeEdges
                >
                  <button
                    type="button"
                    onClick={() => {
                      setLoaderVersion("");
                      setLoaderVersionMenuOpen(false);
                    }}
                    className={`w-full px-2.5 h-7 rounded-[7px] flex items-center justify-between text-[12px] cursor-pointer transition-colors ${
                      !loaderVersion.trim()
                        ? "bg-ink/[0.085] text-(color:--text-primary)"
                        : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                    }`}
                  >
                    <span>{t("loaderLatest")}</span>
                    <span className="text-[10.5px] text-(color:--text-muted)/75">
                      auto
                    </span>
                  </button>

                  {loadingLoaderVersions ? (
                    <div className="py-6 text-center text-[11.5px] text-(color:--text-muted)">
                      {t("loaderLoading")}
                    </div>
                  ) : loaderVersions.length === 0 ? (
                    <div className="py-6 px-2 text-center text-[11.5px] text-(color:--text-muted)">
                      {t("loaderNoneFound")}
                    </div>
                  ) : (
                    loaderVersions.map((lv) => (
                      <button
                        key={lv.version}
                        type="button"
                        onClick={() => {
                          setLoaderVersion(lv.version);
                          setLoaderVersionMenuOpen(false);
                        }}
                        className={`w-full px-2.5 h-7 rounded-[7px] flex items-center justify-between text-[12px] font-mono tabular-nums cursor-pointer transition-colors ${
                          loaderVersion.trim() === lv.version
                            ? "bg-ink/[0.085] text-(color:--text-primary)"
                            : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                        }`}
                      >
                        <span className="truncate">{lv.version}</span>
                        {lv.stable && (
                          <span className="text-[10px] font-sans text-tone-success shrink-0">
                            {t("loaderStable")}
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </ScrollArea>
              </div>
            )}
          </FixedMenu>,
          document.body
        )}

      {/* Unified Java Selector Popover (Automatic + Rift Managed + System Scan + Browse) */}
      {javaMenuOpen &&
        createPortal(
          <FixedMenu
            ref={javaMenuPortalRef}
            anchorRef={javaMenuBtnRef}
            align="right"
            aria-label={t("javaDetectedTitle")}
            className="z-50 !w-[320px] !p-1.5"
          >
            <ScrollArea
              className="max-h-[280px]"
              viewportClassName="max-h-[280px]"
              contentClassName="space-y-1"
              trackInset={2}
              fadeEdges
            >
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  setJavaPath("");
                  setJavaMenuOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  !javaPath.trim()
                    ? "bg-ink/[0.085] text-(color:--text-primary)"
                    : "hover:bg-ink/[0.065] text-(color:--text-secondary)"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-(color:--text-primary)">
                    {t("automatic")}
                  </div>
                  <div className="text-[10.5px] text-(color:--text-muted) truncate">
                    {settings?.customJavaPath || t("javaAutomaticHint")}
                  </div>
                </div>
                {!javaPath.trim() && (
                  <Check className="size-3.5 text-accent-text shrink-0" />
                )}
              </button>

              {installedManagedJavas.length > 0 && (
                <div className="pt-1 border-t border-(--border-subtle) space-y-0.5">
                  <div className="px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                    {t("javaManagedGroup")}
                  </div>
                  {installedManagedJavas.map((rt) => {
                    const active = javaPath.trim() === rt.path;
                    return (
                      <button
                        key={rt.major}
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          if (rt.path) setJavaPath(rt.path);
                          setJavaMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          active ? "bg-ink/[0.085]" : "hover:bg-ink/[0.065]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-(color:--text-primary) truncate">
                            Java {rt.major} · {rt.vendor ?? "Temurin"}
                          </div>
                          <div className="text-[10.5px] font-mono text-(color:--text-muted) truncate">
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

              <div className="pt-1 border-t border-(--border-subtle) space-y-0.5">
                <div className="px-2 py-0.5 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                    {t("javaSystemGroup")}
                  </span>
                  <button
                    type="button"
                    disabled={detectingJava}
                    onClick={() => void handleScanSystemJava()}
                    className="text-[11px] text-accent-text hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    {detectingJava && (
                      <Loader2 className="size-3 animate-spin" />
                    )}
                    <span>
                      {detectingJava ? t("detecting") : t("javaScanSystem")}
                    </span>
                  </button>
                </div>

                {detectedJavas && detectedJavas.length > 0 ? (
                  detectedJavas.map((j) => {
                    const active = javaPath.trim() === j.path;
                    return (
                      <button
                        key={j.path}
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setJavaPath(j.path);
                          setJavaMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                          active ? "bg-ink/[0.085]" : "hover:bg-ink/[0.065]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="text-(color:--text-primary) font-medium truncate">
                            Java {j.major ?? j.version} · {j.vendor}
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
                ) : detectedJavas && detectedJavas.length === 0 ? (
                  <div className="px-2.5 py-1.5 text-[11.5px] text-(color:--text-muted)">
                    {t("noJavaFound")}
                  </div>
                ) : null}
              </div>

              <div className="pt-1 border-t border-(--border-subtle) space-y-1">
                {isTauriRuntime() && (
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => void handleBrowseJava()}
                    className={MENU_ITEM}
                  >
                    <MenuIcon.FolderOpen className="text-(color:--text-muted)" />
                    <span>{t("browse")}</span>
                  </button>
                )}
                <div className="px-1 pb-0.5">
                  <input
                    type="text"
                    aria-label={t("javaPathInstance")}
                    value={javaPath}
                    onChange={(e) => setJavaPath(e.target.value)}
                    placeholder="/path/to/java"
                    spellCheck={false}
                    className={`w-full ${INPUT_SM} font-mono text-[11px]`}
                  />
                </div>
              </div>
            </ScrollArea>
          </FixedMenu>,
          document.body
        )}

      {/* Minecraft Version Picker Dialog */}
      {mcVersionDialogOpen && (
        <InstanceMcVersionDialog
          versions={mcVersions}
          selected={selectedMcVersionMeta}
          selectedId={mcVersion}
          isLoading={loadingMcVersions}
          modsCount={installedMods.length}
          onRefresh={handleRefreshMcVersions}
          onSelect={(ver) => {
            handleSelectMcVersion(ver);
            setMcVersionDialogOpen(false);
          }}
          onDismiss={() => setMcVersionDialogOpen(false)}
        />
      )}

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
            key={hasBanner ? "banner-on" : "banner-off"}
            ref={bannerPopoverRef}
            anchorRef={bannerBtnRef}
            align="right"
            role="dialog"
            aria-label={t("instanceBanner")}
            className="z-50 !w-[276px] !p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)">
                {t("instanceBanner")}
              </span>
              <div className="flex items-center gap-2">
                {bannerData && (
                  <button
                    type="button"
                    onClick={() => setBannerData(null)}
                    className="text-[11px] text-(color:--text-muted) hover:text-tone-danger transition-colors cursor-pointer"
                  >
                    {t("removeImage")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => bannerInputRef.current?.click()}
                  className="text-[11.5px] text-accent-text hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>{t("instanceBannerUpload")}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {INSTANCE_BANNER_ART_PRESETS.map((art) => {
                const active = activeArtPresetId === art.id;
                const label = lang === "ru" ? art.labelRu : art.labelEn;
                return (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => {
                      setBannerData(null);
                      setBannerPreset(art.id);
                    }}
                    className={`relative h-11 rounded-lg overflow-hidden border transition-all cursor-pointer ${
                      active
                        ? "border-accent ring-1 ring-accent"
                        : "border-(--border-default) opacity-85 hover:opacity-100 hover:border-(--border-strong)"
                    }`}
                  >
                    <img
                      src={art.src}
                      alt={label}
                      draggable={false}
                      className="w-full h-full object-cover [image-rendering:pixelated]"
                    />
                    <span className="absolute inset-x-0 bottom-0 px-1.5 py-0.5 bg-gradient-to-t from-black/70 to-transparent text-[10px] font-medium text-white truncate text-left">
                      {label}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setBannerData(null);
                  setBannerPreset("none");
                  setBannerMenuOpen(false);
                }}
                className={`h-11 rounded-lg border transition-all cursor-pointer flex flex-col items-center justify-center gap-0.5 bg-(--bg-recessed) ${
                  !hasBanner
                    ? "border-accent ring-1 ring-accent text-(color:--text-primary)"
                    : "border-(--border-default) text-(color:--text-muted) hover:text-(color:--text-primary) hover:border-(--border-strong)"
                }`}
              >
                <MenuIcon.EyeOff className="w-3.5 h-3.5" strokeWidth={1.85} />
                <span className="text-[10px] leading-none">
                  {t("instanceBannerNone")}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {BANNER_PRESETS.map((preset) => {
                const active =
                  !bannerData &&
                  (bannerPreset === preset.id ||
                    bannerPreset?.toLowerCase() === preset.color.toLowerCase());
                const label = lang === "ru" ? preset.labelRu : preset.labelEn;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={label}
                    aria-label={label}
                    onClick={() => {
                      setBannerData(null);
                      setBannerPreset(preset.id);
                    }}
                    style={{ background: resolveBannerBackground(preset.id) }}
                    className={`h-7 rounded-lg border transition-all cursor-pointer ${
                      active
                        ? "border-accent ring-1 ring-accent"
                        : "border-(--border-default) opacity-80 hover:opacity-100 hover:border-(--border-strong)"
                    }`}
                  />
                );
              })}

              <AccentColorPicker
                value={resolveBannerColor(bannerPreset ?? undefined)}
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
                  return (
                    <button
                      ref={triggerRef}
                      type="button"
                      title={t("instanceBannerCustomColor")}
                      aria-label={t("instanceBannerCustomColor")}
                      aria-expanded={open}
                      onClick={toggle}
                      style={
                        customActive
                          ? {
                              background: resolveBannerBackground(
                                bannerPreset ?? undefined
                              ),
                            }
                          : undefined
                      }
                      className={`relative w-full h-7 rounded-lg overflow-hidden border transition-all cursor-pointer flex items-center justify-center ${
                        customActive
                          ? "border-accent ring-1 ring-accent text-white"
                          : open
                            ? "border-(--border-strong) bg-ink/[0.1] text-(color:--text-primary)"
                            : "border-dashed border-(--border-strong) hover:border-ink/40 bg-ink/[0.03] hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary)"
                      }`}
                    >
                      <Pipette
                        className={`w-3 h-3 ${
                          customActive
                            ? "drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]"
                            : ""
                        }`}
                      />
                    </button>
                  );
                }}
              />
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
// Sub-dialog: Minecraft version picker (native Rift InstancePickerDialog)
// ============================================================================

function InstanceMcVersionDialog({
  versions,
  selected,
  selectedId,
  isLoading,
  modsCount,
  onRefresh,
  onSelect,
  onDismiss,
}: {
  versions: MinecraftVersionSummary[];
  selected?: MinecraftVersionSummary;
  selectedId: string;
  isLoading: boolean;
  modsCount: number;
  onRefresh: () => Promise<void>;
  onSelect: (version: string) => void;
  onDismiss: () => void;
}) {
  const { t, lang } = useT();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [enabledTypes, setEnabledTypes] = useState<string[]>([
    selected?.releaseType ?? "release",
  ]);
  const [focusedId, setFocusedId] = useState<string | undefined>(selectedId);
  const refresh = useMutation({ mutationFn: onRefresh });
  const busy = isLoading || refresh.isPending;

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

  const tabId = results.find((v) => v.id === focusedId)?.id ?? results[0]?.id;

  useLayoutEffect(() => {
    listRef.current
      ?.querySelector('[tabindex="0"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [results, tabId]);

  const toggleType = (id: string) => {
    setEnabledTypes((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  return (
    <InstancePickerDialog
      title={t("minecraftVersion")}
      onDismiss={onDismiss}
      className="h-[min(440px,calc(76dvh/var(--app-preview-ratio,1)))]"
      actions={
        <button
          type="button"
          disabled={busy}
          onClick={() => refresh.mutate()}
          aria-label={t("refresh")}
          title={t("refresh")}
          className={pickerIconButton}
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
        </button>
      }
      controls={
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

          <div className="flex h-9 items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-recessed) px-2.5">
            <Search className="size-3.5 shrink-0 text-(color:--text-muted)" />
            <input
              ref={searchRef}
              data-picker-focus
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setFocusedId(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  listRef.current
                    ?.querySelector<HTMLButtonElement>('[tabindex="0"]')
                    ?.focus();
                } else if (e.key === "Enter" && tabId) {
                  e.preventDefault();
                  const q = search.trim().toLowerCase();
                  const exact = results.find((v) => v.id.toLowerCase() === q);
                  onSelect(exact?.id ?? tabId);
                }
              }}
              aria-label={t("searchVersion")}
              placeholder={t("searchVersion")}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus-visible:outline-none"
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
        </div>
      }
    >
      <ScrollArea className="min-h-0 flex-1 border-t border-(--border-subtle) bg-(--bg-recessed)">
        {results.length > 0 ? (
          <div ref={listRef} role="listbox" className="space-y-0.5 p-2">
            {results.map((ver) => {
              const active = ver.id === selectedId;
              const tabbable = ver.id === tabId;
              const parsedDate = Date.parse(ver.releaseTime);
              return (
                <button
                  key={ver.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  tabIndex={tabbable ? 0 : -1}
                  onFocus={() => setFocusedId(ver.id)}
                  onClick={() => onSelect(ver.id)}
                  className={`flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] ${
                    active
                      ? "bg-(--bg-selected) text-(color:--text-primary)"
                      : "text-(color:--text-secondary) hover:bg-ink/[0.055]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="flex w-3.5 shrink-0 items-center"
                  >
                    {active && <Check className="size-3.5 text-accent-text" />}
                  </span>
                  <span className="font-mono tabular-nums font-medium truncate">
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
            })}
          </div>
        ) : (
          <p className="p-4 text-center text-[13px] text-(color:--text-muted)">
            {busy ? t("loaderLoading") : t("nothingFound")}
          </p>
        )}
      </ScrollArea>
    </InstancePickerDialog>
  );
}
