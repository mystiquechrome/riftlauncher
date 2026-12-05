import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowUpCircle,
  Check,
  ChevronDown,
  Copy,
  FolderOpen,
  Loader2,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from "@/shared/ui/icons";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_DANGER_XS,
  BTN_PRIMARY_SM,
  BTN_SECONDARY_SM,
  INPUT_SM,
  MODAL_BACKDROP,
  MODAL_CARD,
  POPOVER_SURFACE,
  SEGMENT_TRACK,
  SURFACE_CARD,
  checkboxClass,
  segmentTabClass,
} from "@/shared/ui/ui";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  formatFileSize,
  getFileManagerLabel,
} from "@/shared/i18n";
import type {
  ExportMrpackResult,
  Instance,
  JavaInstallation,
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
import { RangeSlider } from "@/shared/ui/RangeSlider";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { useConfirmShortcuts } from "@/shared/useConfirmShortcuts";
import { InstanceMcSettingsTab } from "@/features/panel/InstanceMcSettingsTab";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import {
  formatCompanionVersionDiff,
  useCompanionMutations,
  useInstanceCompanionStatus,
} from "@/features/panel/useCompanionStatus";

interface InstanceSettingsViewProps {
  instance: Instance;
}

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

const WINDOW_PRESETS = [
  { label: "720p", width: "1280", height: "720" },
  { label: "1080p", width: "1920", height: "1080" },
];

function parseOptionalInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

export function InstanceSettingsView({ instance }: InstanceSettingsViewProps) {
  const { t } = useT();
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const activeTab = useLauncherStore((s) => s.instanceSettingsTab);
  const setActiveTab = useLauncherStore((s) => s.setInstanceSettingsTab);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const loaderVersionMenuRef = useRef<HTMLDivElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);

  // Core editable fields
  const [name, setName] = useState(instance.name);
  const [description, setDescription] = useState(instance.description ?? "");
  const [iconAccent, setIconAccent] = useState(instance.iconAccent);
  const [iconData, setIconData] = useState<string | null>(instance.iconData);
  const mcVersion = instance.mcVersion;
  const loader = instance.loader;
  const [loaderVersion, setLoaderVersion] = useState(
    instance.loaderVersion ?? ""
  );
  const [loaderVersionMenuOpen, setLoaderVersionMenuOpen] = useState(false);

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

  // Runtime & launch fields (directly visible in the right column)
  const [jvmArgs, setJvmArgs] = useState(instance.jvmArgs ?? "");
  const [javaPath, setJavaPath] = useState(instance.javaPath ?? "");
  const [detectedJavas, setDetectedJavas] = useState<JavaInstallation[] | null>(
    null
  );
  const [detectingJava, setDetectingJava] = useState(false);
  const [windowWidth, setWindowWidth] = useState(
    instance.windowWidth !== null ? String(instance.windowWidth) : ""
  );
  const [windowHeight, setWindowHeight] = useState(
    instance.windowHeight !== null ? String(instance.windowHeight) : ""
  );
  const [fullscreen, setFullscreen] = useState(instance.fullscreen);
  const [preLaunchHook, setPreLaunchHook] = useState(
    instance.preLaunchHook ?? ""
  );
  const [postExitHook, setPostExitHook] = useState(instance.postExitHook ?? "");
  const [envVars, setEnvVars] = useState(instance.envVars ?? "");

  const [confirmDelete, setConfirmDelete] = useState(false);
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
      windowWidth: parseOptionalInt(windowWidth),
      windowHeight: parseOptionalInt(windowHeight),
      fullscreen,
      preLaunchHook: preLaunchHook.trim() || null,
      postExitHook: postExitHook.trim() || null,
      envVars: envVars.trim() || null,
      iconAccent,
      iconData,
      description: description.trim() || null,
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
      windowWidth,
      windowHeight,
      fullscreen,
      preLaunchHook,
      postExitHook,
      envVars,
      iconAccent,
      iconData,
      description,
    ]
  );

  const initialPayloadJson = useMemo(
    () =>
      JSON.stringify({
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
        windowWidth: instance.windowWidth,
        windowHeight: instance.windowHeight,
        fullscreen: instance.fullscreen,
        preLaunchHook: instance.preLaunchHook?.trim() || null,
        postExitHook: instance.postExitHook?.trim() || null,
        envVars: instance.envVars?.trim() || null,
        iconAccent: instance.iconAccent,
        iconData: instance.iconData,
        description: instance.description?.trim() || null,
      }),
    [instance]
  );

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
        if (deletedRef.current || payloadJson === lastSavedJsonRef.current) return;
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
    ) return;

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

  // Close loader version dropdown on outside pointerdown or Escape
  useEffect(() => {
    if (!loaderVersionMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!loaderVersionMenuRef.current?.contains(e.target as Node)) {
        setLoaderVersionMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setLoaderVersionMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [loaderVersionMenuOpen]);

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

  useConfirmShortcuts({
    active: confirmDelete,
    cancelRef: cancelDeleteBtnRef,
    onConfirm: () => {
      if (deleteMutation.isPending) return;
      deleteMutation.mutate();
    },
    onCancel: () => setConfirmDelete(false),
  });

  const duplicateMutation = useMutation({
    mutationFn: () => riftApi.duplicateInstance(instance.id),
    onSuccess: (copy) => {
      queryClient.invalidateQueries({ queryKey: ["instances"] });
      pushToast(`${t("duplicatedToast")} ${copy.name}`);
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleIconPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setIconData(dataUrl);
    } catch (err) {
      pushToast(err, "error");
    }
    e.target.value = "";
  };

  const handleDetectJava = async () => {
    setDetectingJava(true);
    try {
      const found = await riftApi.detectJavaInstallations();
      setDetectedJavas(found);
      if (found.length === 0) {
        pushToast(t("noJavaFound"));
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
        setDetectedJavas(null);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleOpenExportModal = () => {
    setExportName(name.trim() || instance.name);
    setExportSummary(description.trim());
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

  // Close export / repair modals on Escape
  useEffect(() => {
    if (!exportModalOpen && !repairModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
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

  const displayName = name.trim() || instance.name;
  const fileManagerLabel = getFileManagerLabel(platform?.os);
  const accentColor = iconAccent || "#46c97f";

  const tabSwitcher = (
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
            activeTab === "minecraft" ? "text-accent-text" : "opacity-65"
          }`}
        />
        <span>{t("mcSettingsTabGame")}</span>
      </button>
    </div>
  );

  return (
    <div className="h-full flex flex-col">
      {/* Minimal top header with clean centered 2-tab switcher */}
      <PanelHeader
        onBack={() => setPanelMode("overview")}
        backTitle={`${t("back")} (Esc)`}
        leading={
          <InstanceAvatar
            instance={{
              name: displayName,
              loader,
              iconAccent: accentColor,
              iconData,
            }}
            size="sm"
          />
        }
        title={displayName}
        subtitle={t("settingsTitle")}
        center={tabSwitcher}
        bottom={<div className="flex justify-center">{tabSwitcher}</div>}
        bottomClassName="@xl:hidden"
        actions={
          activeTab === "general" ? (
            <span
              className={`hidden @[380px]:inline-flex items-center gap-1.5 text-[11.5px] shrink-0 transition-colors ${
                saveState === "saved"
                  ? "text-accent-text/90"
                  : saveState === "saving"
                    ? "text-(color:--text-secondary)"
                    : "text-(color:--text-muted)/60"
              }`}
            >
              {saveState === "saving" && (
                <span className="w-1.5 h-1.5 rounded-full bg-white/45 animate-pulse" />
              )}
              {saveState === "saved" && (
                <span className="w-1.5 h-1.5 rounded-full bg-accent-text" />
              )}
              <span>
                {saveState === "saving"
                  ? t("saving")
                  : saveState === "saved"
                    ? t("savedStatus")
                    : t("autosaveLabel")}
              </span>
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="hidden @xl:inline-flex items-center text-[11.5px] invisible pointer-events-none select-none shrink-0"
            >
              {t("autosaveLabel")}
            </span>
          )
        }
      />

      {activeTab === "minecraft" ? (
        <div className="flex-1 min-h-0 pt-3.5">
          <InstanceMcSettingsTab instance={instance} />
        </div>
      ) : (
      /* Two-column inspector layout */
      <div className="flex-1 min-h-0 pt-3.5 mx-auto w-full max-w-[1040px] grid grid-cols-1 @[576px]:grid-cols-[216px_minmax(0,1fr)] gap-3.5 overflow-y-auto @[576px]:overflow-hidden rift-scroll-viewport">
        {/* Left column: Instance identity passport & utility actions */}
        <aside className="relative rounded-xl bg-white/[0.025] border border-white/[0.065] p-3.5 flex flex-col justify-between gap-3 overflow-hidden @[576px]:min-h-0">
          {/* Subtle top accent glow */}
          {!iconData && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-40 h-28 rounded-full blur-2xl opacity-[0.16] transition-colors duration-300"
              style={{ backgroundColor: accentColor }}
            />
          )}

          {/* Identity fields */}
          <ScrollArea
            className="relative @[576px]:flex-1 @[576px]:min-h-0"
            viewportClassName="@[576px]:pr-1.5"
            contentClassName="space-y-3"
            trackInset={2}
            fadeEdges
          >
            <div className="flex flex-col items-center pt-1 gap-2.5">
              <div className="relative group">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title={t("chooseIcon")}
                  className="relative rounded-[20px] border border-white/[0.09] hover:border-white/25 overflow-hidden block cursor-pointer transition-colors focus-visible:outline-none"
                >
                  <InstanceAvatar
                    instance={{
                      name: displayName,
                      loader,
                      iconAccent: accentColor,
                      iconData,
                    }}
                    size="xl"
                  />
                  <span className="absolute inset-0 rounded-[20px] bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                    <Upload className="w-5 h-5" />
                  </span>
                </button>

                {iconData && (
                  <button
                    type="button"
                    onClick={() => setIconData(null)}
                    title={t("removeImage")}
                    aria-label={t("removeImage")}
                    className="w-5 h-5 rounded-full bg-(--bg-recessed) border border-white/25 text-white/75 hover:text-white flex items-center justify-center absolute -top-1.5 -right-1.5 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleIconPick}
                className="hidden"
              />

              {!iconData && (
                <AccentColorPicker
                  value={accentColor}
                  onChange={setIconAccent}
                  size="sm"
                  placement="bottom-start"
                  ringOffsetClass="ring-offset-(--bg-panel)"
                />
              )}
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("name")}
                aria-label={t("name")}
                className={`w-full ${INPUT_SM} font-medium text-center`}
              />
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("instanceDescriptionPlaceholder")}
                aria-label={t("instanceDescriptionHint")}
                className="w-full px-2.5 py-2 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) hover:border-(--border-default) focus:border-(--border-strong) text-[11.5px] leading-relaxed text-(color:--text-secondary) placeholder:text-(color:--text-muted)/60 outline-none resize-none overflow-x-hidden overflow-y-auto rift-scroll-viewport transition-colors"
              />
            </div>
          </ScrollArea>

          {/* Utility & destructive actions */}
          <div className="relative pt-2.5 border-t border-white/[0.06] space-y-1 shrink-0">
            <button
              type="button"
              onClick={() => riftApi.openFolder(instance.path)}
              className="w-full h-7 px-2 rounded-lg hover:bg-white/[0.06] text-[12px] text-white/65 hover:text-white flex items-center gap-2 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-white/45 shrink-0" />
              <span className="truncate">{fileManagerLabel}</span>
            </button>

            <button
              type="button"
              disabled={duplicateMutation.isPending}
              onClick={() => duplicateMutation.mutate()}
              className="w-full h-7 px-2 rounded-lg hover:bg-white/[0.06] text-[12px] text-white/65 hover:text-white flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Copy className="w-3.5 h-3.5 text-white/45 shrink-0" />
              <span className="truncate">{t("duplicate")}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenExportModal}
              className="w-full h-7 px-2 rounded-lg hover:bg-white/[0.06] text-[12px] text-white/65 hover:text-white flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-white/45 shrink-0" />
              <span className="truncate">{t("exportMrpack")}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenRepairModal}
              className="w-full h-7 px-2 rounded-lg hover:bg-white/[0.06] text-[12px] text-white/65 hover:text-white flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5 text-white/45 shrink-0" />
              <span className="truncate">{t("repairInstanceBtn")}</span>
            </button>

            <div className="pt-1.5 mt-1 border-t border-white/[0.05]">
              {confirmDelete ? (
                <div className="grid grid-cols-2 gap-1.5 view-enter">
                  <button
                    ref={cancelDeleteBtnRef}
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="h-7 px-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[11.5px] text-white/80 transition-colors cursor-pointer truncate"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate()}
                    title="Enter"
                    aria-keyshortcuts="Enter"
                    className={`${BTN_DANGER_XS} truncate`}
                  >
                    {deleteMutation.isPending ? t("deleting") : t("delete")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="w-full h-7 px-2 rounded-lg text-[12px] text-red-400/80 hover:text-red-300 hover:bg-red-500/[0.1] flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("deleteInstance")}</span>
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* Right column: Focused runtime & launch configuration */}
        <ScrollArea
          className="@[576px]:h-full min-h-0"
          viewportClassName="@[576px]:pr-3"
          trackInset={4}
          fadeEdges
        >
          <div className="@container space-y-3 pb-1">
            {/* Built-in Rift Companion card */}
            {companionStatus && (
              <div className="rounded-xl bg-white/[0.025] border border-white/[0.065] p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <Sparkles
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      companionStatus.supported
                        ? "text-accent-text"
                        : "text-white/35"
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12.5px] font-medium text-white/90">
                        {t("companionName")}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-white/55 text-[10px] leading-none">
                        {t("companionBuiltinBadge")}
                      </span>
                      {companionStatus.installed && (
                        <span className="px-1.5 py-0.5 rounded bg-accent/14 text-accent-text text-[10px] font-mono tabular-nums leading-none">
                          {companionStatus.installedVersion
                            ? `v${companionStatus.installedVersion}`
                            : t("companionSettingsInstalled")}
                        </span>
                      )}
                      {companionStatus.updateAvailable && (
                        <span className="text-[10.5px] font-mono tabular-nums text-accent-text">
                          →{" "}
                          {formatCompanionVersionDiff(
                            companionStatus,
                            t("companionNewBuildTag")
                          )}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-white/42 mt-0.5">
                      {companionStatus.supported
                        ? t("companionSettingsDesc")
                        : companionStatus.unsupportedReason === "requires_fabric"
                          ? t("companionSettingsRequiresFabric")
                          : companionStatus.unsupportedReason === "not_bundled"
                            ? t("companionSettingsNotBundled")
                            : `${t("companionSettingsUnsupportedMc")} ${companionStatus.supportedMcVersions.join(", ")}`}
                    </div>
                  </div>
                </div>

                {companionStatus.supported && (
                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                    {companionStatus.updateAvailable ? (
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
                    ) : !companionStatus.installed ? (
                      <button
                        type="button"
                        disabled={companionInstallMutation.isPending}
                        onClick={() =>
                          companionInstallMutation.mutate(instance.id)
                        }
                        className="h-7 px-2.5 rounded-lg bg-accent/18 hover:bg-accent/28 border border-accent-text/24 text-accent-text text-[11.5px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {companionInstallMutation.isPending ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {companionInstallMutation.isPending
                            ? t("companionAddingBtn")
                            : t("companionAddBtn")}
                        </span>
                      </button>
                    ) : null}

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
                )}
              </div>
            )}

            {/* Card 1: Loader version + Memory (RAM) */}
            <div className="rounded-xl bg-white/[0.025] border border-white/[0.065] p-3.5 space-y-4">
              {loader !== "vanilla" && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-white/88">
                        {t("loaderVersionLabel")}
                      </div>
                      <div className="text-[11px] text-white/38 tabular-nums">
                        {loader} · MC {mcVersion}
                      </div>
                    </div>

                    <div
                      ref={loaderVersionMenuRef}
                      className="relative w-[144px] @[420px]:w-[176px] shrink-0 ml-auto"
                    >
                      <button
                        type="button"
                        onClick={() => setLoaderVersionMenuOpen((v) => !v)}
                        className={`w-full h-8 px-2.5 rounded-lg bg-white/[0.045] border text-[12px] font-mono flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          loaderVersionMenuOpen
                            ? "border-white/24 text-white"
                            : "border-white/[0.08] hover:border-white/[0.16] text-white/88"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0 tabular-nums">
                          {loadingLoaderVersions && (
                            <Loader2 className="w-3 h-3 text-white/45 animate-spin shrink-0" />
                          )}
                          <span className="truncate">
                            {loaderVersion.trim() || t("loaderLatest")}
                          </span>
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-white/40 shrink-0 transition-transform ${
                            loaderVersionMenuOpen ? "rotate-180" : ""
                          }`}
                        />
                      </button>

                      {loaderVersionMenuOpen && (
                        <div className={`absolute right-0 left-0 top-full mt-1.5 z-30 ${POPOVER_SURFACE}`}>
                          <div className="h-[184px]">
                            <ScrollArea
                              className="h-full w-full"
                              trackInset={2}
                              fadeEdges
                            >
                              <div className="space-y-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLoaderVersion("");
                                    setLoaderVersionMenuOpen(false);
                                  }}
                                  className={`w-full px-2.5 h-7 rounded-lg flex items-center justify-between text-[12px] cursor-pointer transition-colors ${
                                    !loaderVersion.trim()
                                      ? "bg-white/[0.1] text-white"
                                      : "text-white/75 hover:bg-white/[0.06] hover:text-white"
                                  }`}
                                >
                                  <span>{t("loaderLatest")}</span>
                                  <span className="text-[10.5px] text-white/35">
                                    auto
                                  </span>
                                </button>

                                {loadingLoaderVersions ? (
                                  <div className="py-6 text-center text-[11.5px] text-white/40">
                                    {t("loaderLoading")}
                                  </div>
                                ) : loaderVersions.length === 0 ? (
                                  <div className="py-6 px-2 text-center text-[11.5px] text-white/38">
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
                                      className={`w-full px-2.5 h-7 rounded-lg flex items-center justify-between text-[12px] font-mono tabular-nums cursor-pointer transition-colors ${
                                        loaderVersion.trim() === lv.version
                                          ? "bg-white/[0.1] text-white"
                                          : "text-white/75 hover:bg-white/[0.06] hover:text-white"
                                      }`}
                                    >
                                      <span className="truncate">
                                        {lv.version}
                                      </span>
                                      {lv.stable && (
                                        <span className="text-[10px] font-sans text-accent-text/85 shrink-0">
                                          {t("loaderStable")}
                                        </span>
                                      )}
                                    </button>
                                  ))
                                )}
                              </div>
                            </ScrollArea>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="h-px bg-white/[0.06]" />
                </>
              )}

              {/* Memory (RAM) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[12.5px] font-medium text-white/88">
                      RAM
                    </span>
                    <span className="text-[11px] text-white/36 truncate">
                      {customMemoryMb === null
                        ? t("launcherDefault")
                        : t("customMemoryHint")}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {customMemoryMb !== null && (
                      <button
                        type="button"
                        onClick={() => setCustomMemoryMb(null)}
                        className="text-[11px] text-white/40 hover:text-white/85 transition-colors cursor-pointer"
                      >
                        {t("resetChanges")}
                      </button>
                    )}
                    <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-[12.5px] font-semibold text-(color:--text-primary) tabular-nums">
                      {(displayedMemoryMb / 1024).toFixed(1)} GB
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <RangeSlider
                    min={1024}
                    max={maxRamMb}
                    step={512}
                    value={displayedMemoryMb}
                    recommendedRange={[2048, recommendedMaxMb]}
                    onChange={(val) => setCustomMemoryMb(val)}
                    ariaLabel={t("customMemory")}
                  />
                  <div className="flex items-center justify-between text-[10.5px] text-white/28 tabular-nums">
                    <span>1 GB</span>
                    <span className="text-accent-text/65">
                      {t("recommendedZone")} 2–{(recommendedMaxMb / 1024).toFixed(0)} GB
                    </span>
                    <span>{(maxRamMb / 1024).toFixed(0)} GB</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Card 2: Java & JVM */}
            <div className="rounded-xl bg-white/[0.025] border border-white/[0.065] p-3.5 space-y-3.5">
              <div className="text-[10.5px] font-medium uppercase tracking-wider text-white/35">
                Java · JVM
              </div>

              {/* Java path */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] text-white/60">
                    {t("javaPathInstance")}
                  </label>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={detectingJava}
                      onClick={() => void handleDetectJava()}
                      className="h-6 px-2 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-white/70 hover:text-white transition-colors cursor-pointer disabled:opacity-45"
                    >
                      {detectingJava ? t("detecting") : t("detect")}
                    </button>
                    {isTauriRuntime() && (
                      <button
                        type="button"
                        onClick={() => void handleBrowseJava()}
                        className="h-6 px-2 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-white/70 hover:text-white transition-colors cursor-pointer"
                      >
                        {t("browse")}
                      </button>
                    )}
                  </div>
                </div>
                <div className="relative">
                  <input
                    type="text"
                    value={javaPath}
                    onChange={(e) => setJavaPath(e.target.value)}
                    placeholder={settings?.customJavaPath || t("automatic")}
                    spellCheck={false}
                    className={`w-full ${INPUT_SM} pr-7 font-mono text-[11.5px]`}
                  />
                  {javaPath && (
                    <button
                      type="button"
                      onClick={() => setJavaPath("")}
                      aria-label={t("clear")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-white/35 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {detectedJavas && detectedJavas.length > 0 && (
                  <div className="rounded-lg bg-(--bg-recessed) border border-white/[0.07] p-1 space-y-0.5">
                    {detectedJavas.map((j) => (
                      <button
                        key={j.path}
                        type="button"
                        onClick={() => {
                          setJavaPath(j.path);
                          setDetectedJavas(null);
                        }}
                        className="w-full px-2 py-1.5 rounded-md text-left hover:bg-white/[0.06] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-white/85">
                            Java {j.major ?? j.version} · {j.vendor}
                          </span>
                          <span className="text-white/38 tabular-nums">
                            {j.version}
                          </span>
                        </div>
                        <div className="text-[10.5px] font-mono text-white/32 truncate">
                          {j.path}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* JVM arguments */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[12px] text-white/60">
                    {t("jvmArguments")}
                  </label>
                  <div className="flex items-center gap-1">
                    {JVM_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setJvmArgs(preset.args)}
                        className={`h-5 px-1.5 rounded text-[10.5px] font-mono transition-colors cursor-pointer ${
                          jvmArgs.trim() === preset.args
                            ? "bg-white/[0.13] text-white"
                            : "bg-white/[0.045] hover:bg-white/[0.09] text-white/48 hover:text-white/85"
                        }`}
                      >
                        +{preset.label}
                      </button>
                    ))}
                    {jvmArgs.trim() && (
                      <button
                        type="button"
                        onClick={() => setJvmArgs("")}
                        className="h-5 px-1.5 rounded text-[10.5px] text-white/35 hover:text-red-300 transition-colors cursor-pointer"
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
            </div>

            {/* Card 3: Window & Launch Hooks */}
            <div className="rounded-xl bg-white/[0.025] border border-white/[0.065] p-3.5 space-y-3.5">
              <div className="text-[10.5px] font-medium uppercase tracking-wider text-white/35">
                {t("tabLaunch")}
              </div>

              {/* Window resolution & fullscreen */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12px] text-white/70">
                      {t("windowResolution")}
                    </div>
                    {!fullscreen && (
                      <div className="text-[10.5px] text-white/32">
                        {t("windowDefaultHint")}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11.5px] text-white/48">
                      {t("fullscreen")}
                    </span>
                    <Switch
                      checked={fullscreen}
                      onChange={setFullscreen}
                      ariaLabel={t("fullscreen")}
                    />
                  </div>
                </div>

                {!fullscreen && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={320}
                        max={7680}
                        value={windowWidth}
                        onChange={(e) => setWindowWidth(e.target.value)}
                        placeholder="854"
                        aria-label={t("width")}
                        className={`w-20 ${INPUT_SM} h-7 px-2 text-[12px] text-center tabular-nums`}
                      />
                      <span className="text-(color:--text-muted)/50 text-[12px]">×</span>
                      <input
                        type="number"
                        min={240}
                        max={4320}
                        value={windowHeight}
                        onChange={(e) => setWindowHeight(e.target.value)}
                        placeholder="480"
                        aria-label={t("height")}
                        className={`w-20 ${INPUT_SM} h-7 px-2 text-[12px] text-center tabular-nums`}
                      />
                    </div>

                    <div className="flex items-center gap-1">
                      {WINDOW_PRESETS.map((preset) => {
                        const active =
                          windowWidth === preset.width &&
                          windowHeight === preset.height;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              setWindowWidth(preset.width);
                              setWindowHeight(preset.height);
                            }}
                            className={`h-6 px-2 rounded-md text-[11px] tabular-nums transition-colors cursor-pointer ${
                              active
                                ? "bg-white/[0.12] text-white"
                                : "bg-white/[0.04] hover:bg-white/[0.085] text-white/48 hover:text-white/85"
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                      {(windowWidth || windowHeight) && (
                        <button
                          type="button"
                          onClick={() => {
                            setWindowWidth("");
                            setWindowHeight("");
                          }}
                          className="h-6 px-1.5 rounded-md text-[10.5px] text-white/35 hover:text-white/80 transition-colors cursor-pointer"
                        >
                          {t("clear")}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="h-px bg-white/[0.055]" />

              {/* Pre-launch & post-exit hooks */}
              <div className="grid grid-cols-1 @[480px]:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11.5px] text-white/50">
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
        </ScrollArea>
      </div>
      )}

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
                  className="w-7 h-7 rounded-lg hover:bg-white/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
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
                          ? "bg-white/[0.07] border-(--border-default) text-(color:--text-primary)"
                          : "bg-white/[0.02] border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-secondary)"
                      }`}
                    >
                      <span className={`${checkboxClass(item.checked)} w-3.5 h-3.5 rounded-[4px]`}>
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
                <div className="rounded-xl bg-accent/[0.09] border border-accent-text/25 px-3 py-2.5 flex items-center justify-between gap-2 text-[11.5px]">
                  <div className="min-w-0">
                    <div className="text-accent-text font-medium truncate">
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
                  className="w-7 h-7 rounded-lg hover:bg-white/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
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
                  <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200"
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
                <div className="rounded-xl bg-accent/[0.08] border border-accent-text/25 p-3 space-y-2.5 view-enter">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-accent-text">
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
