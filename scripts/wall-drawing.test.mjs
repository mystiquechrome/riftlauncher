// node --experimental-strip-types --test scripts/wall-drawing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildShapePoints,
  clampBrushSize,
  clampEraserSize,
  eraseStrokesAlongSegment,
  getDrawingBoundsHeight,
  MAX_DRAWING_STROKES,
  MAX_DRAWING_X,
  MIN_DRAWING_X,
  MIN_DRAWING_Y,
  resolveStrokeColor,
  sanitizeWallDrawing,
  simplifyStrokePoints,
  strokePointsToSvgPath,
  validDrawingStroke,
  validWallDrawing,
  WALL_SHAPE_KINDS,
} from "../src/features/players/wallDrawing.ts";
import {
  buildOuterArcPath,
  buildRoundedAnnularSectorPath,
  computeInnerSectors,
  computeOuterSectors,
  computeWheelVerticalExtents,
  getRadialRadii,
  getVisibleInnerIds,
  hitTestRadial,
  resizeBrushSizes,
  resizeColorSlots,
  resizeEraserSizes,
  resizeShapeSlots,
  sanitizeRadialConfig,
  shouldHoldInnerForOuterAim,
} from "../src/features/players/wallRadialConfig.ts";
import { WALL_STAGE_WIDTH } from "../src/features/players/wallLayout.ts";

test("stroke path generation handles dots, straight lines, and smooth curves", () => {
  assert.equal(strokePointsToSvgPath([]), "");
  assert.equal(strokePointsToSvgPath([10, 20]), "M 10 20 l 0.01 0");
  assert.equal(strokePointsToSvgPath([10, 20, 40, 50]), "M 10 20 L 40 50");
  const curve = strokePointsToSvgPath([0, 0, 20, 0, 40, 20, 60, 20]);
  assert.ok(curve.startsWith("M 0 0 L 10 0 Q 20 0 "));
  assert.ok(curve.endsWith(" L 60 20"));
});

test("RDP simplification collapses collinear points and keeps endpoints and corners", () => {
  const collinear = [0, 0, 10, 0, 20, 0.1, 30, 0, 40, 0, 50, 0];
  assert.deepEqual(simplifyStrokePoints(collinear, 0.75), [0, 0, 50, 0]);

  const corner = [0, 0, 20, 0, 40, 0, 40, 20, 40, 40];
  const simplified = simplifyStrokePoints(corner, 0.75);
  assert.deepEqual(simplified, [0, 0, 40, 0, 40, 40]);

  // Coordinates clamp safely into extended full-bleed wall bounds.
  assert.deepEqual(
    simplifyStrokePoints([MIN_DRAWING_X - 50, MIN_DRAWING_Y - 20, MAX_DRAWING_X + 50, 10]),
    [MIN_DRAWING_X, MIN_DRAWING_Y, MAX_DRAWING_X, 10]
  );
  // Negative x (left of 840px post stage) and x > 840 (right of post stage) are preserved.
  assert.deepEqual(simplifyStrokePoints([-180, -10, WALL_STAGE_WIDTH + 180, 10]), [
    -180,
    -10,
    WALL_STAGE_WIDTH + 180,
    10,
  ]);
});

test("validation accepts valid semantic/hex strokes and rejects malformed inputs", () => {
  const good = {
    id: "st_1",
    color: "ink",
    size: 5,
    points: [10, 20, 30, 40],
  };
  assert.equal(validDrawingStroke(good), true);
  assert.equal(validDrawingStroke({ ...good, color: "accent" }), true);
  assert.equal(validDrawingStroke({ ...good, color: "#ef6c6c", opacity: 0.75 }), true);
  assert.equal(
    validDrawingStroke({ ...good, points: [-250, -12, WALL_STAGE_WIDTH + 250, 40] }),
    true
  );

  for (const bad of [
    null,
    {},
    { ...good, id: "" },
    { ...good, color: "red" },
    { ...good, color: "#fff" },
    { ...good, size: 1 },
    { ...good, size: 40 },
    { ...good, opacity: 0.05 },
    { ...good, points: [10] },
    { ...good, points: [10, 20, 30] },
    { ...good, points: [MIN_DRAWING_X - 1, 10] },
    { ...good, points: [MAX_DRAWING_X + 1, 10] },
    { ...good, points: [10, MIN_DRAWING_Y - 1] },
    { ...good, points: [10, NaN] },
  ]) {
    assert.equal(validDrawingStroke(bad), false);
  }

  assert.equal(validWallDrawing([good]), true);
  assert.equal(
    validWallDrawing(Array.from({ length: MAX_DRAWING_STROKES + 1 }, (_, i) => ({ ...good, id: `s_${i}` }))),
    false
  );
  assert.equal(sanitizeWallDrawing([good, { bad: true }]).length, 1);

  assert.equal(resolveStrokeColor("ink"), "var(--text-primary)");
  assert.equal(resolveStrokeColor("accent"), "var(--accent)");
  assert.equal(resolveStrokeColor("#5b9cf5"), "#5b9cf5");
  assert.equal(clampBrushSize(1), 2);
  assert.equal(clampBrushSize(99), 32);
  assert.equal(clampEraserSize(1), 8);
  assert.equal(clampEraserSize(99), 48);
});

