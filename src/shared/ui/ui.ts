/**
 * Canonical design-system class tokens and helpers for Rift Launcher.
 * Anchored in the CSS custom properties defined in `src/index.css`.
 */

const PRIMARY_BUTTON_BASE =
  "h-9 px-4 rounded-xl text-[13px] leading-none font-semibold inline-flex items-center justify-center gap-2 transition-[background-color,box-shadow,scale] duration-100 motion-safe:active:scale-[0.985] cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

export const BTN_PRIMARY = `${PRIMARY_BUTTON_BASE} bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent btn-bevel`;

export const BTN_PLAY = `${PRIMARY_BUTTON_BASE} btn-play`;

export const BTN_PRIMARY_SM =
  "h-8 px-3 rounded-xl bg-accent hover:bg-accent-hover active:bg-accent-active text-on-accent text-[12.5px] leading-none font-semibold inline-flex items-center justify-center gap-1.5 transition-[background-color,box-shadow,scale] duration-100 motion-safe:active:scale-[0.985] cursor-pointer btn-bevel disabled:opacity-45 disabled:pointer-events-none";

export const BTN_SECONDARY =
  "h-9 px-3 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12.5px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

export const BTN_SECONDARY_SM =
  "h-8 px-2.5 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

export const BTN_SECONDARY_XS =
  "h-7 px-2 rounded-lg bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-secondary) hover:text-(color:--text-primary) text-[11.5px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

export const BTN_ICON =
  "w-9 h-9 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:pointer-events-none";

export const BTN_ICON_SM =
  "w-8 h-8 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) hover:border-(--border-default) text-(color:--text-muted) hover:text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:pointer-events-none";

export const BTN_DANGER =
  "h-9 px-4 rounded-xl bg-danger hover:bg-danger-hover text-on-danger text-[12.5px] leading-none font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer btn-bevel disabled:opacity-45 disabled:pointer-events-none";

export const BTN_DANGER_SM =
  "h-8 px-3 rounded-xl bg-danger hover:bg-danger-hover text-on-danger text-[12px] leading-none font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer btn-bevel disabled:opacity-45 disabled:pointer-events-none";

export const BTN_DANGER_XS =
  "h-7 px-2 rounded-lg bg-danger hover:bg-danger-hover text-on-danger text-[11.5px] leading-none font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer btn-bevel disabled:opacity-45 disabled:pointer-events-none";

export const INPUT_BASE =
  "h-9 px-3 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) hover:border-(--border-default) focus:border-(--border-strong) text-[13px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

export const INPUT_SM =
  "h-8 px-2.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) hover:border-(--border-default) focus:border-(--border-strong) text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

export const INPUT_XS =
  "h-7 px-2.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) hover:border-(--border-default) focus:border-(--border-strong) text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

export const SEARCH_INPUT_BASE =
  "h-9 px-3 rounded-xl bg-(--bg-recessed) text-[13px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

export const SEARCH_INPUT_SM =
  "h-8 px-2.5 rounded-xl bg-(--bg-recessed) text-[12.5px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

export const SEARCH_INPUT_XS =
  "h-7 px-2.5 rounded-lg bg-(--bg-recessed) text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none transition-colors";

export const SEGMENT_TRACK_SURFACE =
  "p-0.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle)";

export const SEGMENT_TRACK = `inline-flex items-center ${SEGMENT_TRACK_SURFACE}`;

/** Class helper for tabs inside a `SEGMENT_TRACK` container. */
export function segmentTabClass(
  active: boolean,
  size: "sm" | "md" | "custom" = "md"
): string {
  const sizeCls =
    size === "sm"
      ? "h-6.5 px-2 text-[11.5px]"
      : size === "custom"
        ? "h-7"
        : "h-7 px-2.5 text-[12px]";
  const stateCls = active
    ? "bg-(--bg-selected) text-(color:--text-primary) shadow-[inset_0_1px_0_var(--bevel-subtle)]"
    : "text-(color:--text-muted) hover:text-(color:--text-secondary)";
  return `${sizeCls} leading-none rounded-[9px] font-medium inline-flex items-center justify-center gap-1.5 transition-[color,background-color,box-shadow] duration-100 cursor-pointer select-none ${stateCls}`;
}

export const POPOVER_SURFACE_STATIC =
  "rounded-xl bg-(--bg-elevated) border border-(--border-default) shadow-(--shadow-popover) p-1";

export const POPOVER_SURFACE = `${POPOVER_SURFACE_STATIC} popover-enter`;

export const MENU_SURFACE = "rift-menu w-max rounded-xl p-[5px] popover-enter";

const MENU_ROW =
  "rift-menu-item flex items-center gap-2 w-full min-h-[30px] px-[9px] py-1 rounded-lg text-[13px] leading-snug text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-default";

export const MENU_ITEM = `${MENU_ROW} text-(color:--text-primary) enabled:hover:bg-ink/[0.065] focus-visible:bg-ink/[0.065]`;

export const MENU_ITEM_DANGER = `${MENU_ROW} text-tone-danger-icon enabled:hover:bg-tone-danger-icon/12 focus-visible:bg-tone-danger-icon/12`;

export const MODAL_BACKDROP =
  "rift-titlebar-offset fixed inset-0 z-50 flex items-center justify-center bg-(--modal-backdrop) backdrop-blur-[2px] p-4 pt-[calc(var(--titlebar-height)+1rem)]";

export const MODAL_CARD =
  "rounded-2xl bg-(--bg-elevated) border border-(--border-default) shadow-(--shadow-modal)";

export const SURFACE_CARD =
  "rounded-xl bg-ink/[0.025] border border-(--border-subtle)";

export const SECTION_LABEL =
  "text-[11px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)";

/** Canonical selectable card/row surface inside sidebars. */
export function sidebarItemClass(selected: boolean): string {
  return `rounded-xl transition-colors duration-150 cursor-pointer ${
    selected ? "bg-(--bg-selected)" : "hover:bg-ink/[0.05]"
  }`;
}

/** Accessible custom checkbox box matching accent theme. */
export function checkboxClass(checked: boolean): string {
  return `w-4 h-4 rounded-[5px] border flex items-center justify-center transition-colors shrink-0 ${
    checked
      ? "bg-accent border-accent text-on-accent"
      : "bg-(--bg-recessed) border-(--border-default) hover:border-(--border-strong)"
  }`;
}
