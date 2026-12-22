import type { ReactNode } from "react";
import { Plus } from "@/shared/ui/icons";
import { BTN_ICON_SM } from "@/shared/ui/ui";

interface ContentEmptyStateProps {
  icon: ReactNode;
  title: string;
  primaryLabel?: string;
  iconOnly?: boolean;
  onPrimaryAction?: () => void;
  secondaryAction?: {
    icon: ReactNode;
    label: string;
    onClick: () => void;
    disabled?: boolean;
  };
}

export function ContentEmptyState({
  icon,
  title,
  primaryLabel,
  iconOnly = false,
  onPrimaryAction,
  secondaryAction,
}: ContentEmptyStateProps) {
  return (
    <div className="flex-1 min-h-[180px] flex flex-col items-center justify-center text-center px-6 py-8 view-enter">
      <div className="text-(color:--text-muted)/55 mb-2.5 flex items-center justify-center">
        {icon}
      </div>

      <p className="text-[13.5px] font-medium text-(color:--text-secondary) tracking-[-0.01em]">
        {title}
      </p>

      {(onPrimaryAction || secondaryAction) && (
        <div className="mt-3.5 flex items-center justify-center gap-2">
          {onPrimaryAction && (
            <button
              type="button"
              onClick={onPrimaryAction}
              title={iconOnly ? primaryLabel : undefined}
              aria-label={iconOnly ? primaryLabel : undefined}
              className={`h-8 ${iconOnly ? "w-8" : "px-3.5"} rounded-xl bg-accent/[0.13] hover:bg-accent/[0.20] active:bg-accent/[0.26] border border-accent-text/[0.24] text-accent-text text-[12px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer`}
            >
              <Plus className="size-3.5 shrink-0" />
              {!iconOnly && primaryLabel && <span>{primaryLabel}</span>}
            </button>
          )}

          {secondaryAction && (
            <button
              type="button"
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
              title={secondaryAction.label}
              aria-label={secondaryAction.label}
              className={BTN_ICON_SM}
            >
              {secondaryAction.icon}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
