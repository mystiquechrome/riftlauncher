import type { ReactNode } from "react";
import { ArrowLeft, ChevronRight } from "@/shared/ui/icons";

interface PanelHeaderProps {
  onBack?: () => void;
  backTitle?: string;
  onIdentityClick?: () => void;
  identityTitle?: string;
  leading?: ReactNode;
  title: ReactNode;
  titleBadge?: ReactNode;
  subtitle?: ReactNode;
  /** Optional key + motion direction applied only to the identity slot (leading/title/subtitle). */
  identityKey?: string | number;
  identityMotion?: string;
  center?: ReactNode;
  actions?: ReactNode;
  bottom?: ReactNode;
  bottomClassName?: string;
  progress?: number | null;
  className?: string;
}

/** Canonical top header bar shared across all right-panel workspace views. */
export function PanelHeader({
  onBack,
  backTitle,
  onIdentityClick,
  identityTitle,
  leading,
  title,
  titleBadge,
  subtitle,
  identityKey,
  identityMotion,
  center,
  actions,
  bottom,
  bottomClassName = "",
  progress,
  className = "",
}: PanelHeaderProps) {
  const identityContent = (
    <>
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <h1 className="text-[16px] font-semibold tracking-tight text-(color:--text-primary) truncate leading-tight">
            {title}
          </h1>
          {titleBadge}
          {onIdentityClick && (
            <ChevronRight className="w-3.5 h-3.5 text-(color:--text-muted) opacity-0 -translate-x-0.5 group-hover:opacity-75 group-hover:translate-x-0 transition-all duration-150 shrink-0" />
          )}
        </div>
        {subtitle && (
          <div className="mt-0.5 text-[12px] text-(color:--text-muted) truncate leading-tight flex items-center gap-1.5">
            {subtitle}
          </div>
        )}
      </div>
    </>
  );

  const identityInner =
    identityKey !== undefined ? (
      <div
        key={identityKey}
        data-view-motion={identityMotion}
        className="flex items-center gap-3 min-w-0 flex-1"
      >
        {identityContent}
      </div>
    ) : (
      identityContent
    );

  const smoothXlSlot = Boolean(center && bottom && bottomClassName.trim() === "@xl:hidden");

  return (
    <header
      className={`relative pb-3.5 border-b border-(--border-subtle) shrink-0 ${className}`}
    >
      <div className="flex items-center justify-between gap-3 min-h-[36px]">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              title={backTitle}
              aria-label={backTitle}
              className="w-8 h-8 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          {onIdentityClick ? (
            <button
              type="button"
              onClick={onIdentityClick}
              aria-label={identityTitle}
              className="group flex items-center gap-3 min-w-0 flex-1 text-left transition-opacity active:opacity-75 cursor-pointer"
            >
              {identityInner}
            </button>
          ) : (
            identityInner
          )}
        </div>

        {center && (
          smoothXlSlot ? (
            <div className="panel-header-center-xl shrink-0">
              <div>{center}</div>
            </div>
          ) : (
            <div className="hidden @xl:flex items-center shrink-0">{center}</div>
          )
        )}

        {actions && (
          <div className="flex items-center gap-1.5 shrink-0">{actions}</div>
        )}
      </div>

      {bottom && (
        smoothXlSlot ? (
          <div className="panel-header-bottom-xl">
            <div>{bottom}</div>
          </div>
        ) : (
          <div className={`mt-3 ${bottomClassName}`}>{bottom}</div>
        )
      )}

      {progress !== null && progress !== undefined && (
        <div className="absolute left-0 right-0 -bottom-px h-[2px] bg-ink/[0.08] overflow-hidden">
          <div
            className="h-full bg-tone-info transition-[width] duration-300"
            style={{ width: `${Math.max(2, Math.min(100, progress))}%` }}
          />
        </div>
      )}
    </header>
  );
}
