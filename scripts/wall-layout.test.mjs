// node --experimental-strip-types --test scripts/wall-layout.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  layoutWall,
  snapWallX,
  toPosition,
  validPosition,
  getCardBox,
  getMaxFittingScale,
  getStageScale,
  MAX_WALL_Y,
  WALL_GAP,
  WALL_STAGE_WIDTH,
} from "../src/features/players/wallLayout.ts";

const card = (id, position, height = 140, width = 320) => ({ id, position, width, height });

test("unplaced posts retain their compact centered layout and content height", () => {
  assert.equal(layoutWall([], 940).height, 0);
  const { placed, height } = layoutWall([card("text"), card("image", null, 300, 640)], 940);
  assert.deepEqual(placed.map(p => [p.left, p.top]), [[310, 0], [150, 152]]);
  assert.equal(height, 452);
});

test("new posts, comments and resizing never overwrite manual positions", () => {
  const a = card("a", { x: 0, y: 0 });
  const b = card("b", { x: 1, y: 0 });
  assert.equal(layoutWall([a, b], 652).height, 140);
  assert.equal(layoutWall([a, b], 651).height, 292);
  const expanded = layoutWall([card("new"), { ...a, height: 600 }, b], 500);
  assert.deepEqual(expanded.placed.map(p => p.top), [0, 612, 764]);
  assert.equal(layoutWall([a, b], 820).placed[1].left, 500);
  assert.equal(layoutWall([a, b], 820).height, 140);
});

test("automatic cards use gaps and the wall shrinks after removal", () => {
  const posts = [card("new"), card("moved", { x: 0.6, y: 730 })];
  assert.equal(layoutWall(posts, 790).height, 870);
  assert.equal(layoutWall(posts.slice(0, 1), 790).height, 140);
});

test("placement is bounded and keeps horizontal intent at zero travel", () => {
  assert.deepEqual(toPosition(-30, -10, 300), { x: 0, y: 0 });
  assert.deepEqual(toPosition(500, 300000, 300), { x: 1, y: MAX_WALL_Y });
  assert.deepEqual(toPosition(2, 15.8, 0, 0.7), { x: 0.7, y: 16 });
  for (const bad of [null, {}, { x: NaN, y: 1 }, { x: 2, y: 1 }, { x: 0, y: -3 }]) {
    assert.equal(validPosition(bad), false);
  }
});

test("snap to center or leave a gutter between two cards", () => {
  assert.equal(snapWallX(241, 320, 800, []).left, 240);
  const other = { ...card("a"), left: 0, top: 0 };
  assert.equal(snapWallX(330, 320, 800, [other]).left, 320 + WALL_GAP);
  assert.equal(snapWallX(190, 320, 800, [other]).guide, null);
});

test("dense walls never overlap, even with conflicting anchors", () => {
  const items = Array.from({ length: 250 }, (_, i) =>
    card(String(i), i % 4 ? { x: (i % 5) / 4, y: (i % 17) * 55 } : null,
      120 + i % 140, i % 3 ? 320 : 640));
  const { placed, height } = layoutWall(items, 940);
  assert.equal(placed.length, items.length);
  assert.equal(height, Math.max(...placed.map(r => r.top + r.height)));
  for (const [i, a] of placed.entries()) {
    for (const b of placed.slice(i + 1)) {
      assert.ok(a.left + a.boxWidth + WALL_GAP <= b.left || b.left + b.boxWidth + WALL_GAP <= a.left ||
        a.top + a.boxHeight + WALL_GAP <= b.top);
    }
  }
});

test("fixed stage scale fits narrow viewports and stays 1:1 on wide ones", () => {
  assert.equal(getStageScale(1048, WALL_STAGE_WIDTH), 1);
  assert.equal(getStageScale(WALL_STAGE_WIDTH, WALL_STAGE_WIDTH), 1);
  assert.equal(getStageScale(WALL_STAGE_WIDTH / 2, WALL_STAGE_WIDTH), 0.5);
  assert.equal(getStageScale(0, WALL_STAGE_WIDTH), 1);
});

test("scale and rotation validate, normalize, clamp to stage width, and avoid overlap", () => {
  assert.deepEqual(toPosition(100, 20, 400, 0.5, { scale: 1, rotate: 0 }), { x: 0.25, y: 20 });
  assert.deepEqual(toPosition(100, 20, 400, 0.5, { scale: 1.07, rotate: -6 }), {
    x: 0.25,
    y: 20,
    scale: 1.07,
    rotate: -6,
  });
  assert.equal(validPosition({ x: 0.5, y: 10, scale: 0.5, rotate: -25 }), true);
  assert.equal(validPosition({ x: 0.5, y: 10, scale: 1.5, rotate: 25 }), true);
  for (const bad of [
    { x: 0.5, y: 10, scale: 0.49 },
    { x: 0.5, y: 10, scale: 1.51 },
    { x: 0.5, y: 10, scale: NaN },
    { x: 0.5, y: 10, rotate: -26 },
    { x: 0.5, y: 10, rotate: 26 },
  ]) {
    assert.equal(validPosition(bad), false);
  }

  // Scaled & tilted card AABB never overflows stage width.
  const wideBox = getCardBox(600, 400, 1.5, 25, WALL_STAGE_WIDTH);
  assert.ok(wideBox.boxWidth <= WALL_STAGE_WIDTH + 1e-6);
  const maxFit = getMaxFittingScale(600, 400, 0, WALL_STAGE_WIDTH);
  assert.equal(maxFit, 1.4);

  // Two scaled & tilted cards colliding at the same y separate cleanly without visual AABB overlap.
  const leftCard = card("left", { x: 0, y: 0, scale: 1.2, rotate: 10 }, 200, 360);
  const rightCard = card("right", { x: 1, y: 0, scale: 1.2, rotate: -10 }, 200, 360);
  const { placed } = layoutWall([leftCard, rightCard], WALL_STAGE_WIDTH);
  assert.equal(placed.length, 2);
  const [a, b] = placed;
  assert.ok(
    a.left + a.boxWidth + WALL_GAP <= b.left ||
      b.left + b.boxWidth + WALL_GAP <= a.left ||
      a.top + a.boxHeight + WALL_GAP <= b.top
  );
});
