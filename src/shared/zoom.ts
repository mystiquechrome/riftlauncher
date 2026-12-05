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

/**
 * Active CSS `zoom` multiplier applied to `<html>` (returns 1 when native Tauri
 * webview zoom is active or scale is 100%). Used to convert viewport-space
 * coordinates (`getBoundingClientRect`, `clientX/Y`, `window.innerWidth/Height`)
 * into the unzoomed CSS space used by `position: fixed` portals on `document.body`.
 */
export function getCssZoomFactor(): number {
  if (typeof document === "undefined") return 1;
  const raw = Number.parseFloat(document.documentElement.style.zoom || "");
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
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

export function getFixedMenuCoords(
  e: { clientX: number; clientY: number },
  menuWidth: number,
  menuHeight: number,
  margin = 10
): { x: number; y: number } {
  const z = getCssZoomFactor();
  const vpW = window.innerWidth / z;
  const vpH = window.innerHeight / z;
  return {
    x: Math.max(margin, Math.min(e.clientX / z, vpW - menuWidth - margin)),
    y: Math.max(margin, Math.min(e.clientY / z, vpH - menuHeight - margin)),
  };
}

export async function applyUiScaleToRuntime(scale: number): Promise<void> {
  const normalized = clampUiScale(scale);
  syncCssZoomVar(normalized);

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
}
