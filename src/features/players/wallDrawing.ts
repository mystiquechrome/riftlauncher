import type { WallDrawingStroke } from "./types";
import { MAX_WALL_Y, WALL_STAGE_WIDTH } from "./wallLayout.ts";

export const MAX_DRAWING_STROKES = 400;
export const MAX_STROKE_POINTS = 1500;
export const MAX_TOTAL_DRAWING_POINTS = 25_000;

/**
 * Extended canonical stage bounds for drawings so strokes can span the full
 * panel width (left/right of the centered 840px post stage, matching the
 * full-bleed banner edges) and reach right up to the profile header.
 */
export const MIN_DRAWING_X = -2000;
export const MAX_DRAWING_X = WALL_STAGE_WIDTH + 2000;
export const MIN_DRAWING_Y = -64;
export const MAX_DRAWING_Y = MAX_WALL_Y;

export const MIN_BRUSH_SIZE = 2;
export const MAX_BRUSH_SIZE = 32;
export const DEFAULT_BRUSH_SIZE = 5;

export const MIN_ERASER_SIZE = 8;
export const MAX_ERASER_SIZE = 48;
export const DEFAULT_ERASER_SIZE = 18;

export const WALL_DRAWING_SWATCHES = [
  "ink",
  "accent",
  "#ef6c6c",
  "#e2be4a",
  "#46c97f",
  "#5b9cf5",
  "#9b82ec",
] as const;

export const WALL_SHAPE_KINDS = [
  "line",
  "arrow",
  "rect",
  "ellipse",
  "triangle",
  "diamond",
  "star",
  "hexagon",
] as const;

export type WallShapeKind = (typeof WALL_SHAPE_KINDS)[number];

export function isWallShapeKind(value: unknown): value is WallShapeKind {
  return (
    typeof value === "string" &&
    (WALL_SHAPE_KINDS as readonly string[]).includes(value)
  );
}

export interface BuildShapeOptions {
  /** Snap line/arrow to 15° steps or lock polygon/ellipse to 1:1 aspect ratio. */
  constrain?: boolean;
  /** Treat (startX, startY) as the shape center instead of a bounding corner. */
  fromCenter?: boolean;
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
}

/**
 * Pack closed polygon vertices into a polyline with duplicated corners so
 * `strokePointsToSvgPath`'s quadratic midpoint smoothing preserves crisp angles
 * while remaining 100% compatible with `WallDrawingStroke` points.
 */
function buildSharpClosedPolygon(
  vertices: ReadonlyArray<readonly [number, number]>,
  clampX: (v: number) => number,
  clampY: (v: number) => number
): number[] {
  const n = vertices.length;
  if (n < 3) return [];
  const startMidX = (vertices[0][0] + vertices[1][0]) * 0.5;
  const startMidY = (vertices[0][1] + vertices[1][1]) * 0.5;
  const out: number[] = [clampX(startMidX), clampY(startMidY)];
  for (let i = 1; i <= n; i++) {
    const [vx, vy] = vertices[i % n];
    const cx = clampX(vx);
    const cy = clampY(vy);
    out.push(cx, cy, cx, cy);
  }
  out.push(clampX(startMidX), clampY(startMidY));
  return out;
}

/**
 * Generate packed stage points `[x0, y0, x1, y1, ...]` for a geometric shape
 * dragged from `(startX, startY)` to `(endX, endY)`.
 */
