import {
  clampBrushSize,
  clampEraserSize,
  isValidStrokeColor,
  isWallShapeKind,
  MAX_BRUSH_SIZE,
  MAX_ERASER_SIZE,
  MIN_BRUSH_SIZE,
  MIN_ERASER_SIZE,
  WALL_SHAPE_KINDS,
  type WallShapeKind,
} from "./wallDrawing.ts";

export type RadialInnerId =
  | "brush"
  | "color"
  | "shapes"
  | "eraser"
  | "settings";

export type RadialEditTrigger = "hold" | "hover";
export type RadialHoldKey = "space" | "tab" | "off";

export interface RadialMenuConfig {
  brushSizes: number[];
  colorSlots: string[];
  eraserSizes: number[];
  shapeSlots: WallShapeKind[];
  showShapes: boolean;
  showActions: boolean;
  editTrigger: RadialEditTrigger;
  holdKey: RadialHoldKey;
  closeOnSelect: boolean;
  dwellMs: number;
  wheelScale: number;
}

export const RADIAL_CONFIG_KEY = "rift.wall.radial.config.v1";

export const MIN_SIZE_SLOTS = 3;
export const MAX_SIZE_SLOTS = 8;
export const MIN_COLOR_SLOTS = 3;
export const MAX_COLOR_SLOTS = 10;
export const MIN_SHAPE_SLOTS = 3;
export const MAX_SHAPE_SLOTS = WALL_SHAPE_KINDS.length;
export const MIN_DWELL_MS = 200;
export const MAX_DWELL_MS = 900;
export const WHEEL_SCALES = [0.88, 1, 1.14] as const;

export const DEFAULT_BRUSH_SLOTS = [2, 5, 10, 16, 26] as const;
export const DEFAULT_ERASER_SLOTS = [10, 18, 28, 42] as const;
export const DEFAULT_COLOR_SLOTS = [
  "ink",
  "accent",
  "#ef6c6c",
  "#e2be4a",
  "#46c97f",
  "#5b9cf5",
] as const;
export const EXTENDED_COLOR_PALETTE = [
  "ink",
  "accent",
  "#ef6c6c",
  "#e2be4a",
  "#46c97f",
  "#5b9cf5",
  "#9b82ec",
  "#ec8c4c",
  "#38bda8",
  "#e272a8",
] as const;
export const DEFAULT_SHAPE_SLOTS: readonly WallShapeKind[] = [
  "line",
  "arrow",
  "rect",
  "ellipse",
  "triangle",
];

export const DEFAULT_RADIAL_CONFIG: RadialMenuConfig = {
  brushSizes: [...DEFAULT_BRUSH_SLOTS],
  colorSlots: [...DEFAULT_COLOR_SLOTS],
  eraserSizes: [...DEFAULT_ERASER_SLOTS],
  shapeSlots: [...DEFAULT_SHAPE_SLOTS],
  showShapes: true,
  showActions: true,
  editTrigger: "hold",
  holdKey: "space",
  closeOnSelect: false,
  dwellMs: 300,
  wheelScale: 1,
};

export function clampDwellMs(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RADIAL_CONFIG.dwellMs;
  const snapped = Math.round(value / 50) * 50;
  return Math.max(MIN_DWELL_MS, Math.min(MAX_DWELL_MS, snapped));
}

export function clampWheelScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0.85, Math.min(1.2, Math.round(value * 100) / 100));
}

function interpolateSizeScale(
  count: number,
  min: number,
  max: number,
  clamp: (n: number) => number
): number[] {
  const n = Math.max(MIN_SIZE_SLOTS, Math.min(MAX_SIZE_SLOTS, Math.round(count)));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    // Slight ease-in curve gives finer control over small brush sizes
    const curved = Math.pow(t, 1.35);
    out.push(clamp(min + (max - min) * curved));
  }
  return out;
}

