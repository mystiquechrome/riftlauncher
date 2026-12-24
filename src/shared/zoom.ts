import { getCurrentWebview } from "@tauri-apps/api/webview";

function isTauriWebview(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const MIN_UI_SCALE = 0.85;
export const MAX_UI_SCALE = 1.25;
export const UI_SCALE_STEP = 0.05;
export const DEFAULT_UI_SCALE = 1.1;

const SCALE_STORAGE_KEY = "rift_ui_scale";

export function clampUiScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_UI_SCALE;
  const clamped = Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, value));
  return Math.round(clamped * 100) / 100;
}

export function stepUiScale(current: number, direction: "in" | "out"): number {
  const delta = direction === "in" ? UI_SCALE_STEP : -UI_SCALE_STEP;
  const stepped = Math.round((current + delta) / UI_SCALE_STEP) * UI_SCALE_STEP;
  return clampUiScale(stepped);
}

export function formatUiScalePercent(scale: number): string {
  return `${Math.round(clampUiScale(scale) * 100)}%`;
}

export function readInitialUiScale(): number {
  try {
    const raw = window.localStorage.getItem(SCALE_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return clampUiScale(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_UI_SCALE;
}

export function writeStoredUiScale(scale: number): void {
  try {
    window.localStorage.setItem(SCALE_STORAGE_KEY, String(clampUiScale(scale)));
  } catch {
    // ignore storage errors
  }
}

export function syncCssZoomVar(scale: number): void {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty(
    "--app-zoom",
    String(clampUiScale(scale))
  );
}

const ZOOM_EPSILON = 0.0005;
const COMMIT_COALESCE_MS = 65;
const COMMIT_FALLBACK_MS = 90;
const MAX_ANIM_DT_MS = 20;
const WARM_LAYER_IDLE_MS = 1200;

const initialScale = clampUiScale(readInitialUiScale());

let nativeZoom = initialScale;
let renderedZoom = initialScale;
let previewRatio = 1;
let startZoom = initialScale;
let targetZoom = initialScale;
let animElapsedMs = 0;
let lastFrameTs = 0;
let animWarmupFrames = 0;
let animDurationMs = 190;
let zoomRaf: number | null = null;
let isDragActive = false;
let isBodyLayerWarm = false;
let warmHintActive = false;
let warmReleaseTimer: number | null = null;
let hasAppliedInitialZoom = false;
let commitTimer: number | null = null;
let pendingCommit: { target: number; cancel: () => void } | null = null;
let cachedTitlebar: HTMLElement | null = null;
let cachedTitlebarOffsetEls: HTMLCollectionOf<Element> | null = null;

const settledListeners = new Set<(scale: number) => void>();
const frameListeners = new Set<(visualScale: number) => void>();

/**
 * Active CSS zoom/transform multiplier applied on top of native webview zoom
 * (returns 1 at rest when native Tauri webview zoom is active or scale is 100%).
 * Used to convert viewport-space coordinates (`getBoundingClientRect`, `clientX/Y`,
 * `window.innerWidth/Height`) into the unscaled CSS space used by `position: fixed`
 * portals on `document.body`.
 */
export function getCssZoomFactor(): number {
  if (typeof document === "undefined") return 1;
  const raw = Number.parseFloat(document.documentElement.style.zoom || "");
  const htmlZoom = Number.isFinite(raw) && raw > 0 ? raw : 1;
  return htmlZoom * previewRatio;
}

export function getFixedAnchorRect(el: Element): {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
} {
  const r = el.getBoundingClientRect();
  const z = getCssZoomFactor();
  return {
    top: r.top / z,
    bottom: r.bottom / z,
    left: r.left / z,
    right: r.right / z,
    width: r.width / z,
    height: r.height / z,
  };
}

export function getFixedViewportSize(): { width: number; height: number } {
  const z = getCssZoomFactor();
  return {
    width: window.innerWidth / z,
    height: window.innerHeight / z,
  };
}

export function getFixedPoint(e: { clientX: number; clientY: number }) {
  const z = getCssZoomFactor();
  return { x: e.clientX / z, y: e.clientY / z };
}

export interface ApplyUiScaleOptions {
  /** Smoothly interpolate zoom (default: true). Pass false on startup/hydration. */
  animate?: boolean;
  /** Shorter glide while actively dragging the zoom slider. */
  tight?: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function getTitlebarEl(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  if (!cachedTitlebar || !cachedTitlebar.isConnected) {
    cachedTitlebar = document.querySelector<HTMLElement>(".rift-titlebar");
  }
  return cachedTitlebar;
}

function getTitlebarOffsetEls(): HTMLCollectionOf<Element> | null {
  if (typeof document === "undefined") return null;
  if (!cachedTitlebarOffsetEls) {
    cachedTitlebarOffsetEls = document.getElementsByClassName("rift-titlebar-offset");
  }
  return cachedTitlebarOffsetEls;
}

function setZoomingFlag(active: boolean): void {
  if (typeof document === "undefined") return;
  if (active) {
    document.documentElement.dataset.zooming = "true";
  } else {
    delete document.documentElement.dataset.zooming;
  }
}

function notifyZoomFrame(scale: number): void {
  if (frameListeners.size === 0) return;
  for (const listener of frameListeners) {
    try {
      listener(scale);
    } catch {
      // ignore subscriber errors
    }
  }
}

function notifyZoomSettled(scale: number): void {
  for (const listener of settledListeners) {
    try {
      listener(scale);
    } catch {
      // ignore subscriber errors
    }
  }
}

function syncPreviewCssVars(visualScale: number, ratio: number): void {
  const scaleStr = visualScale.toFixed(4);
  const ratioStr = ratio.toFixed(5);
  const titlebar = getTitlebarEl();
  if (titlebar) {
    titlebar.style.setProperty("--app-zoom", scaleStr);
    titlebar.style.setProperty("--app-preview-ratio", ratioStr);
  }
  const offsetEls = getTitlebarOffsetEls();
  if (offsetEls && offsetEls.length > 0) {
    for (let i = 0; i < offsetEls.length; i++) {
      const el = offsetEls[i] as HTMLElement;
      el.style.setProperty("--app-zoom", scaleStr);
      el.style.setProperty("--app-preview-ratio", ratioStr);
    }
  }
}

function clearPreviewCssVars(): void {
  const titlebar = getTitlebarEl();
  if (titlebar) {
    titlebar.style.removeProperty("--app-zoom");
    titlebar.style.removeProperty("--app-preview-ratio");
  }
  const offsetEls = getTitlebarOffsetEls();
  if (offsetEls && offsetEls.length > 0) {
    for (let i = 0; i < offsetEls.length; i++) {
      const el = offsetEls[i] as HTMLElement;
      el.style.removeProperty("--app-zoom");
      el.style.removeProperty("--app-preview-ratio");
    }
  }
}

function clearWarmReleaseTimer(): void {
  if (warmReleaseTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(warmReleaseTimer);
    warmReleaseTimer = null;
  }
}

function promoteBodyLayerForZoom(forceTranslate: boolean): void {
  if (typeof document === "undefined" || !document.body) return;
  clearWarmReleaseTimer();
  const bodyStyle = document.body.style;
  bodyStyle.willChange = "transform";
  if (forceTranslate && Math.abs(previewRatio - 1) < 0.0001 && !bodyStyle.transform) {
    bodyStyle.transformOrigin = "0 0";
    bodyStyle.transform = "translate3d(0, 0, 0)";
  }
}

function scheduleWarmLayerRelease(): void {
  clearWarmReleaseTimer();
  if (warmHintActive || isZoomTransitionActive()) return;
  if (typeof window === "undefined") {
    releaseWarmBodyLayer();
    return;
  }
  warmReleaseTimer = window.setTimeout(() => {
    warmReleaseTimer = null;
    if (!warmHintActive && !isZoomTransitionActive()) {
      releaseWarmBodyLayer();
    }
  }, WARM_LAYER_IDLE_MS);
}

function releaseWarmBodyLayer(): void {
  isBodyLayerWarm = false;
  if (typeof document === "undefined" || !document.body) return;
  if (Math.abs(previewRatio - 1) < 0.0001) {
    document.body.style.willChange = "";
    if (document.body.style.transform === "translate3d(0, 0, 0)") {
      document.body.style.transform = "";
      document.body.style.transformOrigin = "";
    }
  }
}

function applyPreviewTransform(visualScale: number): void {
  if (typeof document === "undefined" || !document.body) return;
  const ratio = visualScale / nativeZoom;
  previewRatio = ratio;
  isBodyLayerWarm = true;
  clearWarmReleaseTimer();

  const bodyStyle = document.body.style;
  if (Math.abs(ratio - 1) < 0.0001) {
    clearBodyTransformOnly(true);
  } else {
    const ratioStr = ratio.toFixed(5);
    bodyStyle.transformOrigin = "0 0";
    bodyStyle.willChange = "transform";
    bodyStyle.width = `calc(100% / ${ratioStr})`;
    bodyStyle.height = `calc(100% / ${ratioStr})`;
    bodyStyle.transform = `scale3d(${ratioStr}, ${ratioStr}, 1)`;
  }

  // Scope --app-zoom and --app-preview-ratio updates to the titlebar (and any
  // currently open fixed modal/lightbox) so macOS traffic light clearance and
  // fixed overlays stay pixel-locked without triggering a full :root cascade.
  syncPreviewCssVars(visualScale, ratio);
  notifyZoomFrame(visualScale);
}

function clearBodyTransformOnly(keepWarm = false): void {
  previewRatio = 1;
  if (typeof document === "undefined" || !document.body) return;
  const bodyStyle = document.body.style;
  bodyStyle.transform = "";
  bodyStyle.transformOrigin = "";
  bodyStyle.width = "";
  bodyStyle.height = "";
  if (!keepWarm) {
    bodyStyle.willChange = "";
    isBodyLayerWarm = false;
  }
}

function finishPreviewAtNative(scale: number): void {
  clearBodyTransformOnly(true);
  clearPreviewCssVars();
  syncCssZoomVar(scale);
  setZoomingFlag(false);
  notifyZoomFrame(scale);
  notifyZoomSettled(scale);
  scheduleWarmLayerRelease();
}

function stopZoomAnimation(): void {
  if (zoomRaf !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(zoomRaf);
    zoomRaf = null;
  }
}

function clearCommitTimer(): void {
  if (commitTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(commitTimer);
    commitTimer = null;
  }
}

function isAnimationIdle(): boolean {
  return zoomRaf === null && !isDragActive;
}

function commitNativeZoom(scale: number): void {
  clearCommitTimer();
  const normalized = clampUiScale(scale);

  if (Math.abs(normalized - nativeZoom) < ZOOM_EPSILON && hasAppliedInitialZoom) {
    if (isAnimationIdle()) {
      renderedZoom = nativeZoom;
      finishPreviewAtNative(nativeZoom);
    }
    return;
  }

  if (!isTauriWebview()) {
    hasAppliedInitialZoom = true;
    nativeZoom = normalized;
    if (typeof document !== "undefined") {
      document.documentElement.style.zoom =
        normalized === 1 ? "" : String(normalized);
    }
    if (isAnimationIdle() && Math.abs(targetZoom - normalized) < ZOOM_EPSILON) {
      renderedZoom = normalized;
      finishPreviewAtNative(normalized);
    } else {
      applyPreviewTransform(renderedZoom);
    }
    return;
  }

  // If a previous native setZoom handoff is still waiting for its pre-paint
  // resize event, let it land and re-base seamlessly, then commit the latest target.
  if (pendingCommit !== null) {
    return;
  }

  const fromZoom = nativeZoom;
  const prevWidth = typeof window !== "undefined" ? window.innerWidth : 0;
  const prevHeight = typeof window !== "undefined" ? window.innerHeight : 0;
  const expectedWidth =
    prevWidth > 0 ? Math.round((prevWidth * fromZoom) / normalized) : 0;
  const expectedHeight =
    prevHeight > 0 ? Math.round((prevHeight * fromZoom) / normalized) : 0;
  const expectsResize =
    prevWidth > 0 &&
    (Math.abs(expectedWidth - prevWidth) >= 2 ||
      Math.abs(expectedHeight - prevHeight) >= 2);

  let finalized = false;
  let fallbackTimer: number | null = null;

  const cleanup = () => {
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", onCommitResize);
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    }
  };

  const finalize = (applied: boolean) => {
    if (finalized) return;
    finalized = true;
    cleanup();
    if (pendingCommit?.cancel === cancel) {
      pendingCommit = null;
    }

    hasAppliedInitialZoom = true;
    if (applied) {
      nativeZoom = normalized;
      if (typeof document !== "undefined" && document.documentElement.style.zoom) {
        document.documentElement.style.zoom = "";
      }
    }

    if (isAnimationIdle() && Math.abs(targetZoom - nativeZoom) < ZOOM_EPSILON) {
      renderedZoom = nativeZoom;
      finishPreviewAtNative(nativeZoom);
    } else {
      // A newer zoom target started while setZoom was in flight — re-base the
      // preview transform synchronously in the pre-paint resize callback so the
      // visual scale remains 100% continuous with zero flicker.
      applyPreviewTransform(renderedZoom);
      if (isAnimationIdle() && Math.abs(targetZoom - nativeZoom) >= ZOOM_EPSILON) {
        scheduleNativeCommit(0);
      }
    }
  };

  const cancel = () => {
    if (finalized) return;
    finalized = true;
    cleanup();
    if (pendingCommit?.cancel === cancel) {
      pendingCommit = null;
    }
  };

  const onCommitResize = () => {
    if (typeof window === "undefined") {
      finalize(true);
      return;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (
      Math.abs(w - expectedWidth) <= 6 ||
      Math.abs(h - expectedHeight) <= 6 ||
      w !== prevWidth ||
      h !== prevHeight
    ) {
      finalize(true);
    }
  };

  pendingCommit = { target: normalized, cancel };

  if (expectsResize && typeof window !== "undefined") {
    window.addEventListener("resize", onCommitResize);
  }

  getCurrentWebview()
    .setZoom(normalized)
    .then(() => {
      if (finalized) return;
      if (!expectsResize || typeof window === "undefined") {
        finalize(true);
        return;
      }
      // Safety net in case WKWebView/WebView2 coalesces the viewport size and
      // doesn't emit a resize event.
      fallbackTimer = window.setTimeout(() => {
        fallbackTimer = null;
        finalize(true);
      }, COMMIT_FALLBACK_MS);
    })
    .catch(() => {
      if (finalized) return;
      if (typeof document !== "undefined") {
        document.documentElement.style.zoom =
          normalized === 1 ? "" : String(normalized);
      }
      finalize(true);
    });
}

function scheduleNativeCommit(delayMs: number): void {
  clearCommitTimer();
  if (isDragActive || zoomRaf !== null) return;
  if (delayMs <= 0 || typeof window === "undefined") {
    commitNativeZoom(targetZoom);
    return;
  }
  commitTimer = window.setTimeout(() => {
    commitTimer = null;
    if (!isDragActive && zoomRaf === null) {
      commitNativeZoom(targetZoom);
    }
  }, delayMs);
}

function stepZoomAnimation(ts: number): void {
  // On a cold start (first zoom before document.body is promoted to a GPU layer),
  // spend one frame letting WebKit allocate/upload the CALayer before advancing
  // the animation clock so the promotion cost never eats the tween duration.
  if (animWarmupFrames > 0) {
    animWarmupFrames -= 1;
    isBodyLayerWarm = true;
    zoomRaf = window.requestAnimationFrame(stepZoomAnimation);
    return;
  }

  if (lastFrameTs === 0) {
    lastFrameTs = ts;
    animElapsedMs = Math.min(animElapsedMs + 8, animDurationMs);
  } else {
    const dt = Math.min(MAX_ANIM_DT_MS, Math.max(0, ts - lastFrameTs));
    lastFrameTs = ts;
    animElapsedMs += dt;
  }

  const progress = Math.min(1, animElapsedMs / animDurationMs);

  if (progress >= 1) {
    renderedZoom = targetZoom;
    stopZoomAnimation();
    applyPreviewTransform(renderedZoom);
    if (!isDragActive) {
      scheduleNativeCommit(
        Math.abs(targetZoom - nativeZoom) < ZOOM_EPSILON ? 0 : COMMIT_COALESCE_MS
      );
    }
    return;
  }

  if (progress > 0) {
    renderedZoom = startZoom + (targetZoom - startZoom) * easeOutCubic(progress);
    applyPreviewTransform(renderedZoom);
  }

  zoomRaf = window.requestAnimationFrame(stepZoomAnimation);
}

export function getRenderedUiScale(): number {
  return renderedZoom;
}

export function getNativeWebviewZoom(): number {
  return nativeZoom;
}

export function isZoomTransitionActive(): boolean {
  return (
    zoomRaf !== null ||
    isDragActive ||
    commitTimer !== null ||
    pendingCommit !== null ||
    Math.abs(previewRatio - 1) >= 0.0001
  );
}

export function subscribeZoomSettled(
  listener: (scale: number) => void
): () => void {
  settledListeners.add(listener);
  return () => {
    settledListeners.delete(listener);
  };
}

/**
 * Subscribe to per-frame visual scale updates during an active zoom preview
 * (and once on settle). Used by portaled/anchored overlays (`FixedMenu`,
 * `AccountSwitcher`) so they remain locked to their anchors without jumping.
 */
export function subscribeZoomFrame(
  listener: (visualScale: number) => void
): () => void {
  frameListeners.add(listener);
  return () => {
    frameListeners.delete(listener);
  };
}

/**
 * Pre-warm the GPU compositing layer on `document.body` while the zoom HUD is
 * visible/hovered, and release `will-change` once idle so rest overhead is zero.
 */
export function setUiScaleWarmHint(active: boolean): void {
  warmHintActive = active;
  if (active) {
    promoteBodyLayerForZoom(false);
    isBodyLayerWarm = true;
  } else {
    scheduleWarmLayerRelease();
  }
}

/**
 * Pause native webview zoom commits while the user actively drags the titlebar
 * scale slider; once released, commit the final native zoom cleanly.
 */
export function setUiScaleDragActive(active: boolean): void {
  if (isDragActive === active) return;
  isDragActive = active;
  if (active) {
    clearCommitTimer();
    setZoomingFlag(true);
  } else if (zoomRaf === null) {
    scheduleNativeCommit(0);
  }
}

/**
 * Smooth GPU-composited counter-sized zoom tween with atomic single-shot native
 * webview zoom commit on settle (zero per-frame IPC / glyph re-rasterization).
 */
export async function applyUiScaleToRuntime(
  scale: number,
  options?: ApplyUiScaleOptions
): Promise<void> {
  const normalized = clampUiScale(scale);
  const shouldAnimate =
    (options?.animate ?? true) &&
    !prefersReducedMotion() &&
    typeof window !== "undefined" &&
    typeof window.requestAnimationFrame === "function";

  const delta = Math.abs(normalized - renderedZoom);
  if (!shouldAnimate) {
    stopZoomAnimation();
    clearCommitTimer();
    if (pendingCommit !== null) {
      pendingCommit.cancel();
    }
    renderedZoom = normalized;
    startZoom = normalized;
    targetZoom = normalized;
    if (isDragActive) {
      applyPreviewTransform(normalized);
      return;
    }
    if (
      hasAppliedInitialZoom &&
      Math.abs(normalized - nativeZoom) < ZOOM_EPSILON
    ) {
      finishPreviewAtNative(nativeZoom);
      return;
    }
    // Direct immediate commit (startup, hydration, or reduced-motion).
    clearBodyTransformOnly();
    clearPreviewCssVars();
    syncCssZoomVar(normalized);
    setZoomingFlag(false);
    nativeZoom = normalized;
    hasAppliedInitialZoom = true;
    if (isTauriWebview()) {
      if (typeof document !== "undefined" && document.documentElement.style.zoom) {
        document.documentElement.style.zoom = "";
      }
      try {
        await getCurrentWebview().setZoom(normalized);
      } catch {
        if (typeof document !== "undefined") {
          document.documentElement.style.zoom =
            normalized === 1 ? "" : String(normalized);
        }
      }
    } else if (typeof document !== "undefined") {
      document.documentElement.style.zoom =
        normalized === 1 ? "" : String(normalized);
    }
    notifyZoomSettled(normalized);
    return;
  }

  if (delta < ZOOM_EPSILON) {
    stopZoomAnimation();
    renderedZoom = normalized;
    startZoom = normalized;
    targetZoom = normalized;
    if (!isDragActive) {
      if (Math.abs(normalized - nativeZoom) >= ZOOM_EPSILON) {
        scheduleNativeCommit(COMMIT_COALESCE_MS);
      } else if (pendingCommit === null) {
        clearCommitTimer();
        finishPreviewAtNative(nativeZoom);
      }
    }
    return;
  }

  clearCommitTimer();
  setZoomingFlag(true);
  const wasWarm = isBodyLayerWarm;
  promoteBodyLayerForZoom(!wasWarm);
  startZoom = renderedZoom;
  targetZoom = normalized;
  animElapsedMs = 0;
  lastFrameTs = 0;
  animWarmupFrames = wasWarm ? 0 : 1;
  animDurationMs = options?.tight
    ? 115
    : Math.min(230, Math.max(185, Math.round(delta * 900)));

  if (zoomRaf === null) {
    zoomRaf = window.requestAnimationFrame(stepZoomAnimation);
  }
}
