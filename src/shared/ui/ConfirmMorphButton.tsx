import { useEffect, useRef, useState } from "react";
import { Check } from "@/shared/ui/icons";

interface ConfirmMorphIconButtonProps {
  onConfirm: () => void;
  title: string;
  confirmTitle: string;
  icon: React.ReactNode;
  className?: string;
  confirmClassName?: string;
  sizeClass?: string;
  timeoutMs?: number;
  disabled?: boolean;
}

/**
 * Compact delete/destructive icon button that morphs in place into a red
 * confirm check state on first click (no layout shift, no dual-button spawn).
 */
export function ConfirmMorphIconButton({
  onConfirm,
  title,
  confirmTitle,
  icon,
  className = "text-(color:--text-muted)/75 hover:text-tone-danger hover:bg-tone-danger-icon/12",
  confirmClassName = "bg-tone-danger-icon/20 border border-tone-danger-icon/45 text-tone-danger-strong hover:bg-tone-danger-icon/30 scale-[1.04]",
  sizeClass = "w-7 h-7 rounded-lg",
  timeoutMs = 2800,
  disabled = false,
}: ConfirmMorphIconButtonProps) {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef<number | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!armed) return;
    timerRef.current = window.setTimeout(() => setArmed(false), timeoutMs);
    const onOutside = (e: PointerEvent) => {
      if (!btnRef.current?.contains(e.target as Node)) {
        setArmed(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setArmed(false);
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [armed, timeoutMs]);

  return (
    <button
      ref={btnRef}
      type="button"
      disabled={disabled}
      data-armed={armed ? "true" : undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (!armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        onConfirm();
      }}
      title={armed ? confirmTitle : title}
      aria-label={armed ? confirmTitle : title}
      className={`${sizeClass} flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0 disabled:opacity-40 ${
        armed ? confirmClassName : className
      }`}
    >
      {armed ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : icon}
    </button>
  );
}

interface ConfirmMorphButtonProps {
  onConfirm: () => void;
  label: string;
  confirmLabel: string;
  icon?: React.ReactNode;
  className?: string;
  confirmClassName?: string;
  timeoutMs?: number;
  disabled?: boolean;
  title?: string;
  confirmTitle?: string;
}

/**
 * Pill/text destructive button that morphs in place into a red confirm state
 * with a check icon on first click (no cancel/delete dual-button spawn).
 */
export function ConfirmMorphButton({
  onConfirm,
  label,
  confirmLabel,
  icon,
  className = "h-7 px-2.5 rounded-lg bg-tone-danger-icon/14 hover:bg-tone-danger-icon/22 text-[11.5px] font-medium text-tone-danger",
  confirmClassName = "h-7 px-2.5 rounded-lg bg-tone-danger-icon/24 border border-tone-danger-icon/50 text-[11.5px] font-medium text-tone-danger-strong hover:bg-tone-danger-icon/32",
  timeoutMs = 3000,
  disabled = false,
  title,
  confirmTitle,
}: ConfirmMorphButtonProps) {
  const [armed, setArmed] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), timeoutMs);
    const onOutside = (e: PointerEvent) => {
      if (!btnRef.current?.contains(e.target as Node)) {
        setArmed(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setArmed(false);
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [armed, timeoutMs]);

  return (
    <button
      ref={btnRef}
      type="button"
      disabled={disabled}
      data-armed={armed ? "true" : undefined}
      title={armed ? (confirmTitle ?? confirmLabel) : (title ?? label)}
      onClick={(e) => {
        e.stopPropagation();
        if (!armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        onConfirm();
      }}
      className={`inline-flex items-center justify-center gap-1 transition-all duration-150 cursor-pointer shrink-0 disabled:opacity-45 ${
        armed ? confirmClassName : className
      }`}
    >
      {armed ? <Check className="w-3 h-3 stroke-[2.5] shrink-0" /> : icon}
      <span className="truncate">{armed ? confirmLabel : label}</span>
    </button>
  );
}

interface ConfirmMorphMenuItemProps {
  onConfirm: () => void;
  role?: "menuitem";
  label: string;
  confirmLabel: string;
  icon: React.ReactNode;
  className: string;
  disabled?: boolean;
  timeoutMs?: number;
}

/**
 * Destructive menu item that morphs in place into a confirmation row on first click.
 */
export function ConfirmMorphMenuItem({
  onConfirm,
  role,
  label,
  confirmLabel,
  icon,
  className,
  disabled = false,
  timeoutMs = 3000,
}: ConfirmMorphMenuItemProps) {
  const [armed, setArmed] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), timeoutMs);
    const onOutside = (e: PointerEvent) => {
      if (!btnRef.current?.contains(e.target as Node)) {
        setArmed(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setArmed(false);
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [armed, timeoutMs]);

  return (
    <button
      ref={btnRef}
      role={role}
      type="button"
      disabled={disabled}
      data-armed={armed ? "true" : undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (!armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        onConfirm();
      }}
      className={`${className} transition-colors duration-150 ${
        armed ? "!bg-red-500/20 !text-tone-danger-strong font-medium" : ""
      }`}
    >
      {armed ? <Check className="w-3.5 h-3.5 shrink-0" /> : icon}
      <span className={role ? undefined : "truncate"}>{armed ? confirmLabel : label}</span>
    </button>
  );
}
