import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  FileArchive,
  GitBranch,
  Layers2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from "@/shared/ui/icons";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { BTN_PRIMARY, INPUT_BASE } from "@/shared/ui/ui";
import fabricIcon from "@/assets/loaders/fabric.png";
import forgeIcon from "@/assets/loaders/forge.png";
import neoForgeIcon from "@/assets/loaders/neoforge.png";
import quiltIcon from "@/assets/loaders/quilt.png";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { isLoaderCompatible } from "@/shared/i18n";
import type {
  Instance,
  MinecraftVersionSummary,
  ModLoader,
} from "@/shared/types";
import {
  useLauncherStore,
  useT,
  type CreateWizardStep,
} from "@/app/store";
import {
  InstanceAvatar,
  resizeImageToDataUrl,
} from "@/shared/ui/InstanceAvatar";
import { LoaderIcon } from "@/shared/ui/LoaderIcon";
import { InstanceOptionPicker } from "./InstanceOptionPicker";
import { MinecraftVersionPicker } from "./MinecraftVersionPicker";
import { ModrinthMark } from "@/shared/ui/ModrinthMark";
import { CurseForgeMark } from "@/shared/ui/CurseForgeMark";
import { AccentColorPicker } from "@/shared/ui/AccentColorPicker";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { ModpackCatalogView } from "@/features/panel/ModpackCatalogView";
import { MrpackImportView } from "@/features/panel/MrpackImportView";
import {
  COMPANION_OVERVIEW_QUERY_KEY,
  useCompanionOverview,
} from "@/features/panel/useCompanionStatus";

interface CreateInstanceViewProps {
  versions: MinecraftVersionSummary[];
  isLoadingVersions: boolean;
  onRefreshVersions: () => Promise<void>;
  canGoBack: boolean;
}

const LOADER_ITEMS: { value: ModLoader; label: string; logo?: string }[] = [
  { value: "vanilla", label: "Vanilla" },
  { value: "fabric", label: "Fabric", logo: fabricIcon },
  { value: "neoforge", label: "NeoForge", logo: neoForgeIcon },
  { value: "forge", label: "Forge", logo: forgeIcon },
  { value: "quilt", label: "Quilt", logo: quiltIcon },
];