test("drawing bounds height covers lowest stroke plus half-width and padding", () => {
  assert.equal(getDrawingBoundsHeight([]), 0);
  const strokes = [
    { id: "a", color: "ink", size: 10, points: [10, 100, 50, 200] },
    { id: "b", color: "accent", size: 4, points: [10, 50, 20, 60] },
  ];
  // 200 + 5 (half stroke) + 16 (padding) = 221
  assert.equal(getDrawingBoundsHeight(strokes), 221);
});

test("eraser removes untouched dots, splits long strokes cleanly, and keeps untouched references", () => {
  let seq = 0;
  const makeId = () => `split_${++seq}`;

  const untouched = { id: "far", color: "ink", size: 4, points: [500, 500, 560, 500] };
  const longLine = { id: "line", color: "#5b9cf5", size: 4, points: [0, 100, 200, 100] };
  const dot = { id: "dot", color: "accent", size: 6, points: [100, 100] };

  // Swipe vertically across x=100 from y=80 to y=120 with radius 12
  const res = eraseStrokesAlongSegment([untouched, longLine, dot], 100, 80, 100, 120, 12, makeId);
  assert.equal(res.changed, true);

  // Untouched stroke keeps exact same object identity.
  assert.equal(res.strokes[0], untouched);

  // Dot at (100, 100) is removed, and longLine is split into left & right halves.
  assert.equal(res.strokes.length, 3);
  const leftPart = res.strokes[1];
  const rightPart = res.strokes[2];
  assert.equal(leftPart.id, "line");
  assert.equal(rightPart.id, "split_1");
  assert.ok(leftPart.points[leftPart.points.length - 2] < 90);
  assert.ok(rightPart.points[0] > 110);

  // Erasing empty air returns changed=false and same array reference.
  const noop = eraseStrokesAlongSegment(res.strokes, 700, 700, 720, 720, 10, makeId);
  assert.equal(noop.changed, false);
  assert.equal(noop.strokes, res.strokes);
});

test("shape generators produce valid strokes, crisp corners, constraints, and are erasable", () => {
  for (const kind of WALL_SHAPE_KINDS) {
    const pts = buildShapePoints(kind, 100, 100, 260, 200);
    assert.ok(pts.length >= 4, `${kind} should produce at least 2 points`);
    const stroke = { id: `sh_${kind}`, color: "accent", size: 6, points: pts };
    assert.equal(validDrawingStroke(stroke), true, `${kind} stroke should validate`);
    const d = strokePointsToSvgPath(pts);
    assert.ok(d.startsWith("M "), `${kind} should produce an SVG path`);
  }

  // Constrained rectangle makes a 1:1 square
  const sq = buildShapePoints("rect", 100, 100, 200, 140, { constrain: true });
  const xs = sq.filter((_, i) => i % 2 === 0);
  const ys = sq.filter((_, i) => i % 2 === 1);
  assert.equal(Math.max(...xs) - Math.min(...xs), 100);
  assert.equal(Math.max(...ys) - Math.min(...ys), 100);

  // From-center ellipse spans symmetrically around anchor
  const centered = buildShapePoints("ellipse", 200, 200, 250, 230, { fromCenter: true });
  const cxs = centered.filter((_, i) => i % 2 === 0);
  const cys = centered.filter((_, i) => i % 2 === 1);
  assert.ok(Math.abs(Math.min(...cxs) - 150) < 0.2);
  assert.ok(Math.abs(Math.max(...cxs) - 250) < 0.2);
  assert.ok(Math.abs(Math.min(...cys) - 170) < 0.2);
  assert.ok(Math.abs(Math.max(...cys) - 230) < 0.2);

  // Constrained line snaps to horizontal when close to 0 deg
  const snappedLine = buildShapePoints("line", 100, 100, 200, 104, { constrain: true });
  assert.equal(snappedLine[1], 100);
  assert.equal(snappedLine[3], 100);

  // Eraser can slice through a drawn rectangle cleanly
  const rectStroke = {
    id: "rect_1",
    color: "ink",
    size: 4,
    points: buildShapePoints("rect", 100, 100, 220, 200),
  };
  const erased = eraseStrokesAlongSegment([rectStroke], 160, 80, 160, 120, 14);
  assert.equal(erased.changed, true);
  assert.ok(validWallDrawing(erased.strokes));
});

