const REFLOW_ATTR = "data-smooth-reflow";
const REFLOW_SELECTOR = `[${REFLOW_ATTR}]`;
const MAX_ANIMATED_CHILDREN = 28;
const VIEWPORT_BUFFER_PX = 320;
const REFLOW_DURATION_MS = 240;
const REFLOW_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

type ReflowMode = "grid" | "flex";

interface ChildPos {
  left: number;
  top: number;
}

interface ContainerState {
  mode: ReflowMode;
  width: number;
  cols: number;
  flexDir: string;
  scrollParent: HTMLElement | null;
  positions: Map<HTMLElement, ChildPos>;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

function countGridColumns(el: HTMLElement): number {
  const raw = window.getComputedStyle(el).gridTemplateColumns;
  if (!raw || raw === "none") return 1;
  let count = 0;
  let inToken = false;
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    const isSpace = ch === " " || ch === "\t" || ch === "\n";
    if (isSpace && depth === 0) {
      inToken = false;
    } else if (!inToken) {
      inToken = true;
      count++;
    }
  }
  return Math.max(1, count);
}

function findScrollParent(el: HTMLElement): HTMLElement | null {
  let cur = el.parentElement;
  while (cur && cur !== document.body) {
    if (cur.classList.contains("rift-scroll-viewport")) return cur;
    const ov = window.getComputedStyle(cur).overflowY;
    if (ov === "auto" || ov === "scroll") return cur;
    cur = cur.parentElement;
  }
  return null;
}

function getRelativeOffset(
  container: HTMLElement,
  child: HTMLElement
): ChildPos | null {
  const childOp = child.offsetParent;
  if (!childOp) return null;
  if (childOp === container) {
    return { left: child.offsetLeft, top: child.offsetTop };
  }
  if (childOp === container.offsetParent) {
    return {
      left: child.offsetLeft - container.offsetLeft,
      top: child.offsetTop - container.offsetTop,
    };
  }
  return { left: child.offsetLeft, top: child.offsetTop };
}

function getContainerTopInScroll(
  container: HTMLElement,
  scrollParent: HTMLElement
): number {
  let top = 0;
  let cur: HTMLElement | null = container;
  while (cur && cur !== scrollParent && cur !== document.body) {
    top += cur.offsetTop;
    const next = cur.offsetParent as HTMLElement | null;
    if (!next || next === cur) break;
    cur = next;
  }
  return top;
}

function measureChildren(
  container: HTMLElement,
  scrollParent: HTMLElement | null
): Map<HTMLElement, ChildPos> {
  const result = new Map<HTMLElement, ChildPos>();
  const children = container.children;
  const total = children.length;
  if (total === 0) return result;

  // For large grids (e.g. screenshot galleries), only snapshot items near the
  // visible scroll viewport so resize overhead stays sub-millisecond.
  let minVisibleTop = -Infinity;
  let maxVisibleTop = Infinity;
  if (total > MAX_ANIMATED_CHILDREN && scrollParent) {
    const containerTop = getContainerTopInScroll(container, scrollParent);
    const vpTop = scrollParent.scrollTop - containerTop;
    const vpBottom = vpTop + scrollParent.clientHeight;
    minVisibleTop = vpTop - VIEWPORT_BUFFER_PX;
    maxVisibleTop = vpBottom + VIEWPORT_BUFFER_PX;
  }

  for (let i = 0; i < total; i++) {
    const child = children[i];
    if (!(child instanceof HTMLElement)) continue;
    const pos = getRelativeOffset(container, child);
    if (!pos) continue;
    if (pos.top < minVisibleTop) continue;
    if (pos.top > maxVisibleTop) {
      if (result.size > 0) break;
      continue;
    }
    result.set(child, pos);
    if (result.size >= MAX_ANIMATED_CHILDREN) break;
  }
  return result;
}

function readCurrentTranslation(el: HTMLElement): { x: number; y: number } {
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === "none") return { x: 0, y: 0 };
  try {
    const matrix = new DOMMatrixReadOnly(transform);
    return { x: matrix.m41, y: matrix.m42 };
  } catch {
    return { x: 0, y: 0 };
  }
}

/**
 * Attaches a lightweight, interruptible GPU FLIP reflow observer to all
 * descendants marked with `data-smooth-reflow="grid"` or `"flex"` inside `root`.
 *
 * Only triggers compositor `translate3d` animations when a container actually
 * resizes (UI scale or window resize) AND crosses a discrete layout jump
 * (grid column count change, flex direction flip, or row wrap). Normal
 * continuous resizing triggers zero animations and zero forced reflows.
 */