export function buildShapePoints(
  shape: WallShapeKind,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  options: BuildShapeOptions = {}
): number[] {
  const clampX = (v: number) => clampStageX(v, options.minX, options.maxX);
  const clampY = (v: number) => clampStageY(v, options.minY, options.maxY);

  let x1 = startX;
  let y1 = startY;
  let x2 = endX;
  let y2 = endY;

  if (shape === "line" || shape === "arrow") {
    if (options.constrain) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len > 0.001) {
        const snapRad = Math.PI / 12; // 15 deg increments
        const angle = Math.round(Math.atan2(dy, dx) / snapRad) * snapRad;
        x2 = x1 + Math.cos(angle) * len;
        y2 = y1 + Math.sin(angle) * len;
      }
    }
    if (options.fromCenter) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      x1 = startX - dx;
      y1 = startY - dy;
      x2 = startX + dx;
      y2 = startY + dy;
    }

    const cx1 = clampX(x1);
    const cy1 = clampY(y1);
    const cx2 = clampX(x2);
    const cy2 = clampY(y2);

    if (shape === "line") {
      return [cx1, cy1, cx2, cy2];
    }

    const dx = cx2 - cx1;
    const dy = cy2 - cy1;
    const len = Math.hypot(dx, dy);
    if (len < 3) {
      return [cx1, cy1, cx2, cy2];
    }
    const headLen = Math.max(10, Math.min(34, len * 0.28));
    const headAngle = Math.PI / 6; // 30 deg wing angle
    const angle = Math.atan2(dy, dx);
    const leftX = clampX(cx2 - Math.cos(angle - headAngle) * headLen);
    const leftY = clampY(cy2 - Math.sin(angle - headAngle) * headLen);
    const rightX = clampX(cx2 - Math.cos(angle + headAngle) * headLen);
    const rightY = clampY(cy2 - Math.sin(angle + headAngle) * headLen);

    // Continuous polyline with duplicated vertices at tip & wing for razor-sharp joints.
    return [
      cx1,
      cy1,
      cx2,
      cy2,
      cx2,
      cy2,
      leftX,
      leftY,
      leftX,
      leftY,
      cx2,
      cy2,
      cx2,
      cy2,
      rightX,
      rightY,
    ];
  }

  let dx = x2 - x1;
  let dy = y2 - y1;
  if (options.constrain) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx < 0 ? -1 : 1) * side;
    dy = (dy < 0 ? -1 : 1) * side;
    x2 = x1 + dx;
    y2 = y1 + dy;
  }

  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;
  if (options.fromCenter) {
    const rx = Math.abs(x2 - x1);
    const ry = Math.abs(y2 - y1);
    minX = x1 - rx;
    maxX = x1 + rx;
    minY = y1 - ry;
    maxY = y1 + ry;
  } else {
    minX = Math.min(x1, x2);
    maxX = Math.max(x1, x2);
    minY = Math.min(y1, y2);
    maxY = Math.max(y1, y2);
  }

  const width = maxX - minX;
  const height = maxY - minY;
  if (width < 1 && height < 1) {
    return [clampX(startX), clampY(startY)];
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const rx = width * 0.5;
  const ry = height * 0.5;

  if (shape === "rect") {
    return buildSharpClosedPolygon(
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
      ],
      clampX,
      clampY
    );
  }

  if (shape === "triangle") {
    return buildSharpClosedPolygon(
      [
        [cx, minY],
        [maxX, maxY],
        [minX, maxY],
      ],
      clampX,
      clampY
    );
  }

  if (shape === "diamond") {
    return buildSharpClosedPolygon(
      [
        [cx, minY],
        [maxX, cy],
        [cx, maxY],
        [minX, cy],
      ],
      clampX,
      clampY
    );
  }

  if (shape === "hexagon") {
    const verts: Array<[number, number]> = [];
    for (let i = 0; i < 6; i++) {
      const theta = -Math.PI / 2 + (i * Math.PI) / 3;
      verts.push([cx + Math.cos(theta) * rx, cy + Math.sin(theta) * ry]);
    }
    return buildSharpClosedPolygon(verts, clampX, clampY);
  }

  if (shape === "star") {
    const verts: Array<[number, number]> = [];
    const innerRatio = 0.42;
    for (let i = 0; i < 10; i++) {
      const theta = -Math.PI / 2 + (i * Math.PI) / 5;
      const rScale = i % 2 === 0 ? 1 : innerRatio;
      verts.push([
        cx + Math.cos(theta) * rx * rScale,
        cy + Math.sin(theta) * ry * rScale,
      ]);
    }
    return buildSharpClosedPolygon(verts, clampX, clampY);
  }

  // Smooth closed ellipse (48 angular segments, seamless wrap)
  const segments = 48;
  const out: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    out.push(clampX(cx + Math.cos(theta) * rx), clampY(cy + Math.sin(theta) * ry));
  }
  // One extra step wraps quadratic midpoint smoothly across the seam
  const wrapTheta = (1 / segments) * Math.PI * 2;
  out.push(clampX(cx + Math.cos(wrapTheta) * rx), clampY(cy + Math.sin(wrapTheta) * ry));
  return out;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function roundCoord(value: number): number {
  return Math.round(value * 10) / 10;
}

export function clampStageX(x: number, min = MIN_DRAWING_X, max = MAX_DRAWING_X): number {
  if (!Number.isFinite(x)) return 0;
  const lo = Math.max(MIN_DRAWING_X, min);
  const hi = Math.min(MAX_DRAWING_X, max);
  return roundCoord(Math.max(lo, Math.min(hi, x)));
}

