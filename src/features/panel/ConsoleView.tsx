import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  Square,
  Terminal,
  Wrench,
  X,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import {
  formatFileSize,
  formatRelativeDate,
  type TranslationKey,
} from "@/shared/i18n";
import type { CrashDiagnosis, DiagnosisAction } from "@/shared/types";
import { stopInstanceSession } from "@/app/launch";
import { useLauncherStore, useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_DANGER_SM,
  BTN_ICON_SM,
  BTN_SECONDARY_SM,
  POPOVER_SURFACE,
  SEARCH_INPUT_SM,
  SEGMENT_TRACK,
  segmentTabClass,
} from "@/shared/ui/ui";

type LogLevel = "all" | "info" | "warn" | "error";

const LIVE_SOURCE = "__live__";

function classifyLogLine(line: string): "info" | "warn" | "error" {
  const upper = line.toUpperCase();
  if (
    upper.includes("ERROR") ||
    upper.includes("FATAL") ||
    upper.includes("EXCEPTION") ||
    upper.includes("EXITED WITH CODE")
  ) {
    return "error";
  }
  if (upper.includes("WARN")) {
    return "warn";
  }
  return "info";
}

function getDiagnosisTitleKey(code: string): TranslationKey {
  const key = `diagTitle_${code}` as TranslationKey;
  return key;
}

function getDiagnosisHintKey(code: string): TranslationKey {
  const key = `diagHint_${code}` as TranslationKey;
  return key;
}

function getActionLabelKey(action: DiagnosisAction): TranslationKey {
  switch (action) {
    case "increase_ram":
      return "diagActionIncreaseRam";
    case "repair_instance":
      return "diagActionRepair";
    case "open_mods":
      return "diagActionOpenMods";
    case "check_java":
      return "diagActionCheckJava";
    default:
      return "diagActionOpenSettings";
  }
}