test("radial menu config resizing and sanitization preserve custom values and bounds", () => {
  const defaults = sanitizeRadialConfig(null);
  assert.equal(defaults.brushSizes.length, 5);
  assert.equal(defaults.colorSlots.length, 6);
  assert.equal(defaults.eraserSizes.length, 4);
  assert.equal(defaults.shapeSlots.length, 5);
  assert.equal(defaults.editTrigger, "hold");
  assert.equal(defaults.holdKey, "space");
  assert.equal(defaults.closeOnSelect, false);
  assert.equal(defaults.dwellMs, 300);
  assert.deepEqual(getVisibleInnerIds(defaults), [
    "brush",
    "color",
    "shapes",
    "eraser",
    "settings",
  ]);

  const grownBrush = resizeBrushSizes([3, 7, 14], 6);
  assert.equal(grownBrush.length, 6);
  assert.deepEqual(grownBrush.slice(0, 3), [3, 7, 14]);
  assert.equal(resizeBrushSizes(grownBrush, 3).length, 3);

  const grownColors = resizeColorSlots(["ink", "#112233", "accent"], 8);
  assert.equal(grownColors.length, 8);
  assert.deepEqual(grownColors.slice(0, 3), ["ink", "#112233", "accent"]);

  const grownEraser = resizeEraserSizes([12, 24, 36], 6);
  assert.equal(grownEraser.length, 6);
  assert.deepEqual(grownEraser.slice(0, 3), [12, 24, 36]);

  const grownShapes = resizeShapeSlots(["line", "rect", "star"], 8);
  assert.equal(grownShapes.length, 8);
  assert.equal(new Set(grownShapes).size, 8);

  const sanitized = sanitizeRadialConfig({
    brushSizes: [1, 5, 99],
    colorSlots: ["bad", "#abcdef", "ink", "accent"],
    dwellMs: 1234,
    wheelScale: 2.5,
    showShapes: false,
    showActions: false,
    editTrigger: "hover",
    holdKey: "tab",
    closeOnSelect: true,
  });
  assert.deepEqual(sanitized.brushSizes, [2, 5, 32]);
  assert.deepEqual(sanitized.colorSlots, ["#abcdef", "ink", "accent"]);
  assert.equal(sanitized.dwellMs, 900);
  assert.equal(sanitized.wheelScale, 1.2);
  assert.equal(sanitized.editTrigger, "hover");
  assert.equal(sanitized.holdKey, "tab");
  assert.equal(sanitized.closeOnSelect, true);
  assert.deepEqual(getVisibleInnerIds(sanitized), ["brush", "color", "eraser", "settings"]);
});

test("radial geometry layouts, rounded sector paths, and outer-ring hit testing work cleanly", () => {
  const radii = getRadialRadii(1);
  const inner = computeInnerSectors(["brush", "color", "shapes", "eraser", "settings"]);
  assert.equal(inner.length, 5);
  assert.equal(inner[0].id, "brush");
  assert.equal(inner[0].midDeg, -90);

  const outer = computeOuterSectors(inner[0].midDeg, 5);
  assert.equal(outer.length, 5);
  // Middle outer sector aligns straight above brush (-90 deg)
  assert.equal(outer[2].midDeg, -90);

  const wedgePath = buildRoundedAnnularSectorPath(
    radii.outerStart,
    radii.outerEnd,
    outer[2].startDeg,
    outer[2].endDeg
  );
  assert.ok(wedgePath.startsWith("M ") && wedgePath.endsWith("Z"));

  const dwellArc = buildOuterArcPath(radii.outerEnd + 6, outer[2].startDeg, outer[2].endDeg);
  assert.ok(dwellArc.startsWith("M ") && dwellArc.includes(" A "));

  // Center hub hit
  assert.deepEqual(hitTestRadial(0, 0, radii, inner, outer, true), { zone: "hub" });
  // Straight up inside inner ring -> brush
  const hitInner = hitTestRadial(0, -70, radii, inner, outer, true);
  assert.equal(hitInner.zone, "inner");
  if (hitInner.zone === "inner") assert.equal(hitInner.sector.id, "brush");
  // Straight up inside outer ring -> middle outer brush size slot (index 2)
  const hitOuter = hitTestRadial(0, -135, radii, inner, outer, true);
  assert.equal(hitOuter.zone, "outer");
  if (hitOuter.zone === "outer") assert.equal(hitOuter.sector.index, 2);
  // Gap between inner and outer rings stays locked on outer ring (no flicker)
  const hitGap = hitTestRadial(0, -(radii.innerEnd + 2), radii, inner, outer, true);
  assert.equal(hitGap.zone, "outer");
  // Far outside -> outside
  assert.deepEqual(hitTestRadial(0, -300, radii, inner, outer, true), { zone: "outside" });
});

