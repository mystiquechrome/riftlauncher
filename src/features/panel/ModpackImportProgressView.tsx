import { Loader2, Package, X } from "@/shared/ui/icons";
import type { ModLoader, ModpackImportProgressEvent } from "@/shared/types";
import { useT } from "@/app/store";
import { LoaderIcon } from "@/shared/ui/LoaderIcon";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import { BTN_SECONDARY_SM } from "@/shared/ui/ui";

interface ModpackImportProgressViewProps {
  title: string;
  subtitle?: string | null;
  iconSrc?: string | null;
  loader?: ModLoader | null;
  progress: ModpackImportProgressEvent | null;
  cancelling: boolean;
  canGoBack?: boolean;
  onBack?: () => void;
  onCancel: () => void;
}

export function ModpackImportProgressView({
  title,
  subtitle,
  iconSrc,
  loader,
  progress,
  cancelling,
  canGoBack = false,
  onBack,
  onCancel,
}: ModpackImportProgressViewProps) {
  const { t } = useT();

  const stageLabel = (() => {
    if (cancelling) return t("importCancelling");
    switch (progress?.stage) {
      case "downloading_pack":
        return t("importStageDownloadingPack");
      case "extracting":
        return t("importStageExtracting");
      case "downloading_files":
        return t("importStageDownloadingFiles");
      case "resolving_metadata":
        return t("importStageMetadata");
      case "finalizing":
      case "done":
        return t("importStageFinalizing");
      default:
        return t("importStageResolving");
    }
  })();

  const pct = Math.max(0, Math.min(100, Math.round(progress?.progress ?? 2)));
  const showFileCounter =
    (progress?.totalFiles ?? 0) > 0 &&
    (progress?.stage === "downloading_files" ||
      progress?.stage === "resolving_metadata" ||
      progress?.stage === "finalizing" ||
      progress?.stage === "done");

  return (
    <div className="h-full flex flex-col view-enter">
      {canGoBack && onBack && (
        <PanelHeader
          onBack={onBack}
          backTitle={t("back")}
          title={t("modpackInstalling")}
        />
      )}

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6">
        <div className="w-full max-w-[390px] space-y-5">
          {/* Identity */}
          <div className="flex items-center gap-3.5">
            {iconSrc ? (
              <img
                src={iconSrc}
                alt={title}
                className="w-14 h-14 rounded-2xl object-cover border border-(--border-default) shrink-0 bg-(--bg-recessed)"
              />
            ) : (
              <div className="w-14 h-14 rounded-2xl bg-ink/[0.045] border border-(--border-subtle) flex items-center justify-center shrink-0 text-(color:--text-muted)">
                {loader ? (
                  <LoaderIcon loader={loader} className="w-6 h-6" />
                ) : (
                  <Package className="w-6 h-6" />
                )}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <h3 className="text-[15.5px] font-semibold text-(color:--text-primary) truncate leading-tight">
                {title}
              </h3>
              {subtitle && (
                <p className="text-[12px] text-(color:--text-muted) font-mono tabular-nums truncate mt-1">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          {/* Progress bar + stage metadata */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="flex items-center gap-1.5 text-(color:--text-secondary) min-w-0 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-(color:--text-muted) shrink-0" />
                <span className="truncate">{stageLabel}</span>
              </span>
              <span className="font-mono tabular-nums text-(color:--text-secondary) shrink-0">
                {showFileCounter
                  ? `${progress!.completedFiles} / ${progress!.totalFiles}`
                  : `${pct}%`}
              </span>
            </div>

            <div
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 w-full rounded-full bg-ink/[0.07] overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-accent-text transition-[width] duration-150 ease-out"
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            </div>

            <div className="h-4 flex items-center justify-between gap-2 text-[11px] font-mono text-(color:--text-muted)/80">
              <span className="truncate">
                {progress?.currentFile ?? ""}
              </span>
              {showFileCounter && (
                <span className="tabular-nums shrink-0">{pct}%</span>
              )}
            </div>
          </div>

          {/* Cancel action */}
          <div className="flex justify-center pt-1">
            <button
              type="button"
              disabled={cancelling}
              onClick={onCancel}
              className={`${BTN_SECONDARY_SM} disabled:opacity-45`}
            >
              <X className="w-3.5 h-3.5" />
              <span>{cancelling ? t("importCancelling") : t("cancel")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
