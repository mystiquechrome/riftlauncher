export type SkinViewerPose = "idle" | "walk" | "spin";

interface SkinMotion {
  pose: SkinViewerPose;
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
  targetYaw: number;
  targetPitch: number;
  targetZoom: number;
  targetPanX: number;
  targetPanY: number;
  walkWeight: number;
  elapsed: number;
}

/** Advance the preview in seconds, independent of the display refresh rate. */
export function advanceSkinMotion(
  state: SkinMotion,
  deltaSeconds: number,
  dragging: boolean,
  reduced: boolean
) {
  // Don't catch up an entire suspended window's worth of motion in one frame.
  const dt = Math.min(0.05, Math.max(0, deltaSeconds));
  const camera = reduced ? 1 : 1 - Math.exp(-dt * (dragging ? 28 : 12));
  const pan = reduced ? 1 : 1 - Math.exp(-dt * 24);
  const walk = state.pose === "walk" ? 1 : 0;
  state.walkWeight += (walk - state.walkWeight) * (reduced ? 1 : 1 - Math.exp(-dt * 16));
  state.elapsed += dt;

  // Preserve explicit spin/walk previews in reduced motion mode.
  if (state.pose === "spin" && !dragging) state.targetYaw += 0.66 * dt;
  state.yaw += (state.targetYaw - state.yaw) * camera;
  state.pitch += (state.targetPitch - state.pitch) * camera;
  state.zoom += (state.targetZoom - state.zoom) * camera;
  state.panX += (state.targetPanX - state.panX) * pan;
  state.panY += (state.targetPanY - state.panY) * pan;
}