export function resizeBrushSizes(current: readonly number[], nextCount: number): number[] {
  const target = Math.max(MIN_SIZE_SLOTS, Math.min(MAX_SIZE_SLOTS, Math.round(nextCount)));
  const clean = current.map(clampBrushSize);
  if (clean.length >= target) {
    return clean.slice(0, target);
  }
  const defaults = interpolateSizeScale(target, MIN_BRUSH_SIZE, MAX_BRUSH_SIZE - 4, clampBrushSize);
  const out = [...clean];
  while (out.length < target) {
    const candidate = defaults.find((d) => !out.includes(d)) ?? defaults[out.length] ?? clampBrushSize(out[out.length - 1] + 4);
    out.push(clampBrushSize(candidate));
  }
  return out;
}

export function resizeEraserSizes(current: readonly number[], nextCount: number): number[] {
  const target = Math.max(MIN_SIZE_SLOTS, Math.min(MAX_SIZE_SLOTS, Math.round(nextCount)));
  const clean = current.map(clampEraserSize);
  if (clean.length >= target) {
    return clean.slice(0, target);
  }
  const defaults = interpolateSizeScale(target, MIN_ERASER_SIZE + 2, MAX_ERASER_SIZE - 4, clampEraserSize);
  const out = [...clean];
  while (out.length < target) {
    const candidate = defaults.find((d) => !out.includes(d)) ?? defaults[out.length] ?? clampEraserSize(out[out.length - 1] + 6);
    out.push(clampEraserSize(candidate));
  }
  return out;
}

export function resizeColorSlots(current: readonly string[], nextCount: number): string[] {
  const target = Math.max(MIN_COLOR_SLOTS, Math.min(MAX_COLOR_SLOTS, Math.round(nextCount)));
  const clean = current.filter(isValidStrokeColor);
  if (clean.length >= target) {
    return clean.slice(0, target);
  }
  const out = [...clean];
  const lower = new Set(out.map((c) => c.toLowerCase()));
  for (const candidate of EXTENDED_COLOR_PALETTE) {
    if (out.length >= target) break;
    if (!lower.has(candidate.toLowerCase())) {
      out.push(candidate);
      lower.add(candidate.toLowerCase());
    }
  }
  while (out.length < target) {
    out.push(EXTENDED_COLOR_PALETTE[out.length % EXTENDED_COLOR_PALETTE.length]);
  }
  return out;
}

export function resizeShapeSlots(
  current: readonly WallShapeKind[],
  nextCount: number
): WallShapeKind[] {
  const target = Math.max(MIN_SHAPE_SLOTS, Math.min(MAX_SHAPE_SLOTS, Math.round(nextCount)));
  const clean = current.filter(isWallShapeKind);
  if (clean.length >= target) {
    return clean.slice(0, target);
  }
  const out = [...clean];
  for (const kind of WALL_SHAPE_KINDS) {
    if (out.length >= target) break;
    if (!out.includes(kind)) {
      out.push(kind);
    }
  }
  while (out.length < target) {
    out.push(WALL_SHAPE_KINDS[out.length % WALL_SHAPE_KINDS.length]);
  }
  return out;
}

