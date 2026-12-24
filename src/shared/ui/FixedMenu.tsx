import { useLayoutEffect, type ComponentPropsWithoutRef, type KeyboardEvent, type RefObject } from "react";
import { getFixedAnchorRect, getFixedViewportSize, subscribeZoomFrame } from "@/shared/zoom";
import { MENU_SURFACE } from "./ui";

type MenuOrigin =
  | { point: { x: number; y: number }; anchorRef?: never; align?: never; preferAbove?: never }
  | {
      anchorRef: RefObject<HTMLElement | null>;
      point?: never;
      align?: "left" | "right";
      preferAbove?: boolean;
    };

type FixedMenuProps = ComponentPropsWithoutRef<"div"> & MenuOrigin & {
  ref: RefObject<HTMLDivElement | null>;
};

const margin = 10;
const gap = 6;

function fit(start: number, size: number, available: number) {
  return Math.max(margin, Math.min(start, available - size - margin));
}

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
  if (!items.length) return;
  event.preventDefault();
  event.stopPropagation();
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = event.key === "Home" ? 0
    : event.key === "End" ? items.length - 1
    : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
  items[next].focus();
}

/** Portaled menu. Measure the layout box, independent of the entry animation. */
export function FixedMenu({
  ref, point, anchorRef, align = "right", preferAbove = false,
  className = "z-50", role = "menu", ...props
}: FixedMenuProps) {
  const x = point?.x;
  const y = point?.y;

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const anchor = anchorRef?.current;
    const position = () => {
      const viewport = getFixedViewportSize();
      menu.style.maxWidth = `${viewport.width - 2 * margin}px`;
      menu.style.maxHeight = `${viewport.height - 2 * margin}px`;
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      let left = x ?? margin;
      let top = y ?? margin;
      if (anchor) {
        const rect = getFixedAnchorRect(anchor);
        left = align === "right" ? rect.right - width : rect.left;
        const below = viewport.height - rect.bottom - gap - margin;
        const above = rect.top - gap - margin;
        const openAbove = preferAbove
          ? above >= height || above > below
          : below < height && above > below;
        top = openAbove
          ? rect.top - gap - height
          : rect.bottom + gap;
      }
      menu.style.left = `${fit(left, width, viewport.width)}px`;
      menu.style.top = `${fit(top, height, viewport.height)}px`;
    };

    position();
    if (role === "menu") {
      menu.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    }
    // Labels and action counts may change while a menu is open.
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    if (anchor) {
      observer.observe(anchor);
      window.addEventListener("scroll", position, true);
    }
    window.addEventListener("resize", position);
    const unsubZoom = subscribeZoomFrame(position);
    return () => {
      observer.disconnect();
      unsubZoom();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [ref, x, y, anchorRef, align, preferAbove, role]);

  return (
    <div
      ref={ref}
      role={role}
      onKeyDown={role === "menu" ? navigate : undefined}
      className={`fixed overflow-y-auto overscroll-contain ${MENU_SURFACE} ${className}`}
      {...props}
    />
  );
}
