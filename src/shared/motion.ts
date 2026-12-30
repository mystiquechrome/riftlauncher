/** Read at the point of interaction so changes to the OS setting take effect immediately. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "instant" : "smooth";
}

// Allow the 135ms closing transition to finish before unmounting a dialog.
export const DIALOG_EXIT_MS = 150;
