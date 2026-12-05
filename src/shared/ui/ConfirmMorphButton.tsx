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
  className = "text-white/35 hover:text-red-300 hover:bg-red-500/12",
  confirmClassName = "bg-red-500/22 border border-red-400/45 text-red-200 hover:bg-red-500/32 scale-[1.04]",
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
      if (e.key === "Escape") setArmed(false);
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

interface ConfirmMorphMenuItemProps {
  onConfirm: () => void;
  label: string;
  confirmLabel: string;
  icon: React.ReactNode;
  className: string;
  disabled?: boolean;
}

/**
 * Destructive menu item that morphs in place into a confirmation row on first click.
 */
export function ConfirmMorphMenuItem({
  onConfirm,
  label,
  confirmLabel,
  icon,
  className,
  disabled = false,
}: ConfirmMorphMenuItemProps) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 3000);
    return () => window.clearTimeout(t);
  }, [armed]);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (!armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        onConfirm();
      }}
      className={`${className} transition-colors duration-150 ${
        armed ? "!bg-red-500/22 !text-red-200 font-medium" : ""
      }`}
    >
      {armed ? <Check className="w-3.5 h-3.5 shrink-0" /> : icon}
      <span className="truncate">{armed ? confirmLabel : label}</span>
    </button>
  );
}