export function sanitizeRadialConfig(raw: unknown): RadialMenuConfig {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_RADIAL_CONFIG,
      brushSizes: [...DEFAULT_RADIAL_CONFIG.brushSizes],
      colorSlots: [...DEFAULT_RADIAL_CONFIG.colorSlots],
      eraserSizes: [...DEFAULT_RADIAL_CONFIG.eraserSizes],
      shapeSlots: [...DEFAULT_RADIAL_CONFIG.shapeSlots],
    };
  }
  const obj = raw as Partial<RadialMenuConfig>;

  const rawBrush = Array.isArray(obj.brushSizes)
    ? obj.brushSizes.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    : [];
  const brushSizes =
    rawBrush.length >= MIN_SIZE_SLOTS
      ? rawBrush.slice(0, MAX_SIZE_SLOTS).map(clampBrushSize)
      : [...DEFAULT_BRUSH_SLOTS];

  const rawColors = Array.isArray(obj.colorSlots)
    ? obj.colorSlots.filter(isValidStrokeColor)
    : [];
  const colorSlots =
    rawColors.length >= MIN_COLOR_SLOTS
      ? rawColors.slice(0, MAX_COLOR_SLOTS)
      : [...DEFAULT_COLOR_SLOTS];

  const rawEraser = Array.isArray(obj.eraserSizes)
    ? obj.eraserSizes.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    : [];
  const eraserSizes =
    rawEraser.length >= MIN_SIZE_SLOTS
      ? rawEraser.slice(0, MAX_SIZE_SLOTS).map(clampEraserSize)
      : [...DEFAULT_ERASER_SLOTS];

  const rawShapes = Array.isArray(obj.shapeSlots)
    ? obj.shapeSlots.filter(isWallShapeKind)
    : [];
  const shapeSlots =
    rawShapes.length >= MIN_SHAPE_SLOTS
      ? rawShapes.slice(0, MAX_SHAPE_SLOTS)
      : [...DEFAULT_SHAPE_SLOTS];

  const editTrigger: RadialEditTrigger =
    obj.editTrigger === "hover" || obj.editTrigger === "hold"
      ? obj.editTrigger
      : DEFAULT_RADIAL_CONFIG.editTrigger;

  const holdKey: RadialHoldKey =
    obj.holdKey === "space" || obj.holdKey === "tab" || obj.holdKey === "off"
      ? obj.holdKey
      : DEFAULT_RADIAL_CONFIG.holdKey;

  return {
    brushSizes,
    colorSlots,
    eraserSizes,
    shapeSlots,
    showShapes: typeof obj.showShapes === "boolean" ? obj.showShapes : true,
    showActions: typeof obj.showActions === "boolean" ? obj.showActions : true,
    editTrigger,
    holdKey,
    closeOnSelect:
      typeof obj.closeOnSelect === "boolean"
        ? obj.closeOnSelect
        : DEFAULT_RADIAL_CONFIG.closeOnSelect,
    dwellMs:
      typeof obj.dwellMs === "number"
        ? clampDwellMs(obj.dwellMs)
        : DEFAULT_RADIAL_CONFIG.dwellMs,
    wheelScale:
      typeof obj.wheelScale === "number"
        ? clampWheelScale(obj.wheelScale)
        : DEFAULT_RADIAL_CONFIG.wheelScale,
  };
}

export function loadRadialConfig(): RadialMenuConfig {
  try {
    const raw = localStorage.getItem(RADIAL_CONFIG_KEY);
    if (raw) {
      return sanitizeRadialConfig(JSON.parse(raw));
    }
  } catch {
    // ignore storage errors
  }
  return sanitizeRadialConfig(null);
}

