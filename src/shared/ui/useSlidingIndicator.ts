import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { isZoomTransitionActive } from "@/shared/zoom";

interface SlidingIndicatorOptions {
  /** Active element's `data-pill-key` value, or `null` to hide the pill. */
  activeKey: string | null;
  /** When true (e.g. active drag-reorder), hides the sliding pill and lets rows paint their own selection. */
  suspend?: boolean;
  /** When this key changes (e.g. switching instances for a tab strip), snaps immediately instead of gliding. */
  snapKey?: string | null;
}

interface IndicatorRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SlidingIndicatorResult {
  style: CSSProperties;
  /** True when geometry changes should glide smoothly rather than snap (bind to `data-animate`). */
  animate: boolean;
  /** True while the pill has not yet measured or is suspended; rows should keep their static active bg. */
  showFallback: boolean;
}

const SLIDE_IN_FLIGHT_WINDOW_MS = 175;

function escapeAttr(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function measureRelativeRect(
  container: HTMLElement,
  target: HTMLElement
): IndicatorRect {
  // Walk offsetParent chain so nested positioned wrappers never skew coordinates;
  // offset* values stay in CSS layout pixels and stay immune to document zoom.
  let x = 0;
  let y = 0;
  let cur: HTMLElement | null = target;
  while (cur && cur !== container) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    const parent: Element | null = cur.offsetParent;
    if (!(parent instanceof HTMLElement)) break;
    if (parent !== container) {
      x += parent.clientLeft;
      y += parent.clientTop;
    }
    cur = parent;
  }
  return {
    x,
    y,
    w: target.offsetWidth,
    h: target.offsetHeight,
  };
}

/**
 * Tracks a single active item inside `containerRef` (`[data-pill-key="..."]`)
 * and returns compositor-friendly styles for a gliding pill background.
 *
 * Selection changes animate smoothly; first mount, resize, zoom, and `snapKey`
 * changes snap instantly so the pill never flies from stale coordinates.
 * Uses a persistent ResizeObserver and preserves in-flight glides so minor
 * concurrent layout adjustments never cancel an active slide.
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  { activeKey, suspend = false, snapKey = null }: SlidingIndicatorOptions
): SlidingIndicatorResult {
  const [state, setState] = useState<{
    rect: IndicatorRect | null;
    visible: boolean;
    animate: boolean;
  }>({
    rect: null,
    visible: false,
    animate: false,
  });

  const lastActiveKeyRef = useRef<string | null>(null);
  const lastSnapKeyRef = useRef<string | null>(snapKey);
  const hadVisibleRectRef = useRef(false);
  const slideEndTsRef = useRef(0);
  const observerRef = useRef<ResizeObserver | null>(null);
  const observedTargetRef = useRef<HTMLElement | null>(null);

  const measure = useCallback(
    (mode: "slide" | "snap" | "resize") => {
      const container = containerRef.current;
      if (!container || !activeKey || suspend) {
        hadVisibleRectRef.current = false;
        slideEndTsRef.current = 0;
        setState((prev) =>
          !prev.visible && !prev.animate ? prev : { ...prev, visible: false, animate: false }
        );
        return null;
      }

      const target = container.querySelector<HTMLElement>(
        `[data-pill-key="${escapeAttr(activeKey)}"]`
      );
      if (!target || target.offsetWidth <= 0 || target.offsetHeight <= 0) {
        hadVisibleRectRef.current = false;
        slideEndTsRef.current = 0;
        setState((prev) =>
          !prev.visible && !prev.animate ? prev : { ...prev, visible: false, animate: false }
        );
        return null;
      }

      const nextRect = measureRelativeRect(container, target);
      const zooming = isZoomTransitionActive();
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      let shouldAnimate = false;

      if (mode === "slide" && hadVisibleRectRef.current && !zooming) {
        shouldAnimate = true;
        slideEndTsRef.current = now + SLIDE_IN_FLIGHT_WINDOW_MS;
      } else if (mode === "resize" && hadVisibleRectRef.current && !zooming) {
        shouldAnimate = now < slideEndTsRef.current;
      } else {
        slideEndTsRef.current = 0;
      }

      hadVisibleRectRef.current = true;

      setState((prev) => {
        if (
          prev.visible &&
          prev.rect &&
          Math.abs(prev.rect.x - nextRect.x) < 0.35 &&
          Math.abs(prev.rect.y - nextRect.y) < 0.35 &&
          Math.abs(prev.rect.w - nextRect.w) < 0.35 &&
          Math.abs(prev.rect.h - nextRect.h) < 0.35
        ) {
          return prev;
        }
        return {
          rect: nextRect,
          visible: true,
          animate: shouldAnimate,
        };
      });

      return target;
    },
    [activeKey, containerRef, suspend]
  );

  const measureRef = useRef(measure);
  measureRef.current = measure;

  // Keep one persistent ResizeObserver on the container so activeKey changes
  // don't tear it down and trigger a spurious initial observation callback.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const ro = new ResizeObserver(() => {
      const nextTarget = measureRef.current("resize");
      if (nextTarget && nextTarget !== observedTargetRef.current) {
        if (observedTargetRef.current) ro.unobserve(observedTargetRef.current);
        ro.observe(nextTarget);
        observedTargetRef.current = nextTarget;
      }
    });
    ro.observe(container);
    observerRef.current = ro;

    return () => {
      ro.disconnect();
      observerRef.current = null;
      observedTargetRef.current = null;
    };
  }, [containerRef]);

  useLayoutEffect(() => {
    const snapChanged = lastSnapKeyRef.current !== snapKey;
    const keyChanged = lastActiveKeyRef.current !== activeKey;
    lastSnapKeyRef.current = snapKey;
    lastActiveKeyRef.current = activeKey;

    const target = measure(keyChanged && !snapChanged ? "slide" : "snap");
    const ro = observerRef.current;
    if (ro && target !== observedTargetRef.current) {
      if (observedTargetRef.current) ro.unobserve(observedTargetRef.current);
      if (target) ro.observe(target);
      observedTargetRef.current = target;
    }
  }, [activeKey, measure, snapKey, suspend]);

  const { rect, visible, animate } = state;
  const ready = rect !== null && visible && !suspend;

  const style: CSSProperties = rect
    ? {
        width: `${rect.w}px`,
        height: `${rect.h}px`,
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
        opacity: ready ? 1 : 0,
      }
    : {
        width: 0,
        height: 0,
        opacity: 0,
      };

  return {
    style,
    animate: ready && animate,
    showFallback: !ready,
  };
}
