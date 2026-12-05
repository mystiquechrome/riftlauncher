import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronRight, X } from "@/shared/ui/icons";
import { useT } from "@/app/store";

interface PickerTriggerProps {
  label: string;
  icon: ReactNode;
  value: ReactNode;
  open: boolean;
  onOpen: () => void;
  disabled?: boolean;
  tall?: boolean;
}

export function InstancePickerTrigger({
  label, icon, value, open, onOpen, disabled, tall,
}: PickerTriggerProps) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={disabled}
      onClick={(event) => {
        event.currentTarget.focus();
        onOpen();
      }}
      className={`flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-[13px] enabled:hover:bg-white/[0.035] focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-60 ${tall ? "min-h-15" : "min-h-12"}`}
    >
      <span aria-hidden="true" className="shrink-0 text-(--text-muted)">{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      <span className="min-w-0 text-right">{value}</span>
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-white/40" />
    </button>
  );
}

export const pickerIconButton = "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--text-muted) hover:bg-white/[0.07] hover:text-white disabled:cursor-default";

interface PickerDialogProps {
  title: string;
  onDismiss: () => void;
  actions?: ReactNode;
  controls?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function InstancePickerDialog({
  title, onDismiss, actions, controls, className = "", children,
}: PickerDialogProps) {
  const { t } = useT();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-picker-focus]")?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onDismiss();
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
      className="m-auto w-[420px] max-w-[calc(100%-2rem)] overflow-hidden rounded-2xl border border-(--border-default) bg-(--bg-elevated) p-0 text-(color:--text-primary) shadow-[0_24px_64px_rgba(0,0,0,0.72)] backdrop:bg-black/55 backdrop:backdrop-blur-[2px]"
    >
      <div className={`flex max-h-[76dvh] flex-col ${className}`}>
        <div className="shrink-0 px-4 pt-3.5 pb-3">
          <div className="flex items-center gap-1">
            <h2 id={titleId} className="mr-auto text-[15px] font-semibold tracking-tight">{title}</h2>
            {actions}
            <button type="button" onClick={onDismiss} aria-label={t("close")} title={t("close")} className={pickerIconButton}>
              <X className="size-4" />
            </button>
          </div>
          {controls && <div className="mt-3">{controls}</div>}
        </div>
        {children}
      </div>
    </dialog>
  );
}