export function clampStageY(y: number, min = MIN_DRAWING_Y, max = MAX_DRAWING_Y): number {
  if (!Number.isFinite(y)) return 0;
  const lo = Math.max(MIN_DRAWING_Y, min);
  const hi = Math.min(MAX_DRAWING_Y, max);
  return roundCoord(Math.max(lo, Math.min(hi, y)));
}

export function clampBrushSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_BRUSH_SIZE;
  return Math.round(Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, size)));
}

export function clampEraserSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_ERASER_SIZE;
  return Math.round(Math.max(MIN_ERASER_SIZE, Math.min(MAX_ERASER_SIZE, size)));
}

export function isValidStrokeColor(color: unknown): color is string {
  if (typeof color !== "string") return false;
  return color === "ink" || color === "accent" || HEX_COLOR_RE.test(color);
}

/** Resolve semantic or hex drawing color into a CSS stroke value. */
export function resolveStrokeColor(color: string): string {
  if (color === "ink") return "var(--text-primary)";
  if (color === "accent") return "var(--accent)";
  return HEX_COLOR_RE.test(color) ? color : "var(--text-primary)";
}

export function validDrawingStroke(value: unknown): value is WallDrawingStroke {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  if (typeof s.id !== "string" || s.id.length === 0 || s.id.length > 64) return false;
  if (!isValidStrokeColor(s.color)) return false;
  if (
    typeof s.size !== "number" ||
    !Number.isFinite(s.size) ||
    s.size < MIN_BRUSH_SIZE ||
    s.size > MAX_BRUSH_SIZE
  ) {
    return false;
  }
  if (s.opacity !== undefined) {
    if (
      typeof s.opacity !== "number" ||
      !Number.isFinite(s.opacity) ||
      s.opacity < 0.15 ||
      s.opacity > 1
    ) {
      return false;
    }
  }
  if (!Array.isArray(s.points)) return false;
  if (
    s.points.length < 2 ||
    s.points.length % 2 !== 0 ||
    s.points.length > MAX_STROKE_POINTS * 2
  ) {
    return false;
  }
  for (let i = 0; i < s.points.length; i += 2) {
    const x = s.points[i];
    const y = s.points[i + 1];
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < MIN_DRAWING_X ||
      x > MAX_DRAWING_X ||
      y < MIN_DRAWING_Y ||
      y > MAX_DRAWING_Y
    ) {
      return false;
    }
  }
  return true;
}

export function validWallDrawing(value: unknown): value is WallDrawingStroke[] {
  if (!Array.isArray(value) || value.length > MAX_DRAWING_STROKES) return false;
  let totalPoints = 0;
  for (const item of value) {
    if (!validDrawingStroke(item)) return false;
    totalPoints += item.points.length / 2;
    if (totalPoints > MAX_TOTAL_DRAWING_POINTS) return false;
  }
  return true;
}

export function sanitizeWallDrawing(value: unknown): WallDrawingStroke[] {
  if (!Array.isArray(value)) return [];
  const out: WallDrawingStroke[] = [];
  let totalPoints = 0;
  for (const item of value) {
    if (out.length >= MAX_DRAWING_STROKES) break;
    if (!validDrawingStroke(item)) continue;
    const pts = item.points.length / 2;
    if (totalPoints + pts > MAX_TOTAL_DRAWING_POINTS) break;
    totalPoints += pts;
    out.push(item);
  }
  return out;
}