test("smart diagonal aim protects outer sub-ring while moving outward and releases on inward/away moves", () => {
  const radii = getRadialRadii(1);
  const inner = computeInnerSectors(["brush", "color", "shapes", "eraser", "settings"]);
  const brush = inner[0]; // -90 deg
  const brushOuter = computeOuterSectors(brush.midDeg, 5); // -180..0 deg

  // Diagonal swipe from brush top-center across settings corner toward leftmost outer brush size (-162 deg)
  assert.equal(
    shouldHoldInnerForOuterAim({ x: 0, y: -68 }, { x: -46, y: -58 }, radii, brush, brushOuter),
    true
  );

  // Diagonal swipe toward rightmost outer brush size (-18 deg) across color corner
  assert.equal(
    shouldHoldInnerForOuterAim({ x: 0, y: -68 }, { x: 46, y: -58 }, radii, brush, brushOuter),
    true
  );

  // Moving straight down toward center hub should NOT lock
  assert.equal(
    shouldHoldInnerForOuterAim({ x: 0, y: -68 }, { x: 0, y: -46 }, radii, brush, brushOuter),
    false
  );

  // Moving away from brush fan down-right toward color/shapes should NOT lock
  assert.equal(
    shouldHoldInnerForOuterAim({ x: 0, y: -68 }, { x: 48, y: -32 }, radii, brush, brushOuter),
    false
  );

  // Cutting across the center hub toward opposite side should NOT lock
  assert.equal(
    shouldHoldInnerForOuterAim({ x: 0, y: -68 }, { x: 16, y: -26 }, radii, brush, brushOuter),
    false
  );

  // Negligible jitter should NOT lock
  assert.equal(
    shouldHoldInnerForOuterAim({ x: -30, y: -60 }, { x: -30.2, y: -60.1 }, radii, brush, brushOuter),
    false
  );

  // Full 360-deg 10-color outer ring: outward forward travel locks, inward travel releases
  const color = inner[1]; // -18 deg
  const fullColorOuter = computeOuterSectors(color.midDeg, 10);
  assert.equal(
    shouldHoldInnerForOuterAim({ x: 66, y: -20 }, { x: 76, y: -52 }, radii, color, fullColorOuter),
    true
  );
  assert.equal(
    shouldHoldInnerForOuterAim({ x: 66, y: -20 }, { x: 24, y: -52 }, radii, color, fullColorOuter),
    false
  );
});

test("wheel vertical extents hug inner ring when idle and expand only toward open outer rings", () => {
  const radii = getRadialRadii(1);
  const inner = computeInnerSectors(["brush", "color", "shapes", "eraser", "settings"]);

  // Idle (no outer ring open): both top and bottom hug innerEnd
  assert.deepEqual(computeWheelVerticalExtents(radii, []), {
    top: radii.innerEnd,
    bottom: radii.innerEnd,
  });

  // Top brush ring open (-180..0 deg): top expands to outerEnd + lift, bottom still hugs innerEnd
  const brushOuter = computeOuterSectors(inner[0].midDeg, 5);
  const brushExt = computeWheelVerticalExtents(radii, brushOuter);
  assert.ok(brushExt.top >= radii.outerEnd);
  assert.equal(brushExt.bottom, radii.innerEnd);

  // Bottom-left eraser ring open (centered at +126 deg): bottom expands, top hugs innerEnd
  const eraserOuter = computeOuterSectors(inner[3].midDeg, 4);
  const eraserExt = computeWheelVerticalExtents(radii, eraserOuter);
  assert.equal(eraserExt.top, radii.innerEnd);
  assert.ok(eraserExt.bottom > radii.innerEnd + 30);

  // Full 10-color ring expands both top and bottom
  const fullColorOuter = computeOuterSectors(inner[1].midDeg, 10);
  const fullExt = computeWheelVerticalExtents(radii, fullColorOuter);
  assert.ok(fullExt.top >= radii.outerEnd);
  assert.ok(fullExt.bottom >= radii.outerEnd);
});
