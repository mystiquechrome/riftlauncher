import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useLauncherStore, useT } from "@/app/store";
import {
  getCssZoomFactor,
  isZoomTransitionActive,
  subscribeZoomSettled,
} from "@/shared/zoom";
import { RotateCcw } from "@/shared/ui/icons";
import type { WallDrawingStroke, WallPosition, WallPost } from "./types";
import {
  buildShapePoints,
  clampBrushSize,
  clampEraserSize,
  clampStageX,
  clampStageY,
  createStrokeId,
  DEFAULT_BRUSH_SIZE,
  DEFAULT_ERASER_SIZE,
  eraseStrokesAlongSegment,
  getDrawingBoundsHeight,
  isValidStrokeColor,
  isWallShapeKind,
  MAX_DRAWING_STROKES,
  resolveStrokeColor,
  simplifyStrokePoints,
  strokePointsToSvgPath,
  type WallShapeKind,
} from "./wallDrawing";
import {
  loadRadialConfig,
  saveRadialConfig,
  type RadialMenuConfig,
} from "./wallRadialConfig";
import {
  WallRadialMenu,
  type WallDrawTool,
  type WallRadialMenuHandle,
} from "./WallRadialMenu";
import {
  clampPostRotate,
  clampPostScale,
  getCardBox,
  getMaxFittingScale,
  getPostRotate,
  getPostScale,
  getStageScale,
  layoutWall,
  MAX_POST_ROTATE,
  MAX_WALL_Y,
  MIN_POST_ROTATE,
  MIN_POST_SCALE,
  POST_SCALE_STEP,
  snapWallX,
  toPosition,
  WALL_STAGE_WIDTH,
  type WallRect,
} from "./wallLayout";
import "./profileWall.css";

const DRAW_PREFS_KEY = "rift.wall.draw.prefs.v1";
const MAX_DRAW_HISTORY = 40;
const DOUBLE_TAP_GAP_MS = 340;
const MAX_TAP_HOLD_MS = 280;
const RMB_DRAG_THRESHOLD_PX = 5;
const WALL_TOP_INSET = 6;
const STAGE_EDGE_GUTTER = 16;
const ROTATE_SPRING_STIFFNESS = 420;
const ROTATE_SPRING_DAMPING = 32;
const MAX_ROTATE_OVERSHOOT = 3;
const EMPTY_STROKES: WallDrawingStroke[] = [];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

type Props = {
  posts: WallPost[];
  strokes?: WallDrawingStroke[];
  viewport: RefObject<HTMLDivElement | null>;
  canMove: boolean;
  canDraw?: boolean;
  searching: boolean;
  isMac?: boolean;
  drawPinned?: boolean;
  onDrawPinnedChange?: (pinned: boolean) => void;
  onMove: (id: string, position: WallPosition | null) => void;
  onSaveDrawing?: (strokes: WallDrawingStroke[]) => void;
  emptyState?: ReactNode;
  children: (post: WallPost) => ReactNode;
};

interface Drag {
  id: string;
  node: HTMLDivElement;
  capture: Element;
  pointer: number;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  anchorX: number;
  anchorY: number;
  scale: number;
  rotate: number;
  wheelAccum: number;
  lastWheelTime: number;
  lastWheelShift: boolean;
  free: boolean;
  frame: number;
  lastTime: number;
  position?: WallPosition;
}

interface RotateSession {
  id: string;
  node: HTMLDivElement;
  capture: Element;
  pointer: number;
  centerX: number;
  centerY: number;
  anchorCenterX: number;
  anchorCenterY: number;
  startAngle: number;
  startRotate: number;
  scale: number;
  rotate: number;
  visualRotate: number;
  velocity: number;
  frame: number;
  lastTime: number;
  position?: WallPosition;
}

interface DrawSession {
  pointerId: number;
  mode: WallDrawTool;
  shape?: WallShapeKind;
  color: string;
  size: number;
  points: number[];
  startX: number;
  startY: number;
  lastStageX: number;
  lastStageY: number;
  clientX: number;
  clientY: number;
  shift: boolean;
  alt: boolean;
  frame: number;
  lastTime: number;
  eraseBefore: WallDrawingStroke[] | null;
  eraseDirty: boolean;
}

interface ModifierTapState {
  activeKey: string | null;
  downAt: number;
  comboUsed: boolean;
  isSecondTap: boolean;
  pointerInside: boolean;
  lastTapKey: string | null;
  lastTapAt: number;
}

interface PendingRmb {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startStageX: number;
  startStageY: number;
  modifierActive: boolean;
}

interface HoldKeySession {
  code: string;
}

interface DrawPrefs {
  color: string;
  brushSize: number;
  eraserSize: number;
  activeShape: WallShapeKind;
}

