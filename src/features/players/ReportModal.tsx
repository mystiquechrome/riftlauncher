import { useState } from "react";
import { createPortal } from "react-dom";
import { ShieldAlert, X } from "@/shared/ui/icons";
import {
  BTN_PRIMARY,
  BTN_SECONDARY_SM,
  MODAL_BACKDROP,
  MODAL_CARD,
} from "@/shared/ui/ui";
import { useLauncherStore, useT } from "@/app/store";
import { useSocialStore } from "@/features/players/socialStore";
import type { ReportTargetType } from "@/features/players/types";

interface ReportModalProps {
  targetType: ReportTargetType;
  targetId: string;
  targetLabel?: string;
  onClose: () => void;
}

const REASONS = ["spam", "harassment", "nsfw", "scam", "other"] as const;

export function ReportModal({
  targetType,
  targetId,
  targetLabel,
  onClose,
}: ReportModalProps) {
  const { t } = useT();
  const reportContent = useSocialStore((s) => s.reportContent);
  const pushToast = useLauncherStore((s) => s.pushToast);

  const [reason, setReason] = useState<(typeof REASONS)[number]>("spam");
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const reasonLabel = (r: (typeof REASONS)[number]) => {
    switch (r) {
      case "spam":
        return t("reportReasonSpam");
      case "harassment":
        return t("reportReasonHarassment");
      case "nsfw":
        return t("reportReasonNsfw");
      case "scam":
        return t("reportReasonScam");
      default:
        return t("reportReasonOther");
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    const ok = await reportContent({
      targetType,
      targetId,
      reason,
      details,
    });
    setSubmitting(false);
    if (ok) {
      pushToast(t("reportSentToast"));
      onClose();
    } else {
      pushToast(t("reportFailedToast"), "error");
    }
  };

  return createPortal(
    <div
      className={`${MODAL_BACKDROP} z-[1000]`}
      role="dialog"
      aria-modal="true"
      aria-label={t("reportTitle")}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`${MODAL_CARD} w-[min(420px,calc(100vw-32px))] p-5 flex flex-col gap-4`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-[9px] bg-red-500/12 text-tone-danger flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-(color:--text-primary) leading-tight">
                {t("reportTitle")}
              </h2>
              {targetLabel && (
                <p className="text-[11.5px] text-(color:--text-muted) truncate mt-0.5">
                  {targetLabel}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="w-7 h-7 rounded-lg hover:bg-ink/[0.06] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {REASONS.map((r) => {
            const active = reason === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className={`h-7 px-3 rounded-[9px] text-[12px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-red-500/16 text-tone-danger-strong ring-1 ring-red-500/35"
                    : "bg-ink/[0.05] text-(color:--text-secondary) hover:bg-ink/[0.09] hover:text-(color:--text-primary)"
                }`}
              >
                {reasonLabel(r)}
              </button>
            );
          })}
        </div>

        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder={t("reportDetailsPlaceholder")}
          className="w-full rounded-[10px] bg-(--bg-recessed) border border-(--border-subtle) px-3 py-2 text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 resize-none outline-none focus:border-accent/55"
        />

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className={BTN_SECONDARY_SM}
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={submitting}
            className={`${BTN_PRIMARY} h-8 px-4 text-[12px] disabled:opacity-60`}
          >
            {t("reportSubmit")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
