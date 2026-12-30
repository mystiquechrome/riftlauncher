import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CpuIcon } from "@solar-icons/react/linear/cpu";
import { CupHotIcon } from "@solar-icons/react/linear/cup-hot";
import { DownloadIcon } from "@solar-icons/react/linear/download";
import { GlobalIcon } from "@solar-icons/react/linear/global";
import { InfoCircleIcon } from "@solar-icons/react/linear/info-circle";
import { LayersMinimalisticIcon } from "@solar-icons/react/linear/layers-minimalistic";
import { MaximizeIcon } from "@solar-icons/react/linear/maximize";
import { MonitorIcon } from "@solar-icons/react/linear/monitor";
import { Palette2Icon } from "@solar-icons/react/linear/palette-2";
import { ServerSquareIcon } from "@solar-icons/react/linear/server-square";
import * as MenuIcon from "@/shared/ui/menuIcons";
import {
  ChevronRight,
  Download,
  ExternalLink,
  FolderCog,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "@/shared/ui/icons";
import {
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  INPUT_SM,
  MODAL_BACKDROP,
  MODAL_CARD,
  segmentTabClass,
} from "@/shared/ui/ui";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  DEFAULT_THEME,
  DEFAULT_WINDOW_TRANSPARENCY,
  normalizeAppTheme,
} from "@/shared/theme";
import { formatFileSize, getFileManagerLabel } from "@/shared/i18n";
import type {
  AppTheme,
  JavaInstallProgress,
  JavaInstallation,
  Language,
  UpdateSettingsInput,
} from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { useSocialStore } from "@/features/players/socialStore";
import { useUpdaterStore } from "@/shared/updater/updaterStore";
import {
  DEFAULT_UI_SCALE,
  formatUiScalePercent,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
} from "@/shared/zoom";
import { RangeSlider } from "@/shared/ui/RangeSlider";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";

const SETTINGS_SECTION_LABEL =
  "px-4 text-[11.5px] font-medium text-(color:--text-muted)/75";

const SETTINGS_GROUP_CARD = "flex flex-col gap-1 rounded-xl bg-transparent";

const SETTINGS_ROW =
  "group flex w-full min-h-12 cursor-pointer items-center gap-3 rounded-xl px-4 py-2 text-left text-[13px] transition-colors enabled:hover:bg-ink/[0.04] focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-55";

const SETTINGS_ROW_STATIC =
  "flex w-full min-h-12 items-center gap-3 rounded-xl px-4 py-2 text-left text-[13px]";

const SETTINGS_DRAWER_BODY =
  "mt-1.5 mb-0.5 rounded-xl bg-ink/[0.025] px-3.5 py-3";

const BORDERLESS_INPUT_SM =
  "h-8 px-2.5 rounded-xl bg-(--bg-recessed) hover:bg-ink/[0.05] focus:bg-ink/[0.06] text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

const BORDERLESS_SEGMENT_TRACK =
  "inline-flex items-center p-0.5 rounded-xl bg-(--bg-recessed)";

const BORDERLESS_STEPPER =
  "inline-flex items-center p-0.5 rounded-xl bg-(--bg-recessed)";

const ACTION_ROW_BTN =
  "h-8 px-2.5 rounded-xl bg-ink/[0.04] hover:bg-ink/[0.08] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

type InlineGlobalSection = "managedJava" | "javaPath";