function loadDrawPrefs(): DrawPrefs {
  try {
    const raw = localStorage.getItem(DRAW_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DrawPrefs>;
      return {
        color: isValidStrokeColor(parsed.color) ? parsed.color : "ink",
        brushSize:
          typeof parsed.brushSize === "number"
            ? clampBrushSize(parsed.brushSize)
            : DEFAULT_BRUSH_SIZE,
        eraserSize:
          typeof parsed.eraserSize === "number"
            ? clampEraserSize(parsed.eraserSize)
            : DEFAULT_ERASER_SIZE,
        activeShape: isWallShapeKind(parsed.activeShape)
          ? parsed.activeShape
          : "rect",
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    color: "ink",
    brushSize: DEFAULT_BRUSH_SIZE,
    eraserSize: DEFAULT_ERASER_SIZE,
    activeShape: "rect",
  };
}

function saveDrawPrefs(prefs: DrawPrefs) {
  try {
    localStorage.setItem(DRAW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable ||
    Boolean(target.closest("[contenteditable], [data-editing='true']"))
  );
}

function hasDrawModifier(
  event: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }
): boolean {
  if (event.altKey) return false;
  return event.metaKey || event.ctrlKey;
}

function isDrawModifierKey(event: KeyboardEvent): boolean {
  return event.key === "Meta" || event.key === "Control";
}

function applyCardLayout(
  node: HTMLElement,
  left: number,
  top: number,
  rawWidth: number,
  rawHeight: number,
  boxWidth: number,
  boxHeight: number,
  scale: number,
  rotate: number
) {
  node.style.left = Math.round(left + (boxWidth - rawWidth) / 2) + "px";
  node.style.top = Math.round(top + (boxHeight - rawHeight) / 2) + "px";
  node.style.setProperty("--wall-card-scale", String(scale));
  node.style.transform =
    scale === 1 && rotate === 0 ? "" : `scale(${scale}) rotate(${rotate}deg)`;
}

const WallDrawingStrokes = memo(function WallDrawingStrokes({
  strokes,
}: {
  strokes: WallDrawingStroke[];
}) {
  const rendered = useMemo(
    () =>
      strokes.map((stroke) => ({
        id: stroke.id,
        d: strokePointsToSvgPath(stroke.points),
        color: resolveStrokeColor(stroke.color),
        size: stroke.size,
        opacity: stroke.opacity,
      })),
    [strokes]
  );

  return (
    <>
      {rendered.map((item) => (
        <path
          key={item.id}
          d={item.d}
          fill="none"
          stroke={item.color}
          strokeWidth={item.size}
          strokeOpacity={item.opacity}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </>
  );
});

export function ProfileWall({
  posts,
  strokes = EMPTY_STROKES,
  viewport,
  canMove,
  canDraw = false,
  searching,
  isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform),
  drawPinned: controlledPinned,
  onDrawPinnedChange,
  onMove,
  onSaveDrawing,
  emptyState,
  children,
}: Props) {
  const { t } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const outer = useRef<HTMLDivElement>(null);
  const wall = useRef<HTMLDivElement>(null);
  const drawingGroupRef = useRef<SVGGElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const livePathRef = useRef<SVGPathElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const rotateSession = useRef<RotateSession | null>(null);
  const drawSession = useRef<DrawSession | null>(null);
  const pendingRmbRef = useRef<PendingRmb | null>(null);
  const holdKeySessionRef = useRef<HoldKeySession | null>(null);
  const radialMenuRef = useRef<WallRadialMenuHandle>(null);
  const rects = useRef<WallRect[]>([]);
  const stageScale = useRef(1);
  const stageOffsetX = useRef(0);
  const stageTopPx = useRef(WALL_TOP_INSET);
  const stageHeight = useRef(0);
  const contentStageHeight = useRef(0);
  const reveal = useRef<string | null>(null);
  const suppressClick = useRef(false);

  const [renderScale, setRenderScale] = useState(1);
  const [undo, setUndo] = useState<{ id: string; previous: WallPosition | null } | null>(null);
  const [dragHud, setDragHud] = useState<{
    scale: number;
    rotate: number;
    mode: "drag" | "rotate";
  } | null>(null);

  // Drawing state
  const [localStrokes, setLocalStrokes] = useState<WallDrawingStroke[]>(strokes);
  const strokesRef = useRef<WallDrawingStroke[]>(strokes);
  const undoStackRef = useRef<WallDrawingStroke[][]>([]);
  const redoStackRef = useRef<WallDrawingStroke[][]>([]);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

  const [drawPrefs, setDrawPrefs] = useState<DrawPrefs>(loadDrawPrefs);
  const [radialConfig, setRadialConfig] = useState<RadialMenuConfig>(loadRadialConfig);
  const [drawTool, setDrawTool] = useState<WallDrawTool>("brush");
  const [uncontrolledPinned, setUncontrolledPinned] = useState(false);
  const drawPinned = controlledPinned ?? uncontrolledPinned;
  const setDrawPinned = useCallback(
    (next: boolean) => {
      if (controlledPinned === undefined) setUncontrolledPinned(next);
      onDrawPinnedChange?.(next);
    },
    [controlledPinned, onDrawPinnedChange]
  );

  const [modHeld, setModHeld] = useState(false);
  const [hoverOnEmptyWall, setHoverOnEmptyWall] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [activeEraseCursor, setActiveEraseCursor] = useState(false);
  const [radialAnchor, setRadialAnchor] = useState<{ x: number; y: number } | null>(null);

  const modTapRef = useRef<ModifierTapState>({
    activeKey: null,
    downAt: 0,
    comboUsed: false,
    isSecondTap: false,
    pointerInside: false,
    lastTapKey: null,
    lastTapAt: 0,
  });
  const modHeldRef = useRef(false);
  const drawPinnedRef = useRef(drawPinned);
  const hoverOnEmptyWallRef = useRef(false);
  const lastPointerClientRef = useRef<{ x: number; y: number } | null>(null);
  const lastStageCursorRef = useRef<{ x: number; y: number } | null>(null);
  const drawWheelRef = useRef({ accum: 0, lastTime: 0 });
  const drawToolRef = useRef(drawTool);
  const drawPrefsRef = useRef(drawPrefs);
  const radialConfigRef = useRef(radialConfig);

  drawPinnedRef.current = drawPinned;
  hoverOnEmptyWallRef.current = hoverOnEmptyWall;
  drawToolRef.current = drawTool;
  drawPrefsRef.current = drawPrefs;
  radialConfigRef.current = radialConfig;

  const activeCanDraw = Boolean(canDraw && !searching && !dragHud);
  const radialOpen = activeCanDraw && radialAnchor !== null;
  const drawReady =
    activeCanDraw &&
    !radialOpen &&
    (isDrawing || ((modHeld || drawPinned) && hoverOnEmptyWall));
  const drawFrameVisible =
    activeCanDraw &&
    (isDrawing || drawPinned || radialOpen || (modHeld && hoverOnEmptyWall));

  const drawReadyRef = useRef(drawReady);
  drawReadyRef.current = drawReady;
  const radialOpenRef = useRef(radialOpen);
  radialOpenRef.current = radialOpen;

  // Keep local strokes synced with incoming store/server updates when not mid-erase.
  useEffect(() => {
    if (drawSession.current?.mode === "eraser") return;
    strokesRef.current = strokes;
    setLocalStrokes(strokes);
  }, [strokes]);

  const updatePrefs = useCallback((patch: Partial<DrawPrefs>) => {
    setDrawPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveDrawPrefs(next);
      return next;
    });
  }, []);

  const updateRadialConfig = useCallback((next: RadialMenuConfig) => {
    setRadialConfig(next);
    saveRadialConfig(next);
  }, []);

  const syncHistoryFlags = useCallback(() => {
    setHistoryState({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
    });
  }, []);

  const resetModifierTap = useCallback(() => {
    modTapRef.current = {
      activeKey: null,
      downAt: 0,
      comboUsed: false,
      isSecondTap: false,
      pointerInside: false,
      lastTapKey: null,
      lastTapAt: 0,
    };
  }, []);

  const cancelPendingRmb = useCallback(() => {
    const p = pendingRmbRef.current;
    if (!p) return;
    pendingRmbRef.current = null;
    const wrap = outer.current;
    if (wrap && wrap.hasPointerCapture(p.pointerId)) {
      try {
        wrap.releasePointerCapture(p.pointerId);
      } catch {
        // ignore release error
      }
    }
  }, []);

  const closeRadialMenu = useCallback(() => {
    holdKeySessionRef.current = null;
    setRadialAnchor(null);
  }, []);

  const isPointerInOverlay = useCallback((): boolean => {
    const el = viewport.current?.parentElement ?? outer.current;
    if (!el) return false;
    const pt = lastPointerClientRef.current;
    if (!pt) return drawPinnedRef.current;
    const rect = el.getBoundingClientRect();
    return (
      pt.x >= rect.left &&
      pt.x <= rect.right &&
      pt.y >= rect.top &&
      pt.y <= rect.bottom
    );
  }, [viewport]);

  const openRadialMenuAtClient = useCallback(
    (clientX?: number, clientY?: number) => {
      const el = viewport.current?.parentElement;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const zoom = getCssZoomFactor();
      const pt =
        clientX !== undefined && clientY !== undefined
          ? { x: clientX, y: clientY }
          : lastPointerClientRef.current;
      if (pt) {
        setRadialAnchor({
          x: (pt.x - rect.left) / zoom,
          y: (pt.y - rect.top) / zoom,
        });
      } else {
        setRadialAnchor({
          x: el.clientWidth * 0.5,
          y: el.clientHeight * 0.5,
        });
      }
    },
    [viewport]
  );

  const dismissDrawingUi = useCallback(() => {
    cancelPendingRmb();
    holdKeySessionRef.current = null;
    resetModifierTap();
    setRadialAnchor(null);
    setDrawPinned(false);
  }, [cancelPendingRmb, resetModifierTap, setDrawPinned]);

  const commitStrokes = useCallback(
    (nextStrokes: WallDrawingStroke[], pushSnapshot?: WallDrawingStroke[]) => {
      if (pushSnapshot) {
        const nextUndo = undoStackRef.current.slice(-(MAX_DRAW_HISTORY - 1));
        nextUndo.push(pushSnapshot);
        undoStackRef.current = nextUndo;
        redoStackRef.current = [];
        syncHistoryFlags();
      }
      strokesRef.current = nextStrokes;
      setLocalStrokes(nextStrokes);
      onSaveDrawing?.(nextStrokes);
    },
    [onSaveDrawing, syncHistoryFlags]
  );

  const handleDrawUndo = useCallback(() => {
    if (undoStackRef.current.length === 0) return;
    const prev = undoStackRef.current.pop()!;
    redoStackRef.current.push(strokesRef.current);
    syncHistoryFlags();
    strokesRef.current = prev;
    setLocalStrokes(prev);
    onSaveDrawing?.(prev);
  }, [onSaveDrawing, syncHistoryFlags]);

  const handleDrawRedo = useCallback(() => {
    if (redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop()!;
    undoStackRef.current.push(strokesRef.current);
    syncHistoryFlags();
    strokesRef.current = next;
    setLocalStrokes(next);
    onSaveDrawing?.(next);
  }, [onSaveDrawing, syncHistoryFlags]);

  const handleDrawClear = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    commitStrokes([], strokesRef.current);
  }, [commitStrokes]);

  const updateCursorPosition = useCallback((stageX: number, stageY: number) => {
    lastStageCursorRef.current = { x: stageX, y: stageY };
    const el = cursorRef.current;
    if (!el) return;
    const vx = stageOffsetX.current + stageX * stageScale.current;
    const vy = stageTopPx.current + stageY * stageScale.current;
    el.style.transform = `translate3d(${vx}px, ${vy}px, 0) translate(-50%, -50%)`;
  }, []);

  const getCanvasStageBounds = useCallback(() => {
    const wrap = outer.current;
    const scale = stageScale.current || 1;
    const available = wrap?.clientWidth ?? WALL_STAGE_WIDTH;
    return {
      minX: -stageOffsetX.current / scale,
      maxX: (available - stageOffsetX.current) / scale,
      minY: -stageTopPx.current / scale,
    };
  }, []);

  const clientToStage = useCallback((clientX: number, clientY: number) => {
    const wrap = outer.current;
    if (!wrap) return { x: 0, y: 0, viewX: 0, viewY: 0 };
    const zoom = getCssZoomFactor();
    const wrapRect = wrap.getBoundingClientRect();
    const viewX = (clientX - wrapRect.left) / zoom;
    const viewY = (clientY - wrapRect.top) / zoom;
    const scale = stageScale.current || 1;
    return {
      x: (viewX - stageOffsetX.current) / scale,
      y: (viewY - stageTopPx.current) / scale,
      viewX,
      viewY,
    };
  }, []);

  const evaluatePointerAt = useCallback(
    (clientX: number, clientY: number) => {
      const wrap = outer.current;
      if (!wrap) {
        return { onEmptyWall: false, stageX: 0, stageY: 0 };
      }
      const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      if (!el || !wrap.contains(el)) {
        return { onEmptyWall: false, stageX: 0, stageY: 0 };
      }
      if (
        el.closest(
          "[data-wall-id], [data-wall-draw-ui], button, a, input, textarea, [contenteditable]"
        )
      ) {
        return { onEmptyWall: false, stageX: 0, stageY: 0 };
      }
      const { x: stageX, y: stageY, viewX, viewY } = clientToStage(clientX, clientY);
      const inBounds =
        viewX >= 0 &&
        viewX <= wrap.clientWidth &&
        viewY >= 0 &&
        viewY <= wrap.clientHeight;
      return { onEmptyWall: inBounds, stageX, stageY };
    },
    [clientToStage]
  );

  const syncHoverFromClient = useCallback(
    (clientX: number, clientY: number) => {
      if (!canDraw || searching || drag.current || rotateSession.current) {
        setHoverOnEmptyWall(false);
        return;
      }
      const info = evaluatePointerAt(clientX, clientY);
      setHoverOnEmptyWall(info.onEmptyWall);
      if (info.onEmptyWall) {
        updateCursorPosition(info.stageX, info.stageY);
      }
    },
    [canDraw, searching, evaluatePointerAt, updateCursorPosition]
  );

  const handlers = useRef({
    activateDrag: (_d: Drag) => {},
    paint: (_time: number) => {},
    finish: (_save: boolean, _event?: PointerEvent<HTMLDivElement>) => {},
    finishRotate: (_save: boolean, _event?: PointerEvent<HTMLButtonElement>) => {},
    finishDraw: (_save: boolean, _event?: PointerEvent<HTMLDivElement>) => {},
  });

  function applyStageMetrics(
    height: number,
    options?: { skipState?: boolean; smooth?: boolean }
  ) {
    const wrap = outer.current;
    const root = wall.current;
    if (!wrap || !root) return;
    const skipState = options?.skipState ?? false;
    const smooth = options?.smooth ?? false;
    stageHeight.current = height;
    if (searching) {
      stageScale.current = 1;
      stageOffsetX.current = 0;
      stageTopPx.current = 0;
      if (!skipState) {
        setRenderScale((prev) => (prev === 1 ? prev : 1));
      }
      root.style.width = "100%";
      root.style.height = height + "px";
      root.style.left = "";
      root.style.top = "";
      root.style.transform = "";
      root.style.transformOrigin = "";
      root.style.willChange = "";
      wrap.style.height = height + "px";
      return;
    }
    const available = wrap.clientWidth;
    const postAvailable = Math.max(0, available - STAGE_EDGE_GUTTER * 2);
    const scale = getStageScale(postAvailable, WALL_STAGE_WIDTH);
    const rawOffsetX = Math.max(0, (available - WALL_STAGE_WIDTH * scale) / 2);
    const rawTopPx = WALL_TOP_INSET * scale;
    const offsetX = smooth ? rawOffsetX : Math.round(rawOffsetX);
    const topPx = smooth ? rawTopPx : Math.round(rawTopPx);
    let effectiveHeight = height;
    if (smooth && canDraw && viewport.current) {
      const vp = viewport.current;
      const zoom = getCssZoomFactor();
      const outerRect = wrap.getBoundingClientRect();
      const vpRect = vp.getBoundingClientRect();
      const topInScroll = (outerRect.top - vpRect.top) / zoom + vp.scrollTop;
      const remaining = vp.clientHeight - topInScroll - topPx;
      const minHeight = Math.ceil(
        Math.max(posts.length === 0 ? 260 : 0, remaining / scale)
      );
      effectiveHeight = Math.max(contentStageHeight.current, minHeight);
      stageHeight.current = effectiveHeight;
    }
    stageScale.current = scale;
    stageOffsetX.current = offsetX;
    stageTopPx.current = topPx;
    if (!skipState) {
      setRenderScale((prev) => (Math.abs(prev - scale) < 0.001 ? prev : scale));
    }

    const stageW = WALL_STAGE_WIDTH + "px";
    const stageH = effectiveHeight + "px";
    if (root.style.width !== stageW) root.style.width = stageW;
    if (root.style.height !== stageH) root.style.height = stageH;

    if (smooth) {
      root.style.left = "0px";
      root.style.top = "0px";
      root.style.transformOrigin = "top left";
      root.style.willChange = "transform";
      root.style.transform =
        scale < 1
          ? `translate3d(${offsetX}px, ${topPx}px, 0) scale(${scale})`
          : `translate3d(${offsetX}px, ${topPx}px, 0)`;
    } else {
      root.style.left = offsetX + "px";
      root.style.top = topPx + "px";
      root.style.willChange = "";
      if (scale < 1) {
        root.style.transform = `scale(${scale})`;
        root.style.transformOrigin = "top left";
      } else {
        root.style.transform = "";
        root.style.transformOrigin = "";
      }
    }
    if (drawingGroupRef.current) {
      drawingGroupRef.current.setAttribute(
        "transform",
        scale < 1
          ? `translate(${offsetX} ${topPx}) scale(${scale})`
          : `translate(${offsetX} ${topPx})`
      );
    }
    const nextWrapHeight = Math.ceil(topPx + effectiveHeight * scale) + "px";
    if (wrap.style.height !== nextWrapHeight) {
      wrap.style.height = nextWrapHeight;
    }
  }

  // Measure the real cards on the fixed logical stage, including late media loads and threads.
  // Only the active card moves during a drag. Reflow the rest once on release.
  function arrange() {
    const wrap = outer.current;
    const root = wall.current;
    if (!wrap || !root) return;
    if (drag.current?.position || drawSession.current || rotateSession.current) {
      applyStageMetrics(stageHeight.current);
      return;
    }
    // Ensure stage width is set before reading card offsetWidth/offsetHeight.
    root.style.width = searching ? "100%" : WALL_STAGE_WIDTH + "px";
    const stageWidth = searching ? root.clientWidth : WALL_STAGE_WIDTH;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(":scope > [data-wall-id]"));
    const byId = new Map(nodes.map((node) => [node.dataset.wallId!, node]));
    const items = posts
      .map((post) => {
        const node = byId.get(post.id);
        if (!node) return null;
        return {
          id: post.id,
          position: searching ? null : post.position,
          width: node.offsetWidth,
          height: node.offsetHeight,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    const { placed, height } = layoutWall(items, stageWidth);
    rects.current = placed;

    let finalHeight = height;
    if (!searching) {
      const drawingHeight = getDrawingBoundsHeight(strokesRef.current);
      const contentBottom = Math.max(finalHeight, drawingHeight);
      finalHeight = contentBottom > 0 ? contentBottom + 16 : 0;
      contentStageHeight.current = finalHeight;

      const vp = viewport.current;
      if (canDraw && vp) {
        const zoom = getCssZoomFactor();
        const available = wrap.clientWidth;
        const scale = getStageScale(
          Math.max(0, available - STAGE_EDGE_GUTTER * 2),
          WALL_STAGE_WIDTH
        );
        const topPx = Math.round(WALL_TOP_INSET * scale);
        const outerRect = wrap.getBoundingClientRect();
        const vpRect = vp.getBoundingClientRect();
        const topInScroll = (outerRect.top - vpRect.top) / zoom + vp.scrollTop;
        const remaining = vp.clientHeight - topInScroll - topPx;
        const minHeight = Math.ceil(
          Math.max(posts.length === 0 ? 260 : 0, remaining / scale)
        );
        finalHeight = Math.max(finalHeight, minHeight);
      }
    }

    applyStageMetrics(finalHeight);
    for (const rect of placed) {
      const node = byId.get(rect.id);
      if (!node) continue;
      applyCardLayout(
        node,
        rect.left,
        rect.top,
        rect.width,
        rect.height,
        rect.boxWidth,
        rect.boxHeight,
        rect.scale,
        rect.rotate
      );
    }
    // An earlier anchor may push the dropped card below the visible edge.
    // Only follow an explicit move, never a comment resize or another user's update.
    const node = reveal.current && byId.get(reveal.current);
    reveal.current = null;
    const vp = viewport.current;
    if (node && vp) {
      const bounds = vp.getBoundingClientRect();
      const card = node.getBoundingClientRect();
      const margin = 12 * getCssZoomFactor();
      const bottom = Math.min(card.bottom, card.top + bounds.height - margin * 2);
      const delta =
        Math.min(0, card.top - bounds.top - margin) +
        Math.max(0, bottom - bounds.bottom + margin);
      if (delta) vp.scrollTop += delta / getCssZoomFactor();
    }
  }

  useLayoutEffect(() => {
    const wrap = outer.current!;
    const root = wall.current!;
    if (drag.current && (searching || !canMove || !drag.current.node.isConnected)) finish(false);
    if (rotateSession.current && (searching || !canMove || !rotateSession.current.node.isConnected)) finishRotate(false);
    if (drawSession.current && (searching || !canDraw)) finishDraw(false);
    arrange();
    let deferredArrange = false;
    const observer = new ResizeObserver(() => {
      if (isZoomTransitionActive() && !searching) {
        deferredArrange = true;
        applyStageMetrics(stageHeight.current, { skipState: true, smooth: true });
        return;
      }
      arrange();
    });
    observer.observe(wrap);
    if (viewport.current) observer.observe(viewport.current);
    if (searching) observer.observe(root);
    for (const node of root.querySelectorAll(":scope > [data-wall-id]")) observer.observe(node);
    const unsubZoom = subscribeZoomSettled(() => {
      if (deferredArrange) {
        deferredArrange = false;
        arrange();
      }
    });
    return () => {
      observer.disconnect();
      unsubZoom();
    };
  }, [posts, localStrokes, searching, canMove, canDraw, undo]);

  // Reset draw state if drawing becomes unavailable (modal opens, search starts, etc.)
  useEffect(() => {
    if (canDraw && !searching) return;
    cancelPendingRmb();
    holdKeySessionRef.current = null;
    if (drawSession.current) handlers.current.finishDraw(false);
    resetModifierTap();
    modHeldRef.current = false;
    setModHeld(false);
    setHoverOnEmptyWall(false);
    setRadialAnchor(null);
  }, [canDraw, searching, cancelPendingRmb, resetModifierTap]);

  // Keep cursor positioned cleanly whenever it appears.
  useLayoutEffect(() => {
    if (!drawReady || !cursorRef.current || !lastStageCursorRef.current) return;
    const { x, y } = lastStageCursorRef.current;
    updateCursorPosition(x, y);
  }, [drawReady, drawTool, activeEraseCursor, drawPrefs.brushSize, drawPrefs.eraserSize, renderScale, updateCursorPosition]);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 5000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  useLayoutEffect(
    () => () => {
      if (drag.current) cancelAnimationFrame(drag.current.frame);
      if (rotateSession.current) cancelAnimationFrame(rotateSession.current.frame);
      if (drawSession.current) cancelAnimationFrame(drawSession.current.frame);
      resetModifierTap();
      drag.current = null;
      rotateSession.current = null;
      drawSession.current = null;
    },
    [resetModifierTap]
  );

  // Sync modifier keys (double-tap Cmd/Ctrl for radial wheel, Cmd/Ctrl+drag to draw), Esc exit, undo/redo, and wheel resize.
  useEffect(() => {
    if (!canDraw || searching) return;

    const refreshLiveShapePreview = (s: DrawSession) => {
      if (s.mode !== "shape" || !s.shape || !livePathRef.current) return;
      const bounds = getCanvasStageBounds();
      const pts = buildShapePoints(s.shape, s.startX, s.startY, s.lastStageX, s.lastStageY, {
        constrain: s.shift,
        fromCenter: s.alt,
        minX: bounds.minX,
        maxX: bounds.maxX,
        minY: bounds.minY,
        maxY: MAX_WALL_Y,
      });
      livePathRef.current.setAttribute("d", strokePointsToSvgPath(pts));
    };

    const onWindowPointerMove = (event: globalThis.PointerEvent) => {
      lastPointerClientRef.current = { x: event.clientX, y: event.clientY };
      const nextMod = hasDrawModifier(event);
      if (nextMod !== modHeldRef.current) {
        modHeldRef.current = nextMod;
        setModHeld(nextMod);
      }
      if (!drawSession.current && !drag.current && !rotateSession.current) {
        syncHoverFromClient(event.clientX, event.clientY);
      }
    };

    const onWindowPointerDown = (event: globalThis.PointerEvent) => {
      lastPointerClientRef.current = { x: event.clientX, y: event.clientY };
      const tap = modTapRef.current;
      if (tap.activeKey) {
        tap.comboUsed = true;
      }
      tap.lastTapKey = null;
      tap.lastTapAt = 0;
    };

    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (drag.current || rotateSession.current) return;

      const inEditableOutsideDrawUi =
        (isEditableElement(event.target) || isEditableElement(document.activeElement)) &&
        !(event.target instanceof HTMLElement && event.target.closest("[data-wall-draw-ui]")) &&
        !(
          document.activeElement instanceof HTMLElement &&
          document.activeElement.closest("[data-wall-draw-ui]")
        );

      // Immediately exit drawing mode (and close radial menu / cancel active stroke) on Esc
      if (event.key === "Escape" && !inEditableOutsideDrawUi) {
        if (
          drawSession.current ||
          pendingRmbRef.current ||
          radialOpenRef.current ||
          drawPinnedRef.current
        ) {
          event.preventDefault();
          event.stopPropagation();
          cancelPendingRmb();
          if (drawSession.current) {
            handlers.current.finishDraw(false);
          }
          dismissDrawingUi();
          return;
        }
      }

      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        return;
      }

      // Blender-style hold key (Space or Tab) while in drawing mode: hold to open wheel, release to flick-commit
      const holdKeyPref = radialConfigRef.current.holdKey;
      const expectedHoldCode =
        holdKeyPref === "space" ? "Space" : holdKeyPref === "tab" ? "Tab" : null;
      if (
        expectedHoldCode &&
        event.code === expectedHoldCode &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        if (holdKeySessionRef.current?.code === expectedHoldCode) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const inPostCard =
          event.target instanceof HTMLElement &&
          Boolean(event.target.closest("[data-wall-id]"));
        if (
          drawPinnedRef.current &&
          !radialOpenRef.current &&
          !drawSession.current &&
          !pendingRmbRef.current &&
          !inPostCard &&
          isPointerInOverlay()
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (document.activeElement instanceof HTMLButtonElement) {
            document.activeElement.blur();
          }
          holdKeySessionRef.current = { code: expectedHoldCode };
          openRadialMenuAtClient();
          return;
        }
      }

      // Live constraint updates when toggling Shift / Alt mid-stroke
      if (event.key === "Shift" && drawSession.current) {
        const s = drawSession.current;
        s.shift = true;
        if (s.mode === "brush" && livePathRef.current) {
          livePathRef.current.setAttribute(
            "d",
            strokePointsToSvgPath([s.startX, s.startY, s.lastStageX, s.lastStageY])
          );
        } else if (s.mode === "shape") {
          refreshLiveShapePreview(s);
        }
        return;
      }
      if (event.key === "Alt" && drawSession.current?.mode === "shape") {
        const s = drawSession.current;
        s.alt = true;
        refreshLiveShapePreview(s);
        return;
      }

      // Draw modifier pressed (Command or Control): enables instant modifier+draw & tracks double-tap for radial menu
      if (isDrawModifierKey(event) && !event.altKey) {
        if (!modHeldRef.current) {
          modHeldRef.current = true;
          setModHeld(true);
        }
        if (!event.repeat && !event.shiftKey && !drawSession.current) {
          const tap = modTapRef.current;
          const now = performance.now();
          if (tap.activeKey && tap.activeKey !== event.key) {
            // Pressed both Meta and Control simultaneously -> treat as combo
            tap.comboUsed = true;
            tap.lastTapKey = null;
            tap.lastTapAt = 0;
          } else if (!tap.activeKey) {
            const isSecond =
              tap.lastTapKey === event.key && now - tap.lastTapAt <= DOUBLE_TAP_GAP_MS;
            tap.activeKey = event.key;
            tap.downAt = now;
            tap.comboUsed = false;
            tap.isSecondTap = isSecond;
            tap.pointerInside = isPointerInOverlay();
          }
        }
        if (lastPointerClientRef.current && !drawSession.current) {
          syncHoverFromClient(
            lastPointerClientRef.current.x,
            lastPointerClientRef.current.y
          );
        }
        return;
      }

      // Any other key pressed while Cmd/Ctrl is held marks it as a keyboard shortcut (Cmd+C, Cmd+Z, etc.)
      if (modTapRef.current.activeKey) {
        modTapRef.current.comboUsed = true;
        modTapRef.current.lastTapKey = null;
        modTapRef.current.lastTapAt = 0;
      }

      // Undo / Redo (Cmd+Z / Cmd+Shift+Z on macOS; Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on Win/Linux)
      const primaryMod = isMac
        ? event.metaKey && !event.ctrlKey && !event.altKey
        : event.ctrlKey && !event.metaKey && !event.altKey;
      const inDrawContext =
        radialOpenRef.current ||
        drawReadyRef.current ||
        drawPinnedRef.current ||
        Boolean(drawSession.current) ||
        hoverOnEmptyWallRef.current;

      if (primaryMod && inDrawContext) {
        if (event.code === "KeyZ" && !event.shiftKey) {
          if (undoStackRef.current.length > 0) {
            event.preventDefault();
            event.stopPropagation();
            handleDrawUndo();
          }
          return;
        }
        if (
          (event.code === "KeyZ" && event.shiftKey) ||
          (!isMac && event.code === "KeyY" && !event.shiftKey)
        ) {
          if (redoStackRef.current.length > 0) {
            event.preventDefault();
            event.stopPropagation();
            handleDrawRedo();
          }
          return;
        }
      }

      if (!primaryMod && !event.altKey && inDrawContext && !drawSession.current && !radialOpenRef.current) {
        if (event.code === "KeyE") {
          event.preventDefault();
          setDrawTool((prev) => (prev === "eraser" ? "brush" : "eraser"));
          return;
        }
        if (event.code === "BracketLeft" || event.code === "BracketRight") {
          event.preventDefault();
          const dir = event.code === "BracketRight" ? 1 : -1;
          if (drawToolRef.current === "eraser") {
            updatePrefs({
              eraserSize: clampEraserSize(drawPrefsRef.current.eraserSize + dir * 2),
            });
          } else {
            updatePrefs({
              brushSize: clampBrushSize(drawPrefsRef.current.brushSize + dir),
            });
          }
        }
      }
    };

    const onWindowKeyUp = (event: KeyboardEvent) => {
      if (
        holdKeySessionRef.current &&
        event.code === holdKeySessionRef.current.code
      ) {
        event.preventDefault();
        holdKeySessionRef.current = null;
        if (radialOpenRef.current) {
          radialMenuRef.current?.commitOnHoldRelease();
        }
        return;
      }

      if (event.key === "Shift" && drawSession.current) {
        const s = drawSession.current;
        s.shift = false;
        if (s.mode === "brush" && livePathRef.current) {
          livePathRef.current.setAttribute("d", strokePointsToSvgPath(s.points));
        } else if (s.mode === "shape") {
          refreshLiveShapePreview(s);
        }
      }
      if (event.key === "Alt" && drawSession.current?.mode === "shape") {
        const s = drawSession.current;
        s.alt = false;
        refreshLiveShapePreview(s);
      }

      const nextMod = hasDrawModifier(event);
      if (nextMod !== modHeldRef.current) {
        modHeldRef.current = nextMod;
        setModHeld(nextMod);
      }

      if (isDrawModifierKey(event)) {
        const tap = modTapRef.current;
        if (tap.activeKey !== event.key) return;
        const now = performance.now();
        const heldMs = now - tap.downAt;
        const cleanTap = !tap.comboUsed && heldMs <= MAX_TAP_HOLD_MS;
        const wasSecond = tap.isSecondTap;
        const pointerInside = tap.pointerInside;

        tap.activeKey = null;
        tap.comboUsed = false;
        tap.isSecondTap = false;

        if (!cleanTap) {
          tap.lastTapKey = null;
          tap.lastTapAt = 0;
          return;
        }

        if (wasSecond) {
          tap.lastTapKey = null;
          tap.lastTapAt = 0;
          if (radialOpenRef.current) {
            closeRadialMenu();
          } else if (pointerInside && !drawSession.current && !pendingRmbRef.current && !drag.current) {
            openRadialMenuAtClient();
          }
        } else {
          tap.lastTapKey = event.key;
          tap.lastTapAt = now;
        }
      }
    };

    const onWindowBlur = () => {
      cancelPendingRmb();
      holdKeySessionRef.current = null;
      resetModifierTap();
      if (modHeldRef.current) {
        modHeldRef.current = false;
        setModHeld(false);
      }
      if (drawSession.current) {
        handlers.current.finishDraw(true);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") onWindowBlur();
    };

    // Wheel adjusts brush/eraser size when hovering empty wall in draw-ready / drawing mode.
    const onWindowWheel = (event: WheelEvent) => {
      if (drag.current || rotateSession.current || radialOpenRef.current) return;
      if (!drawReadyRef.current && !drawSession.current) return;
      // Only hijack wheel when holding the draw modifier OR actively drawing
      // (in pinned mode without modifier held, normal scrolling still works!).
      if (!modHeldRef.current && !drawSession.current) return;

      event.preventDefault();
      const rawDelta =
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (rawDelta === 0) return;

      const now = performance.now();
      const state = drawWheelRef.current;
      if (
        now - state.lastTime > 160 ||
        (state.accum !== 0 && Math.sign(rawDelta) !== Math.sign(state.accum))
      ) {
        state.accum = 0;
      }
      const idle = now - state.lastTime > 140;
      state.lastTime = now;

      let steps = 0;
      if (event.deltaMode !== 0) {
        steps = Math.sign(rawDelta);
      } else if (Math.abs(rawDelta) >= 40) {
        steps = Math.sign(rawDelta);
      } else if (idle && Math.abs(rawDelta) >= 3) {
        steps = Math.sign(rawDelta);
      } else {
        state.accum += rawDelta;
        const threshold = 18;
        if (Math.abs(state.accum) >= threshold) {
          steps = Math.trunc(state.accum / threshold);
          state.accum -= steps * threshold;
        }
      }
      if (steps === 0) return;

      const delta = -steps;
      const isErasing =
        drawSession.current?.mode === "eraser" || drawToolRef.current === "eraser";
      if (isErasing) {
        const nextSize = clampEraserSize(drawPrefsRef.current.eraserSize + delta * 2);
        updatePrefs({ eraserSize: nextSize });
        if (drawSession.current) drawSession.current.size = nextSize;
      } else {
        const nextSize = clampBrushSize(drawPrefsRef.current.brushSize + delta);
        updatePrefs({ brushSize: nextSize });
        if (drawSession.current) {
          drawSession.current.size = nextSize;
          if (livePathRef.current) {
            livePathRef.current.setAttribute("stroke-width", String(nextSize));
          }
        }
      }
    };

    const onViewportScroll = () => {
      if (
        drawSession.current ||
        drag.current ||
        rotateSession.current ||
        radialOpenRef.current ||
        !lastPointerClientRef.current ||
        (!modHeldRef.current && !drawPinnedRef.current)
      ) {
        return;
      }
      syncHoverFromClient(
        lastPointerClientRef.current.x,
        lastPointerClientRef.current.y
      );
    };

    const vp = viewport.current;
    window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
    window.addEventListener("pointerdown", onWindowPointerDown, true);
    window.addEventListener("keydown", onWindowKeyDown, true);
    window.addEventListener("keyup", onWindowKeyUp, true);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("wheel", onWindowWheel, { passive: false, capture: true });
    vp?.addEventListener("scroll", onViewportScroll, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerdown", onWindowPointerDown, true);
      window.removeEventListener("keydown", onWindowKeyDown, true);
      window.removeEventListener("keyup", onWindowKeyUp, true);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("wheel", onWindowWheel, { capture: true });
      vp?.removeEventListener("scroll", onViewportScroll);
    };
  }, [
    canDraw,
    searching,
    isMac,
    viewport,
    getCanvasStageBounds,
    syncHoverFromClient,
    isPointerInOverlay,
    openRadialMenuAtClient,
    closeRadialMenu,
    cancelPendingRmb,
    resetModifierTap,
    dismissDrawingUi,
    handleDrawUndo,
    handleDrawRedo,
    updatePrefs,
  ]);

  // --- Post dragging handlers ---

  function commit(id: string, position: WallPosition) {
    const post = posts.find((p) => p.id === id);
    if (!post) return;
    reveal.current = id;
    setUndo({ id, previous: post.position ?? null });
    onMove(id, position);
  }

  function activateDrag(d: Drag) {
    if (d.node.dataset.moving === "true") return;
    setUndo(null);
    setRadialAnchor(null);
    d.node.focus({ preventScroll: true });
    d.node.dataset.moving = "true";
    setDragHud({ scale: d.scale, rotate: d.rotate, mode: "drag" });
    d.lastTime = performance.now();
    if (!d.frame) tick(d.lastTime);
  }

  function start(event: PointerEvent<HTMLDivElement>, id: string) {
    if (!event.isPrimary || event.button !== 0 || drag.current || rotateSession.current || drawSession.current || radialOpenRef.current) return;
    const target = event.target as HTMLElement;
    suppressClick.current = false;
    if (
      target.closest(
        "button:not([data-wall-photo]), a, input, textarea, video, [contenteditable], [data-wall-static], [data-editing='true'], .select-text"
      )
    ) {
      return;
    }
    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    const existing = posts.find((p) => p.id === id)?.position ?? null;
    // Keep an ordinary click on the image button until the drag threshold or wheel gesture.
    const capture = target.closest("[data-wall-photo]") ?? node;
    capture.setPointerCapture(event.pointerId);
    const anchorX =
      rect.width > 0 ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : 0.5;
    const anchorY =
      rect.height > 0 ? Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) : 0.5;
    drag.current = {
      id,
      node,
      capture,
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      anchorX,
      anchorY,
      scale: getPostScale(existing),
      rotate: getPostRotate(existing),
      wheelAccum: 0,
      lastWheelTime: 0,
      lastWheelShift: false,
      free: event.altKey,
      frame: 0,
      lastTime: 0,
    };
  }

  function paint(time: number) {
    const d = drag.current;
    const root = wall.current;
    const vp = viewport.current;
    if (!d || !root || !vp) return;
    const zoom = getCssZoomFactor();
    const coordScale = zoom * stageScale.current;
    const bounds = vp.getBoundingClientRect();
    const edge = 56 * zoom;
    const speed = Math.max(
      -1,
      Math.min(
        1,
        Math.max(0, d.clientY - bounds.bottom + edge) / edge -
          Math.max(0, bounds.top + edge - d.clientY) / edge
      )
    );
    const delta = Math.min(32, Math.max(0, time - d.lastTime));
    d.lastTime = time;
    const rawW = d.node.offsetWidth;
    const rawH = d.node.offsetHeight;
    const box = getCardBox(rawW, rawH, d.scale, d.rotate, WALL_STAGE_WIDTH);
    if (
      speed > 0 &&
      vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 24 &&
      stageHeight.current < MAX_WALL_Y + box.boxHeight
    ) {
      applyStageMetrics(stageHeight.current + 128);
    }
    if (speed) vp.scrollTop += speed * Math.abs(speed) * delta * 0.8;
    const origin = root.getBoundingClientRect();
    const x = (d.clientX - origin.left) / coordScale - d.anchorX * box.boxWidth;
    const y = (d.clientY - origin.top) / coordScale - d.anchorY * box.boxHeight;
    const travel = Math.max(0, WALL_STAGE_WIDTH - box.boxWidth);
    const snap = d.free
      ? { left: x, guide: null }
      : snapWallX(
          x,
          box.boxWidth,
          WALL_STAGE_WIDTH,
          rects.current.filter((r) => r.id !== d.id)
        );
    const old = rects.current.find((r) => r.id === d.id);
    d.position = toPosition(snap.left, y, travel, old?.position?.x, {
      scale: d.scale,
      rotate: d.rotate,
    });
    const line = guide.current!;
    line.hidden = snap.guide === null;
    if (snap.guide !== null) line.style.left = snap.guide + "px";
    applyCardLayout(
      d.node,
      Math.round(d.position.x * travel),
      d.position.y,
      rawW,
      rawH,
      box.boxWidth,
      box.boxHeight,
      box.scale,
      box.rotate
    );
  }

  function tick(time: number) {
    const d = drag.current;
    if (!d) return;
    paint(time);
    d.frame = requestAnimationFrame(tick);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointer) return;
    d.clientX = event.clientX;
    d.clientY = event.clientY;
    d.free = event.altKey;
    if (d.position || Math.hypot(d.clientX - d.startX, d.clientY - d.startY) < 5) return;
    activateDrag(d);
  }

  function finish(save: boolean, event?: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || (event && event.pointerId !== d.pointer)) return;
    cancelAnimationFrame(d.frame);
    if (event && d.position && save) {
      d.clientX = event.clientX;
      d.clientY = event.clientY;
      paint(performance.now());
    }
    drag.current = null;
    setDragHud(null);
    delete d.node.dataset.moving;
    if (guide.current) guide.current.hidden = true;
    if (d.capture.hasPointerCapture(d.pointer)) d.capture.releasePointerCapture(d.pointer);
    if (!d.position) return;
    suppressClick.current = true;
    if (save) commit(d.id, d.position);
    else arrange();
  }

  // --- Post rotate handle handlers ---

  function renderRotateFrame(r: RotateSession, displayRotate: number) {
    const rawW = r.node.offsetWidth;
    const rawH = r.node.offsetHeight;
    const box = getCardBox(rawW, rawH, r.scale, r.rotate, WALL_STAGE_WIDTH);
    const travel = Math.max(0, WALL_STAGE_WIDTH - box.boxWidth);
    const nextLeft = Math.max(0, Math.min(travel, r.anchorCenterX - box.boxWidth / 2));
    const nextTop = Math.max(0, r.anchorCenterY - box.boxHeight / 2);
    const old = rects.current.find((rect) => rect.id === r.id);
    r.position = toPosition(nextLeft, nextTop, travel, old?.position?.x, {
      scale: r.scale,
      rotate: r.rotate,
    });
    const visual =
      Math.round(Math.min(MAX_POST_ROTATE + MAX_ROTATE_OVERSHOOT, Math.max(MIN_POST_ROTATE - MAX_ROTATE_OVERSHOOT, displayRotate)) * 100) /
      100;
    applyCardLayout(
      r.node,
      nextLeft,
      nextTop,
      rawW,
      rawH,
      box.boxWidth,
      box.boxHeight,
      box.scale,
      visual === 0 ? 0 : visual
    );
    setDragHud((prev) =>
      prev &&
      prev.mode === "rotate" &&
      prev.scale === box.scale &&
      prev.rotate === box.rotate
        ? prev
        : { scale: box.scale, rotate: box.rotate, mode: "rotate" }
    );
  }

  function rotateTick(time: number) {
    const r = rotateSession.current;
    if (!r) return;
    const dt = Math.min(0.032, Math.max(0.001, (time - r.lastTime) / 1000));
    r.lastTime = time;
    const accel =
      ROTATE_SPRING_STIFFNESS * (r.rotate - r.visualRotate) -
      ROTATE_SPRING_DAMPING * r.velocity;
    r.velocity += accel * dt;
    r.visualRotate += r.velocity * dt;

    if (Math.abs(r.rotate - r.visualRotate) < 0.02 && Math.abs(r.velocity) < 0.08) {
      r.visualRotate = r.rotate;
      r.velocity = 0;
      r.frame = 0;
      renderRotateFrame(r, r.rotate);
      return;
    }

    renderRotateFrame(r, r.visualRotate);
    r.frame = requestAnimationFrame(rotateTick);
  }

  function applyRotateAngle(r: RotateSession, nextRotate: number) {
    const clamped = clampPostRotate(nextRotate);
    r.rotate = clamped;
    if (prefersReducedMotion()) {
      r.visualRotate = clamped;
      r.velocity = 0;
      if (r.frame) {
        cancelAnimationFrame(r.frame);
        r.frame = 0;
      }
      renderRotateFrame(r, clamped);
      return;
    }
    if (!r.frame) {
      r.lastTime = performance.now();
      r.frame = requestAnimationFrame(rotateTick);
    }
  }

  function startRotate(event: PointerEvent<HTMLButtonElement>, id: string) {
    event.stopPropagation();
    if (!event.isPrimary || event.button !== 0 || drag.current || rotateSession.current || drawSession.current || radialOpenRef.current) {
      return;
    }
    const node = event.currentTarget.closest<HTMLDivElement>("[data-wall-id]");
    const rect = rects.current.find((item) => item.id === id);
    if (!node || !rect) return;

    event.preventDefault();
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(node, true)) {
      selection.removeAllRanges();
    }

    const existing = posts.find((p) => p.id === id)?.position ?? null;
    const scale = getPostScale(existing);
    const rotate = getPostRotate(existing);
    const bounds = node.getBoundingClientRect();
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const startAngle = Math.atan2(event.clientY - centerY, event.clientX - centerX) * (180 / Math.PI);

    setUndo(null);
    setRadialAnchor(null);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    node.focus({ preventScroll: true });
    node.dataset.rotating = "true";

    rotateSession.current = {
      id,
      node,
      capture: event.currentTarget,
      pointer: event.pointerId,
      centerX,
      centerY,
      anchorCenterX: rect.left + rect.boxWidth / 2,
      anchorCenterY: rect.top + rect.boxHeight / 2,
      startAngle,
      startRotate: rotate,
      scale,
      rotate,
      visualRotate: rotate,
      velocity: 0,
      frame: 0,
      lastTime: performance.now(),
    };
    setDragHud({ scale: rect.scale, rotate, mode: "rotate" });
  }

  function moveRotate(event: PointerEvent<HTMLButtonElement>) {
    const r = rotateSession.current;
    if (!r || event.pointerId !== r.pointer) return;
    event.stopPropagation();
    const currentAngle = Math.atan2(event.clientY - r.centerY, event.clientX - r.centerX) * (180 / Math.PI);
    let delta = currentAngle - r.startAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    let next = r.startRotate + delta;
    if (event.shiftKey) {
      next = Math.round(next / 5) * 5;
    } else if (Math.abs(next) <= 2) {
      next = 0;
    }
    applyRotateAngle(r, next);
  }

  function finishRotate(save: boolean, event?: PointerEvent<HTMLButtonElement>) {
    const r = rotateSession.current;
    if (!r || (event && event.pointerId !== r.pointer)) return;
    if (r.frame) cancelAnimationFrame(r.frame);
    rotateSession.current = null;
    setDragHud(null);
    delete r.node.dataset.rotating;
    if (r.capture.hasPointerCapture(r.pointer)) {
      r.capture.releasePointerCapture(r.pointer);
    }
    if (!r.position || r.rotate === r.startRotate) {
      if (!save || Math.abs(r.visualRotate - r.startRotate) > 0.02) arrange();
      return;
    }
    if (save) commit(r.id, r.position);
    else arrange();
  }

  function resetRotate(id: string) {
    const rect = rects.current.find((item) => item.id === id);
    const post = posts.find((p) => p.id === id);
    if (!rect || !post) return;
    const currentRotate = getPostRotate(post.position);
    if (currentRotate === 0) return;
    const currentScale = getPostScale(post.position);
    const box = getCardBox(rect.width, rect.height, currentScale, 0, WALL_STAGE_WIDTH);
    const travel = Math.max(0, WALL_STAGE_WIDTH - box.boxWidth);
    const nextLeft = Math.max(0, Math.min(travel, rect.left + (rect.boxWidth - box.boxWidth) / 2));
    const nextTop = Math.max(0, rect.top + (rect.boxHeight - box.boxHeight) / 2);
    commit(
      id,
      toPosition(nextLeft, nextTop, travel, post.position?.x, {
        scale: currentScale,
        rotate: 0,
      })
    );
  }

  // --- Wall drawing handlers ---

  function applyDrawPoint(session: DrawSession, stageX: number, stageY: number) {
    const bounds = getCanvasStageBounds();
    const x = clampStageX(stageX, bounds.minX, bounds.maxX);
    const y = clampStageY(stageY, bounds.minY, MAX_WALL_Y);
    updateCursorPosition(x, y);

    if (session.mode === "brush") {
      if (session.shift) {
        const preview = [session.startX, session.startY, x, y];
        session.lastStageX = x;
        session.lastStageY = y;
        if (livePathRef.current) {
          livePathRef.current.setAttribute("d", strokePointsToSvgPath(preview));
        }
        return;
      }
      const dist = Math.hypot(x - session.lastStageX, y - session.lastStageY);
      if (dist < 1.4) return;
      session.points.push(x, y);
      session.lastStageX = x;
      session.lastStageY = y;
      if (livePathRef.current) {
        livePathRef.current.setAttribute("d", strokePointsToSvgPath(session.points));
      }
    } else if (session.mode === "shape" && session.shape) {
      session.lastStageX = x;
      session.lastStageY = y;
      const shapePoints = buildShapePoints(
        session.shape,
        session.startX,
        session.startY,
        x,
        y,
        {
          constrain: session.shift,
          fromCenter: session.alt,
          minX: bounds.minX,
          maxX: bounds.maxX,
          minY: bounds.minY,
          maxY: MAX_WALL_Y,
        }
      );
      if (livePathRef.current) {
        livePathRef.current.setAttribute("d", strokePointsToSvgPath(shapePoints));
      }
    } else {
      const res = eraseStrokesAlongSegment(
        strokesRef.current,
        session.lastStageX,
        session.lastStageY,
        x,
        y,
        session.size * 0.5
      );
      session.lastStageX = x;
      session.lastStageY = y;
      if (res.changed) {
        session.eraseDirty = true;
        strokesRef.current = res.strokes;
        setLocalStrokes(res.strokes);
      }
    }
  }

  function drawTick(time: number) {
    const session = drawSession.current;
    const root = wall.current;
    const vp = viewport.current;
    if (!session || !root || !vp) return;

    const zoom = getCssZoomFactor();
    const bounds = vp.getBoundingClientRect();
    const edge = 48 * zoom;
    const speed = Math.max(
      -1,
      Math.min(
        1,
        Math.max(0, session.clientY - bounds.bottom + edge) / edge -
          Math.max(0, bounds.top + edge - session.clientY) / edge
      )
    );
    const delta = Math.min(32, Math.max(0, time - session.lastTime));
    session.lastTime = time;

    if (
      speed > 0 &&
      vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 24 &&
      stageHeight.current < MAX_WALL_Y
    ) {
      applyStageMetrics(Math.min(MAX_WALL_Y, stageHeight.current + 128));
    }
    if (speed) {
      vp.scrollTop += speed * Math.abs(speed) * delta * 0.7;
      const pt = clientToStage(session.clientX, session.clientY);
      applyDrawPoint(session, pt.x, pt.y);
    }

    session.frame = requestAnimationFrame(drawTick);
  }

  function beginDrawSession(opts: {
    pointerId: number;
    mode: WallDrawTool;
    clientX: number;
    clientY: number;
    startStageX: number;
    startStageY: number;
    shiftKey: boolean;
    altKey: boolean;
    modifierActive: boolean;
    initialEraseTo?: { x: number; y: number };
  }) {
    const wrap = outer.current;
    if (!wrap) return;
    if (opts.mode !== "eraser" && strokesRef.current.length >= MAX_DRAWING_STROKES) {
      pushToast(t("playersWallDrawLimitToast"), "error");
      return;
    }

    setUndo(null);
    if (opts.modifierActive && !drawPinnedRef.current) {
      setDrawPinned(true);
    }

    const size =
      opts.mode === "eraser"
        ? drawPrefsRef.current.eraserSize
        : drawPrefsRef.current.brushSize;
    const color = drawPrefsRef.current.color;
    const shape = opts.mode === "shape" ? drawPrefsRef.current.activeShape : undefined;

    if (!wrap.hasPointerCapture(opts.pointerId)) {
      try {
        wrap.setPointerCapture(opts.pointerId);
      } catch {
        // ignore if pointer cannot be captured
      }
    }

    const endX = opts.initialEraseTo?.x ?? opts.startStageX;
    const endY = opts.initialEraseTo?.y ?? opts.startStageY;

    const session: DrawSession = {
      pointerId: opts.pointerId,
      mode: opts.mode,
      shape,
      color,
      size,
      points: [opts.startStageX, opts.startStageY],
      startX: opts.startStageX,
      startY: opts.startStageY,
      lastStageX: endX,
      lastStageY: endY,
      clientX: opts.clientX,
      clientY: opts.clientY,
      shift: opts.shiftKey,
      alt: opts.altKey,
      frame: 0,
      lastTime: performance.now(),
      eraseBefore: opts.mode === "eraser" ? strokesRef.current : null,
      eraseDirty: false,
    };
    drawSession.current = session;
    setIsDrawing(true);
    setActiveEraseCursor(opts.mode === "eraser");
    setHoverOnEmptyWall(true);
    updateCursorPosition(endX, endY);

    if (opts.mode === "brush" || opts.mode === "shape") {
      if (livePathRef.current) {
        livePathRef.current.setAttribute("stroke", resolveStrokeColor(color));
        livePathRef.current.setAttribute("stroke-width", String(size));
        livePathRef.current.setAttribute(
          "d",
          opts.mode === "brush" ? strokePointsToSvgPath(session.points) : ""
        );
        livePathRef.current.style.display = "";
      }
    } else {
      const res = eraseStrokesAlongSegment(
        strokesRef.current,
        opts.startStageX,
        opts.startStageY,
        endX,
        endY,
        size * 0.5
      );
      if (res.changed) {
        session.eraseDirty = true;
        strokesRef.current = res.strokes;
        setLocalStrokes(res.strokes);
      }
    }

    session.frame = requestAnimationFrame(drawTick);
  }

  function startDraw(event: PointerEvent<HTMLDivElement>) {
    if (
      !activeCanDraw ||
      drag.current ||
      rotateSession.current ||
      drawSession.current ||
      pendingRmbRef.current ||
      radialOpenRef.current
    ) {
      return;
    }
    if (!event.isPrimary || (event.button !== 0 && event.button !== 2)) return;

    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        "[data-wall-id], [data-wall-draw-ui], button, a, input, textarea, [contenteditable]"
      )
    ) {
      return;
    }

    const modifierActive = hasDrawModifier(event);
    if (modifierActive !== modHeldRef.current) {
      modHeldRef.current = modifierActive;
      setModHeld(modifierActive);
    }
    if (!modifierActive && !drawPinnedRef.current) return;

    const wrap = outer.current;
    if (!wrap) return;
    const pt = clientToStage(event.clientX, event.clientY);
    if (
      pt.viewX < 0 ||
      pt.viewX > wrap.clientWidth ||
      pt.viewY < 0 ||
      pt.viewY > wrap.clientHeight
    ) {
      return;
    }

    const bounds = getCanvasStageBounds();
    const startX = clampStageX(pt.x, bounds.minX, bounds.maxX);
    const startY = clampStageY(pt.y, bounds.minY, MAX_WALL_Y);

    // Right button: short click (< 5 px) opens radial wheel at cursor; drag (>= 5 px) quick-erases.
    if (event.button === 2) {
      event.preventDefault();
      setUndo(null);
      try {
        wrap.setPointerCapture(event.pointerId);
      } catch {
        // ignore capture error
      }
      pendingRmbRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startStageX: startX,
        startStageY: startY,
        modifierActive,
      };
      return;
    }

    event.preventDefault();
    beginDrawSession({
      pointerId: event.pointerId,
      mode: drawToolRef.current,
      clientX: event.clientX,
      clientY: event.clientY,
      startStageX: startX,
      startStageY: startY,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      modifierActive,
    });
  }

  function handleRadialBackdropDrawStart(event: PointerEvent<HTMLDivElement>) {
    closeRadialMenu();
    if (
      !activeCanDraw ||
      drag.current ||
      rotateSession.current ||
      drawSession.current ||
      pendingRmbRef.current
    ) {
      return;
    }
    const modifierActive = hasDrawModifier(event);
    if (!drawPinnedRef.current && !modifierActive) return;

    const wrap = outer.current;
    if (!wrap) return;
    const stack = document.elementsFromPoint(event.clientX, event.clientY);
    const underlying = stack.find(
      (node): node is HTMLElement =>
        node instanceof HTMLElement && !node.closest("[data-wall-draw-ui]")
    );
    if (!underlying || !wrap.contains(underlying)) return;
    if (
      underlying.closest(
        "[data-wall-id], button, a, input, textarea, [contenteditable]"
      )
    ) {
      return;
    }

    const pt = clientToStage(event.clientX, event.clientY);
    if (
      pt.viewX < 0 ||
      pt.viewX > wrap.clientWidth ||
      pt.viewY < 0 ||
      pt.viewY > wrap.clientHeight
    ) {
      return;
    }

    event.preventDefault();
    const bounds = getCanvasStageBounds();
    const startX = clampStageX(pt.x, bounds.minX, bounds.maxX);
    const startY = clampStageY(pt.y, bounds.minY, MAX_WALL_Y);
    beginDrawSession({
      pointerId: event.pointerId,
      mode: drawToolRef.current,
      clientX: event.clientX,
      clientY: event.clientY,
      startStageX: startX,
      startStageY: startY,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      modifierActive,
    });
  }

  function moveDraw(event: PointerEvent<HTMLDivElement>) {
    const pending = pendingRmbRef.current;
    if (pending && pending.pointerId === event.pointerId) {
      const dist = Math.hypot(
        event.clientX - pending.startClientX,
        event.clientY - pending.startClientY
      );
      if (dist >= RMB_DRAG_THRESHOLD_PX) {
        pendingRmbRef.current = null;
        const pt = clientToStage(event.clientX, event.clientY);
        const bounds = getCanvasStageBounds();
        const curX = clampStageX(pt.x, bounds.minX, bounds.maxX);
        const curY = clampStageY(pt.y, bounds.minY, MAX_WALL_Y);
        beginDrawSession({
          pointerId: pending.pointerId,
          mode: "eraser",
          clientX: event.clientX,
          clientY: event.clientY,
          startStageX: pending.startStageX,
          startStageY: pending.startStageY,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          modifierActive: pending.modifierActive,
          initialEraseTo: { x: curX, y: curY },
        });
      }
      return;
    }

    const session = drawSession.current;
    if (!session || event.pointerId !== session.pointerId) return;
    session.clientX = event.clientX;
    session.clientY = event.clientY;
    session.shift = event.shiftKey;
    session.alt = event.altKey;
    const pt = clientToStage(event.clientX, event.clientY);
    applyDrawPoint(session, pt.x, pt.y);
  }

  function finishDraw(save: boolean, event?: PointerEvent<HTMLDivElement>) {
    const pending = pendingRmbRef.current;
    if (pending && (!event || event.pointerId === pending.pointerId)) {
      pendingRmbRef.current = null;
      const wrap = outer.current;
      if (wrap && wrap.hasPointerCapture(pending.pointerId)) {
        try {
          wrap.releasePointerCapture(pending.pointerId);
        } catch {
          // ignore release error
        }
      }
      if (save) {
        openRadialMenuAtClient(
          event?.clientX ?? pending.startClientX,
          event?.clientY ?? pending.startClientY
        );
      }
      return;
    }

    const session = drawSession.current;
    if (!session || (event && event.pointerId !== session.pointerId)) return;
    cancelAnimationFrame(session.frame);
    if (event && save) {
      session.clientX = event.clientX;
      session.clientY = event.clientY;
      session.shift = event.shiftKey;
      session.alt = event.altKey;
      const pt = clientToStage(event.clientX, event.clientY);
      applyDrawPoint(session, pt.x, pt.y);
    }

    drawSession.current = null;
    setIsDrawing(false);
    setActiveEraseCursor(false);

    if (livePathRef.current) {
      livePathRef.current.setAttribute("d", "");
      livePathRef.current.style.display = "none";
    }
    const wrap = outer.current;
    if (wrap && wrap.hasPointerCapture(session.pointerId)) {
      wrap.releasePointerCapture(session.pointerId);
    }

    if (session.mode === "brush") {
      if (save) {
        const rawPoints = session.shift
          ? [session.startX, session.startY, session.lastStageX, session.lastStageY]
          : session.points;
        const simplified = simplifyStrokePoints(rawPoints, 0.75);
        if (simplified.length >= 2) {
          const stroke: WallDrawingStroke = {
            id: createStrokeId(),
            color: session.color,
            size: session.size,
            points: simplified,
          };
          const previous = strokesRef.current;
          commitStrokes([...previous, stroke], previous);
        }
      }
    } else if (session.mode === "shape" && session.shape) {
      if (
        save &&
        Math.hypot(session.lastStageX - session.startX, session.lastStageY - session.startY) >= 2
      ) {
        const bounds = getCanvasStageBounds();
        const shapePoints = buildShapePoints(
          session.shape,
          session.startX,
          session.startY,
          session.lastStageX,
          session.lastStageY,
          {
            constrain: session.shift,
            fromCenter: session.alt,
            minX: bounds.minX,
            maxX: bounds.maxX,
            minY: bounds.minY,
            maxY: MAX_WALL_Y,
          }
        );
        if (shapePoints.length >= 4) {
          const stroke: WallDrawingStroke = {
            id: createStrokeId(),
            color: session.color,
            size: session.size,
            points: shapePoints,
          };
          const previous = strokesRef.current;
          commitStrokes([...previous, stroke], previous);
        }
      }
    } else if (session.eraseDirty) {
      if (save && session.eraseBefore) {
        commitStrokes(strokesRef.current, session.eraseBefore);
      } else if (!save && session.eraseBefore) {
        strokesRef.current = session.eraseBefore;
        setLocalStrokes(session.eraseBefore);
      }
    }

    arrange();
    if (event) {
      syncHoverFromClient(event.clientX, event.clientY);
    }
  }

  handlers.current = { activateDrag, paint, finish, finishRotate, finishDraw };

  // Wheel resize (1% per notch) & Shift+wheel tilt (1deg per notch) while holding a post card.
  useEffect(() => {
    if (!canMove || searching) return;

    const onWheel = (event: WheelEvent) => {
      const d = drag.current;
      if (!d) return;
      event.preventDefault();
      // On macOS, Shift + vertical mouse wheel is delivered in deltaX instead of deltaY.
      const rawDelta =
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (rawDelta === 0) return;

      const now = performance.now();
      const isRotate = event.shiftKey;
      if (
        now - d.lastWheelTime > 160 ||
        d.lastWheelShift !== isRotate ||
        (d.wheelAccum !== 0 && Math.sign(rawDelta) !== Math.sign(d.wheelAccum))
      ) {
        d.wheelAccum = 0;
      }
      const idle = now - d.lastWheelTime > 140 || d.lastWheelShift !== isRotate;
      d.lastWheelTime = now;
      d.lastWheelShift = isRotate;

      let steps = 0;
      if (event.deltaMode !== 0) {
        steps = Math.sign(rawDelta);
      } else if (Math.abs(rawDelta) >= 40) {
        steps = Math.sign(rawDelta);
      } else if (idle && Math.abs(rawDelta) >= 3) {
        steps = Math.sign(rawDelta);
      } else {
        d.wheelAccum += rawDelta;
        const threshold = 18;
        if (Math.abs(d.wheelAccum) >= threshold) {
          steps = Math.trunc(d.wheelAccum / threshold);
          d.wheelAccum -= steps * threshold;
        }
      }
      if (steps === 0) return;

      if (isRotate) {
        d.rotate = clampPostRotate(d.rotate + steps);
      } else {
        const maxFit = getMaxFittingScale(
          d.node.offsetWidth,
          d.node.offsetHeight,
          d.rotate,
          WALL_STAGE_WIDTH
        );
        const next = d.scale - steps * POST_SCALE_STEP;
        d.scale = clampPostScale(
          steps < 0 ? Math.min(maxFit, next) : Math.max(MIN_POST_SCALE, next)
        );
      }

      handlers.current.activateDrag(d);
      setDragHud({ scale: d.scale, rotate: d.rotate, mode: "drag" });
      handlers.current.paint(now);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const r = rotateSession.current;
      if (r) {
        if (event.key === "Escape") {
          event.preventDefault();
          handlers.current.finishRotate(false);
          return;
        }
        if (event.key === "0") {
          event.preventDefault();
          applyRotateAngle(r, 0);
        }
        return;
      }
      const d = drag.current;
      if (!d) return;
      if (event.key === "Escape") {
        event.preventDefault();
        handlers.current.finish(false);
        return;
      }
      if (event.key === "0") {
        event.preventDefault();
        d.scale = 1;
        d.rotate = 0;
        handlers.current.activateDrag(d);
        setDragHud({ scale: 1, rotate: 0, mode: "drag" });
        handlers.current.paint(performance.now());
      }
    };

    const cancelActiveTransform = () => {
      if (rotateSession.current) handlers.current.finishRotate(false);
      if (drag.current) handlers.current.finish(false);
    };

    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("dragstart", cancelActiveTransform, true);
    window.addEventListener("blur", cancelActiveTransform);
    return () => {
      window.removeEventListener("wheel", onWheel, { capture: true });
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("dragstart", cancelActiveTransform, true);
      window.removeEventListener("blur", cancelActiveTransform);
    };
  }, [canMove, searching]);

  const overlay = viewport.current?.parentElement;
  const cursorIsEraser = activeEraseCursor || (!isDrawing && drawTool === "eraser");
  const cursorIsShape = !cursorIsEraser && drawTool === "shape";
  const cursorDiameter = Math.max(
    6,
    Math.round((cursorIsEraser ? drawPrefs.eraserSize : drawPrefs.brushSize) * renderScale)
  );
  const cursorStrokeColor = resolveStrokeColor(drawPrefs.color);
  const showEmptyOverlay =
    Boolean(emptyState) && !searching && posts.length === 0 && localStrokes.length === 0;

  return (
    <div
      ref={outer}
      data-draw-frame={drawFrameVisible || undefined}
      data-draw-ready={drawReady || undefined}
      data-drawing={isDrawing || undefined}
      className="rift-wall-viewport relative isolate w-full"
      onPointerDown={startDraw}
      onPointerMove={moveDraw}
      onPointerUp={(e) => finishDraw(true, e)}
      onPointerCancel={(e) => finishDraw(false, e)}
      onLostPointerCapture={(e) => finishDraw(false, e)}
      onPointerLeave={() => {
        if (!drawSession.current) {
          setHoverOnEmptyWall(false);
        }
      }}
      onContextMenu={(e) => {
        const onPost =
          e.target instanceof HTMLElement && Boolean(e.target.closest("[data-wall-id]"));
        if (
          drawReady ||
          isDrawing ||
          Boolean(pendingRmbRef.current) ||
          (activeCanDraw && (drawPinned || modHeld || radialOpen) && !onPost)
        ) {
          e.preventDefault();
        }
      }}
    >
      {!searching && (
        <svg className="rift-wall-drawing" aria-hidden="true">
          <g ref={drawingGroupRef}>
            <WallDrawingStrokes strokes={localStrokes} />
            <path
              ref={livePathRef}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ display: "none" }}
            />
          </g>
        </svg>
      )}

      {showEmptyOverlay && (
        <div className="pointer-events-none absolute inset-0 z-[1] flex flex-col">
          {emptyState}
        </div>
      )}

      <div
        ref={wall}
        data-searching={searching || undefined}
        className="rift-wall"
      >
        <div
          hidden
          ref={guide}
          className="pointer-events-none absolute inset-y-0 z-10 w-px bg-accent/65"
        />

        {posts.map((post) => {
          const movable = canMove && !searching && !post.id.startsWith("post_tmp_");
          return (
            <div
              key={post.id}
              data-wall-id={post.id}
              data-movable={movable || undefined}
              tabIndex={movable ? 0 : undefined}
              aria-label={movable ? t("playersWallMove") : undefined}
              onPointerDown={movable ? (e) => start(e, post.id) : undefined}
              onClickCapture={(e) => {
                if (!suppressClick.current || !e.detail) return;
                suppressClick.current = false;
                e.preventDefault();
                e.stopPropagation();
              }}
              onPointerMove={move}
              onPointerUp={(e) => finish(true, e)}
              onPointerCancel={(e) => finish(false, e)}
              onLostPointerCapture={(e) => finish(false, e)}
              onKeyDown={(e) => {
                if (
                  !movable ||
                  e.target !== e.currentTarget ||
                  drag.current ||
                  e.currentTarget.querySelector('[data-editing="true"]')
                ) {
                  return;
                }
                const rect = rects.current.find((r) => r.id === post.id);
                if (!rect) return;
                const currentScale = getPostScale(post.position);
                const currentRotate = getPostRotate(post.position);

                if (e.key === "0") {
                  if (currentScale === 1 && currentRotate === 0) return;
                  e.preventDefault();
                  const box = getCardBox(rect.width, rect.height, 1, 0, WALL_STAGE_WIDTH);
                  commit(
                    post.id,
                    toPosition(
                      rect.left,
                      rect.top,
                      Math.max(0, WALL_STAGE_WIDTH - box.boxWidth),
                      post.position?.x,
                      { scale: 1, rotate: 0 }
                    )
                  );
                  return;
                }

                if (e.key === "+" || e.key === "=" || e.key === "-") {
                  e.preventDefault();
                  const delta = e.key === "-" ? -POST_SCALE_STEP : POST_SCALE_STEP;
                  const maxFit = getMaxFittingScale(
                    rect.width,
                    rect.height,
                    currentRotate,
                    WALL_STAGE_WIDTH
                  );
                  const nextScale = clampPostScale(
                    delta > 0
                      ? Math.min(maxFit, currentScale + delta)
                      : Math.max(MIN_POST_SCALE, currentScale + delta)
                  );
                  const box = getCardBox(
                    rect.width,
                    rect.height,
                    nextScale,
                    currentRotate,
                    WALL_STAGE_WIDTH
                  );
                  commit(
                    post.id,
                    toPosition(
                      rect.left,
                      rect.top,
                      Math.max(0, WALL_STAGE_WIDTH - box.boxWidth),
                      post.position?.x,
                      { scale: nextScale, rotate: currentRotate }
                    )
                  );
                  return;
                }

                if (e.key === "[" || e.key === "]") {
                  e.preventDefault();
                  const nextRotate = clampPostRotate(
                    currentRotate + (e.key === "]" ? 1 : -1)
                  );
                  const box = getCardBox(
                    rect.width,
                    rect.height,
                    currentScale,
                    nextRotate,
                    WALL_STAGE_WIDTH
                  );
                  commit(
                    post.id,
                    toPosition(
                      rect.left,
                      rect.top,
                      Math.max(0, WALL_STAGE_WIDTH - box.boxWidth),
                      post.position?.x,
                      { scale: currentScale, rotate: nextRotate }
                    )
                  );
                  return;
                }

                const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
                const dy = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
                if (!dx && !dy) return;
                e.preventDefault();
                const step = e.shiftKey ? 32 : 8;
                commit(
                  post.id,
                  toPosition(
                    rect.left + dx * step,
                    rect.top + dy * step,
                    Math.max(0, WALL_STAGE_WIDTH - rect.boxWidth),
                    post.position?.x,
                    { scale: currentScale, rotate: currentRotate }
                  )
                );
              }}
            >
              {children(post)}
              {movable && (
                <button
                  type="button"
                  data-wall-rotate-handle=""
                  draggable={false}
                  tabIndex={-1}
                  aria-label={t("playersWallRotate")}
                  title={t("playersWallRotate")}
                  className="rift-wall-rotate-handle"
                  onMouseDown={(e) => e.preventDefault()}
                  onDragStart={(e) => e.preventDefault()}
                  onPointerDown={(e) => startRotate(e, post.id)}
                  onPointerMove={moveRotate}
                  onPointerUp={(e) => finishRotate(true, e)}
                  onPointerCancel={(e) => finishRotate(false, e)}
                  onLostPointerCapture={(e) => finishRotate(false, e)}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    resetRotate(post.id);
                  }}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 36 36"
                    fill="none"
                    shapeRendering="geometricPrecision"
                    className="rift-wall-rotate-arc"
                  >
                    <path
                      d="M 29.35 16.59 A 15 15 0 0 1 16.59 29.35"
                      stroke="transparent"
                      strokeWidth="10"
                      strokeLinecap="round"
                      className="rift-wall-rotate-hit"
                    />
                    <path
                      d="M 29.35 16.59 A 15 15 0 0 1 16.59 29.35"
                      stroke="currentColor"
                      strokeLinecap="round"
                      className="rift-wall-rotate-line"
                    />
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {drawReady && (
        <div
          ref={cursorRef}
          aria-hidden="true"
          className="rift-wall-cursor"
          style={
            cursorIsEraser
              ? {
                  width: cursorDiameter,
                  height: cursorDiameter,
                  border: "1.5px dashed var(--text-primary)",
                  backgroundColor: "color-mix(in srgb, var(--bg-panel) 45%, transparent)",
                  boxShadow: "0 0 0 1px color-mix(in srgb, var(--bg-panel) 80%, transparent)",
                }
              : cursorIsShape
                ? {
                    width: 20,
                    height: 20,
                    borderRadius: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }
                : {
                    width: cursorDiameter,
                    height: cursorDiameter,
                    backgroundColor: `color-mix(in srgb, ${cursorStrokeColor} 82%, transparent)`,
                    boxShadow:
                      "0 0 0 1px var(--bg-panel), 0 0 0 2px color-mix(in srgb, var(--ink) 55%, transparent)",
                  }
          }
        >
          {cursorIsShape && (
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path
                d="M10 1.5V7M10 13V18.5M1.5 10H7M13 10H18.5"
                stroke="var(--bg-panel)"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M10 2V7M10 13V18M2 10H7M13 10H18"
                stroke="var(--text-primary)"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle
                cx="10"
                cy="10"
                r="2.2"
                fill={cursorStrokeColor}
                stroke="var(--bg-panel)"
                strokeWidth="0.9"
              />
            </svg>
          )}
        </div>
      )}

      {dragHud &&
        overlay &&
        createPortal(
          <div className="pointer-events-none absolute z-30 bottom-4 left-1/2 -translate-x-1/2 rounded-xl border border-(--border-default) bg-(--bg-panel)/95 backdrop-blur-md shadow-(--shadow-floating) px-3 py-1.5 flex items-center gap-2.5 text-xs text-(color:--text-primary) whitespace-nowrap">
            <span
              className={`font-mono tabular-nums font-medium ${
                dragHud.mode === "rotate" ? "text-(color:--text-primary)" : "text-accent-text"
              }`}
            >
              {Math.round(dragHud.scale * 100)}%
            </span>
            <span className="text-(color:--text-subtle)">·</span>
            <span
              className={`font-mono tabular-nums font-medium ${
                dragHud.mode === "rotate" ? "text-accent-text" : "text-(color:--text-primary)"
              }`}
            >
              {dragHud.rotate > 0 ? `+${dragHud.rotate}°` : `${dragHud.rotate}°`}
            </span>
            <span className="text-(color:--text-subtle)">·</span>
            <span className="text-[11px] text-(color:--text-muted)">
              {dragHud.mode === "rotate"
                ? t("playersWallRotateHint")
                : t("playersWallDragHint")}
            </span>
          </div>,
          overlay
        )}

      {radialOpen &&
        radialAnchor &&
        overlay &&
        createPortal(
          <WallRadialMenu
            ref={radialMenuRef}
            anchorX={radialAnchor.x}
            anchorY={radialAnchor.y}
            overlayWidth={overlay.clientWidth}
            overlayHeight={overlay.clientHeight}
            config={radialConfig}
            tool={drawTool}
            activeShape={drawPrefs.activeShape}
            color={drawPrefs.color}
            brushSize={drawPrefs.brushSize}
            eraserSize={drawPrefs.eraserSize}
            canUndo={historyState.canUndo}
            canRedo={historyState.canRedo}
            hasStrokes={localStrokes.length > 0}
            drawPinned={drawPinned}
            onConfigChange={updateRadialConfig}
            onSelectBrush={(size) => {
              setDrawTool("brush");
              if (size !== undefined) updatePrefs({ brushSize: size });
              setDrawPinned(true);
            }}
            onSelectEraser={(size) => {
              setDrawTool("eraser");
              if (size !== undefined) updatePrefs({ eraserSize: size });
              setDrawPinned(true);
            }}
            onSelectColor={(nextColor) => {
              updatePrefs({ color: nextColor });
              setDrawTool((prev) => (prev === "eraser" ? "brush" : prev));
              setDrawPinned(true);
            }}
            onSelectShape={(shape) => {
              updatePrefs({ activeShape: shape });
              setDrawTool("shape");
              setDrawPinned(true);
            }}
            onLiveBrushSizeChange={(nextSize) => {
              setDrawTool("brush");
              updatePrefs({ brushSize: nextSize });
              setDrawPinned(true);
            }}
            onLiveEraserSizeChange={(nextSize) => {
              setDrawTool("eraser");
              updatePrefs({ eraserSize: nextSize });
              setDrawPinned(true);
            }}
            onLiveColorChange={(nextColor) => {
              updatePrefs({ color: nextColor });
              setDrawTool((prev) => (prev === "eraser" ? "brush" : prev));
              setDrawPinned(true);
            }}
            onUndo={handleDrawUndo}
            onRedo={handleDrawRedo}
            onClear={handleDrawClear}
            onExitDrawMode={() => setDrawPinned(false)}
            onBackdropDrawStart={handleRadialBackdropDrawStart}
            onClose={closeRadialMenu}
          />,
          overlay
        )}

      {undo &&
        !dragHud &&
        !radialOpen &&
        overlay &&
        !searching &&
        posts.some((p) => p.id === undo.id) &&
        createPortal(
          <button
            type="button"
            className="absolute z-30 bottom-4 left-1/2 -translate-x-1/2 rounded-xl border border-(--border-default) bg-(--bg-panel) shadow-(--shadow-floating) px-3 py-2 flex items-center gap-2 text-xs text-(color:--text-primary) cursor-pointer hover:bg-(--bg-selected)"
            onClick={() => {
              reveal.current = undo.id;
              onMove(undo.id, undo.previous);
              setUndo(null);
            }}
          >
            <RotateCcw className="size-4 text-accent-text" />
            {t("playersWallUndo")}
          </button>,
          overlay
        )}
    </div>
  );
}