export function CreateInstanceView({
  versions,
  isLoadingVersions,
  onRefreshVersions,
  canGoBack,
}: CreateInstanceViewProps) {
  const { t, lang } = useT();
  const selectInstance = useLauncherStore((s) => s.selectInstance);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);
  const pushToast = useLauncherStore((s) => s.pushToast);

  const { data: globalMcPreset } = useQuery({
    queryKey: ["global-mc-options"],
    queryFn: riftApi.getGlobalMcOptions,
  });
  const globalMcCount = Object.keys(globalMcPreset?.options ?? {}).length;
  const [applyPresetOverride, setApplyPresetOverride] = useState<boolean | null>(
    null
  );
  const applyMcPreset =
    applyPresetOverride ?? (globalMcPreset?.defaultMode ?? "once") !== "off";
  const { data: companionOverview } = useCompanionOverview();
  const [installCompanion, setInstallCompanion] = useState(true);
  const draft = useLauncherStore((s) => s.createInstanceDraft);
  const updateDraft = useLauncherStore((s) => s.updateCreateInstanceDraft);
  const resetDraft = useLauncherStore((s) => s.resetCreateInstanceDraft);
  const queryClient = useQueryClient();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [descriptionOpen, setDescriptionOpen] = useState(Boolean(draft.description));

  const step = draft.step;
  const setStep = useCallback(
    (nextStep: CreateWizardStep) => updateDraft({ step: nextStep }),
    [updateDraft]
  );

  useEffect(() => {
    if (step === "custom") {
      nameInputRef.current?.focus();
    }
  }, [step]);

  const [isDraggingMrpack, setIsDraggingMrpack] = useState(false);
  const [pendingMrpackPath, setPendingMrpackPath] = useState<string | null>(null);

  const defaultVer =
    versions.find((v) => v.isLatestRelease)?.id ?? versions[0]?.id ?? "";
  const selectedVersion = draft.selectedVersion || defaultVer;
  const selectMcVersion = useCallback(
    (nextVersion: string, touched = true) => {
      updateDraft((prev) => ({
        selectedVersion: nextVersion,
        versionTouched: touched || prev.versionTouched,
        ...(prev.selectedVersion !== nextVersion ? { loaderVersion: "" } : {}),
      }));
    },
    [updateDraft]
  );

  useEffect(() => {
    if (defaultVer && !draft.versionTouched && draft.selectedVersion !== defaultVer) {
      selectMcVersion(defaultVer, false);
    }
  }, [defaultVer, draft.selectedVersion, draft.versionTouched, selectMcVersion]);

  const name = draft.name;
  const setName = (v: string) => updateDraft({ name: v });
  const description = draft.description;
  const setDescription = (v: string) => updateDraft({ description: v });
  const iconData = draft.iconData;
  const setIconData = (v: string | null) => updateDraft({ iconData: v });
  const iconAccent = draft.iconAccent;
  const setIconAccent = (v: string) => updateDraft({ iconAccent: v });
  const loader = draft.loader;
  const setLoader = useCallback(
    (nextLoader: ModLoader) => {
      updateDraft((prev) => ({
        loader: nextLoader,
        ...(prev.loader !== nextLoader ? { loaderVersion: "" } : {}),
      }));
    },
    [updateDraft]
  );
  const loaderVersion = draft.loaderVersion;
  const setLoaderVersion = useCallback(
    (v: string) => updateDraft({ loaderVersion: v }),
    [updateDraft]
  );
  const canAcceptMrpackDrop =
    step === "source" || step === "import_mrpack";

  const handleDroppedPaths = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      const archive = paths.find((p) => {
        const lower = p.toLowerCase();
        return lower.endsWith(".mrpack") || lower.endsWith(".zip");
      });
      if (!archive) {
        pushToast(t("mrpackInvalidExtension"), "error");
        return;
      }
      setPendingMrpackPath(archive);
      setStep("import_mrpack");
    },
    [pushToast, t, setStep]
  );

  // Native Tauri drag-and-drop listener for .mrpack files
  useEffect(() => {
    if (!isTauriRuntime() || !canAcceptMrpackDrop) {
      setIsDraggingMrpack(false);
      return;
    }
    let unlisten: (() => void) | undefined;
    let mounted = true;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!mounted) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDraggingMrpack(true);
        } else if (payload.type === "leave") {
          setIsDraggingMrpack(false);
        } else if (payload.type === "drop") {
          setIsDraggingMrpack(false);
          handleDroppedPaths(payload.paths);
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
  }, [canAcceptMrpackDrop, handleDroppedPaths]);

  useEffect(() => {
    if (step === "source" || step === "modrinth" || step === "curseforge") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setStep("source");
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [step, setStep]);

  const selectedVersionMeta = useMemo(
    () => versions.find((v) => v.id === selectedVersion),
    [versions, selectedVersion]
  );

  // Ensure selected loader remains compatible when MC version changes
  useEffect(() => {
    const compat = isLoaderCompatible(
      loader,
      selectedVersion,
      selectedVersionMeta
    );
    if (!compat.compatible) {
      const fabricOk = isLoaderCompatible(
        "fabric",
        selectedVersion,
        selectedVersionMeta
      ).compatible;
      setLoader(fabricOk ? "fabric" : "vanilla");
    }
  }, [loader, selectedVersion, selectedVersionMeta, setLoader]);

  const { data: loaderVersions = [], isLoading: loadingLoaderVersions } =
    useQuery({
      queryKey: ["loader-versions", loader, selectedVersion],
      queryFn: () => riftApi.getLoaderVersions(loader, selectedVersion),
      enabled: step === "custom" && !!selectedVersion && loader !== "vanilla",
      staleTime: 1000 * 60 * 15,
    });

  const supportedCompanionMcVersions =
    companionOverview?.supportedMcVersions ?? [];
  const isCompanionCompatible =
    loader === "fabric" &&
    supportedCompanionMcVersions.some(
      (v) => selectedVersion === v || selectedVersion.startsWith(`${v}.`)
    );

  const mutation = useMutation({
    mutationFn: riftApi.createInstance,
    onSuccess: (created) => {
      queryClient.setQueryData<Instance[]>(["instances"], (old) =>
        old ? [created, ...old] : [created]
      );
      const shouldInstallCompanion = isCompanionCompatible && installCompanion;
      resetDraft();
      selectInstance(created.id);
      void queryClient.invalidateQueries({ queryKey: ["instances"] });
      void queryClient.invalidateQueries({ queryKey: COMPANION_OVERVIEW_QUERY_KEY });
      pushToast(`${t("createdToast")} ${created.name}`);
      if (shouldInstallCompanion) {
        void riftApi
          .installOrUpdateCompanion(created.id)
          .then((res) => {
            void queryClient.invalidateQueries({
              queryKey: ["instance-mods", created.id],
            });
            void queryClient.invalidateQueries({
              queryKey: COMPANION_OVERVIEW_QUERY_KEY,
            });
            void queryClient.invalidateQueries({ queryKey: ["instances"] });
            if (res.fabricApiError) {
              pushToast(t("companionFapiWarnToast"), "error");
            } else if (res.fabricApiInstalled) {
              pushToast(t("companionInstalledWithFapiToast"));
            } else {
              pushToast(t("companionInstalledToast"));
            }
          })
          .catch((err) => pushToast(err, "error"));
      }
    },
    onError: (err) => pushToast(err, "error"),
  });

  const handleBackToSource = useCallback(() => {
    setStep("source");
  }, [setStep]);

  const handleConsumeInitialMrpack = useCallback(() => {
    setPendingMrpackPath(null);
  }, []);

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

  let defaultBuildLabel = t("loaderLatest");
  if (loadingLoaderVersions) {
    defaultBuildLabel = t("loaderLoading");
  } else if (loaderVersions[0]) {
    defaultBuildLabel += ` (${loaderVersions[0].version})`;
  }

  const handleCreate = () => {
    if (!selectedVersion || mutation.isPending) return;
    const finalName = name.trim() || selectedVersion;
    const effectiveLoaderVersion =
      loader === "vanilla"
        ? null
        : loaderVersion.trim() || loaderVersions[0]?.version || null;

    const resolvedMcMode = applyMcPreset
      ? globalMcPreset?.defaultMode === "sync"
        ? "sync"
        : "once"
      : "off";

    mutation.mutate({
      name: finalName,
      mcVersion: selectedVersion,
      loader,
      loaderVersion: effectiveLoaderVersion,
      iconAccent,
      iconData,
      description: description.trim() || null,
      mcOptionsMode: resolvedMcMode,
    });
  };

  const dropHandlers = canAcceptMrpackDrop
    ? {
        onDragOver: (e: React.DragEvent) => {
          e.preventDefault();
          setIsDraggingMrpack(true);
        },
        onDragLeave: (e: React.DragEvent) => {
          if (e.currentTarget === e.target) setIsDraggingMrpack(false);
        },
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          setIsDraggingMrpack(false);
          const files = Array.from(e.dataTransfer.files);
          const paths = files.map(
            (f) => (f as File & { path?: string }).path ?? f.name
          );
          handleDroppedPaths(paths);
        },
      }
    : {};

  if (step === "modrinth" || step === "curseforge") {
    return (
      <ModpackCatalogView
        source={step}
        onSourceChange={(next) => {
          updateDraft({
            step: next,
            modpackSelectedHit: null,
          });
        }}
        versions={versions}
        onBack={handleBackToSource}
        onOpenLocalImport={() => setStep("import_mrpack")}
      />
    );
  }

  if (step === "import_mrpack") {
    return (
      <div {...dropHandlers} className="relative h-full">
        {isDraggingMrpack && (
          <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-white/30 bg-(--bg-panel)/92 flex flex-col items-center justify-center gap-2 text-white/85">
            <FileArchive className="w-6 h-6" />
            <span className="text-[13px] font-medium">
              {t("dropMrpackHint")}
            </span>
          </div>
        )}
        <MrpackImportView
          initialFilePath={pendingMrpackPath}
          onConsumeInitialFile={handleConsumeInitialMrpack}
          onBack={handleBackToSource}
        />
      </div>
    );
  }

  if (step === "source") {
    return (
      <div {...dropHandlers} className="relative h-full flex flex-col view-enter">
        {isDraggingMrpack && (
          <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border-2 border-dashed border-white/30 bg-(--bg-panel)/92 flex flex-col items-center justify-center gap-2 text-white/85">
            <FileArchive className="w-6 h-6" />
            <span className="text-[13px] font-medium">
              {t("dropMrpackHint")}
            </span>
          </div>
        )}

        {/* Minimal back button when returning to an existing instance */}
        {canGoBack && (
          <div className="shrink-0 pt-0.5">
            <button
              type="button"
              onClick={() => setPanelMode("overview")}
              title={t("back")}
              aria-label={t("back")}
              className="w-8 h-8 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Centered source choice list */}
        <ScrollArea
          className="flex-1 min-h-0"
          contentClassName="items-center justify-center px-3 py-3"
          trackInset={4}
          fadeEdges
        >
          <div className="w-full max-w-[390px] space-y-4">
            <div className="space-y-1.5">
              {/* Custom version & modloader */}
              <button
                type="button"
                onClick={() => setStep("custom")}
                className="group w-full rounded-xl px-3.5 py-3 bg-white/[0.03] hover:bg-white/[0.07] border border-(--border-subtle) hover:border-(--border-default) flex items-center gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-xl bg-(--bg-control) group-hover:bg-(--bg-selected) flex items-center justify-center text-(color:--text-secondary) shrink-0 transition-colors">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-(color:--text-primary) leading-tight">
                    {t("srcCustomTitle")}
                  </div>
                  <div className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                    {t("srcCustomHint")}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-(color:--text-muted)/50 group-hover:text-(color:--text-primary) shrink-0 transition-colors" />
              </button>

              {/* Modrinth modpacks catalog */}
              <button
                type="button"
                onClick={() => setStep("modrinth")}
                className="group w-full rounded-xl px-3.5 py-3 bg-white/[0.03] hover:bg-white/[0.07] border border-(--border-subtle) hover:border-(--border-default) flex items-center gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-xl bg-[#1bd96a]/12 group-hover:bg-[#1bd96a]/18 flex items-center justify-center text-[#1bd96a] shrink-0 transition-colors">
                  <ModrinthMark className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-(color:--text-primary) leading-tight">
                    {t("srcModrinthTitle")}
                  </div>
                  <div className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                    {t("srcModrinthHint")}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-(color:--text-muted)/50 group-hover:text-(color:--text-primary) shrink-0 transition-colors" />
              </button>

              {/* CurseForge modpacks catalog */}
              <button
                type="button"
                onClick={() => setStep("curseforge")}
                className="group w-full rounded-xl px-3.5 py-3 bg-white/[0.03] hover:bg-white/[0.07] border border-(--border-subtle) hover:border-(--border-default) flex items-center gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-xl bg-[#f16436]/12 group-hover:bg-[#f16436]/18 flex items-center justify-center text-[#f16436] shrink-0 transition-colors">
                  <CurseForgeMark className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-(color:--text-primary) leading-tight">
                    {t("srcCurseforgeTitle")}
                  </div>
                  <div className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                    {t("srcCurseforgeHint")}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-(color:--text-muted)/50 group-hover:text-(color:--text-primary) shrink-0 transition-colors" />
              </button>

              {/* Local .mrpack / CurseForge .zip archive import */}
              <button
                type="button"
                onClick={() => setStep("import_mrpack")}
                className="group w-full rounded-xl px-3.5 py-3 bg-white/[0.03] hover:bg-white/[0.07] border border-(--border-subtle) hover:border-(--border-default) flex items-center gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-xl bg-(--bg-control) group-hover:bg-(--bg-selected) flex items-center justify-center text-(color:--text-secondary) shrink-0 transition-colors">
                  <FileArchive className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-(color:--text-primary) leading-tight">
                    {t("srcImportTitle")}
                  </div>
                  <div className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                    {t("srcImportHint")}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-(color:--text-muted)/50 group-hover:text-(color:--text-primary) shrink-0 transition-colors" />
              </button>
            </div>
          </div>
        </ScrollArea>

        {/* Subtle drag-drop footer hint */}
        <div className="shrink-0 text-center pb-0.5">
          <span className="text-[11px] text-(color:--text-muted)/50">
            {t("dropMrpackHint")}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <PanelHeader
        onBack={handleBackToSource}
        backTitle={t("back")}
        title={t("createNewInstance")}
        subtitle={t("srcCustomTitle")}
      />

      <ScrollArea className="flex-1 min-h-0" contentClassName="px-1 py-4">
        <div className="mx-auto w-full max-w-[480px] view-enter">

        <div className="mb-5 flex items-start gap-4">
          <div className="flex shrink-0 flex-col items-center gap-2.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label={t("chooseIcon")}
                title={t("chooseIcon")}
                className="group relative block cursor-pointer overflow-hidden rounded-[20px] border border-white/[0.09]"
              >
                <InstanceAvatar instance={{ name: name.trim() || selectedVersion, loader, iconAccent, iconData }} size="xl" />
                <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                  <Upload className="size-5" />
                </span>
              </button>
              {iconData && (
                <button
                  type="button"
                  onClick={() => setIconData(null)}
                  aria-label={t("removeImage")}
                  title={t("removeImage")}
                  className="absolute -right-1 -top-1 flex size-5 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-(--bg-elevated)"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleIconPick} className="hidden" />
            {!iconData && (
              <AccentColorPicker
                value={iconAccent}
                onChange={setIconAccent}
                customColorLabel={t("customAccentColor")}
                selectColorLabel={t("selectAccentColor")}
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <label className="block text-[12px] font-medium text-(--text-secondary)">
              {t("name")}
              <input
                ref={nameInputRef}
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={selectedVersion}
                className={`mt-1.5 block w-full ${INPUT_BASE} text-[14px]`}
              />
            </label>
            {descriptionOpen || description ? (
              <textarea
                autoFocus
                rows={2}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                aria-label={t("instanceDescriptionHint")}
                placeholder={t("descriptionPlaceholder")}
                className="mt-2 block w-full resize-none rounded-xl border border-(--border-subtle) hover:border-(--border-default) focus:border-(--border-strong) bg-(--bg-recessed) px-3 py-2 text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors"
              />
            ) : (
              <button
                type="button"
                onClick={() => setDescriptionOpen(true)}
                className="mt-1.5 inline-flex h-6 cursor-pointer items-center gap-1.5 rounded text-[12px] text-(--text-muted) hover:text-white"
              >
                <Plus className="size-3" /> {t("addDescription")}
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-(--border-subtle) overflow-hidden rounded-xl border border-(--border-default) bg-(--bg-control)">
          <MinecraftVersionPicker
            versions={versions}
            selected={selectedVersionMeta}
            isLoading={isLoadingVersions}
            onRefresh={onRefreshVersions}
            onSelect={selectMcVersion}
          />
          <InstanceOptionPicker
            label={t("loader")}
            icon={<Layers2 className="size-4" />}
            value={loader}
            onChange={setLoader}
            options={LOADER_ITEMS.map(({ value, label, logo }) => {
              const { compatible, reason } = isLoaderCompatible(
                value, selectedVersion, selectedVersionMeta, lang
              );
              return {
                value,
                label,
                icon: logo ? (
                  <img src={logo} alt="" className="size-5 shrink-0 rounded-sm object-contain" />
                ) : (
                  <span aria-hidden="true" className="shrink-0 text-(--text-muted)">
                    <LoaderIcon loader={value} className="size-5" />
                  </span>
                ),
                disabled: !compatible,
                detail: reason,
              };
            })}
          />
          {loader !== "vanilla" && (
            <InstanceOptionPicker
              key={loader}
              label={t("loaderVersionLabel")}
              icon={<GitBranch className="size-4" />}
              value={loaderVersion}
              onChange={setLoaderVersion}
              disabled={loadingLoaderVersions}
              searchable
              options={[
                { value: "", label: defaultBuildLabel },
                ...loaderVersions.map((build) => ({
                  value: build.version,
                  label: build.version,
                  detail: build.stable ? undefined : t("versionBeta"),
                })),
              ]}
            />
          )}
        </div>

        {/* Minecraft global preset toggle */}
        <div className="mt-3 rounded-xl border border-(--border-default) bg-(--bg-control) px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="size-4 text-accent-text/80 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[12.5px] font-medium text-(--text-primary) truncate">
                  {t("mcSettingsApplyOnCreate")}
                </span>
                {globalMcCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent-text text-[10px] font-mono tabular-nums leading-none shrink-0">
                    {globalMcCount}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-(--text-muted) truncate mt-0.5">
                {globalMcCount > 0
                  ? globalMcPreset?.defaultMode === "sync"
                    ? t("mcSettingsModeSyncDesc")
                    : t("mcSettingsModeOnceDesc")
                  : t("mcSettingsApplyOnCreateEmpty")}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openGameSettings}
              className="h-6.5 pl-2.5 pr-2 rounded-md bg-white/[0.05] hover:bg-white/[0.11] text-[11px] leading-none text-white/70 hover:text-white inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <span>{t("mcSettingsConfigure")}</span>
              <ArrowUpRight className="w-3 h-3 opacity-65 shrink-0" />
            </button>
            <Switch
              checked={applyMcPreset}
              onChange={(checked) => setApplyPresetOverride(checked)}
              ariaLabel={t("mcSettingsApplyOnCreate")}
            />
          </div>
        </div>

        {/* Built-in Rift Companion mod toggle */}
        {supportedCompanionMcVersions.length > 0 && (
          <div
            className={`mt-2.5 rounded-xl border border-(--border-default) bg-(--bg-control) px-3.5 py-2.5 flex items-center justify-between gap-3 transition-opacity ${
              isCompanionCompatible ? "opacity-100" : "opacity-55"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles
                className={`size-4 shrink-0 ${
                  isCompanionCompatible
                    ? "text-accent-text"
                    : "text-(--text-muted)"
                }`}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12.5px] font-medium text-(--text-primary) truncate">
                    {t("companionCreateToggleTitle")}
                  </span>
                  {companionOverview?.bundledVersion && (
                    <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent-text text-[10px] font-mono tabular-nums leading-none shrink-0">
                      v{companionOverview.bundledVersion}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-(--text-muted) truncate mt-0.5">
                  {isCompanionCompatible
                    ? t("companionCreateToggleDesc")
                    : `${t("companionCreateOnlyHint")} ${supportedCompanionMcVersions.join(", ")}`}
                </div>
              </div>
            </div>

            <div className="shrink-0">
              <Switch
                checked={isCompanionCompatible && installCompanion}
                disabled={!isCompanionCompatible}
                onChange={(checked) => setInstallCompanion(checked)}
                ariaLabel={t("companionCreateToggleTitle")}
              />
            </div>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={handleCreate}
            disabled={mutation.isPending || !selectedVersionMeta}
            className={BTN_PRIMARY}
          >
            {mutation.isPending ? t("creating") : t("createCustomInstance")}
          </button>
        </div>
      </div>
    </ScrollArea>
    </div>
  );
}
