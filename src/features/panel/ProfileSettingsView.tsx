import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Coffee,
  Download,
  ExternalLink,
  FolderCog,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from "@/shared/ui/icons";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  INPUT_SM,
  MODAL_BACKDROP,
  MODAL_CARD,
  SEGMENT_TRACK,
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
import { useUpdaterStore } from "@/shared/updater/updaterStore";
import {
  DEFAULT_UI_SCALE,
  formatUiScalePercent,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
} from "@/shared/zoom";
import { CurseForgeMark } from "@/shared/ui/CurseForgeMark";
import { RangeSlider } from "@/shared/ui/RangeSlider";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import {
  CURSEFORGE_API_KEY_QUERY_KEY,
  CURSEFORGE_CONSOLE_URL,
} from "@/features/panel/CurseForgeApiKeySetup";

export function ProfileSettingsView() {
  const { t } = useT();
  const toggleProfileSettings = useLauncherStore(
    (s) => s.toggleProfileSettings
  );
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

  const { data: cfKeyStatus } = useQuery({
    queryKey: CURSEFORGE_API_KEY_QUERY_KEY,
    queryFn: riftApi.getCurseForgeApiKeyStatus,
    staleTime: 60_000,
  });
  const [cfKeyEditing, setCfKeyEditing] = useState(false);
  const [cfKeyDraft, setCfKeyDraft] = useState("");
  const [cfKeySaving, setCfKeySaving] = useState(false);

  const handleSaveCfApiKey = async () => {
    const trimmed = cfKeyDraft.trim();
    if (!trimmed || cfKeySaving) return;
    setCfKeySaving(true);
    try {
      const updated = await riftApi.saveCurseForgeApiKey(trimmed);
      queryClient.setQueryData(CURSEFORGE_API_KEY_QUERY_KEY, updated);
      setCfKeyDraft("");
      setCfKeyEditing(false);
      pushToast(t("cfApiKeySavedToast"));
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setCfKeySaving(false);
    }
  };

  const handleRemoveCfApiKey = async () => {
    if (cfKeySaving) return;
    setCfKeySaving(true);
    try {
      const updated = await riftApi.saveCurseForgeApiKey(null);
      queryClient.setQueryData(CURSEFORGE_API_KEY_QUERY_KEY, updated);
      setCfKeyDraft("");
      setCfKeyEditing(false);
      pushToast(t("cfApiKeyClearedToast"));
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setCfKeySaving(false);
    }
  };

  const javaInstallProgress = useLauncherStore((s) => s.javaInstallProgress);
  const installingJavaMajor = javaInstallProgress?.major ?? null;
  const setJavaInstallProgress = (progress: JavaInstallProgress | null) =>
    useLauncherStore.setState({ javaInstallProgress: progress });
  const searchTarget = useLauncherStore((s) => s.searchTarget);
  useEffect(() => {
    if (searchTarget?.view !== "settings") return;
    const label = document.getElementById("setting-" + searchTarget.value);
    label?.scrollIntoView({ block: "center" });
    label?.animate([{ color: "var(--tone-info)" }, { color: "inherit" }], 1500);
    useLauncherStore.setState({ searchTarget: null });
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
    const initTheme: AppTheme = normalizeAppTheme(settings.theme) ?? DEFAULT_THEME;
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
  const recRamRange: [number, number] = [
    2048,
    Math.min(
      8192,
      Math.max(4096, Math.floor((totalSysMb * 0.5) / 512) * 512)
    ),
  ];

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
      {/* Minimal top header */}
      <PanelHeader
        onBack={toggleProfileSettings}
        backTitle={`${t("back")} (Esc)`}
        title={t("settingsTitle")}
        actions={
          <span
            className={`text-[11.5px] transition-colors ${
              saveState === "saved" ? "text-tone-success" : "text-(color:--text-muted)/60"
            }`}
          >
            {saveState === "saving"
              ? t("saving")
              : saveState === "saved"
                ? t("savedStatus")
                : t("autosaveLabel")}
          </span>
        }
      />

      {/* Flat single-surface scrollable settings */}
      <ScrollArea
        className="flex-1 min-h-0"
        viewportClassName="pr-3.5"
        trackInset={4}
        fadeEdges
      >
        <div className="divide-y divide-(--border-subtle) mx-auto w-full max-w-[820px]">
          {/* Default RAM */}
          <div className="py-4 space-y-2.5">
            <div className="flex items-center justify-between text-[13px]">
              <span id="setting-defaultMemory" className="text-(color:--text-secondary)">{t("defaultMemory")}</span>
              <span className="font-medium tabular-nums text-(color:--text-primary)">
                {(memoryMb / 1024).toFixed(1)} GB
              </span>
            </div>
            <RangeSlider
              min={1024}
              max={maxRamMb}
              step={512}
              value={Math.min(maxRamMb, memoryMb)}
              onChange={setMemoryMb}
              recommendedRange={recRamRange}
              ariaLabel="Default memory in megabytes"
            />
          </div>

          {/* Concurrent downloads */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <span id="setting-concurrentDownloads" className="text-[13px] text-(color:--text-secondary)">{t("concurrentDownloads")}</span>
            <div className="inline-flex items-center rounded-lg bg-(--bg-control) border border-(--border-subtle) overflow-hidden">
              <button
                type="button"
                onClick={() => setDownloads((v) => Math.max(1, v - 1))}
                aria-label="Decrease concurrent downloads"
                className="w-7 h-7 flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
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
                className="w-9 h-7 bg-transparent text-[12.5px] tabular-nums text-(color:--text-primary) text-center focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setDownloads((v) => Math.min(32, v + 1))}
                aria-label="Increase concurrent downloads"
                className="w-7 h-7 flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Global Minecraft settings preset shortcut */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-accent/15 text-accent-text flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] text-(color:--text-primary) truncate">
                  {t("mcSettingsPresetRowLabel")}
                </div>
                <div className="text-[11px] text-(color:--text-muted) truncate">
                  {globalMcCount > 0
                    ? `${globalMcCount} ${t("mcSettingsSidebarCount")} · ${
                        globalMcPreset?.defaultMode === "sync"
                          ? t("mcSettingsModeSync")
                          : globalMcPreset?.defaultMode === "once"
                            ? t("mcSettingsModeOnce")
                            : t("mcSettingsModeOff")
                      }`
                    : t("mcSettingsPresetRowEmpty")}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={openGameSettings}
              className="h-7.5 pl-3 pr-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.11] text-[12px] leading-none text-(color:--text-primary) inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <span>{t("mcSettingsConfigure")}</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-70 shrink-0" />
            </button>
          </div>

          {/* Hide on launch */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <span id="setting-hideOnLaunch" className="text-[13px] text-(color:--text-secondary)">{t("hideOnLaunch")}</span>
            <Switch
              checked={closeOnLaunch}
              onChange={setCloseOnLaunch}
              ariaLabel={t("hideOnLaunch")}
            />
          </div>

          {/* Language */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <span id="setting-languageLabel" className="text-[13px] text-(color:--text-secondary)">{t("languageLabel")}</span>
            <div className={SEGMENT_TRACK}>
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

          {/* Appearance theme */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <span id="setting-themeLabel" className="text-[13px] text-(color:--text-secondary)">{t("themeLabel")}</span>
            <div className={SEGMENT_TRACK}>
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

          {/* Window transparency */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <span
                id="setting-windowTransparencyLabel"
                className="text-[13px] text-(color:--text-secondary)"
              >
                {t("windowTransparencyLabel")}
              </span>
              {platform?.os === "linux" && (
                <div className="text-[11px] text-(color:--text-muted) mt-0.5">
                  {t("windowTransparencyHintLinux")}
                </div>
              )}
            </div>
            <Switch
              checked={windowTransparency}
              onChange={setWindowTransparency}
              ariaLabel={t("windowTransparencyLabel")}
            />
          </div>

          {/* Interface scale */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <span id="setting-uiScaleLabel" className="text-[13px] text-(color:--text-secondary)">{t("uiScaleLabel")}</span>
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
              <div className="inline-flex items-center rounded-lg bg-(--bg-control) border border-(--border-subtle) overflow-hidden">
                <button
                  type="button"
                  disabled={uiScale <= MIN_UI_SCALE}
                  onClick={() => zoomOut({ showHud: false })}
                  title={t("zoomOut")}
                  aria-label={t("zoomOut")}
                  className="w-7 h-7 flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="w-11 h-7 flex items-center justify-center text-[12px] tabular-nums text-(color:--text-primary)">
                  {formatUiScalePercent(uiScale)}
                </span>
                <button
                  type="button"
                  disabled={uiScale >= MAX_UI_SCALE}
                  onClick={() => zoomIn({ showHud: false })}
                  title={t("zoomIn")}
                  aria-label={t("zoomIn")}
                  className="w-7 h-7 flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>

          {/* Managed Eclipse Temurin Java runtimes */}
          <div className="py-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[13px] text-(color:--text-secondary) flex items-center gap-2">
                  <Coffee className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                  <span id="setting-javaManagerTitle">{t("javaManagerTitle")}</span>
                </div>
                <div className="text-[11px] text-(color:--text-muted) mt-0.5">
                  {t("javaManagerDesc")}
                </div>
              </div>
            </div>

            <div data-smooth-reflow="grid" className="grid grid-cols-1 @[520px]:grid-cols-2 gap-2">
              {managedJavas.map((rt) => {
                const isInstallingThis = installingJavaMajor === rt.major;
                const isRemovingThis = removingJavaMajor === rt.major;
                const busy =
                  installingJavaMajor !== null || removingJavaMajor !== null;
                return (
                  <div
                    key={rt.major}
                    className={`rounded-xl border px-3 py-2.5 space-y-2 transition-colors ${
                      rt.installed
                        ? "bg-ink/[0.03] border-(--border-default)"
                        : "bg-ink/[0.015] border-(--border-subtle)"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              rt.installed ? "bg-tone-success" : "bg-ink/22"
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
                                void handleInstallManagedJava(rt.major)
                              }
                              title={t("javaReinstallBtn")}
                              aria-label={t("javaReinstallBtn")}
                              className="h-6 px-2 rounded-md bg-ink/[0.05] hover:bg-ink/[0.11] text-[10.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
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
                              sizeClass="w-6 h-6 rounded-md"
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
                            className="h-6 px-2.5 rounded-md bg-ink/[0.07] hover:bg-ink/[0.14] text-[11px] text-(color:--text-primary) inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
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
                          <span>{Math.round(javaInstallProgress.progress)}%</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Default Java path */}
          <div className="py-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[12.5px] text-(color:--text-secondary)">
                <span id="setting-javaPathGlobal">{t("javaPathGlobal")}</span>
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={detectingJava}
                  onClick={() => void handleDetectJava()}
                  className="h-6 px-2 rounded-md bg-ink/[0.05] hover:bg-ink/[0.1] text-[11px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer disabled:opacity-45"
                >
                  {detectingJava ? t("detecting") : t("detect")}
                </button>
                {isTauriRuntime() && (
                  <button
                    type="button"
                    onClick={() => void handleBrowseJava()}
                    className="h-6 px-2 rounded-md bg-ink/[0.05] hover:bg-ink/[0.1] text-[11px] text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                  >
                    {t("browse")}
                  </button>
                )}
              </div>
            </div>
            <input
              type="text"
              value={javaPath}
              onChange={(e) => setJavaPath(e.target.value)}
              placeholder={t("automatic")}
              spellCheck={false}
              className={`w-full ${INPUT_SM} font-mono`}
            />
            {detectedJava && detectedJava.length > 0 && (
              <div className="rounded-xl bg-ink/[0.03] border border-(--border-subtle) p-1 space-y-0.5">
                {detectedJava.map((j) => (
                  <button
                    key={j.path}
                    type="button"
                    onClick={() => {
                      setJavaPath(j.path);
                      setDetectedJava(null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-[7px] text-left flex items-center justify-between gap-2 text-[11.5px] text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary) transition-colors cursor-pointer"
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

          {/* Data folder & Disk usage bar (replaces 6 nested cards) */}
          <div className="py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-(color:--text-secondary) flex items-center gap-2">
                  <span id="setting-storageTitle">{t("storageTitle")}</span>
                  {storageStats && (
                    <span className="text-[12px] text-(color:--text-muted) tabular-nums">
                      {formatFileSize(storageStats.totalBytes)}
                    </span>
                  )}
                  {dataDirInfo?.isCustom && (
                    <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent-text text-[10px] font-medium">
                      custom
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-(color:--text-muted)/80 truncate mt-0.5 select-text">
                  {settings?.dataDir ?? "..."}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 text-[12px] ml-auto">
                <button
                  type="button"
                  onClick={() => void refetchStorage()}
                  title={t("refresh")}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={clearCacheMutation.isPending}
                  onClick={() => clearCacheMutation.mutate()}
                  className="text-(color:--text-secondary) hover:text-(color:--text-primary) transition-colors cursor-pointer disabled:opacity-45"
                >
                  {t("clearCache")}
                </button>
                <button
                  type="button"
                  onClick={handleOpenDataDirModal}
                  className="h-7 px-2.5 rounded-lg bg-ink/[0.05] hover:bg-ink/[0.11] text-(color:--text-secondary) hover:text-(color:--text-primary) leading-none inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <FolderCog className="w-3.5 h-3.5 opacity-75" />
                  <span>{t("dataDirChangeBtn")}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    settings && riftApi.openFolder(settings.dataDir)
                  }
                  className="h-7 px-2.5 rounded-lg bg-ink/[0.06] hover:bg-ink/[0.11] text-(color:--text-primary) transition-colors cursor-pointer"
                >
                  {fileManagerLabel}
                </button>
              </div>
            </div>

            {dataDirInfo?.restartRequired && (
              <div className="rounded-xl bg-tone-warn/[0.09] border border-tone-warn/25 px-3 py-2 flex items-center justify-between gap-2 text-[11.5px]">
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
              <div className="space-y-2">
                <div className="h-1.5 rounded-full bg-ink/[0.08] overflow-hidden flex gap-0.5">
                  {storageSegments.map((seg) => (
                    <div
                      key={seg.label}
                      style={{ width: `${seg.pct}%`, backgroundColor: seg.color }}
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

          {/* Updates & version */}
          {/* CurseForge API key */}
          <div className="py-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <CurseForgeMark className="w-3.5 h-3.5 text-[#f16436] shrink-0" />
                  <span id="setting-cfApiKeySettingsTitle" className="text-[13px] font-medium text-(color:--text-primary)">{t("cfApiKeySettingsTitle")}</span>
                  <span
                    className={`text-[10.5px] px-1.5 py-0.5 rounded-md border leading-none ${
                      cfKeyStatus?.configured
                        ? "bg-[#f16436]/12 border-[#f16436]/25 text-[#f16436]"
                        : "bg-ink/[0.04] border-(--border-subtle) text-(color:--text-muted)"
                    }`}
                  >
                    {cfKeyStatus?.source === "saved"
                      ? t("cfApiKeyConfiguredSaved")
                      : cfKeyStatus?.source === "env"
                        ? t("cfApiKeyConfiguredEnv")
                        : cfKeyStatus?.source === "builtin"
                          ? t("cfApiKeyConfiguredBuiltin")
                          : t("cfApiKeyNotConfigured")}
                  </span>
                </div>
                <p className="text-[11.5px] text-(color:--text-muted) mt-1 leading-relaxed">
                  {t("cfApiKeySettingsDesc")}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void riftApi.openUrl(CURSEFORGE_CONSOLE_URL)}
                  className={BTN_SECONDARY_SM}
                >
                  <span>{t("cfApiKeyGetKey")}</span>
                  <ExternalLink className="w-3 h-3 opacity-65" />
                </button>
                {cfKeyStatus?.hasSavedKey && !cfKeyEditing && (
                  <button
                    type="button"
                    disabled={cfKeySaving}
                    onClick={() => void handleRemoveCfApiKey()}
                    className="h-8 px-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/18 border border-red-500/25 text-[11.5px] text-tone-danger transition-colors cursor-pointer disabled:opacity-45"
                  >
                    {t("cfApiKeyRemove")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCfKeyEditing((v) => !v)}
                  className={BTN_SECONDARY_SM}
                >
                  {cfKeyEditing ? t("cancel") : t("cfApiKeyChange")}
                </button>
              </div>
            </div>

            {cfKeyEditing && (
              <div className="flex items-center gap-2 pt-0.5">
                <input
                  type="password"
                  value={cfKeyDraft}
                  onChange={(e) => setCfKeyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSaveCfApiKey();
                    }
                  }}
                  placeholder={t("cfApiKeyPlaceholder")}
                  autoFocus
                  className={`${INPUT_SM} flex-1 min-w-0 font-mono`}
                />
                <button
                  type="button"
                  disabled={!cfKeyDraft.trim() || cfKeySaving}
                  onClick={() => void handleSaveCfApiKey()}
                  className={`${BTN_PRIMARY_SM} shrink-0 disabled:opacity-45`}
                >
                  {cfKeySaving && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>{t("save")}</span>
                </button>
              </div>
            )}
          </div>

          <div className="py-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[12px] text-(color:--text-muted) min-w-0">
                <span className="text-(color:--text-primary) font-medium">
                  rift v{platform?.appVersion ?? "0.1.0"}
                </span>
                <span className="mx-1.5 text-(color:--text-subtle)">·</span>
                <span>
                  {updateStatus === "available" && updateVersion
                    ? `${t("updateAvailable")} v${updateVersion}`
                    : updateStatus === "downloading"
                      ? updateTotalBytes
                        ? `${t("updateDownloading")} ${Math.min(
                            100,
                            Math.round(
                              (updateDownloadedBytes / updateTotalBytes) * 100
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

              <div className="flex items-center gap-2.5 shrink-0">
                {(updateStatus === "available" || updateStatus === "ready") &&
                  updateVersion && (
                    <button
                      type="button"
                      onClick={() => void handleInstallUpdate()}
                      className="h-7 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-[11.5px] font-semibold btn-bevel inline-flex items-center gap-1.5 transition-colors cursor-pointer"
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
                    className="h-7 px-2.5 rounded-lg bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) text-(color:--text-secondary) hover:text-(color:--text-primary) text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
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
                  className="text-[12px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer disabled:opacity-45 shrink-0"
                >
                  {updateStatus === "checking"
                    ? t("checkingUpdates")
                    : t("checkUpdates")}
                </button>
              </div>
            </div>

            {(updateStatus === "downloading" ||
              updateStatus === "installing") && (
              <div className="space-y-1">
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
                                  (updateDownloadedBytes / updateTotalBytes) *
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