export function saveRadialConfig(config: RadialMenuConfig): void {
  try {
    localStorage.setItem(RADIAL_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export function getVisibleInnerIds(config: RadialMenuConfig): RadialInnerId[] {
  const ids: RadialInnerId[] = ["brush", "color"];
  if (config.showShapes) ids.push("shapes");
  ids.push("eraser", "settings");
  return ids;
}

// --- Pure Radial Geometry ---

export interface RadialSector {
  index: number;
  startDeg: number;
  endDeg: number;
  midDeg: number;
}

export interface RadialInnerSector extends RadialSector {
  id: RadialInnerId;
}

export interface RadialRadii {
  hubRadius: number;
  innerStart: number;
  innerEnd: number;
  outerStart: number;
  outerEnd: number;
}

export function getRadialRadii(scale = 1): RadialRadii {
  const s = clampWheelScale(scale);
  return {
    hubRadius: Math.round(40 * s),
    innerStart: Math.round(46 * s),
    innerEnd: Math.round(100 * s),
    outerStart: Math.round(106 * s),
    outerEnd: Math.round(164 * s),
  };
}

export function normalizeAngleDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export function shortestAngleDiffDeg(targetDeg: number, originDeg: number): number {
  let diff = normalizeAngleDeg(targetDeg - originDeg);
  if (diff >= 180) diff -= 360;
  return diff;
}

export function polarToCartesian(radius: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: Math.cos(rad) * radius,
    y: Math.sin(rad) * radius,
  };
}

/**
 * Lay out inner ring sectors evenly around 360 deg, placing the first sector
 * ("brush") centered cleanly at top (-90 deg).
 */
export function computeInnerSectors(ids: readonly RadialInnerId[]): RadialInnerSector[] {
  const count = ids.length;
  if (count === 0) return [];
  const step = 360 / count;
  const firstStart = -90 - step / 2;
  return ids.map((id, index) => {
    const startDeg = firstStart + index * step;
    const endDeg = startDeg + step;
    return {
      id,
      index,
      startDeg,
      endDeg,
      midDeg: startDeg + step / 2,
    };
  });
}

/**
 * Lay out outer sub-ring sectors as a centered fan arc radiating symmetrically
 * beyond `parentMidDeg`. Expands gracefully to a full 360 deg ring at 10 items.
 */
export function computeOuterSectors(parentMidDeg: number, count: number): RadialSector[] {
  if (count <= 0) return [];
  let step: number;
  if (count >= 10) {
    step = 360 / count;
  } else if (count <= 4) {
    step = 38;
  } else if (count <= 6) {
    step = 36;
  } else if (count <= 8) {
    step = 34;
  } else {
    step = 33;
  }
  const totalSpan = Math.min(360, step * count);
  const startBase = parentMidDeg - totalSpan / 2;
  return Array.from({ length: count }, (_, index) => {
    const startDeg = startBase + index * step;
    const endDeg = startDeg + step;
    return {
      index,
      startDeg,
      endDeg,
      midDeg: startDeg + step / 2,
    };
  });
}

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

/**
 * Build a smooth rounded annular sector SVG path centered at (0, 0).
 */
export function buildRoundedAnnularSectorPath(
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number,
  padDeg = 2,
  cornerRadius = 8
): string {
  const spanRaw = endDeg - startDeg;
  if (spanRaw <= 0 || rOuter <= rInner) return "";
  const effectivePad = Math.min(padDeg, spanRaw * 0.25);
  const aStart = ((startDeg + effectivePad * 0.5) * Math.PI) / 180;
  const aEnd = ((endDeg - effectivePad * 0.5) * Math.PI) / 180;
  const spanRad = aEnd - aStart;
  if (spanRad <= 0.005) return "";

  const radialThick = rOuter - rInner;
  const cr = Math.max(
    0,
    Math.min(cornerRadius, radialThick * 0.42, rInner * spanRad * 0.34)
  );

  const pt = (r: number, rad: number) => `${fmt(Math.cos(rad) * r)} ${fmt(Math.sin(rad) * r)}`;

  if (cr < 0.75) {
    const largeArc = spanRad > Math.PI ? 1 : 0;
    return [
      `M ${pt(rOuter, aStart)}`,
      `A ${fmt(rOuter)} ${fmt(rOuter)} 0 ${largeArc} 1 ${pt(rOuter, aEnd)}`,
      `L ${pt(rInner, aEnd)}`,
      `A ${fmt(rInner)} ${fmt(rInner)} 0 ${largeArc} 0 ${pt(rInner, aStart)}`,
      "Z",
    ].join(" ");
  }

  const dOuter = cr / rOuter;
  const dInner = cr / rInner;
  const oStart = aStart + dOuter;
  const oEnd = aEnd - dOuter;
  const iEnd = aEnd - dInner;
  const iStart = aStart + dInner;

  const outerLargeArc = oEnd - oStart > Math.PI ? 1 : 0;
  const innerLargeArc = iEnd - iStart > Math.PI ? 1 : 0;

  return [
    `M ${pt(rOuter, oStart)}`,
    `A ${fmt(rOuter)} ${fmt(rOuter)} 0 ${outerLargeArc} 1 ${pt(rOuter, oEnd)}`,
    `Q ${pt(rOuter, aEnd)} ${pt(rOuter - cr, aEnd)}`,
    `L ${pt(rInner + cr, aEnd)}`,
    `Q ${pt(rInner, aEnd)} ${pt(rInner, iEnd)}`,
    `A ${fmt(rInner)} ${fmt(rInner)} 0 ${innerLargeArc} 0 ${pt(rInner, iStart)}`,
    `Q ${pt(rInner, aStart)} ${pt(rInner + cr, aStart)}`,
    `L ${pt(rOuter - cr, aStart)}`,
    `Q ${pt(rOuter, aStart)} ${pt(rOuter, oStart)}`,
    "Z",
  ].join(" ");
}

/**
 * Build an open circular arc path along `radius` for a sector's dwell progress rim.
 */
export function buildOuterArcPath(
  radius: number,
  startDeg: number,
  endDeg: number,
  padDeg = 3.2
): string {
  const span = endDeg - startDeg;
  if (span <= 0) return "";
  const inset = Math.min(padDeg, span * 0.25);
  const aStart = ((startDeg + inset * 0.5) * Math.PI) / 180;
  const aEnd = ((endDeg - inset * 0.5) * Math.PI) / 180;
  const arcSpan = aEnd - aStart;
  if (arcSpan <= 0.005) return "";
  const largeArc = arcSpan > Math.PI ? 1 : 0;
  const x1 = Math.cos(aStart) * radius;
  const y1 = Math.sin(aStart) * radius;
  const x2 = Math.cos(aEnd) * radius;
  const y2 = Math.sin(aEnd) * radius;
  return `M ${fmt(x1)} ${fmt(y1)} A ${fmt(radius)} ${fmt(radius)} 0 ${largeArc} 1 ${fmt(x2)} ${fmt(y2)}`;
}

export function findSectorAtAngle<T extends RadialSector>(
  angleDeg: number,
  sectors: readonly T[]
): T | null {
  for (const sector of sectors) {
    const span = sector.endDeg - sector.startDeg;
    const half = span * 0.5;
    const diff = Math.abs(shortestAngleDiffDeg(angleDeg, sector.midDeg));
    if (diff <= half + 0.0001) {
      return sector;
    }
  }
  return null;
}

export interface RadialPoint {
  x: number;
  y: number;
}

/**
 * Returns true when pointer travel from `prev` to `curr` (relative to wheel center)
 * is aimed diagonally toward `activeInnerSector`'s open outer sub-ring fan, so grazing
 * a corner of a neighboring inner sector should NOT immediately collapse the outer ring.
 */
export function shouldHoldInnerForOuterAim(
  prev: RadialPoint,
  curr: RadialPoint,
  radii: RadialRadii,
  activeInnerSector: RadialInnerSector,
  outerSectors: readonly RadialSector[]
): boolean {
  if (outerSectors.length === 0) return false;

  const vx = curr.x - prev.x;
  const vy = curr.y - prev.y;
  const vLen = Math.hypot(vx, vy);
  if (vLen < 0.75) return false;

  const prevR = Math.hypot(prev.x, prev.y);
  const currR = Math.hypot(curr.x, curr.y);
  if (currR < radii.innerStart + 4 && currR < prevR) {
    return false;
  }

  const ux = vx / vLen;
  const uy = vy / vLen;

  const targetR = (radii.outerStart + radii.outerEnd) * 0.5;
  const b = prev.x * ux + prev.y * uy;
  const c = prev.x * prev.x + prev.y * prev.y - targetR * targetR;
  const disc = b * b - c;
  if (disc <= 0) return false;
  const t = -b + Math.sqrt(disc);
  if (t <= 0) return false;

  if (b < 0) {
    const closestOriginDist = Math.abs(prev.x * uy - prev.y * ux);
    if (closestOriginDist < radii.hubRadius * 0.72) {
      return false;
    }
  }

  const hitX = prev.x + t * ux;
  const hitY = prev.y + t * uy;
  const hitDeg = (Math.atan2(hitY, hitX) * 180) / Math.PI;

  const fanStart = outerSectors[0].startDeg;
  const fanEnd = outerSectors[outerSectors.length - 1].endDeg;
  const fanSpan = fanEnd - fanStart;
  const fanMid = fanStart + fanSpan * 0.5;

  if (fanSpan >= 355) {
    const outward = currR >= prevR - 1;
    const forwardHemisphere =
      Math.abs(shortestAngleDiffDeg(hitDeg, activeInnerSector.midDeg)) <= 125;
    return outward && forwardHemisphere;
  }

  const angleDiff = Math.abs(shortestAngleDiffDeg(hitDeg, fanMid));
  return angleDiff <= fanSpan * 0.5 + 8;
}

export interface RadialVerticalExtents {
  top: number;
  bottom: number;
}

/**
 * Compute how far above/below center the currently visible wheel extends within
 * the horizontal corridor `|x| <= corridorHalfWidth`, so top/bottom satellite
 * pills hug the inner ring tightly when idle and glide smoothly out of the way
 * only when an outer sub-ring opens toward them.
 */
export function computeWheelVerticalExtents(
  radii: RadialRadii,
  outerSectors: readonly RadialSector[],
  corridorHalfWidth = 96
): RadialVerticalExtents {
  let top = radii.innerEnd;
  let bottom = radii.innerEnd;
  if (outerSectors.length === 0) {
    return { top, bottom };
  }

  const r = radii.outerEnd + 3; // includes hover lift clearance
  for (const sector of outerSectors) {
    const span = sector.endDeg - sector.startDeg;
    const half = span * 0.5;
    if (Math.abs(shortestAngleDiffDeg(-90, sector.midDeg)) <= half + 0.01) {
      top = Math.max(top, r);
    }
    if (Math.abs(shortestAngleDiffDeg(90, sector.midDeg)) <= half + 0.01) {
      bottom = Math.max(bottom, r);
    }
    for (const deg of [sector.startDeg, sector.midDeg, sector.endDeg]) {
      const pt = polarToCartesian(r, deg);
      if (Math.abs(pt.x) <= corridorHalfWidth) {
        if (pt.y < 0) top = Math.max(top, -pt.y);
        if (pt.y > 0) bottom = Math.max(bottom, pt.y);
      }
    }
  }

  return { top: Math.ceil(top), bottom: Math.ceil(bottom) };
}

export type RadialHit =
  | { zone: "hub" }
  | { zone: "inner"; sector: RadialInnerSector }
  | { zone: "outer"; sector: RadialSector }
  | { zone: "outside" };

/**
 * Hit-test pointer `(dx, dy)` relative to wheel center.
 * While in the outer band (`r >= innerEnd`), keeps the outer ring locked even
 * across the gap between inner and outer rings.
 */
export function hitTestRadial(
  dx: number,
  dy: number,
  radii: RadialRadii,
  innerSectors: readonly RadialInnerSector[],
  outerSectors: readonly RadialSector[],
  hasOuterRing: boolean
): RadialHit {
  const dist = Math.hypot(dx, dy);
  if (dist <= radii.hubRadius) {
    return { zone: "hub" };
  }
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

  if (dist < radii.innerEnd) {
    const hit = findSectorAtAngle(angleDeg, innerSectors);
    return hit ? { zone: "inner", sector: hit } : { zone: "outside" };
  }

  if (hasOuterRing && dist <= radii.outerEnd + 24) {
    const hit = findSectorAtAngle(angleDeg, outerSectors);
    if (hit) return { zone: "outer", sector: hit };
  }

  return { zone: "outside" };
}
