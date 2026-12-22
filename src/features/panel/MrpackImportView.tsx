import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Download,
  FileArchive,
  FolderCog,
  Loader2,
  SlidersHorizontal,
  Upload,
  X,
} from "@/shared/ui/icons";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { formatFileSize } from "@/shared/i18n";
import { useLauncherStore, useT } from "@/app/store";
import { startLocalMrpackImport } from "@/app/modpackImport";
import { AccentColorPicker } from "@/shared/ui/AccentColorPicker";
import {
  InstanceAvatar,
  resizeImageToDataUrl,
} from "@/shared/ui/InstanceAvatar";
import { LOADER_VISUALS, LoaderIcon } from "@/shared/ui/LoaderIcon";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { BTN_PRIMARY, BTN_SECONDARY_SM, INPUT_BASE } from "@/shared/ui/ui";
import {
  CURSEFORGE_API_KEY_QUERY_KEY,
  CurseForgeApiKeySetup,
} from "@/features/panel/CurseForgeApiKeySetup";

interface MrpackImportViewProps {
  initialFilePath?: string | null;
  onConsumeInitialFile?: () => void;
  onBack: () => void;
}

export function MrpackImportView({
  initialFilePath,
  onConsumeInitialFile,
  onBack,
}: MrpackImportViewProps) {
  const { t } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const openGameSettings = useLauncherStore((s) => s.openGameSettings);
  const draft = useLauncherStore((s) => s.createInstanceDraft);
  const updateDraft = useLauncherStore((s) => s.updateCreateInstanceDraft);
  const queryClient = useQueryClient();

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

  const iconFileInputRef = useRef<HTMLInputElement>(null);
  const browserPackInputRef = useRef<HTMLInputElement>(null);

  const [inspecting, setInspecting] = useState(false);

  const inspectInfo = draft.mrpackInspectInfo;
  const isCurseForgeZip = inspectInfo?.format === "curseforge";

  const { data: cfKeyStatus } = useQuery({
    queryKey: CURSEFORGE_API_KEY_QUERY_KEY,
    queryFn: riftApi.getCurseForgeApiKeyStatus,
    enabled: Boolean(isCurseForgeZip),
    staleTime: 60_000,
  });
  const needsCfKey = Boolean(
    isCurseForgeZip &&
      (inspectInfo?.fileCount ?? 0) > 0 &&
      cfKeyStatus &&
      !cfKeyStatus.configured
  );
  const name = draft.mrpackName;
  const setName = (v: string) => updateDraft({ mrpackName: v });
  const description = draft.mrpackDescription;
  const setDescription = (v: string) => updateDraft({ mrpackDescription: v });
  const iconData = draft.mrpackIconData;
  const setIconData = (v: string | null) => updateDraft({ mrpackIconData: v });
  const iconAccent = draft.mrpackIconAccent;
  const setIconAccent = (v: string) => updateDraft({ mrpackIconAccent: v });

  const inspectFile = useCallback(
    async (filePath: string) => {
      const trimmed = filePath.trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      if (!lower.endsWith(".mrpack") && !lower.endsWith(".zip")) {
        pushToast(t("mrpackInvalidExtension"), "error");
        return;
      }

      setInspecting(true);
      try {
        const info = await riftApi.inspectMrpack(trimmed);
        updateDraft({
          mrpackInspectInfo: info,
          mrpackName: info.name,
          mrpackDescription: info.summary ?? "",
          mrpackIconData: info.iconData,
          mrpackIconAccent: LOADER_VISUALS[info.loader]?.accent ?? LOADER_VISUALS.vanilla.accent,
        });
      } catch (err) {
        pushToast(err, "error");
      } finally {
        setInspecting(false);
      }
    },
    [pushToast, t, updateDraft]
  );

  useEffect(() => {
    if (!initialFilePath) return;
    void inspectFile(initialFilePath);
    onConsumeInitialFile?.();
  }, [initialFilePath, inspectFile, onConsumeInitialFile]);

  const handlePickFile = async () => {
    if (inspecting) return;
    if (!isTauriRuntime()) {
      browserPackInputRef.current?.click();
      return;
    }
    try {
      const picked = await riftApi.pickModpackFile();
      if (picked) {
        await inspectFile(picked);
      }
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleBrowserPackInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const filePath = (file as File & { path?: string }).path ?? file.name;
    void inspectFile(filePath);
  };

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

  const handleStartImport = () => {
    if (!inspectInfo) return;
    const resolvedMcMode = applyMcPreset
      ? globalMcPreset?.defaultMode === "sync"
        ? "sync"
        : "once"
      : "off";
    startLocalMrpackImport(queryClient, {
      format: inspectInfo.format,
      filePath: inspectInfo.filePath,
      title: name.trim() || inspectInfo.name,
      subtitle: `${inspectInfo.mcVersion} · ${inspectInfo.loader}${
        inspectInfo.loaderVersion ? ` ${inspectInfo.loaderVersion}` : ""
      }`,
      description: description.trim() || null,
      iconData,
      iconAccent,
      loader: inspectInfo.loader,
      totalFiles: inspectInfo.fileCount,
      mcOptionsMode: resolvedMcMode,
    });
  };

  const fileBaseName =
    inspectInfo?.filePath.split(/[\\/]/).pop() ?? inspectInfo?.filePath ?? "";

  return (
    <div className="h-full flex flex-col gap-4 view-enter">
      {/* Top title bar */}
      <PanelHeader
        onBack={onBack}
        backTitle={t("back")}
        title={t("mrpackTitle")}
        actions={
          inspectInfo ? (
            <button
              type="button"
              onClick={() => void handlePickFile()}
              className={BTN_SECONDARY_SM}
            >
              {t("mrpackChangeFile")}
            </button>
          ) : undefined
        }
      />

      <input
        ref={browserPackInputRef}
        type="file"
        accept=".mrpack,.zip"
        onChange={handleBrowserPackInput}
        className="hidden"
      />

      {inspecting ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2.5 text-[12.5px] text-(color:--text-muted)">
          <Loader2 className="w-5 h-5 animate-spin text-(color:--text-muted)" />
          <span>{t("mrpackInspecting")}</span>
        </div>
      ) : !inspectInfo ? (
        <ScrollArea
          className="flex-1 min-h-0"
          contentClassName="items-center justify-center p-2"
          trackInset={4}
          fadeEdges
        >
          <button
            type="button"
            onClick={() => void handlePickFile()}
            className="group w-full max-w-[420px] rounded-2xl border border-dashed border-(--border-default) hover:border-(--border-strong) bg-ink/[0.02] hover:bg-ink/[0.04] px-6 py-10 flex flex-col items-center justify-center text-center gap-3 transition-colors cursor-pointer"
          >
            <div className="w-12 h-12 rounded-2xl bg-ink/[0.05] group-hover:bg-ink/[0.08] border border-(--border-subtle) flex items-center justify-center text-(color:--text-secondary) group-hover:text-(color:--text-primary) transition-colors">
              <FileArchive className="w-5 h-5" />
            </div>

            <div className="space-y-1">
              <p className="text-[14px] font-medium text-(color:--text-primary)">
                {t("mrpackDropTitle")}
              </p>
              <p className="text-[12px] text-(color:--text-muted) leading-relaxed max-w-[290px]">
                {t("mrpackDropSubtitle")}
              </p>
            </div>

            <span className={`mt-1 ${BTN_PRIMARY}`}>
              <Upload className="w-3.5 h-3.5" />
              <span>{t("mrpackChooseFile")}</span>
            </span>
          </button>
        </ScrollArea>
      ) : (
        <>
          <ScrollArea
            className="flex-1 min-h-0"
            viewportClassName="pr-1"
            contentClassName="gap-4 mx-auto w-full max-w-[480px]"
            trackInset={4}
            fadeEdges
          >
            {/* Identity header: icon + accent + editable name & description */}
            <div className="flex items-stretch gap-4 shrink-0">
              <div className="flex flex-col items-center gap-2 shrink-0">
                <div className="relative group">
                  <button
                    type="button"
                    onClick={() => iconFileInputRef.current?.click()}
                    title={t("chooseIcon")}
                    className="relative rounded-[20px] border border-(--border-subtle) hover:border-(--border-strong) overflow-hidden block cursor-pointer transition-colors focus-visible:outline-none"
                  >
                    <InstanceAvatar
                      instance={{
                        name: name.trim() || inspectInfo.name,
                        loader: inspectInfo.loader,
                        iconAccent,
                        iconData,
                      }}
                      size="xl"
                    />
                    <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white">
                      <Upload className="w-5 h-5" />
                    </span>
                  </button>

                  {iconData && (
                    <button
                      type="button"
                      onClick={() => setIconData(null)}
                      title={t("removeImage")}
                      aria-label={t("removeImage")}
                      className="w-5 h-5 rounded-full bg-(--bg-recessed) border border-(--border-strong) text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center absolute -top-1.5 -right-1.5 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <input
                  ref={iconFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleIconPick}
                  className="hidden"
                />

                {!iconData && (
                  <AccentColorPicker
                    value={iconAccent}
                    onChange={setIconAccent}
                    size="sm"
                    placement="bottom-start"
                    ringOffsetClass="ring-offset-(color:--bg-panel)"
                  />
                )}
              </div>

              <div className="flex-1 min-w-0 flex flex-col gap-2">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={inspectInfo.name || t("name")}
                  className={INPUT_BASE}
                />
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t("descriptionPlaceholder")}
                  className="w-full flex-1 px-3 py-2 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) text-[12.5px] leading-relaxed text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong) resize-none transition-colors"
                />
              </div>
            </div>

            {/* Manifest breakdown card */}
            <div className="rounded-xl bg-(--bg-recessed) border border-(--border-subtle) divide-y divide-(--border-subtle)">
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0 text-[12px] text-(color:--text-secondary)">
                  <FileArchive className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                  <span className="font-mono truncate">{fileBaseName}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded border leading-none shrink-0 ${
                      isCurseForgeZip
                        ? "bg-[#f16436]/12 border-[#f16436]/25 text-[#f16436]"
                        : "bg-[#1bd96a]/10 border-[#1bd96a]/22 text-[#1bd96a] light:text-[#119c4d] light:border-[#119c4d]/25"
                    }`}
                  >
                    {isCurseForgeZip ? "CurseForge" : ".mrpack"}
                  </span>
                </div>
                {inspectInfo.versionId && (
                  <span className="text-[11px] font-mono text-(color:--text-muted) shrink-0">
                    v{inspectInfo.versionId}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 divide-x divide-(--border-subtle)">
                <div className="px-3.5 py-2.5 space-y-0.5">
                  <div className="text-[11px] text-(color:--text-muted)">
                    {t("minecraftVersion")}
                  </div>
                  <div className="text-[13px] font-mono tabular-nums text-(color:--text-primary)">
                    {inspectInfo.mcVersion}
                  </div>
                </div>

                <div className="px-3.5 py-2.5 space-y-0.5">
                  <div className="text-[11px] text-(color:--text-muted)">{t("loader")}</div>
                  <div className="text-[13px] text-(color:--text-primary) flex items-center gap-1.5 min-w-0">
                    <LoaderIcon
                      loader={inspectInfo.loader}
                      className="w-3.5 h-3.5 text-(color:--text-secondary) shrink-0"
                    />
                    <span className="truncate">
                      {inspectInfo.loader}
                      {inspectInfo.loaderVersion
                        ? ` ${inspectInfo.loaderVersion}`
                        : ""}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 divide-x divide-(--border-subtle)">
                <div className="px-3.5 py-2.5 space-y-0.5">
                  <div className="text-[11px] text-(color:--text-muted) flex items-center gap-1">
                    <Download className="w-3 h-3" />
                    <span>{t("mrpackFilesLabel")}</span>
                  </div>
                  <div className="text-[12.5px] font-mono tabular-nums text-(color:--text-primary)">
                    {inspectInfo.fileCount}
                    {inspectInfo.totalDownloadBytes > 0 && (
                      <span className="text-(color:--text-muted)">
                        {" "}
                        · {formatFileSize(inspectInfo.totalDownloadBytes)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="px-3.5 py-2.5 space-y-0.5">
                  <div className="text-[11px] text-(color:--text-muted) flex items-center gap-1">
                    <FolderCog className="w-3 h-3" />
                    <span>{t("mrpackOverridesLabel")}</span>
                  </div>
                  <div className="text-[12.5px] font-mono tabular-nums text-(color:--text-primary)">
                    {inspectInfo.overridesCount}
                  </div>
                </div>
              </div>
            </div>

            {/* Apply global Minecraft settings preset toggle */}
            <div className="rounded-xl bg-(--bg-recessed) border border-(--border-subtle) px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <SlidersHorizontal className="w-3.5 h-3.5 text-accent-text/80 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-medium text-(color:--text-primary) truncate">
                      {t("mcSettingsApplyOnCreate")}
                    </span>
                    {globalMcCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent-text text-[10px] font-mono tabular-nums leading-none shrink-0">
                        {globalMcCount}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-(color:--text-muted) truncate mt-0.5">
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
                  className="h-6.5 pl-2.5 pr-2 rounded-md bg-ink/[0.05] hover:bg-ink/[0.11] text-[11px] leading-none text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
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
            {needsCfKey && <CurseForgeApiKeySetup compact />}
          </ScrollArea>

          {/* Centered primary CTA */}
          <div className="shrink-0 flex items-center justify-center pt-1">
            <button
              type="button"
              disabled={needsCfKey}
              onClick={() => void handleStartImport()}
              className={`${BTN_PRIMARY} px-8 text-[13px] disabled:opacity-45 disabled:pointer-events-none`}
            >
              {t("mrpackImportBtn")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
