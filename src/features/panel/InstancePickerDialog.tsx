import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, X } from "@/shared/ui/icons";
import { MODAL_BACKDROP, MODAL_CARD } from "@/shared/ui/ui";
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
      className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-4 py-2 text-[13px] transition-colors enabled:hover:bg-ink/[0.04] focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-60 ${tall ? "min-h-15" : "min-h-12"}`}
    >
      <span aria-hidden="true" className="shrink-0 text-(color:--text-muted)">{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      <span className="min-w-0 text-right">{value}</span>
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-(color:--text-muted)/75" />
    </button>
  );
}

export const pickerIconButton = "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(color:--text-muted) hover:bg-ink/[0.07] hover:text-(color:--text-primary) disabled:cursor-default";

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
  const dialogRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>("[data-picker-focus]")?.focus();
    return () => {
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onDismiss]);

  return createPortal(
    <div onClick={onDismiss} className={MODAL_BACKDROP}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className={`${MODAL_CARD} w-[420px] max-w-full overflow-hidden text-(color:--text-primary) popover-enter`}
      >
        <div className={`flex max-h-[calc(76dvh/var(--app-preview-ratio,1))] flex-col ${className}`}>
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
      </div>
    </div>,
    document.body
  );
}
