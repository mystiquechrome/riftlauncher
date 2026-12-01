import { useEffect, useRef, type RefObject } from "react";

interface UseConfirmShortcutsOptions {
  /** Whether the confirmation UI is currently visible and active. */
  active: boolean;
  /** Called when the user confirms with Enter. */
  onConfirm: () => void;
  /** Called when the user cancels with Escape. */
  onCancel?: () => void;
  /**
   * True for blocking modal overlays (Enter works regardless of background focus);
   * false for inline confirmations (ignored while typing or when a modal/menu is open).
   */
  isModal?: boolean;
  /** Cancel button ref so pressing Enter while focused on Cancel activates Cancel instead. */
  cancelRef?: RefObject<HTMLElement | null>;
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    el.isContentEditable
  );
}

/**
 * Binds Enter (confirm) and Escape (cancel) keyboard shortcuts while a
 * confirmation prompt is active.
 */
export function useConfirmShortcuts({
  active,
  onConfirm,
  onCancel,
  isModal = false,
  cancelRef,
}: UseConfirmShortcutsOptions) {
  const onConfirmRef = useRef(onConfirm);
  const onCancelRef = useRef(onCancel);
  onConfirmRef.current = onConfirm;
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!active) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) {
        return;
      }

      if (
        !isModal &&
        document.querySelector('[aria-modal="true"], [role="menu"]')
      ) {
        return;
      }

      if (e.key === "Escape") {
        if (!onCancelRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        onCancelRef.current();
        return;
      }

      if (e.key === "Enter" && !e.repeat) {
        const cancelEl = cancelRef?.current;
        if (
          cancelEl &&
          (e.target === cancelEl || document.activeElement === cancelEl)
        ) {
          return;
        }

        if (
          !isModal &&
          (isEditableElement(e.target) ||
            isEditableElement(document.activeElement))
        ) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();
        onConfirmRef.current();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [active, isModal, cancelRef]);
}
