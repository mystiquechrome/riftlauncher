import type { ReactNode } from "react";
import { Plus } from "@/shared/ui/icons";
import {
  SolarFolderOpenIcon,
  SolarUploadIcon,
} from "@/shared/ui/SolarMenuIcons";
import { BTN_ICON_SM } from "@/shared/ui/ui";

interface ContentEmptyStateProps {
  icon: ReactNode;
  title: string;
  primaryLabel: string;
  primaryVariant?: "browse" | "folder";
  onPrimaryAction: () => void;
  onImportLocal?: () => void;
  importLocalLabel?: string;
  importLocalPending?: boolean;
}

export function ContentEmptyState({
  icon,
  title,
  primaryLabel,
  primaryVariant = "browse",
  onPrimaryAction,
  onImportLocal,
  importLocalLabel,
  importLocalPending = false,
}: ContentEmptyStateProps) {
  return (
    <div className="flex-1 min-h-[180px] flex flex-col items-center justify-center text-center px-6 py-8 view-enter">
      <div className="text-white/26 mb-2.5 flex items-center justify-center">
        {icon}
      </div>

      <p className="text-[13.5px] font-medium text-white/68 tracking-[-0.01em]">
        {title}
      </p>

      <div className="mt-3.5 flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={onPrimaryAction}
          className="h-8 px-3.5 rounded-xl bg-accent/[0.13] hover:bg-accent/[0.20] active:bg-accent/[0.26] border border-accent-text/[0.24] text-accent-text text-[12px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          {primaryVariant === "folder" ? (
            <SolarFolderOpenIcon active size={15} className="shrink-0" />
          ) : (
            <Plus className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{primaryLabel}</span>
        </button>

        {onImportLocal && (
          <button
            type="button"
            disabled={importLocalPending}
            onClick={onImportLocal}
            title={importLocalLabel}
            aria-label={importLocalLabel}
            className={BTN_ICON_SM}
          >
            <SolarUploadIcon size={15} strokeWidth={2.1} className="shrink-0" />
          </button>
        )}
      </div>
    </div>
  );
}