export function ProfileSettingsView() {
  const { t, lang } = useT();
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);
  const setAppLanguage = useLauncherStore((s) => s.setLanguage);
  const storeLanguage = useLauncherStore((s) => s.language);
  const theme = useLauncherStore((s) => s.theme);
  const setTheme = useLauncherStore((s) => s.setTheme);
  const windowTransparency = useLauncherStore((s) => s.windowTransparency);
  const setWindowTransparency = useLauncherStore((s) => s.setWindowTransparency);
  const uiScale = useLauncherStore((s) => s.uiScale);
  const zoomIn = useLauncherStore((s) => s.zoomIn);
  const zoomOut = useLauncherStore((s) => s.zoomOut);
  const resetUiScale = useLauncherStore((s) => s.resetUiScale);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: riftApi.getSettings,
  });

  const { mutateAsync: updateSettings } = useMutation({
    mutationFn: riftApi.updateSettings,
    scope: { id: "launcher-settings" },
  });

  const { data: platform } = useQuery({
    queryKey: ["platform"],
    queryFn: riftApi.getPlatformInfo,
  });

  const { data: storageStats, refetch: refetchStorage } = useQuery({
    queryKey: ["storage-stats"],
    queryFn: riftApi.getStorageStats,
  });

  const { data: globalMcPreset } = useQuery({
    queryKey: ["global-mc-options"],
    queryFn: riftApi.getGlobalMcOptions,
  });
  const globalMcCount = Object.keys(globalMcPreset?.options ?? {}).length;

  const { data: managedJavas = [], refetch: refetchManagedJavas } = useQuery({
    queryKey: ["managed-javas"],
    queryFn: riftApi.listManagedJavas,
    staleTime: 15_000,
  });

  const { data: dataDirInfo, refetch: refetchDataDirInfo } = useQuery({
    queryKey: ["data-dir-info"],
    queryFn: riftApi.getDataDirInfo,
    staleTime: 30_000,
  });

  const [openSection, setOpenSection] = useState<InlineGlobalSection | null>(
    null
  );
  const toggleSection = useCallback((section: InlineGlobalSection) => {
    setOpenSection((prev) => (prev === section ? null : section));
  }, []);

  const javaInstallProgress = useLauncherStore((s) => s.javaInstallProgress);
  const installingJavaMajor = javaInstallProgress?.major ?? null;
  const setJavaInstallProgress = (progress: JavaInstallProgress | null) =>
    useLauncherStore.setState({ javaInstallProgress: progress });
  const searchTarget = useLauncherStore((s) => s.searchTarget);
  const autoPostPrefs = useSocialStore((s) => s.autoPostPrefs);
  const setAutoPostPrefs = useSocialStore((s) => s.setAutoPostPrefs);

  useEffect(() => {
    if (searchTarget?.view !== "settings") return;
    const value = searchTarget.value;
    if (value === "javaManagerTitle") {
      setOpenSection("managedJava");
    } else if (value === "javaPathGlobal") {
      setOpenSection("javaPath");
    }
    const raf = window.requestAnimationFrame(() => {
      const label = document.getElementById("setting-" + value);
      label?.scrollIntoView({ block: "center" });
      label?.animate([{ color: "var(--tone-info)" }, { color: "inherit" }], 1500);
    });
    useLauncherStore.setState({ searchTarget: null });
    return () => window.cancelAnimationFrame(raf);
  }, [searchTarget]);

  const [removingJavaMajor, setRemovingJavaMajor] = useState<number | null>(
    null
  );

  // Custom data_dir modal state
  const [dataDirModalOpen, setDataDirModalOpen] = useState(false);
  const [draftDataDir, setDraftDataDir] = useState("");
  const [migrateDataDir, setMigrateDataDir] = useState(true);
  const [changingDataDir, setChangingDataDir] = useState(false);

  const [memoryMb, setMemoryMb] = useState(4096);
  const [downloads, setDownloads] = useState(8);
  const [closeOnLaunch, setCloseOnLaunch] = useState(false);
  const [javaPath, setJavaPath] = useState("");
  const [language, setLanguage] = useState<Language>(storeLanguage);
  const [hydrated, setHydrated] = useState(false);

  const [detectedJava, setDetectedJava] = useState<JavaInstallation[] | null>(
    null
  );
  const [detectingJava, setDetectingJava] = useState(false);
  const updateStatus = useUpdaterStore((s) => s.status);
  const updateVersion = useUpdaterStore((s) => s.availableVersion);
  const updateCanAutoInstall = useUpdaterStore((s) => s.canAutoInstall);
  const updateFallbackUrl = useUpdaterStore((s) => s.fallbackDownloadUrl);
  const updateDownloadedBytes = useUpdaterStore((s) => s.downloadedBytes);
  const updateTotalBytes = useUpdaterStore((s) => s.totalBytes);
  const updateErrorMessage = useUpdaterStore((s) => s.errorMessage);
  const checkForUpdate = useUpdaterStore((s) => s.checkForUpdate);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle"
  );

  const lastSavedJsonRef = useRef<string>("");
  const debounceTimerRef = useRef<number | null>(null);
  const savedFadeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!settings || hydrated) return;
    const initLang = settings.language ?? storeLanguage;
    const initTheme: AppTheme =
      normalizeAppTheme(settings.theme) ?? DEFAULT_THEME;
    const initTransparency =
      typeof settings.windowTransparency === "boolean"
        ? settings.windowTransparency
        : DEFAULT_WINDOW_TRANSPARENCY;
    const initPayload: UpdateSettingsInput = {
      defaultMemoryMb: settings.defaultMemoryMb,
      maxConcurrentDownloads: settings.maxConcurrentDownloads,
      closeOnLaunch: settings.closeOnLaunch,
      customJavaPath: settings.customJavaPath?.trim() || null,
      language: initLang,
      theme: initTheme,
      windowTransparency: initTransparency,
    };
    setMemoryMb(initPayload.defaultMemoryMb);
    setDownloads(initPayload.maxConcurrentDownloads);
    setCloseOnLaunch(initPayload.closeOnLaunch);
    setJavaPath(initPayload.customJavaPath ?? "");
    setLanguage(initLang);
    lastSavedJsonRef.current = JSON.stringify(initPayload);
    setHydrated(true);
  }, [settings, hydrated, storeLanguage]);

  const currentPayload = useMemo<UpdateSettingsInput>(
    () => ({
      defaultMemoryMb: memoryMb,
      maxConcurrentDownloads: Math.min(32, Math.max(1, downloads || 1)),
      closeOnLaunch,
      customJavaPath: javaPath.trim() || null,
      language,
      theme,
      windowTransparency,
    }),
    [
      memoryMb,
      downloads,
      closeOnLaunch,
      javaPath,
      language,
      theme,
      windowTransparency,
    ]
  );

  const latestPayloadRef = useRef(currentPayload);
  const latestPayloadJsonRef = useRef(JSON.stringify(currentPayload));
  latestPayloadRef.current = currentPayload;
  latestPayloadJsonRef.current = JSON.stringify(currentPayload);

  const persistSettings = useCallback(
    async (payload: UpdateSettingsInput, payloadJson: string) => {
      const previousJson = lastSavedJsonRef.current;
      lastSavedJsonRef.current = payloadJson;
      setSaveState("saving");
      try {
        const updated = await updateSettings(payload);
        if (latestPayloadJsonRef.current !== payloadJson) return;
        setAppLanguage(updated.language);
        queryClient.setQueryData(["settings"], updated);
        setSaveState("saved");
        if (savedFadeTimerRef.current !== null) {
          window.clearTimeout(savedFadeTimerRef.current);
        }
        savedFadeTimerRef.current = window.setTimeout(() => {
          setSaveState("idle");
        }, 1600);
      } catch (err) {
        if (lastSavedJsonRef.current === payloadJson) {
          lastSavedJsonRef.current = previousJson;
        }
        if (latestPayloadJsonRef.current !== payloadJson) return;
        setSaveState("idle");
        pushToast(err, "error");
      }
    },
    [queryClient, setAppLanguage, pushToast, updateSettings]
  );

  // Debounced autosave
  useEffect(() => {
    if (!hydrated) return;
    const nextJson = latestPayloadJsonRef.current;
    if (nextJson === lastSavedJsonRef.current) return;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void persistSettings(
        latestPayloadRef.current,
        latestPayloadJsonRef.current
      );
    }, 320);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [currentPayload, hydrated, persistSettings]);

  // Flush pending autosave on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (savedFadeTimerRef.current !== null) {
        window.clearTimeout(savedFadeTimerRef.current);
      }
      if (
        lastSavedJsonRef.current &&
        latestPayloadJsonRef.current !== lastSavedJsonRef.current
      ) {
        void updateSettings(latestPayloadRef.current)
          .then((updated) => queryClient.setQueryData(["settings"], updated))
          .catch((err) => pushToast(err, "error"));
      }
    };
  }, [pushToast, queryClient, updateSettings]);

  const totalSysMb = platform?.totalMemoryMb ?? 16384;
  const maxRamMb = Math.max(
    4096,
    Math.floor((totalSysMb * 0.85) / 512) * 512
  );
  const recommendedMaxMb = Math.min(
    8192,
    Math.max(4096, Math.floor((totalSysMb * 0.5) / 512) * 512)
  );
  const recRamRange: [number, number] = [2048, recommendedMaxMb];
  const memoryUnit = lang === "ru" ? "ГБ" : "GB";

  const clearCacheMutation = useMutation({
    mutationFn: riftApi.clearCache,
    onSuccess: (stats) => {
      queryClient.setQueryData(["storage-stats"], stats);
      pushToast(t("cacheCleared"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleBrowseJava = async () => {
    try {
      const picked = await riftApi.pickJavaBinary();
      if (picked) setJavaPath(picked);
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleDetectJava = async () => {
    setDetectingJava(true);
    try {
      const list = await riftApi.detectJavaInstallations();
      setDetectedJava(list);
      if (list.length === 0) {
        pushToast(t("noJavaFound"));
      }
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setDetectingJava(false);
    }
  };

  const handleCheckUpdates = async () => {
    await checkForUpdate({ silent: false });
  };

  const handleInstallUpdate = async () => {
    try {
      await installUpdate();
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleInstallManagedJava = async (major: number) => {
    if (installingJavaMajor !== null) return;
    setJavaInstallProgress({
      major,
      stage: t("javaInstalling"),
      progress: 4,
      speedBytesPerSec: null,
    });
    try {
      await riftApi.installManagedJava(major, (p) => {
        setJavaInstallProgress(p);
      });
      await refetchManagedJavas();
      void refetchStorage();
      pushToast(`${t("javaInstalledToast")} ${major}`);
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setJavaInstallProgress(null);
    }
  };

  const handleRemoveManagedJava = async (major: number) => {
    if (removingJavaMajor !== null) return;
    setRemovingJavaMajor(major);
    try {
      const updated = await riftApi.removeManagedJava(major);
      queryClient.setQueryData(["managed-javas"], updated);
      void refetchStorage();
      pushToast(`${t("javaRemovedToast")} ${major}`);
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setRemovingJavaMajor(null);
    }
  };

  const handleOpenDataDirModal = () => {
    setDraftDataDir(dataDirInfo?.configuredDir ?? settings?.dataDir ?? "");
    setMigrateDataDir(true);
    setDataDirModalOpen(true);
  };

  const handlePickDataDirFolder = async () => {
    try {
      const picked = await riftApi.pickFolder(t("dataDirModalTitle"));
      if (picked) {
        setDraftDataDir(picked);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleApplyDataDir = async (resetToDefault = false) => {
    if (changingDataDir) return;
    setChangingDataDir(true);
    try {
      const target = resetToDefault ? null : draftDataDir.trim() || null;
      const res = await riftApi.setCustomDataDir(target, migrateDataDir);
      queryClient.setQueryData(["data-dir-info"], res.info);
      void refetchDataDirInfo();
      setDataDirModalOpen(false);
      pushToast(t("dataDirUpdatedToast"));
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setChangingDataDir(false);
    }
  };

  useEffect(() => {
    if (!dataDirModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !changingDataDir) {
        e.preventDefault();
        setDataDirModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dataDirModalOpen, changingDataDir]);

  const fileManagerLabel = getFileManagerLabel(platform?.os);

  const installedManagedJavaMajors = useMemo(
    () => managedJavas.filter((rt) => rt.installed).map((rt) => rt.major),
    [managedJavas]
  );

  const managedJavaSummary = useMemo(() => {
    if (installingJavaMajor !== null && javaInstallProgress) {
      return `Java ${installingJavaMajor} · ${Math.round(javaInstallProgress.progress)}%`;
    }
    if (installedManagedJavaMajors.length === 0) {
      return t("javaNotInstalledBadge");
    }
    return installedManagedJavaMajors.join(", ");
  }, [
    installingJavaMajor,
    javaInstallProgress,
    installedManagedJavaMajors,
    t,
  ]);

  const mcPresetSummary = useMemo(() => {
    if (globalMcCount === 0) return t("mcSettingsPresetRowEmpty");
    const modeLabel =
      globalMcPreset?.defaultMode === "sync"
        ? t("mcSettingsModeSync")
        : globalMcPreset?.defaultMode === "once"
          ? t("mcSettingsModeOnce")
          : t("mcSettingsModeOff");
    return `${globalMcCount} ${t("mcSettingsSidebarCount")} · ${modeLabel}`;
  }, [globalMcCount, globalMcPreset?.defaultMode, t]);

  const javaPathSummary = javaPath.trim() || t("automatic");

  // Storage bar segments
  const storageSegments = useMemo(() => {
    if (!storageStats) return [];
    const items = [
      {
        label: t("storageInstances"),
        bytes: storageStats.instancesBytes,
        color: "#4f8df7",
      },
      {
        label: t("storageAssets"),
        bytes: storageStats.assetsBytes,
        color: "#3cc678",
      },
      {
        label: t("storageLibraries"),
        bytes: storageStats.librariesBytes,
        color: "#e5924c",
      },
      {
        label: t("storageJava"),
        bytes: storageStats.javaBytes,
        color: "#a78bfa",
      },
      {
        label: t("storageCache"),
        bytes: storageStats.cacheBytes,
        color: "var(--storage-cache-color)",
      },
    ].filter((s) => s.bytes > 0);
    const total = Math.max(
      1,
      storageStats.totalBytes || items.reduce((a, b) => a + b.bytes, 0)
    );
    return items.map((item) => ({
      ...item,
      pct: Math.max(2, (item.bytes / total) * 100),
    }));
  }, [storageStats, t]);

  return (
    <div className="h-full flex flex-col">
      {/* Flat borderless scrollable settings matching InstanceSettingsView */}
      <ScrollArea
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3"
        contentClassName="@container pb-6"
        trackInsetTop={6}
        trackInsetBottom={10}
        fadeEdges
      >
        <div className="@container mx-auto w-[calc(100%-2rem)] max-w-[740px] min-w-0 pt-2 space-y-5">
          {/* Group 1: appearance */}
          <section className="space-y-1">
            <div className="flex items-center justify-between gap-2 px-4">
              <span className="text-[11.5px] font-medium text-(color:--text-muted)/75">
                {t("settingsSectionAppearance")}
              </span>
              <span
                className={`text-[11px] transition-colors ${
                  saveState === "saved"
                    ? "text-tone-success"
                    : "text-(color:--text-muted)/55"
                }`}
              >
                {saveState === "saving"
                  ? t("saving")
                  : saveState === "saved"
                    ? t("savedStatus")
                    : t("autosaveLabel")}
              </span>
            </div>

            <div className={SETTINGS_GROUP_CARD}>
              {/* language */}
              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="flex items-center gap-3 min-w-0">
                  <GlobalIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span
                    id="setting-languageLabel"
                    className="truncate text-(color:--text-primary)"
                  >
                    {t("languageLabel")}
                  </span>
                </div>
                <div className={`${BORDERLESS_SEGMENT_TRACK} shrink-0`}>
                  {(
                    [
                      { id: "en", label: "English" },
                      { id: "ru", label: "Русский" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setLanguage(opt.id);
                        setAppLanguage(opt.id);
                      }}
                      className={segmentTabClass(language === opt.id, "sm")}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* theme */}
              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="flex items-center gap-3 min-w-0">
                  <Palette2Icon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span
                    id="setting-themeLabel"
                    className="truncate text-(color:--text-primary)"
                  >
                    {t("themeLabel")}
                  </span>
                </div>
                <div className={`${BORDERLESS_SEGMENT_TRACK} shrink-0`}>
                  {(
                    [
                      { id: "dark", label: t("themeDark") },
                      { id: "light", label: t("themeLight") },
                      { id: "system", label: t("themeSystem") },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTheme(opt.id)}
                      className={segmentTabClass(theme === opt.id, "sm")}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* window transparency */}
              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="flex items-center gap-3 min-w-0">
                  <LayersMinimalisticIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <div className="min-w-0">
                    <span
                      id="setting-windowTransparencyLabel"
                      className="block truncate text-(color:--text-primary)"
                    >
                      {t("windowTransparencyLabel")}
                    </span>
                    {platform?.os === "linux" && (
                      <div className="text-[11px] text-(color:--text-muted) mt-0.5">
                        {t("windowTransparencyHintLinux")}
                      </div>
                    )}
                  </div>
                </div>
                <Switch
                  checked={windowTransparency}
                  onChange={setWindowTransparency}
                  ariaLabel={t("windowTransparencyLabel")}
                />
              </div>

              {/* interface scale */}
              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="flex items-center gap-3 min-w-0">
                  <MaximizeIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span
                    id="setting-uiScaleLabel"
                    className="truncate text-(color:--text-primary)"
                  >
                    {t("uiScaleLabel")}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {uiScale !== DEFAULT_UI_SCALE && (
                    <button
                      type="button"
                      onClick={() => resetUiScale({ showHud: false })}
                      title={t("zoomReset")}
                      className="text-[11.5px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                    >
                      {formatUiScalePercent(DEFAULT_UI_SCALE)}
                    </button>
                  )}
                  <div className={BORDERLESS_STEPPER}>
                    <button
                      type="button"
                      disabled={uiScale <= MIN_UI_SCALE}
                      onClick={() => zoomOut({ showHud: false })}
                      title={t("zoomOut")}
                      aria-label={t("zoomOut")}
                      className="w-7 h-6.5 rounded-[9px] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-11 h-6.5 flex items-center justify-center text-[12px] tabular-nums text-(color:--text-primary)">
                      {formatUiScalePercent(uiScale)}
                    </span>
                    <button
                      type="button"
                      disabled={uiScale >= MAX_UI_SCALE}
                      onClick={() => zoomIn({ showHud: false })}
                      title={t("zoomIn")}
                      aria-label={t("zoomIn")}
                      className="w-7 h-6.5 rounded-[9px] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Group 2: performance & launch */}
          <section className="space-y-1">
            <div className={SETTINGS_SECTION_LABEL}>
              {t("settingsSectionPerformance")}
            </div>

            <div className={SETTINGS_GROUP_CARD}>
              {/* default ram slider */}
              <div className="px-4 py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <CpuIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                    <span
                      id="setting-defaultMemory"
                      className="text-[13px] text-(color:--text-primary) truncate"
                    >
                      {t("defaultMemory")}
                    </span>
                  </div>
                  <span className="text-[13px] font-medium tabular-nums text-(color:--text-primary) shrink-0">
                    {(memoryMb / 1024).toFixed(1)} {memoryUnit}
                  </span>
                </div>

                <div className="space-y-1">
                  <RangeSlider
                    min={1024}
                    max={maxRamMb}
                    step={512}
                    value={Math.min(maxRamMb, memoryMb)}
                    onChange={setMemoryMb}
                    recommendedRange={recRamRange}
                    ariaLabel={t("defaultMemory")}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-x-2 text-[11.5px] text-(color:--text-muted)">
                    <span className="tabular-nums">
                      {t("recommendedZone")} 2–{recommendedMaxMb / 1024}{" "}
                      {memoryUnit}
                    </span>
                  </div>
                </div>
              </div>

              {/* concurrent downloads */}
              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="flex items-center gap-3 min-w-0">
                  <DownloadIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span
                    id="setting-concurrentDownloads"
                    className="truncate text-(color:--text-primary)"
                  >
                    {t("concurrentDownloads")}
                  </span>
                </div>
                <div className={`${BORDERLESS_STEPPER} shrink-0`}>
                  <button
                    type="button"
                    onClick={() => setDownloads((v) => Math.max(1, v - 1))}
                    aria-label="Decrease concurrent downloads"
                    className="w-7 h-6.5 rounded-[9px] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={downloads}
                    onChange={(e) =>
                      setDownloads(
                        Math.min(32, Math.max(1, Number(e.target.value) || 1))
                      )
                    }
                    className="w-9 h-6.5 bg-transparent text-[12.5px] tabular-nums text-(color:--text-primary) text-center focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setDownloads((v) => Math.min(32, v + 1))}
                    aria-label="Increase concurrent downloads"
                    className="w-7 h-6.5 rounded-[9px] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* hide window on game launch */}
              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="flex items-center gap-3 min-w-0">
                  <MonitorIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span
                    id="setting-hideOnLaunch"
                    className="truncate text-(color:--text-primary)"
                  >
                    {t("hideOnLaunch")}
                  </span>
                </div>
                <Switch
                  checked={closeOnLaunch}
                  onChange={setCloseOnLaunch}
                  ariaLabel={t("hideOnLaunch")}
                />
              </div>

              {/* global Minecraft preset */}
              <button
                type="button"
                onClick={openGameSettings}
                className={SETTINGS_ROW}
              >
                <MenuIcon.SlidersHorizontal className="size-4 shrink-0 text-(color:--text-muted)" />
                <span className="flex-1 min-w-0 truncate text-(color:--text-primary)">
                  {t("mcSettingsPresetRowLabel")}
                </span>
                <span className="min-w-0 max-w-[52%] truncate text-right text-[12.5px] text-(color:--text-muted) tabular-nums">
                  {mcPresetSummary}
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-(color:--text-muted)/75"
                />
              </button>
            </div>
          </section>

          {/* Group 3: Java */}
          <section className="space-y-1">
            <div className={SETTINGS_SECTION_LABEL}>
              {t("settingsSectionJava")}
            </div>

            <div className={SETTINGS_GROUP_CARD}>
              {/* managed Eclipse Temurin Java runtimes — inline expandable drawer */}
              <div>
                <button
                  type="button"
                  aria-expanded={openSection === "managedJava"}
                  onClick={() => toggleSection("managedJava")}
                  className={`${SETTINGS_ROW} ${
                    openSection === "managedJava" ? "bg-ink/[0.045]" : ""
                  }`}
                >
                  <CupHotIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span
                    id="setting-javaManagerTitle"
                    className="flex-1 min-w-0 truncate text-(color:--text-primary)"
                  >
                    {t("javaManagerTitle")}
                  </span>
                  <span
                    className={`min-w-0 max-w-[52%] truncate text-right text-[12.5px] tabular-nums ${
                      installingJavaMajor !== null
                        ? "text-tone-info font-medium"
                        : installedManagedJavaMajors.length > 0
                          ? "text-(color:--text-secondary) font-mono"
                          : "text-(color:--text-muted)"
                    }`}
                  >
                    {managedJavaSummary}
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                      openSection === "managedJava" ? "rotate-90" : ""
                    }`}
                  />
                </button>

                <div
                  className="settings-collapse"
                  data-open={openSection === "managedJava"}
                >
                  <div className="settings-collapse-inner">
                    <div className={`${SETTINGS_DRAWER_BODY} space-y-2.5`}>
                      <p className="text-[11.5px] text-(color:--text-muted)">
                        {t("javaManagerDesc")}
                      </p>

                      <div
                        data-smooth-reflow="grid"
                        className="grid grid-cols-1 @[520px]:grid-cols-2 gap-2"
                      >
                        {managedJavas.map((rt) => {
                          const isInstallingThis =
                            installingJavaMajor === rt.major;
                          const isRemovingThis = removingJavaMajor === rt.major;
                          const busy =
                            installingJavaMajor !== null ||
                            removingJavaMajor !== null;
                          return (
                            <div
                              key={rt.major}
                              className={`rounded-xl px-3 py-2.5 space-y-2 transition-colors ${
                                rt.installed
                                  ? "bg-ink/[0.05]"
                                  : "bg-(--bg-recessed)/65"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                        rt.installed
                                          ? "bg-tone-success"
                                          : "bg-ink/22"
                                      }`}
                                    />
                                    <span className="text-[12.5px] font-medium text-(color:--text-primary)">
                                      Java {rt.major}
                                    </span>
                                    <span className="text-[10.5px] text-(color:--text-muted)/80 font-mono">
                                      {rt.recommendedFor}
                                    </span>
                                  </div>
                                  <div className="text-[10.5px] text-(color:--text-muted) font-mono tabular-nums mt-0.5 truncate">
                                    {rt.installed
                                      ? `${rt.version ?? `Temurin ${rt.major}`} · ${formatFileSize(rt.sizeBytes)}`
                                      : t("javaNotInstalledBadge")}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {rt.installed ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() =>
                                          void handleInstallManagedJava(
                                            rt.major
                                          )
                                        }
                                        title={t("javaReinstallBtn")}
                                        aria-label={t("javaReinstallBtn")}
                                        className="h-6.5 px-2 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.11] text-[10.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
                                      >
                                        {isInstallingThis ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <RotateCcw className="w-3 h-3" />
                                        )}
                                      </button>
                                      <ConfirmMorphIconButton
                                        onConfirm={() =>
                                          void handleRemoveManagedJava(rt.major)
                                        }
                                        disabled={busy}
                                        title={t("javaRemoveBtn")}
                                        confirmTitle={t("delete")}
                                        icon={
                                          isRemovingThis ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <Trash2 className="w-3 h-3" />
                                          )
                                        }
                                        sizeClass="w-6.5 h-6.5 rounded-lg"
                                        className="bg-ink/[0.04] hover:bg-red-500/18 text-(color:--text-muted) hover:text-tone-danger"
                                        confirmClassName="bg-red-500/20 border border-red-500/45 text-tone-danger-strong hover:bg-red-500/30 scale-[1.04]"
                                      />
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void handleInstallManagedJava(rt.major)
                                      }
                                      className="h-6.5 px-2.5 rounded-lg bg-ink/[0.07] hover:bg-ink/[0.14] text-[11px] text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
                                    >
                                      {isInstallingThis ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Download className="w-3 h-3" />
                                      )}
                                      <span>
                                        {isInstallingThis
                                          ? t("javaInstalling")
                                          : t("javaInstallBtn")}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              </div>

                              {isInstallingThis && javaInstallProgress && (
                                <div className="space-y-1">
                                  <div className="h-1 rounded-full bg-ink/[0.08] overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-tone-info transition-[width] duration-200"
                                      style={{
                                        width: `${Math.max(4, Math.min(100, javaInstallProgress.progress))}%`,
                                      }}
                                    />
                                  </div>
                                  <div className="flex items-center justify-between text-[10px] font-mono text-(color:--text-muted) tabular-nums">
                                    <span className="truncate">
                                      {javaInstallProgress.stage}
                                    </span>
                                    <span>
                                      {Math.round(javaInstallProgress.progress)}%
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* default Java path — inline expandable drawer */}
              <div>
                <button
                  type="button"
                  aria-expanded={openSection === "javaPath"}
                  title={javaPath.trim() || javaPathSummary}
                  onClick={() => toggleSection("javaPath")}
                  className={`${SETTINGS_ROW} ${
                    openSection === "javaPath" ? "bg-ink/[0.045]" : ""
                  }`}
                >
                  <MenuIcon.Wrench className="size-4 shrink-0 text-(color:--text-muted)" />
                  <span
                    id="setting-javaPathGlobal"
                    className="flex-1 min-w-0 truncate text-(color:--text-primary)"
                  >
                    {t("javaPathGlobal")}
                  </span>
                  <span
                    className={`min-w-0 max-w-[52%] truncate text-right text-[12.5px] ${
                      javaPath.trim()
                        ? "font-mono text-accent-text font-medium"
                        : "text-(color:--text-muted)"
                    }`}
                  >
                    {javaPathSummary}
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className={`size-3.5 shrink-0 text-(color:--text-muted)/75 transition-transform duration-200 ${
                      openSection === "javaPath" ? "rotate-90" : ""
                    }`}
                  />
                </button>

                <div
                  className="settings-collapse"
                  data-open={openSection === "javaPath"}
                >
                  <div className="settings-collapse-inner">
                    <div className={`${SETTINGS_DRAWER_BODY} space-y-2.5`}>
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0">
                          <input
                            type="text"
                            value={javaPath}
                            onChange={(e) => setJavaPath(e.target.value)}
                            placeholder={t("automatic")}
                            spellCheck={false}
                            className={`w-full ${BORDERLESS_INPUT_SM} pr-7 font-mono text-[12px]`}
                          />
                          {javaPath && (
                            <button
                              type="button"
                              onClick={() => setJavaPath("")}
                              aria-label={t("clear")}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
                            >
                              <X className="size-3.5" />
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={detectingJava}
                          onClick={() => void handleDetectJava()}
                          className={`${ACTION_ROW_BTN} shrink-0`}
                        >
                          {detectingJava ? t("detecting") : t("detect")}
                        </button>
                        {isTauriRuntime() && (
                          <button
                            type="button"
                            onClick={() => void handleBrowseJava()}
                            className={`${ACTION_ROW_BTN} shrink-0`}
                          >
                            {t("browse")}
                          </button>
                        )}
                      </div>

                      {detectedJava && detectedJava.length > 0 && (
                        <div className="rounded-xl bg-(--bg-recessed)/60 p-1.5 space-y-0.5">
                          {detectedJava.map((j) => (
                            <button
                              key={j.path}
                              type="button"
                              onClick={() => {
                                setJavaPath(j.path);
                                setDetectedJava(null);
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-[11.5px] text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary) transition-colors cursor-pointer"
                            >
                              <span className="truncate font-mono">{j.path}</span>
                              <span className="shrink-0 text-[10.5px] text-(color:--text-muted) tabular-nums">
                                {j.vendor} {j.version}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Group 4: storage & updates */}
          <section className="space-y-1">
            <div className={SETTINGS_SECTION_LABEL}>
              {t("settingsSectionStorage")}
            </div>

            <div className={SETTINGS_GROUP_CARD}>
              {/* storage & disk usage */}
              <div className="px-4 py-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <ServerSquareIcon className="size-4 shrink-0 mt-0.5 text-(color:--text-muted)" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] text-(color:--text-primary) flex items-center gap-2 flex-wrap">
                        <span id="setting-storageTitle">
                          {t("storageTitle")}
                        </span>
                        {storageStats && (
                          <span className="text-[12px] text-(color:--text-muted) tabular-nums">
                            {formatFileSize(storageStats.totalBytes)}
                          </span>
                        )}
                        {dataDirInfo?.isCustom && (
                          <span className="px-1.5 py-0.5 rounded-md bg-accent/15 text-accent-text text-[10px] font-medium">
                            custom
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-(color:--text-muted)/80 truncate mt-0.5 select-text">
                        {settings?.dataDir ?? "..."}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                    <button
                      type="button"
                      onClick={() => void refetchStorage()}
                      title={t("refresh")}
                      aria-label={t("refresh")}
                      className="size-8 rounded-xl flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={clearCacheMutation.isPending}
                      onClick={() => clearCacheMutation.mutate()}
                      className={ACTION_ROW_BTN}
                    >
                      {t("clearCache")}
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenDataDirModal}
                      className={ACTION_ROW_BTN}
                    >
                      <FolderCog className="w-3.5 h-3.5 opacity-75" />
                      <span>{t("dataDirChangeBtn")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        settings && riftApi.openFolder(settings.dataDir)
                      }
                      className={ACTION_ROW_BTN}
                    >
                      {fileManagerLabel}
                    </button>
                  </div>
                </div>

                {dataDirInfo?.restartRequired && (
                  <div className="rounded-xl bg-amber-500/[0.08] border border-amber-400/20 px-3 py-2 flex items-center justify-between gap-2 text-[11.5px]">
                    <div className="min-w-0">
                      <div className="text-tone-warn font-medium">
                        {t("dataDirRestartBanner")}
                      </div>
                      <div className="text-[10.5px] font-mono text-(color:--text-muted) truncate">
                        {dataDirInfo.configuredDir}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void riftApi.restartApp()}
                      className="h-7 px-3 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-[11.5px] font-medium btn-bevel shrink-0 transition-colors cursor-pointer"
                    >
                      {t("dataDirRestartBtn")}
                    </button>
                  </div>
                )}

                {storageStats && storageSegments.length > 0 && (
                  <div className="space-y-2 pl-7">
                    <div className="h-1.5 rounded-full bg-ink/[0.08] overflow-hidden flex gap-0.5">
                      {storageSegments.map((seg) => (
                        <div
                          key={seg.label}
                          style={{
                            width: `${seg.pct}%`,
                            backgroundColor: seg.color,
                          }}
                          title={`${seg.label}: ${formatFileSize(seg.bytes)}`}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-(color:--text-muted) tabular-nums">
                      {storageSegments.map((seg) => (
                        <span
                          key={seg.label}
                          className="inline-flex items-center gap-1.5"
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: seg.color }}
                          />
                          <span>
                            {seg.label} {formatFileSize(seg.bytes)}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* updates & version */}
              <div className="px-4 py-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <InfoCircleIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                    <div className="text-[12.5px] text-(color:--text-muted) min-w-0">
                      <span className="text-(color:--text-primary) font-medium">
                        Rift v{platform?.appVersion ?? "0.1.0"}
                      </span>
                      <span className="mx-1.5 text-(color:--text-subtle)">
                        ·
                      </span>
                      <span>
                        {updateStatus === "available" && updateVersion
                          ? `${t("updateAvailable")} v${updateVersion}`
                          : updateStatus === "downloading"
                            ? updateTotalBytes
                              ? `${t("updateDownloading")} ${Math.min(
                                  100,
                                  Math.round(
                                    (updateDownloadedBytes / updateTotalBytes) *
                                      100
                                  )
                                )}%`
                              : t("updateDownloading")
                            : updateStatus === "ready"
                              ? t("updateReadyWaitingGame")
                              : updateStatus === "installing"
                                ? t("updateInstalling")
                                : updateStatus === "error"
                                  ? updateErrorMessage || t("updateCheckError")
                                  : updateStatus === "up_to_date"
                                    ? t("upToDate")
                                    : platform?.target ?? "macos-arm64"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-auto">
                    {(updateStatus === "available" ||
                      updateStatus === "ready") &&
                      updateVersion && (
                        <button
                          type="button"
                          onClick={() => void handleInstallUpdate()}
                          className="h-7.5 px-3 rounded-xl bg-accent hover:bg-accent-hover text-on-accent text-[11.5px] font-semibold btn-bevel inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          {updateStatus === "ready" ? (
                            <span>{t("updateRestartNowBtn")}</span>
                          ) : updateCanAutoInstall ? (
                            <>
                              <Download className="w-3 h-3" />
                              <span>{t("updateInstallRestartBtn")}</span>
                            </>
                          ) : (
                            <>
                              <ExternalLink className="w-3 h-3" />
                              <span>{t("updateDownloadBtn")}</span>
                            </>
                          )}
                        </button>
                      )}
                    {updateStatus === "error" && updateFallbackUrl && (
                      <button
                        type="button"
                        onClick={() => void riftApi.openUrl(updateFallbackUrl)}
                        className={ACTION_ROW_BTN}
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>{t("updateDownloadBtn")}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={
                        updateStatus === "checking" ||
                        updateStatus === "downloading" ||
                        updateStatus === "installing"
                      }
                      onClick={() => void handleCheckUpdates()}
                      className={ACTION_ROW_BTN}
                    >
                      {updateStatus === "checking"
                        ? t("checkingUpdates")
                        : t("checkUpdates")}
                    </button>
                  </div>
                </div>

                {(updateStatus === "downloading" ||
                  updateStatus === "installing") && (
                  <div className="space-y-1 pl-7">
                    <div className="h-1 rounded-full bg-(--bg-recessed) overflow-hidden">
                      <div
                        className="h-full rounded-full bg-tone-info transition-[width] duration-150"
                        style={{
                          width:
                            updateStatus === "installing"
                              ? "100%"
                              : updateTotalBytes && updateTotalBytes > 0
                                ? `${Math.min(
                                    100,
                                    Math.round(
                                      (updateDownloadedBytes /
                                        updateTotalBytes) *
                                        100
                                    )
                                  )}%`
                                : "35%",
                        }}
                      />
                    </div>
                    {updateTotalBytes && updateTotalBytes > 0 && (
                      <div className="text-[10.5px] text-(color:--text-muted) tabular-nums text-right">
                        {formatFileSize(updateDownloadedBytes)} /{" "}
                        {formatFileSize(updateTotalBytes)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Group 5: social auto-posts */}
          <section className="space-y-1">
            <div className={SETTINGS_SECTION_LABEL}>
              {t("autoPostSectionTitle")}
            </div>

            <div className={SETTINGS_GROUP_CARD}>
              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="min-w-0 flex-1 pr-3">
                  <div className="text-[13px] text-(color:--text-primary) truncate">
                    {t("autoPostPackUpdateLabel")}
                  </div>
                  <div className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                    {t("autoPostPackUpdateHint")}
                  </div>
                </div>
                <Switch
                  checked={autoPostPrefs.packUpdate}
                  onChange={(checked) =>
                    setAutoPostPrefs({ packUpdate: checked })
                  }
                  ariaLabel={t("autoPostPackUpdateLabel")}
                />
              </div>

              <div className={`${SETTINGS_ROW_STATIC} justify-between`}>
                <div className="min-w-0 flex-1 pr-3">
                  <div className="text-[13px] text-(color:--text-primary) truncate">
                    {t("autoPostScreenshotLabel")}
                  </div>
                  <div className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                    {t("autoPostScreenshotHint")}
                  </div>
                </div>
                <Switch
                  checked={autoPostPrefs.screenshot}
                  onChange={(checked) =>
                    setAutoPostPrefs({ screenshot: checked })
                  }
                  ariaLabel={t("autoPostScreenshotLabel")}
                />
              </div>
            </div>
          </section>
        </div>
      </ScrollArea>

      {/* Custom Data Directory Modal */}
      {dataDirModalOpen &&
        createPortal(
          <div
            onClick={() => {
              if (!changingDataDir) setDataDirModalOpen(false);
            }}
            className={MODAL_BACKDROP}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`${MODAL_CARD} w-full max-w-[440px] max-h-full overflow-y-auto rift-scroll-viewport p-4 space-y-3.5 popover-enter`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-(color:--text-primary) flex items-center gap-2">
                    <FolderCog className="w-4 h-4 text-accent-text" />
                    <span>{t("dataDirModalTitle")}</span>
                  </h3>
                  <p className="text-[11.5px] text-(color:--text-muted) mt-1 leading-relaxed">
                    {t("dataDirModalDesc")}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={changingDataDir}
                  onClick={() => setDataDirModalOpen(false)}
                  className="w-7 h-7 rounded-lg hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] text-(color:--text-muted)">
                  {t("dataDirCurrentLabel")}
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[11px] font-mono text-(color:--text-secondary) truncate select-text">
                  {dataDirInfo?.activeDir ?? settings?.dataDir ?? "..."}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] text-(color:--text-muted)">
                    {t("dataDirTargetLabel")}
                  </label>
                  {isTauriRuntime() && (
                    <button
                      type="button"
                      disabled={changingDataDir}
                      onClick={() => void handlePickDataDirFolder()}
                      className="text-[11px] text-accent-text hover:underline cursor-pointer disabled:opacity-40"
                    >
                      {t("dataDirChooseFolder")}
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={draftDataDir}
                  onChange={(e) => setDraftDataDir(e.target.value)}
                  spellCheck={false}
                  className={`w-full ${INPUT_SM} font-mono text-[11.5px]`}
                />
              </div>

              <div className="rounded-xl bg-ink/[0.03] border border-(--border-subtle) p-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12px] text-(color:--text-primary)">
                    {t("dataDirMigrateLabel")}
                  </div>
                  <div className="text-[11px] text-(color:--text-muted) mt-0.5 leading-relaxed">
                    {t("dataDirMigrateHint")}
                  </div>
                </div>
                <Switch
                  checked={migrateDataDir}
                  onChange={setMigrateDataDir}
                  ariaLabel={t("dataDirMigrateLabel")}
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                {dataDirInfo?.isCustom ? (
                  <button
                    type="button"
                    disabled={changingDataDir}
                    onClick={() => void handleApplyDataDir(true)}
                    className={BTN_SECONDARY_SM}
                  >
                    {t("dataDirResetBtn")}
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={changingDataDir}
                    onClick={() => setDataDirModalOpen(false)}
                    className={BTN_SECONDARY_SM}
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={changingDataDir || !draftDataDir.trim()}
                    onClick={() => void handleApplyDataDir(false)}
                    className={BTN_PRIMARY_SM}
                  >
                    {changingDataDir && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>
                      {changingDataDir
                        ? t("dataDirApplying")
                        : t("dataDirApplyBtn")}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