export function observeSmoothReflowRoot(root: HTMLElement): () => void {
  if (
    typeof window === "undefined" ||
    typeof ResizeObserver === "undefined" ||
    typeof MutationObserver === "undefined"
  ) {
    return () => {};
  }

  const states = new WeakMap<HTMLElement, ContainerState>();
  const activeAnims = new WeakMap<HTMLElement, Animation>();
  const observed = new Set<HTMLElement>();

  const processContainer = (container: HTMLElement) => {
    const modeAttr = container.getAttribute(REFLOW_ATTR);
    if (modeAttr !== "grid" && modeAttr !== "flex") return;

    const nextWidth = container.clientWidth;
    const prev = states.get(container);

    if (nextWidth <= 0) {
      if (prev) prev.width = 0;
      return;
    }

    const scrollParent =
      prev?.scrollParent && prev.scrollParent.isConnected
        ? prev.scrollParent
        : findScrollParent(container);

    const nextCols = modeAttr === "grid" ? countGridColumns(container) : 0;
    const nextDir =
      modeAttr === "flex"
        ? window.getComputedStyle(container).flexDirection
        : "";
    const nextPositions = measureChildren(container, scrollParent);

    if (!prev || prev.width <= 0) {
      states.set(container, {
        mode: modeAttr,
        width: nextWidth,
        cols: nextCols,
        flexDir: nextDir,
        scrollParent,
        positions: nextPositions,
      });
      return;
    }

    // Content added/removed/filtered at the same width — never FLIP on data updates.
    if (Math.abs(nextWidth - prev.width) < 0.5) {
      prev.cols = nextCols;
      prev.flexDir = nextDir;
      prev.scrollParent = scrollParent;
      prev.positions = nextPositions;
      return;
    }

    let shouldFlip = false;
    if (modeAttr === "grid") {
      shouldFlip = nextCols !== prev.cols;
    } else {
      if (nextDir !== prev.flexDir) {
        shouldFlip = true;
      } else {
        for (const [child, nextPos] of nextPositions) {
          const prevPos = prev.positions.get(child);
          if (prevPos && Math.abs(nextPos.top - prevPos.top) >= 10) {
            shouldFlip = true;
            break;
          }
        }
      }
    }

    if (shouldFlip && !prefersReducedMotion()) {
      // Read phase: gather all deltas before starting any WAAPI animations.
      const moves: Array<{ child: HTMLElement; dx: number; dy: number }> = [];
      for (const [child, nextPos] of nextPositions) {
        const prevPos = prev.positions.get(child);
        if (!prevPos) continue;
        let fromLeft = prevPos.left;
        let fromTop = prevPos.top;
        if (activeAnims.has(child)) {
          const cur = readCurrentTranslation(child);
          fromLeft += cur.x;
          fromTop += cur.y;
        }
        const dx = fromLeft - nextPos.left;
        const dy = fromTop - nextPos.top;
        if (Math.abs(dx) >= 1.5 || Math.abs(dy) >= 1.5) {
          moves.push({ child, dx, dy });
        }
      }

      // Write phase: pure compositor-thread translate3d glide.
      for (const { child, dx, dy } of moves) {
        const existing = activeAnims.get(child);
        if (existing) {
          existing.cancel();
        }
        const anim = child.animate(
          [
            { transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)` },
            { transform: "translate3d(0, 0, 0)" },
          ],
          {
            duration: REFLOW_DURATION_MS,
            easing: REFLOW_EASING,
          }
        );
        activeAnims.set(child, anim);
        const cleanup = () => {
          if (activeAnims.get(child) === anim) {
            activeAnims.delete(child);
          }
        };
        anim.onfinish = cleanup;
        anim.oncancel = cleanup;
      }
    }

    prev.mode = modeAttr;
    prev.width = nextWidth;
    prev.cols = nextCols;
    prev.flexDir = nextDir;
    prev.scrollParent = scrollParent;
    prev.positions = nextPositions;
  };

  const ro = new ResizeObserver((entries) => {
    for (let i = 0; i < entries.length; i++) {
      const target = entries[i].target;
      if (target instanceof HTMLElement) {
        processContainer(target);
      }
    }
  });

  const registerElement = (el: HTMLElement) => {
    if (observed.has(el)) return;
    observed.add(el);
    ro.observe(el);
  };

  const unregisterElement = (el: HTMLElement) => {
    if (!observed.has(el)) return;
    observed.delete(el);
    ro.unobserve(el);
    states.delete(el);
  };

  const scanSubtree = (node: Node, attach: boolean) => {
    if (!(node instanceof HTMLElement)) return;
    if (node.hasAttribute(REFLOW_ATTR)) {
      if (attach) registerElement(node);
      else unregisterElement(node);
    }
    const matches = node.querySelectorAll<HTMLElement>(REFLOW_SELECTOR);
    for (let i = 0; i < matches.length; i++) {
      if (attach) registerElement(matches[i]);
      else unregisterElement(matches[i]);
    }
  };

  scanSubtree(root, true);

  const mo = new MutationObserver((records) => {
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      for (let j = 0; j < rec.removedNodes.length; j++) {
        scanSubtree(rec.removedNodes[j], false);
      }
      for (let j = 0; j < rec.addedNodes.length; j++) {
        scanSubtree(rec.addedNodes[j], true);
      }
    }
  });

  mo.observe(root, { childList: true, subtree: true });

  return () => {
    mo.disconnect();
    ro.disconnect();
    observed.clear();
  };
}
