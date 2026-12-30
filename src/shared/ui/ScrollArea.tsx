import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { isZoomTransitionActive, subscribeZoomSettled } from "@/shared/zoom";

interface ScrollAreaProps {
  children: ReactNode;
  className?: string;
  viewportClassName?: string;
  contentClassName?: string;
  /** Inset (px) from top and bottom edges so the thumb never touches rounded corners. */
  trackInset?: number;
  /** Optional top inset (px) override (e.g. to clear a floating header). */
  trackInsetTop?: number;
  /** Optional bottom inset (px) override (e.g. to clear rounded panel corners). */
  trackInsetBottom?: number;
  /** Distance (px) from the right edge of the ScrollArea container to the 12px hit track. */
  trackRight?: number;
  /** Subtle top/bottom fade mask when content overflows. */
  fadeEdges?: boolean;
  /** Custom top edge fade height (px) when fadeEdges is enabled. Defaults to 12. */
  topFadeHeight?: number;
  /** Keep the overlay scrollbar visible whenever content overflows, even before hover/scroll. */
  alwaysShowScrollbar?: boolean;
  /** Optional external ref to the underlying scrollable viewport element. */
  viewportRef?: RefObject<HTMLDivElement | null>;
}

export function ScrollArea({
  children,
  className = "",
  viewportClassName = "",
  contentClassName = "",
  trackInset = 6,
  trackInsetTop,
  trackInsetBottom,
  trackRight = 2,
  fadeEdges = false,
  topFadeHeight = 12,
  alwaysShowScrollbar = false,
  viewportRef: externalRef,
}: ScrollAreaProps) {
  const insetTop = trackInsetTop ?? trackInset;
  const insetBottom = trackInsetBottom ?? trackInset;
  const internalRef = useRef<HTMLDivElement>(null);
  const viewportRef = externalRef ?? internalRef;
  const contentRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const hideTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startScrollTop: number;
    scrollPerPx: number;
  } | null>(null);

  const [canScroll, setCanScroll] = useState(false);
  const [isScrolling, setIsScrolling] = useState(false);
  const [isContainerHovered, setIsContainerHovered] = useState(false);
  const [isTrackHovered, setIsTrackHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [edgeFade, setEdgeFade] = useState<{ top: boolean; bottom: boolean }>({
    top: false,
    bottom: false,
  });

  const syncThumb = useCallback(() => {
    const vp = viewportRef.current;
    const thumb = thumbRef.current;
    if (!vp || !thumb) return;

    const { scrollTop, scrollHeight, clientHeight } = vp;
    const maxScroll = scrollHeight - clientHeight;
    if (maxScroll <= 1) return;

    const trackHeight = Math.max(0, clientHeight - insetTop - insetBottom);
    if (trackHeight <= 0) return;

    const minThumb = Math.min(28, Math.max(18, trackHeight * 0.42));
    const thumbHeight = Math.min(
      trackHeight,
      Math.max(minThumb, Math.round((clientHeight / scrollHeight) * trackHeight))
    );
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight);
    const thumbTop = maxScroll > 0 ? (scrollTop / maxScroll) * maxThumbTop : 0;

    thumb.style.height = `${thumbHeight}px`;
    thumb.style.transform = `translate3d(0, ${thumbTop}px, 0)`;
  }, [insetTop, insetBottom, viewportRef]);

  const syncMetrics = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const { scrollTop, scrollHeight, clientHeight } = vp;
    const maxScroll = scrollHeight - clientHeight;
    const scrollable = maxScroll > 1;

    setCanScroll((prev) => (prev === scrollable ? prev : scrollable));

    if (fadeEdges) {
      const top = scrollable && scrollTop > 2;
      const bottom = scrollable && scrollTop < maxScroll - 2;
      setEdgeFade((prev) =>
        prev.top === top && prev.bottom === bottom ? prev : { top, bottom }
      );
    }

    if (scrollable) {
      syncThumb();
    }
  }, [fadeEdges, syncThumb, viewportRef]);

  useEffect(() => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    if (!vp || !content) return;

    syncMetrics();

    let deferredSync = false;
    const ro = new ResizeObserver(() => {
      if (isZoomTransitionActive()) {
        deferredSync = true;
        // Keep the overlay scrollbar thumb locked smoothly via direct DOM writes
        // with zero React re-renders; sync visibility/fade state once on settle.
        syncThumb();
        return;
      }
      syncMetrics();
    });
    ro.observe(vp);
    ro.observe(content);

    const unsubZoom = subscribeZoomSettled(() => {
      if (deferredSync) {
        deferredSync = false;
        syncMetrics();
      }
    });

    return () => {
      ro.disconnect();
      unsubZoom();
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [syncMetrics, syncThumb, viewportRef]);

  const handleScroll = useCallback(() => {
    syncMetrics();
    setIsScrolling(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setIsScrolling(false);
    }, 850);
  }, [syncMetrics]);

  const handleThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const vp = viewportRef.current;
    const thumb = thumbRef.current;
    if (!vp || !thumb) return;

    const trackHeight = Math.max(1, vp.clientHeight - insetTop - insetBottom);
    const thumbHeight = thumb.getBoundingClientRect().height;
    const maxThumbTop = Math.max(1, trackHeight - thumbHeight);
    const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);

    dragStateRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startScrollTop: vp.scrollTop,
      scrollPerPx: maxScroll / maxThumbTop,
    };

    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
  };

  const handleThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const vp = viewportRef.current;
    if (!drag || !vp) return;
    const dy = e.clientY - drag.startY;
    vp.scrollTop = drag.startScrollTop + dy * drag.scrollPerPx;
  };

  const handleThumbPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
      setIsDragging(false);
    }
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target === thumbRef.current) return;
    const vp = viewportRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!vp || !track || !thumb) return;

    const trackRect = track.getBoundingClientRect();
    const thumbHeight = thumb.getBoundingClientRect().height;
    const clickY = e.clientY - trackRect.top - thumbHeight / 2;
    const maxThumbTop = Math.max(1, trackRect.height - thumbHeight);
    const ratio = Math.min(1, Math.max(0, clickY / maxThumbTop));
    vp.scrollTop = ratio * (vp.scrollHeight - vp.clientHeight);
  };

  const maskImage = (() => {
    if (!fadeEdges || (!edgeFade.top && !edgeFade.bottom)) return undefined;
    const topStop =
      topFadeHeight > 12
        ? `transparent 0px, transparent ${Math.round(topFadeHeight * 0.64)}px, rgba(0, 0, 0, 0.45) ${Math.round(topFadeHeight * 0.82)}px, black ${topFadeHeight}px`
        : `transparent 0px, black ${topFadeHeight}px`;
    if (edgeFade.top && edgeFade.bottom) {
      return `linear-gradient(to bottom, ${topStop}, black calc(100% - 14px), transparent 100%)`;
    }
    if (edgeFade.top) {
      return `linear-gradient(to bottom, ${topStop}, black 100%)`;
    }
    return "linear-gradient(to bottom, black 0px, black calc(100% - 14px), transparent 100%)";
  })();

  const isVisible =
    canScroll &&
    (alwaysShowScrollbar ||
      isDragging ||
      isTrackHovered ||
      isScrolling ||
      isContainerHovered);
  const isExpanded = isDragging || isTrackHovered;

  return (
    <div
      className={`relative overflow-hidden ${className}`}
      onMouseEnter={() => setIsContainerHovered(true)}
      onMouseLeave={() => setIsContainerHovered(false)}
    >
      <div
        ref={viewportRef}
        onScroll={handleScroll}
        className={`h-full w-full overflow-y-auto overflow-x-hidden rift-scroll-viewport ${viewportClassName}`}
        style={
          maskImage
            ? {
                maskImage,
                WebkitMaskImage: maskImage,
              }
            : undefined
        }
      >
        <div ref={contentRef} className={`min-h-full flex flex-col ${contentClassName}`}>
          {children}
        </div>
      </div>

      {/* Floating overlay scrollbar track (12px hit area, zero layout shift) */}
      <div
        ref={trackRef}
        aria-hidden="true"
        onMouseEnter={() => setIsTrackHovered(true)}
        onMouseLeave={() => setIsTrackHovered(false)}
        onPointerDown={handleTrackPointerDown}
        style={{ top: `${insetTop}px`, bottom: `${insetBottom}px`, right: `${trackRight}px` }}
        className={`absolute w-3 z-20 transition-opacity duration-200 ${
          isVisible
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        }`}
      >
        <div
          ref={thumbRef}
          onPointerDown={handleThumbPointerDown}
          onPointerMove={handleThumbPointerMove}
          onPointerUp={handleThumbPointerUp}
          onPointerCancel={handleThumbPointerUp}
          className={`absolute right-[2px] top-0 rounded-full transition-[width,background-color] duration-150 will-change-transform ${
            isDragging
              ? "w-[5px] bg-(--scrollbar-thumb-drag)"
              : isExpanded
                ? "w-[5px] bg-(--scrollbar-thumb-hover)"
                : isScrolling
                  ? "w-[3px] bg-(--scrollbar-thumb-active)"
                  : "w-[3px] bg-(--scrollbar-thumb)"
          }`}
        />
      </div>
    </div>
  );
}