export function createStrokeId(): string {
  return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Convert packed stage points [x0, y0, x1, y1, ...] into a smooth SVG path string
 * using quadratic Bézier midpoint interpolation.
 */
export function strokePointsToSvgPath(points: readonly number[]): string {
  const count = points.length >> 1;
  if (count === 0) return "";
  const x0 = points[0];
  const y0 = points[1];
  if (count === 1) {
    return `M ${x0} ${y0} l 0.01 0`;
  }
  if (count === 2) {
    return `M ${x0} ${y0} L ${points[2]} ${points[3]}`;
  }
  const parts: string[] = [`M ${x0} ${y0}`];
  const firstMidX = roundCoord((x0 + points[2]) * 0.5);
  const firstMidY = roundCoord((y0 + points[3]) * 0.5);
  parts.push(`L ${firstMidX} ${firstMidY}`);
  for (let i = 1; i < count - 1; i++) {
    const xi = points[i * 2];
    const yi = points[i * 2 + 1];
    const nx = points[(i + 1) * 2];
    const ny = points[(i + 1) * 2 + 1];
    const mx = roundCoord((xi + nx) * 0.5);
    const my = roundCoord((yi + ny) * 0.5);
    parts.push(`Q ${xi} ${yi} ${mx} ${my}`);
  }
  const lastIdx = (count - 1) * 2;
  parts.push(`L ${points[lastIdx]} ${points[lastIdx + 1]}`);
  return parts.join(" ");
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

function orient2d(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const o1 = orient2d(ax, ay, bx, by, cx, cy);
  const o2 = orient2d(ax, ay, bx, by, dx, dy);
  const o3 = orient2d(cx, cy, dx, dy, ax, ay);
  const o4 = orient2d(cx, cy, dx, dy, bx, by);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  return false;
}

function segmentToSegmentDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    pointToSegmentDistSq(ax, ay, cx, cy, dx, dy),
    pointToSegmentDistSq(bx, by, cx, cy, dx, dy),
    pointToSegmentDistSq(cx, cy, ax, ay, bx, by),
    pointToSegmentDistSq(dx, dy, ax, ay, bx, by)
  );
}

/**
 * Ramer-Douglas-Peucker simplification on packed [x0, y0, x1, y1, ...] coordinates.
 * Preserves endpoints and caps total points to `maxPoints`.
 */
export function simplifyStrokePoints(
  points: readonly number[],
  epsilon = 0.75,
  maxPoints = MAX_STROKE_POINTS
): number[] {
  const count = points.length >> 1;
  if (count <= 2) {
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      out.push(clampStageX(points[i * 2]), clampStageY(points[i * 2 + 1]));
    }
    return out;
  }

  const runRdp = (eps: number): number[] => {
    const epsSq = eps * eps;
    const keep = new Uint8Array(count);
    keep[0] = 1;
    keep[count - 1] = 1;
    const stack: number[] = [0, count - 1];

    while (stack.length > 0) {
      const end = stack.pop()!;
      const start = stack.pop()!;
      if (end - start <= 1) continue;
      const ax = points[start * 2];
      const ay = points[start * 2 + 1];
      const bx = points[end * 2];
      const by = points[end * 2 + 1];
      let maxDistSq = -1;
      let maxIdx = -1;
      for (let i = start + 1; i < end; i++) {
        const dSq = pointToSegmentDistSq(
          points[i * 2],
          points[i * 2 + 1],
          ax,
          ay,
          bx,
          by
        );
        if (dSq > maxDistSq) {
          maxDistSq = dSq;
          maxIdx = i;
        }
      }
      if (maxDistSq > epsSq && maxIdx !== -1) {
        keep[maxIdx] = 1;
        stack.push(start, maxIdx, maxIdx, end);
      }
    }

    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      if (keep[i]) {
        out.push(clampStageX(points[i * 2]), clampStageY(points[i * 2 + 1]));
      }
    }
    return out;
  };

  let eps = epsilon;
  let simplified = runRdp(eps);
  while (simplified.length > maxPoints * 2 && eps < 32) {
    eps *= 1.6;
    simplified = runRdp(eps);
  }
  if (simplified.length > maxPoints * 2) {
    const stride = Math.ceil(simplified.length / 2 / maxPoints);
    const decimated: number[] = [];
    const total = simplified.length >> 1;
    for (let i = 0; i < total; i += stride) {
      decimated.push(simplified[i * 2], simplified[i * 2 + 1]);
    }
    const lastX = simplified[simplified.length - 2];
    const lastY = simplified[simplified.length - 1];
    if (
      decimated[decimated.length - 2] !== lastX ||
      decimated[decimated.length - 1] !== lastY
    ) {
      decimated.push(lastX, lastY);
    }
    return decimated;
  }
  return simplified;
}

/** Lowest logical pixel covered by the drawing (including stroke half-width). */
export function getDrawingBoundsHeight(strokes: readonly WallDrawingStroke[]): number {
  let maxBottom = 0;
  for (const stroke of strokes) {
    const pad = stroke.size * 0.5;
    for (let i = 1; i < stroke.points.length; i += 2) {
      const bottom = stroke.points[i] + pad;
      if (bottom > maxBottom) maxBottom = bottom;
    }
  }
  return maxBottom > 0 ? Math.min(MAX_WALL_Y, Math.ceil(maxBottom + 16)) : 0;
}

