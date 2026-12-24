import type { AppTheme, ResolvedTheme } from "@/shared/types";

export const DEFAULT_THEME: AppTheme = "dark";
export const THEME_STORAGE_KEY = "rift_theme";
export const DEFAULT_WINDOW_TRANSPARENCY = true;
export const WINDOW_TRANSPARENCY_STORAGE_KEY = "rift_window_transparency";

export function normalizeAppTheme(raw: unknown): AppTheme | null {
  if (raw === "dark" || raw === "light" || raw === "system") {
    return raw;
  }
  return null;
}

export function readInitialTheme(): AppTheme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return normalizeAppTheme(saved) ?? DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function writeStoredTheme(theme: AppTheme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "dark";
  }
  return window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

export function resolveTheme(theme: AppTheme): ResolvedTheme {
  return theme === "system" ? getSystemTheme() : theme;
}

export function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.classList.toggle("light", resolved === "light");
  root.classList.toggle("dark", resolved === "dark");
}

export function readInitialWindowTransparency(): boolean {
  try {
    const saved = window.localStorage.getItem(WINDOW_TRANSPARENCY_STORAGE_KEY);
    if (saved === "false") return false;
    if (saved === "true") return true;
    return DEFAULT_WINDOW_TRANSPARENCY;
  } catch {
    return DEFAULT_WINDOW_TRANSPARENCY;
  }
}

export function writeStoredWindowTransparency(enabled: boolean): void {
  try {
    window.localStorage.setItem(
      WINDOW_TRANSPARENCY_STORAGE_KEY,
      enabled ? "true" : "false"
    );
  } catch {
    // ignore storage errors
  }
}

function resolveVibrancyMode(os?: string): "native" | "translucent" {
  if (os === "macos" || os === "windows") return "native";
  if (os === "linux") return "translucent";
  if (typeof navigator !== "undefined") {
    const ua = navigator.platform || navigator.userAgent || "";
    if (/Mac|Win/i.test(ua)) return "native";
  }
  return "translucent";
}

export function applyWindowTransparencyToDocument(
  enabled: boolean,
  os?: string
): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const root = document.documentElement;
  const inTauri = "__TAURI_INTERNALS__" in window;
  if (inTauri && enabled) {
    root.dataset.vibrancy = "true";
    root.dataset.vibrancyMode = resolveVibrancyMode(os);
  } else {
    delete root.dataset.vibrancy;
    delete root.dataset.vibrancyMode;
  }
}

export function subscribeSystemTheme(
  onChange: (resolved: ResolvedTheme) => void
): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  const listener = () => onChange(mq.matches ? "light" : "dark");
  mq.addEventListener("change", listener);
  return () => mq.removeEventListener("change", listener);
}
