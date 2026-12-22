import type { WallPosition } from "./types";

/** Canonical logical width of the wall board so layout stays identical across UI scales & monitors. */
export const WALL_STAGE_WIDTH = 840;
export const WALL_GAP = 12;
export const MAX_WALL_Y = 100_000;
export const MIN_POST_SCALE = 0.5;
export const MAX_POST_SCALE = 1.5;
export const POST_SCALE_STEP = 0.01;
export const MIN_POST_ROTATE = -25;
export const MAX_POST_ROTATE = 25;

export interface WallItem {
  id: string;
  width: number;
  height: number;
  position?: WallPosition | null;
}

export interface WallRect extends WallItem {
  left: number;
  top: number;
  boxWidth: number;
  boxHeight: number;
  scale: number;
  rotate: number;
}

export function clampPostScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const clamped = Math.min(MAX_POST_SCALE, Math.max(MIN_POST_SCALE, value));
  return Math.round(clamped * 100) / 100;
}

export function clampPostRotate(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(Math.min(MAX_POST_ROTATE, Math.max(MIN_POST_ROTATE, value)));
  return rounded === 0 ? 0 : rounded;
}

export function getPostScale(position?: WallPosition | null): number {
  return position?.scale === undefined ? 1 : clampPostScale(position.scale);
}

export function getPostRotate(position?: WallPosition | null): number {
  return position?.rotate === undefined ? 0 : clampPostRotate(position.rotate);
}

export function getStageScale(containerWidth: number, stageWidth = WALL_STAGE_WIDTH): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0 || stageWidth <= 0) return 1;
  return Math.min(1, containerWidth / stageWidth);
}

/**
 * Compute the visual axis-aligned bounding box of a card scaled around its center
 * and tilted by `rotate` degrees. When `maxWidth` is provided, the effective render
 * scale is clamped so a wide/tilted card never clips past the stage edges.
 */
export function getCardBox(
  width: number,
  height: number,
  scale = 1,
  rotate = 0,
  maxWidth?: number
): { scale: number; rotate: number; boxWidth: number; boxHeight: number } {
  const s = clampPostScale(scale);
  const r = clampPostRotate(rotate);
  const rad = (r * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const baseW = width * cos + height * sin;
  const baseH = width * sin + height * cos;
  const effectiveScale =
    maxWidth && baseW * s > maxWidth && baseW > 0
      ? Math.min(s, maxWidth / baseW)
      : s;
  return {
    scale: effectiveScale,
    rotate: r,
    boxWidth: baseW * effectiveScale,
    boxHeight: baseH * effectiveScale,
  };
}

/** Largest 1% scale step that fits within `maxWidth` at the given rotation. */
export function getMaxFittingScale(
  width: number,
  height: number,
  rotate = 0,
  maxWidth = WALL_STAGE_WIDTH
): number {
  const rad = (clampPostRotate(rotate) * Math.PI) / 180;
  const baseW = width * Math.abs(Math.cos(rad)) + height * Math.abs(Math.sin(rad));
  if (baseW <= 0) return MAX_POST_SCALE;
  const rawMax = Math.floor((maxWidth / baseW) * 100) / 100;
  return clampPostScale(Math.max(MIN_POST_SCALE, Math.min(MAX_POST_SCALE, rawMax)));
}

export function validPosition(value: WallPosition | null): value is WallPosition {
  if (!value) return false;
  if (!Number.isFinite(value.x) || value.x < 0 || value.x > 1) return false;
  if (!Number.isInteger(value.y) || value.y < 0 || value.y > MAX_WALL_Y) return false;
  if (value.scale !== undefined) {
    if (!Number.isFinite(value.scale) || value.scale < MIN_POST_SCALE || value.scale > MAX_POST_SCALE) {
      return false;
    }
  }
  if (value.rotate !== undefined) {
    if (!Number.isFinite(value.rotate) || value.rotate < MIN_POST_ROTATE || value.rotate > MAX_POST_ROTATE) {
      return false;
    }
  }
  return true;
}

export function toPosition(
  left: number,
  top: number,
  travel: number,
  previousX = 0.5,
  transform?: { scale?: number; rotate?: number }
): WallPosition {
  const pos: WallPosition = {
    x: travel > 0 ? Math.max(0, Math.min(1, left / travel)) : previousX,
    y: Math.min(MAX_WALL_Y, Math.max(0, Math.round(top))),
  };
  if (transform?.scale !== undefined) {
    const s = clampPostScale(transform.scale);
    if (s !== 1) pos.scale = s;
  }
  if (transform?.rotate !== undefined) {
    const r = clampPostRotate(transform.rotate);
    if (r !== 0) pos.rotate = r;
  }
  return pos;
}

/**
 * Reserve manually placed cards first. Changes to image sizes, open comments
 * and narrow viewports can displace a card without rewriting its saved anchor.
 * Unplaced posts retain their chronological, centered layout.
 */
export function layoutWall(items: WallItem[], width = WALL_STAGE_WIDTH) {
  const anchored = items.filter(item => item.position)
    .sort((a, b) => a.position!.y - b.position!.y || a.id.localeCompare(b.id));
  const automatic = items.filter(item => !item.position);
  const placed: WallRect[] = [];
  let height = 0;
  let cursor = 0;
  for (const item of [...anchored, ...automatic]) {
    const box = getCardBox(
      item.width,
      item.height,
      getPostScale(item.position),
      getPostRotate(item.position),
      width
    );
    const travel = Math.max(0, width - box.boxWidth);
    const left = Math.round((item.position?.x ?? 0.5) * travel);
    let top = item.position?.y ?? cursor;
    for (const other of placed) {
      if (other.top >= top + box.boxHeight + WALL_GAP) break;
      if (other.left >= left + box.boxWidth + WALL_GAP || left >= other.left + other.boxWidth + WALL_GAP) continue;
      top = Math.max(top, Math.ceil(other.top + other.boxHeight + WALL_GAP));
    }
    const rect: WallRect = {
      ...item,
      left,
      top,
      boxWidth: box.boxWidth,
      boxHeight: box.boxHeight,
      scale: box.scale,
      rotate: box.rotate,
    };
    // Keep an ordered sweep even when earlier anchors were pushed down.
    const next = placed.findIndex(other => other.top > top);
    if (next === -1) placed.push(rect);
    else placed.splice(next, 0, rect);
    height = Math.max(height, Math.ceil(top + box.boxHeight));
    if (!item.position) cursor = Math.ceil(top + box.boxHeight + WALL_GAP);
  }
  return { placed, height };
}

/** Match adjacent edges, card edges and the wall center, in logical pixels. */
export function snapWallX(left: number, width: number, wall: number, others: WallRect[]) {
  const travel = Math.max(0, wall - width);
  let distance = 6;
  let guide: number | null = null;
  let target = left;
  function consider(x: number, line: number) {
    if (x >= 0 && x <= travel && Math.abs(x - left) < distance) {
      distance = Math.abs(x - left);
      target = x;
      guide = line;
    }
  }
  consider(travel / 2, wall / 2);
  for (const other of others) {
    const otherWidth = other.boxWidth ?? other.width;
    const right = other.left + otherWidth;
    consider(other.left, other.left);
    consider(right - width, right);
    consider(right + WALL_GAP, right + WALL_GAP);
    consider(other.left - width - WALL_GAP, other.left - WALL_GAP);
  }
  return { left: target, guide };
}
