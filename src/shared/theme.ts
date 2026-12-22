import type { AppTheme, ResolvedTheme } from "@/shared/types";

export const DEFAULT_THEME: AppTheme = "dark";
export const THEME_STORAGE_KEY = "rift_theme";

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