/**
 * Trim or split strokes intersected by an eraser capsule from (x1, y1) to (x2, y2).
 * Untouched strokes keep their exact object references for cheap React memoization.
 */
export function eraseStrokesAlongSegment(
  strokes: readonly WallDrawingStroke[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  eraserRadius: number,
  makeId: () => string = createStrokeId
): { strokes: WallDrawingStroke[]; changed: boolean } {
  if (strokes.length === 0) return { strokes: strokes as WallDrawingStroke[], changed: false };
  const minEx = Math.min(x1, x2) - eraserRadius;
  const maxEx = Math.max(x1, x2) + eraserRadius;
  const minEy = Math.min(y1, y2) - eraserRadius;
  const maxEy = Math.max(y1, y2) + eraserRadius;

  let changed = false;
  const next: WallDrawingStroke[] = [];

  for (const stroke of strokes) {
    const pts = stroke.points;
    const count = pts.length >> 1;
    if (count === 0) continue;

    const hitR = eraserRadius + stroke.size * 0.45;
    const hitRSq = hitR * hitR;
    const halfStroke = stroke.size * 0.5;

    // Fast AABB reject
    let sMinX = Infinity;
    let sMaxX = -Infinity;
    let sMinY = Infinity;
    let sMaxY = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i];
      const y = pts[i + 1];
      if (x < sMinX) sMinX = x;
      if (x > sMaxX) sMaxX = x;
      if (y < sMinY) sMinY = y;
      if (y > sMaxY) sMaxY = y;
    }
    if (
      sMaxX + halfStroke < minEx ||
      sMinX - halfStroke > maxEx ||
      sMaxY + halfStroke < minEy ||
      sMinY - halfStroke > maxEy
    ) {
      next.push(stroke);
      continue;
    }

    // Single dot stroke
    if (count === 1) {
      if (pointToSegmentDistSq(pts[0], pts[1], x1, y1, x2, y2) <= hitRSq) {
        changed = true;
      } else {
        next.push(stroke);
      }
      continue;
    }

    // Exact segment-vs-segment hit test before subdividing
    let hits = false;
    for (let i = 0; i < count - 1; i++) {
      const dSq = segmentToSegmentDistSq(
        pts[i * 2],
        pts[i * 2 + 1],
        pts[(i + 1) * 2],
        pts[(i + 1) * 2 + 1],
        x1,
        y1,
        x2,
        y2
      );
      if (dSq <= hitRSq) {
        hits = true;
        break;
      }
    }
    if (!hits) {
      next.push(stroke);
      continue;
    }

    // Subdivide segments densely enough to carve cleanly through straight or long strokes
    const maxStep = Math.max(3, eraserRadius * 0.35);
    const runs: number[][] = [];
    let currentRun: number[] = [];
    let erasedAnySample = false;

    const pushSample = (sx: number, sy: number) => {
      const inside = pointToSegmentDistSq(sx, sy, x1, y1, x2, y2) <= hitRSq;
      if (inside) {
        erasedAnySample = true;
        if (currentRun.length > 0) {
          runs.push(currentRun);
          currentRun = [];
        }
      } else {
        currentRun.push(sx, sy);
      }
    };

    pushSample(pts[0], pts[1]);
    for (let i = 0; i < count - 1; i++) {
      const ax = pts[i * 2];
      const ay = pts[i * 2 + 1];
      const bx = pts[(i + 1) * 2];
      const by = pts[(i + 1) * 2 + 1];
      const segLen = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(1, Math.ceil(segLen / maxStep));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        pushSample(ax + (bx - ax) * t, ay + (by - ay) * t);
      }
    }
    if (currentRun.length > 0) {
      runs.push(currentRun);
    }

    if (!erasedAnySample) {
      next.push(stroke);
      continue;
    }

    changed = true;
    let firstFragment = true;
    for (const run of runs) {
      // Drop tiny 1-sample dust leftovers unless the original stroke was already a tiny dot
      if (run.length < 4) continue;
      const simplified = simplifyStrokePoints(run, 0.75);
      if (simplified.length < 2) continue;
      if (next.length >= MAX_DRAWING_STROKES) break;
      next.push({
        ...stroke,
        id: firstFragment ? stroke.id : makeId(),
        points: simplified,
      });
      firstFragment = false;
    }
  }

  return { strokes: changed ? next : (strokes as WallDrawingStroke[]), changed };
}
