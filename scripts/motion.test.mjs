// node --experimental-strip-types --test scripts/motion.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { advanceSkinMotion } from "../src/shared/ui/skinMotion.ts";
import { computeNavMotion, getModeDepth, getNavSection } from "../src/shared/viewTransition.ts";

const snapshot = (viewKey, instanceId = "a", navSeq = 0) => ({
  viewKey, section: getNavSection(viewKey), depth: getModeDepth(viewKey), instanceId, navSeq,
});

test("section changes animate only the workspace", () => {
  const overview = snapshot("overview");
  const skins = snapshot("skins");
  const pending = { dir: "forward", seq: 0 };
  assert.deepEqual(computeNavMotion(overview, skins, [], pending), {
    panelMotion: "down", instanceMotion: "none",
  });
  assert.equal(computeNavMotion(skins, overview, [], pending).panelMotion, "up");
  assert.equal(computeNavMotion(skins, skins, [], pending).panelMotion, "none");
});

test("history overrides instance order once, without replay on refresh", () => {
  const pending = { dir: "backward", seq: 1 };
  const ids = ["a", "b", "c"];
  const first = snapshot("overview", "a");
  const next = snapshot("overview", "b", 1);
  assert.equal(computeNavMotion(first, next, ids, pending).instanceMotion, "backward");
  assert.equal(computeNavMotion(next, next, ids, pending).instanceMotion, "none");
  assert.equal(computeNavMotion(next, snapshot("overview", "c", 1), ids, pending).instanceMotion, "down");
});

function preview(pose) {
  return {
    pose, elapsed: 0, walkWeight: 0,
    yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0,
    targetYaw: 0, targetPitch: 0.3, targetZoom: 1.5, targetPanX: 0.2, targetPanY: -0.1,
  };
}

test("skin rotation, camera response and walk blending follow time across displays", () => {
  for (const fps of [30, 60, 120, 144]) {
    const spin = preview("spin");
    const walk = preview("walk");
    for (let frame = 0; frame < fps; frame++) {
      advanceSkinMotion(spin, 1 / fps, false, false);
      advanceSkinMotion(walk, 1 / fps, false, false);
      if (frame + 1 === fps / 6) {
        assert.ok(Math.abs(walk.walkWeight - (1 - Math.exp(-16 / 6))) < 1e-6);
        assert.ok(Math.abs(walk.zoom - (1.5 - 0.5 * Math.exp(-2))) < 1e-6);
      }
    }
    assert.ok(Math.abs(spin.targetYaw - 0.66) < 1e-6);
    assert.ok(Math.abs(spin.yaw - 0.61) < 0.01);
  }
});

test("skin controls respect dragging, reduced motion and a suspended window", () => {
  const state = preview("spin");
  advanceSkinMotion(state, 1 / 60, true, true);
  assert.equal(state.targetYaw, 0);
  assert.equal(state.zoom, state.targetZoom);
  assert.equal(state.panX, state.targetPanX);
  advanceSkinMotion(state, 30, false, false);
  assert.ok(state.targetYaw > 0 && state.targetYaw < 0.04);
});
