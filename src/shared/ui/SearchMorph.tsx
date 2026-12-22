import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { MagnifierIcon } from "@solar-icons/react/linear/magnifier";
import { Search, X } from "@/shared/ui/icons";
import { useT } from "@/app/store";

export interface InlineSearchMorphProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  title?: string;
  /** "sm" = 32px (matches BTN_ICON_SM / PanelHeader), "md" = 34px (matches profile hero buttons). */
  size?: "sm" | "md";
  variant?: "default" | "ghost";
  /** Optional CSS width value when expanded, e.g. "min(248px, 48cqw)". */
  expandedWidth?: string;
  /** Optional extra controls rendered between the input and close button (e.g. match counter). */
  suffix?: ReactNode;
  onInputKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}

/**
 * Smooth inline morphing search capsule: collapses to a compact search icon button and
 * expands horizontally into a recessed search field with zero layout jitter.
 */
export function InlineSearchMorph({
  open,
  onOpenChange,
  value,
  onChange,
  placeholder,
  ariaLabel,
  title,
  size = "sm",
  variant = "default",
  expandedWidth,
  suffix,
  onInputKeyDown,
  className = "",
}: InlineSearchMorphProps) {
  const { t } = useT();
  const inputId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreFocusRef = useRef(false);

  const label = ariaLabel ?? placeholder;

  useLayoutEffect(() => {
    if (open) {
      inputRef.current?.focus({ preventScroll: true });
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [open]);

  function close(restoreFocus: boolean) {
    restoreFocusRef.current = restoreFocus;
    onChange("");
    onOpenChange(false);
  }

  return (
    <div
      role="search"
      data-open={open ? "true" : "false"}
      data-size={size}
      data-variant={variant}
      style={
        expandedWidth
          ? ({ "--search-morph-open-width": expandedWidth } as React.CSSProperties)
          : undefined
      }
      className={`search-morph shrink-0 ${className}`}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            inputRef.current?.focus({ preventScroll: true });
          } else {
            onOpenChange(true);
          }
        }}
        title={title ?? label}
        aria-label={label}
        aria-controls={inputId}
        aria-expanded={open}
        className="search-morph-trigger inline-flex shrink-0 items-center justify-center transition-colors cursor-pointer focus-visible:outline-none text-(color:--text-muted) hover:text-(color:--text-primary)"
      >
        {variant === "ghost" ? (
          <MagnifierIcon aria-hidden="true" strokeWidth={1.8} className="size-5" />
        ) : (
          <Search aria-hidden="true" className={size === "md" ? "size-4" : "size-3.5"} />
        )}
      </button>

      <div
        id={inputId}
        aria-hidden={!open}
        inert={!open}
        className="search-morph-body"
      >
        <input
          ref={inputRef}
          type="text"
          inputMode="search"
          autoComplete="off"
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              close(true);
              return;
            }
            onInputKeyDown?.(event);
          }}
          className="min-w-0 flex-1 h-full bg-transparent text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/70 focus:outline-none pr-1"
        />

        {suffix}

        <button
          type="button"
          onClick={() => close(true)}
          title={t("close")}
          aria-label={t("close")}
          className="size-6 shrink-0 rounded-[7px] hover:bg-ink/[0.1] text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
