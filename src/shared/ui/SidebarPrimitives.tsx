import type {
  ComponentProps,
  DragEventHandler,
  PointerEventHandler,
  ReactNode,
} from "react";
import { Search, X } from "@/shared/ui/icons";

interface SidebarShellProps {
  children: ReactNode;
  className?: string;
  onDragOver?: DragEventHandler<HTMLElement>;
  onDragLeave?: DragEventHandler<HTMLElement>;
  onDrop?: DragEventHandler<HTMLElement>;
  onPointerEnter?: PointerEventHandler<HTMLElement>;
  onPointerMove?: PointerEventHandler<HTMLElement>;
  onPointerLeave?: PointerEventHandler<HTMLElement>;
}

/** Inner layout container shared by every navigation sidebar (surface lives on the persistent island in App.tsx). */
export function SidebarShell({
  children,
  className = "",
  onDragOver,
  onDragLeave,
  onDrop,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
}: SidebarShellProps) {
  return (
    <aside
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onPointerEnter={onPointerEnter}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className={`w-full h-full flex flex-col p-2.5 select-none overflow-hidden ${className}`}
    >
      {children}
    </aside>
  );
}

interface SidebarHeaderProps {
  title: string;
  count?: number | string;
  countAccent?: boolean;
  actions?: ReactNode;
}

/** Standardized uppercase 11px sidebar header with mono count and trailing actions. */
export function SidebarHeader({
  title,
  count,
  countAccent = false,
  actions,
}: SidebarHeaderProps) {
  return (
    <div className="h-7 px-1 mb-2 flex items-center justify-between gap-2 shrink-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted) truncate">
          {title}
        </span>
        {count !== undefined && (
          <span
            className={`text-[10.5px] font-mono tabular-nums ${
              countAccent ? "text-accent-text" : "text-(color:--text-muted)/60"
            }`}
          >
            {count}
          </span>
        )}
      </div>
      {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
    </div>
  );
}

export type SidebarIconTone = "none" | "accent" | "selected" | "amber";

interface SidebarIconButtonProps extends ComponentProps<"button"> {
  activeTone?: SidebarIconTone;
}

const TONE_CLASS: Record<SidebarIconTone, string> = {
  none: "bg-transparent text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06]",
  selected: "bg-(--bg-selected) text-(color:--text-primary)",
  accent: "bg-accent/15 text-accent-text",
  amber: "bg-amber-500/15 text-tone-warn",
};

/** Compact 24x24 borderless icon button used in sidebar headers. */
export function SidebarIconButton({
  activeTone = "none",
  className = "",
  type = "button",
  ...props
}: SidebarIconButtonProps) {
  return (
    <button
      type={type}
      {...props}
      className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none ${TONE_CLASS[activeTone]} ${className}`}
    />
  );
}

interface SidebarSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onClear?: () => void;
  className?: string;
}

/** Recessed 32px search input for sidebar filtering. */
export function SidebarSearchInput({
  value,
  onChange,
  placeholder,
  onClear,
  className = "",
}: SidebarSearchInputProps) {
  return (
    <div
      className={`h-8 rounded-xl bg-(--bg-recessed) px-2.5 flex items-center gap-1.5 transition-colors mb-2 shrink-0 ${className}`}
    >
      <Search className="w-3.5 h-3.5 text-(color:--text-muted)/65 shrink-0" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="flex-1 min-w-0 bg-transparent text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => (onClear ? onClear() : onChange(""))}
          className="text-(color:--text-muted)/65 hover:text-(color:--text-primary) transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

interface SidebarSectionLabelProps {
  label: string;
  count?: number | string;
  className?: string;
}

/** Group label inside scrollable sidebar lists. */
export function SidebarSectionLabel({
  label,
  count,
  className = "",
}: SidebarSectionLabelProps) {
  return (
    <div className={`px-1 pt-2.5 pb-1.5 flex items-center justify-between ${className}`}>
      <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/75 truncate">
        {label}
      </span>
      {count !== undefined && (
        <span className="text-[10px] font-mono tabular-nums text-(color:--text-muted)/55">
          {count}
        </span>
      )}
    </div>
  );
}

interface SidebarFooterProps {
  children: ReactNode;
  className?: string;
}

/** Bottom footer area inside sidebars. */
export function SidebarFooter({ children, className = "" }: SidebarFooterProps) {
  return (
    <div className={`mt-2 pt-2 shrink-0 ${className}`}>
      {children}
    </div>
  );
}