export function ConsoleView() {
  const { t, lang } = useT();
  const selectedId = useLauncherStore((s) => s.selectedInstanceId);
  const sessions = useLauncherStore((s) => s.sessions);
  const lastRuns = useLauncherStore((s) => s.lastRuns);
  const closeConsole = useLauncherStore((s) => s.closeConsole);
  const openInstanceSettings = useLauncherStore((s) => s.openInstanceSettings);
  const setPanelMode = useLauncherStore((s) => s.setPanelMode);
  const setInstanceOverviewTab = useLauncherStore(
    (s) => s.setInstanceOverviewTab
  );
  const toggleProfileSettings = useLauncherStore(
    (s) => s.toggleProfileSettings
  );
  const pushToast = useLauncherStore((s) => s.pushToast);

  const { data: instances = [] } = useQuery({
    queryKey: ["instances"],
    queryFn: riftApi.listInstances,
  });

  const activeSession = selectedId ? sessions[selectedId] : undefined;
  const lastRun = selectedId ? lastRuns[selectedId] : undefined;
  const currentInstance = instances.find((i) => i.id === selectedId) ?? null;

  const hasLiveLogs = Boolean(
    activeSession || (lastRun && lastRun.logs.length > 0)
  );

  const {
    data: diskFiles = [],
    isFetching: loadingDiskFiles,
    refetch: refetchDiskFiles,
  } = useQuery({
    queryKey: ["instance-log-files", selectedId],
    queryFn: () => riftApi.listInstanceLogFiles(selectedId!),
    enabled: Boolean(selectedId),
    staleTime: 10_000,
  });

  const [selectedSource, setSelectedSource] = useState<string>(
    hasLiveLogs ? LIVE_SOURCE : ""
  );
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [diagExpanded, setDiagExpanded] = useState(true);
  const sourceMenuRef = useRef<HTMLDivElement>(null);

  // Pick a sensible default log source when switching instances or when disk files load
  useEffect(() => {
    setSourceMenuOpen(false);
    if (hasLiveLogs) {
      setSelectedSource(LIVE_SOURCE);
      return;
    }
    if (diskFiles.length > 0) {
      setSelectedSource((prev) => {
        if (prev && diskFiles.some((f) => f.relativePath === prev)) {
          return prev;
        }
        return diskFiles[0].relativePath;
      });
    } else {
      setSelectedSource(LIVE_SOURCE);
    }
  }, [selectedId, hasLiveLogs, diskFiles]);

  // Close source selector on outside click / Escape
  useEffect(() => {
    if (!sourceMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!sourceMenuRef.current?.contains(e.target as Node)) {
        setSourceMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSourceMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [sourceMenuOpen]);

  const isViewingDisk =
    Boolean(selectedSource) && selectedSource !== LIVE_SOURCE;

  const {
    data: diskLogContent,
    isFetching: loadingDiskContent,
    refetch: refetchDiskContent,
  } = useQuery({
    queryKey: ["instance-log-content", selectedId, selectedSource],
    queryFn: () => riftApi.readInstanceLogFile(selectedId!, selectedSource),
    enabled: Boolean(selectedId && isViewingDisk),
    staleTime: 5_000,
  });

  const liveLogs = activeSession?.logs ?? lastRun?.logs ?? [];
  const logs = isViewingDisk ? (diskLogContent?.lines ?? []) : liveLogs;

  // Analyze live/lastRun logs automatically when finished or errors appear
  const liveAnalysisInput = useMemo(() => {
    if (isViewingDisk || liveLogs.length === 0) return "";
    // Send tail up to 600 lines for instant analysis
    const slice =
      liveLogs.length > 600 ? liveLogs.slice(liveLogs.length - 600) : liveLogs;
    return slice.join("\n");
  }, [isViewingDisk, liveLogs]);

  const { data: liveDiagnostics = [] } = useQuery({
    queryKey: [
      "analyze-live-logs",
      selectedId,
      liveLogs.length,
      lastRun?.finishedAt ?? 0,
    ],
    queryFn: () => riftApi.analyzeLogText(liveAnalysisInput),
    enabled:
      !isViewingDisk &&
      liveAnalysisInput.length > 0 &&
      (!activeSession || liveLogs.some((l) => classifyLogLine(l) === "error")),
    staleTime: 30_000,
  });

  const diagnostics: CrashDiagnosis[] = isViewingDisk
    ? (diskLogContent?.diagnostics ?? [])
    : liveDiagnostics;

  const titleName =
    activeSession?.instanceName ??
    lastRun?.instanceName ??
    currentInstance?.name ??
    "rift";

  const crashFiles = useMemo(
    () => diskFiles.filter((f) => f.kind === "crash"),
    [diskFiles]
  );
  const latestFile = useMemo(
    () => diskFiles.find((f) => f.kind === "latest") ?? null,
    [diskFiles]
  );
  const otherDiskFiles = useMemo(
    () => diskFiles.filter((f) => f.kind === "log" || f.kind === "archived"),
    [diskFiles]
  );

  const selectedFileMeta = useMemo(
    () => diskFiles.find((f) => f.relativePath === selectedSource) ?? null,
    [diskFiles, selectedSource]
  );

  const [search, setSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState<LogLevel>("all");
  const [autoScroll, setAutoScroll] = useState(true);
  const [uploading, setUploading] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((line) => {
      if (levelFilter !== "all" && classifyLogLine(line) !== levelFilter) {
        return false;
      }
      if (q && !line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, search, levelFilter]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onScroll = () => {
      const distanceFromBottom =
        vp.scrollHeight - vp.scrollTop - vp.clientHeight;
      setAutoScroll(distanceFromBottom < 32);
    };
    vp.addEventListener("scroll", onScroll, { passive: true });
    return () => vp.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    if (isViewingDisk && selectedFileMeta?.kind === "crash") {
      // Crash reports show root cause at top
      vp.scrollTop = 0;
      setAutoScroll(false);
      return;
    }
    if (autoScroll) {
      vp.scrollTop = vp.scrollHeight;
    }
  }, [
    filteredLogs.length,
    autoScroll,
    isViewingDisk,
    selectedSource,
    selectedFileMeta?.kind,
  ]);

  const scrollToBottom = () => {
    const vp = viewportRef.current;
    if (!vp) return;
    vp.scrollTop = vp.scrollHeight;
    setAutoScroll(true);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(logs.join("\n"));
      pushToast(t("logsCopied"));
    } catch {
      pushToast(t("failedToCopy"), "error");
    }
  };

  const handleUploadMclogs = async () => {
    if (logs.length === 0 || uploading) return;
    setUploading(true);
    try {
      const url = await riftApi.uploadLogToMclogs(logs.join("\n"));
      await navigator.clipboard.writeText(url).catch(() => undefined);
      pushToast(t("mclogsUploaded"));
    } catch (err) {
      pushToast(err, "error");
    } finally {
      setUploading(false);
    }
  };

  const handleRefreshLogs = () => {
    void refetchDiskFiles();
    if (isViewingDisk) {
      void refetchDiskContent();
    }
  };

  const handleDiagnosisAction = (action: DiagnosisAction) => {
    if (!currentInstance) return;
    if (action === "open_mods") {
      setInstanceOverviewTab("mods");
      setPanelMode("overview");
    } else if (action === "check_java") {
      toggleProfileSettings();
    } else {
      // increase_ram, repair_instance, open_settings -> instance settings
      openInstanceSettings(currentInstance.id, "general");
    }
  };

  const currentSourceLabel = isViewingDisk
    ? (selectedFileMeta?.fileName ?? selectedSource.split("/").pop() ?? "log")
    : t("logsSourceLive");

  return (
    <div className="h-full flex flex-col">
      {/* Clean top bar with arrow-only back and inline Stop button */}
      <PanelHeader
        onBack={closeConsole}
        backTitle={`${t("back")} (Esc)`}
        title={t("console")}
        titleBadge={
          !isViewingDisk && !activeSession && lastRun && lastRun.exitCode !== 0 ? (
            <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-tone-danger text-[10.5px] font-mono whitespace-nowrap shrink-0">
              exit {lastRun.exitCode}
            </span>
          ) : undefined
        }
        subtitle={
          <span className="inline-flex items-center gap-1.5 truncate">
            <span className="truncate">{titleName}</span>
            <span className="text-(color:--text-muted)/40">·</span>
            <span className="font-mono tabular-nums">{filteredLogs.length}</span>
          </span>
        }
        actions={
          <div className="flex items-center justify-end gap-1.5">
            {activeSession && (
              <button
                type="button"
                onClick={() => stopInstanceSession(activeSession.instanceId)}
                className={BTN_DANGER_SM}
              >
                <Square className="w-2.5 h-2.5 fill-current shrink-0" />
                <span>
                  {activeSession.status === "preparing"
                    ? t("cancelLaunch")
                    : t("stop")}
                </span>
              </button>
            )}
            {currentInstance && (
              <button
                type="button"
                onClick={() => riftApi.openFolder(`${currentInstance.path}/logs`)}
                title={t("openLogsFolder")}
                aria-label={t("openLogsFolder")}
                className={BTN_SECONDARY_SM}
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden @[640px]:inline">
                  {t("openLogsFolder")}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={logs.length === 0 || uploading}
              onClick={() => void handleUploadMclogs()}
              title={t("uploadMclogs")}
              aria-label={t("uploadMclogs")}
              className={BTN_SECONDARY_SM}
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden @[580px]:inline">
                {uploading ? t("uploading") : "mclo.gs"}
              </span>
            </button>
            <button
              type="button"
              disabled={logs.length === 0}
              onClick={() => void handleCopy()}
              title={t("copy")}
              aria-label={t("copy")}
              className={BTN_SECONDARY_SM}
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden @[480px]:inline">{t("copy")}</span>
            </button>
          </div>
        }
      />

      {/* Source selector + Filter & search bar */}
      <div className="py-2.5 flex flex-wrap items-center gap-2 border-b border-(--border-subtle) shrink-0">
        {/* Disk / Live log source dropdown */}
        <div ref={sourceMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setSourceMenuOpen((v) => !v)}
            className={`h-8 px-2.5 rounded-xl border text-[11.5px] font-medium flex items-center gap-1.5 max-w-[230px] transition-colors cursor-pointer ${
              selectedFileMeta?.kind === "crash"
                ? "bg-red-500/12 border-red-500/25 text-tone-danger hover:bg-red-500/18"
                : "bg-(--bg-control) border-(--border-subtle) text-(color:--text-primary) hover:bg-(--bg-selected) hover:border-(--border-default)"
            }`}
          >
            {!isViewingDisk ? (
              <Terminal className="w-3 h-3 text-accent-text shrink-0" />
            ) : selectedFileMeta?.kind === "crash" ? (
              <AlertTriangle className="w-3 h-3 text-tone-danger-icon shrink-0" />
            ) : (
              <FileText className="w-3 h-3 text-(color:--text-muted) shrink-0" />
            )}
            <span className="truncate font-mono">{currentSourceLabel}</span>
            {crashFiles.length > 0 && selectedFileMeta?.kind !== "crash" && (
              <span className="w-1.5 h-1.5 rounded-full bg-tone-danger-icon shrink-0" />
            )}
            <ChevronDown
              className={`w-3 h-3 text-(color:--text-muted) shrink-0 transition-transform ${
                sourceMenuOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {sourceMenuOpen && (
            <div className={`absolute left-0 top-full mt-1.5 z-30 w-[min(300px,100cqw)] ${POPOVER_SURFACE}`}>
              <div className="max-h-[min(300px,calc(100vh-190px))] overflow-y-auto rift-scroll-viewport space-y-1">
                {hasLiveLogs && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSource(LIVE_SOURCE);
                      setSourceMenuOpen(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-[7px] text-left flex items-center justify-between gap-2 text-[12px] transition-colors cursor-pointer ${
                      !isViewingDisk
                        ? "bg-(--bg-selected) text-(color:--text-primary)"
                        : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          activeSession
                            ? activeSession.status === "running"
                              ? "bg-tone-success animate-pulse"
                              : "bg-tone-info animate-pulse"
                            : lastRun && lastRun.exitCode !== 0
                              ? "bg-tone-danger-icon"
                              : "bg-ink/40"
                        }`}
                      />
                      <span className="truncate">{t("logsSourceLive")}</span>
                    </span>
                    <span className="text-[10.5px] font-mono text-(color:--text-muted) tabular-nums shrink-0">
                      {liveLogs.length}
                    </span>
                  </button>
                )}

                {latestFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSource(latestFile.relativePath);
                      setSourceMenuOpen(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-[7px] text-left flex items-center justify-between gap-2 text-[12px] transition-colors cursor-pointer ${
                      selectedSource === latestFile.relativePath
                        ? "bg-(--bg-selected) text-(color:--text-primary)"
                        : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileText className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
                      <span className="truncate font-mono">
                        {latestFile.fileName}
                      </span>
                    </span>
                    <span className="text-[10.5px] text-(color:--text-muted) tabular-nums shrink-0">
                      {formatFileSize(latestFile.sizeBytes)}
                    </span>
                  </button>
                )}

                {crashFiles.length > 0 && (
                  <div className="pt-1">
                    <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-tone-danger/85 flex items-center justify-between">
                      <span>{t("logsSourceCrashReports")}</span>
                      <span className="tabular-nums">{crashFiles.length}</span>
                    </div>
                    <div className="space-y-0.5">
                      {crashFiles.map((f) => (
                        <button
                          key={f.relativePath}
                          type="button"
                          onClick={() => {
                            setSelectedSource(f.relativePath);
                            setSourceMenuOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-[7px] text-left flex items-center justify-between gap-2 text-[11.5px] transition-colors cursor-pointer ${
                            selectedSource === f.relativePath
                              ? "bg-red-500/18 text-tone-danger-strong"
                              : "text-tone-danger hover:bg-red-500/10 hover:text-tone-danger-strong"
                          }`}
                        >
                          <span className="truncate font-mono">
                            {f.fileName}
                          </span>
                          <span className="text-[10px] text-tone-danger/70 tabular-nums shrink-0">
                            {formatRelativeDate(f.modifiedAt, lang)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {otherDiskFiles.length > 0 && (
                  <div className="pt-1">
                    <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-(color:--text-muted)/80">
                      {t("logsSourceArchived")}
                    </div>
                    <div className="space-y-0.5">
                      {otherDiskFiles.map((f) => (
                        <button
                          key={f.relativePath}
                          type="button"
                          onClick={() => {
                            setSelectedSource(f.relativePath);
                            setSourceMenuOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-[7px] text-left flex items-center justify-between gap-2 text-[11.5px] transition-colors cursor-pointer ${
                            selectedSource === f.relativePath
                              ? "bg-(--bg-selected) text-(color:--text-primary)"
                              : "text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                          }`}
                        >
                          <span className="truncate font-mono">
                            {f.fileName}
                          </span>
                          <span className="text-[10px] text-(color:--text-muted) tabular-nums shrink-0">
                            {formatFileSize(f.sizeBytes)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!hasLiveLogs && diskFiles.length === 0 && (
                  <div className="px-2.5 py-4 text-center text-[11.5px] text-(color:--text-muted)">
                    {t("logsNoDiskFiles")}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleRefreshLogs}
          disabled={loadingDiskFiles || loadingDiskContent}
          title={t("logsRefreshList")}
          aria-label={t("logsRefreshList")}
          className={BTN_ICON_SM}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${
              loadingDiskFiles || loadingDiskContent ? "animate-spin" : ""
            }`}
          />
        </button>

        <div className="relative flex-1 min-w-[140px]">
          <Search className="w-3.5 h-3.5 text-(color:--text-muted)/60 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("searchLogsPlaceholder")}
            className={`w-full ${SEARCH_INPUT_SM} pl-8 pr-7`}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className={`${SEGMENT_TRACK} shrink-0`}>
          {(
            [
              { id: "all", label: t("levelAll") },
              { id: "info", label: t("levelInfo") },
              { id: "warn", label: t("levelWarn") },
              { id: "error", label: t("levelError") },
            ] as const
          ).map((lvl) => {
            const active = levelFilter === lvl.id;
            const customTone =
              active && lvl.id === "error"
                ? "!bg-red-500/18 !text-tone-danger-strong !shadow-none"
                : active && lvl.id === "warn"
                  ? "!bg-amber-500/18 !text-tone-warn-strong !shadow-none"
                  : "";
            return (
              <button
                key={lvl.id}
                type="button"
                onClick={() => setLevelFilter(lvl.id)}
                className={`${segmentTabClass(active, "sm")} ${customTone}`}
              >
                {lvl.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Automatic Crash & Error Diagnostics Card */}
      {diagnostics.length > 0 && (
        <div className="mt-2.5 rounded-xl bg-red-500/[0.08] border border-red-500/25 overflow-hidden shrink-0 view-enter">
          <button
            type="button"
            onClick={() => setDiagExpanded((v) => !v)}
            className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-ink/[0.025] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="w-4 h-4 text-tone-danger-icon shrink-0" />
              <span className="text-[12px] font-semibold text-tone-danger-strong">
                {t("diagHeading")}
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-red-500/18 text-tone-danger-strong text-[10.5px] font-mono tabular-nums">
                {diagnostics.length}
              </span>
            </div>
            {diagExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-tone-danger/70 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-tone-danger/70 shrink-0" />
            )}
          </button>

          {diagExpanded && (
            <div className="px-3.5 pb-3 pt-0.5 space-y-2 border-t border-red-500/15 max-h-[min(220px,34vh)] overflow-y-auto rift-scroll-viewport">
              {diagnostics.map((diag, idx) => (
                <div
                  key={`${diag.code}-${idx}`}
                  className="pt-2 first:pt-1.5 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[12.5px] font-medium ${
                          diag.severity === "warning"
                            ? "text-tone-warn-strong"
                            : "text-tone-danger-strong"
                        }`}
                      >
                        {t(getDiagnosisTitleKey(diag.code))}
                      </span>
                      {diag.suspects.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {diag.suspects.map((s) => (
                            <span
                              key={s}
                              className="px-1.5 py-0.5 rounded bg-ink/[0.08] border border-(--border-subtle) text-[10.5px] font-mono text-(color:--text-primary)"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <p className="text-[11.5px] text-(color:--text-secondary) leading-relaxed">
                      {t(getDiagnosisHintKey(diag.code))}
                    </p>
                    {diag.detail && (
                      <div className="text-[11px] font-mono text-tone-danger bg-(--bg-recessed) border border-(--border-subtle) rounded-lg px-2.5 py-1 truncate select-text">
                        {diag.detail}
                      </div>
                    )}
                  </div>

                  {diag.suggestedAction && currentInstance && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDiagnosisAction(diag.suggestedAction!)
                      }
                      className="h-7 px-2.5 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] text-[11.5px] font-medium text-(color:--text-primary) inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                    >
                      <Wrench className="w-3 h-3 text-accent-text" />
                      <span>{t(getActionLabelKey(diag.suggestedAction))}</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Truncation info banner for very large disk logs */}
      {isViewingDisk && diskLogContent?.truncated && (
        <div className="mt-2 px-2.5 py-1 rounded-lg bg-ink/[0.03] border border-(--border-subtle) text-[11px] text-(color:--text-muted) flex items-center justify-between gap-2 shrink-0">
          <span>
            {t("logsTruncatedNotice")}{" "}
            <span className="font-mono tabular-nums text-(color:--text-secondary)">
              {diskLogContent.totalLines}
            </span>{" "}
            {t("logsLinesUnit")}
          </span>
          <span className="font-mono tabular-nums">
            {formatFileSize(diskLogContent.sizeBytes)}
          </span>
        </div>
      )}

      {/* Flat console log viewport */}
      <div className="relative flex-1 min-h-0 overflow-hidden flex flex-col">
        <ScrollArea
          className="flex-1 min-h-0"
          viewportRef={viewportRef}
          viewportClassName="py-3 pl-1.5 pr-2"
          trackInset={4}
        >
          <div className="font-mono text-[12px] leading-relaxed select-text">
            {isViewingDisk && loadingDiskContent && logs.length === 0 ? (
              <div className="flex items-center gap-2 text-(color:--text-muted) py-4">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{t("logsLoadingFile")}</span>
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="text-(color:--text-muted)/60">{t("logsEmpty")}</div>
            ) : (
              filteredLogs.map((line, i) => {
                const match = line.match(/^(\[\d{2}:\d{2}:\d{2}\])\s*(.*)$/);
                const level = classifyLogLine(line);
                const textColor =
                  level === "error"
                    ? "text-tone-danger"
                    : level === "warn"
                      ? "text-tone-warn"
                      : "text-(color:--text-secondary)";
                const rowBg =
                  level === "error"
                    ? "bg-red-500/[0.07] px-1.5 -mx-1.5 rounded"
                    : level === "warn"
                      ? "bg-amber-500/[0.06] px-1.5 -mx-1.5 rounded"
                      : "";

                return (
                  <div
                    key={i}
                    className={`whitespace-pre-wrap break-words py-0.5 ${rowBg}`}
                  >
                    {match ? (
                      <>
                        <span className="text-(color:--text-muted)/65 tabular-nums mr-2">
                          {match[1]}
                        </span>
                        <span className={textColor}>{match[2]}</span>
                      </>
                    ) : (
                      <span className={textColor}>{line}</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </ScrollArea>

        {!autoScroll && filteredLogs.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center pb-2">
            <div
              aria-hidden="true"
              className="console-bottom-blur pointer-events-none absolute bottom-0 left-0 right-0 mx-auto w-[min(210px,100%)] h-[66px]"
            />
            <button
              type="button"
              onClick={scrollToBottom}
              className="bottom-pill-enter console-bottom-pill group pointer-events-auto relative h-8 px-3.5 rounded-full text-[11.5px] font-medium text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5 transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0.5" />
              <span>{t("scrollToBottom")}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
