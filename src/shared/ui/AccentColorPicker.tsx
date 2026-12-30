import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useT } from "@/app/store";
import { Check, Copy, Pipette } from "@/shared/ui/icons";
import { normalizeHexColor } from "@/shared/color";
import { getFixedAnchorRect, getFixedViewportSize } from "@/shared/zoom";

export const RGB_ACCENTS = ["#f2a7b8", "#9ee3be", "#9dc7f7"] as const;

export const CUSTOM_SWATCHES = [
  "#f2a7b8",
  "#f3c699",
  "#cfe391",
  "#9ee3be",
  "#9dc7f7",
  "#a8b3ff",
  "#c7aef6",
] as const;

/**
 * Perceptually softened Hue track mapped 1:1 to exact sRGB HSV hue angles (0–360°).
 * Avoids glaring neon yellow/green/cyan bands while preserving exact hue alignment with the SV field.
 */
const STUDIO_HUE_GRADIENT =
  "linear-gradient(to right, #ec6959 0%, #ed8842 8.333%, #cfd037 16.667%, #8ad463 25%, #75d36e 33.333%, #5bd882 41.667%, #3ed7d7 50%, #4b96f9 58.333%, #4c7ae1 66.667%, #9172e3 75%, #d879d5 83.333%, #ea6891 91.667%, #ec6959 100%)";

/** Neutral hairline overlay painted ABOVE fills so vibrant colors never bleed through translucent borders. */
const HAIRLINE_OVERLAY =
  "pointer-events-none absolute inset-0 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09)] light:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.09)]";

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function hexToHsv(hex: string): Hsv {
  const norm = normalizeHexColor(hex) ?? RGB_ACCENTS[1];
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h, s, v };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 100) / 100;
  const vv = clamp(v, 0, 100) / 100;

  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;

  let r = 0;
  let g = 0;
  let b = 0;

  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperInstance {
  open: () => Promise<EyeDropperResult>;
}

function getEyeDropperCtor(): (new () => EyeDropperInstance) | null {
  if (typeof window === "undefined") return null;
  const ctor = (window as unknown as { EyeDropper?: new () => EyeDropperInstance }).EyeDropper;
  return typeof ctor === "function" ? ctor : null;
}

export interface StudioColorPickerPanelProps {
  value: string;
  onChange: (hex: string) => void;
  /** Optional fallback color when `value` is a semantic token (e.g. "ink" or "accent"). */
  fallbackHex?: string;
  /** Optional CSS background for the live swatch preview (e.g. CSS variable for semantic tokens). */
  previewBackground?: string;
  /** When true, the HEX input displays empty with `hexPlaceholder` until user edits a hex value. */
  isSemanticValue?: boolean;
  hexPlaceholder?: string;
  swatches?: readonly string[];
  fieldHeightClass?: string;
  betweenSwatchesAndHex?: ReactNode;
  onEnter?: () => void;
  /** Keep pointer events inside the picker so parent radial/drag surfaces don't steal gestures. */
  stopPointerPropagation?: boolean;
}

export function StudioColorPickerPanel({
  value,
  onChange,
  fallbackHex = RGB_ACCENTS[1],
  previewBackground,
  isSemanticValue = false,
  hexPlaceholder,
  swatches = CUSTOM_SWATCHES,
  fieldHeightClass = "h-[132px]",
  betweenSwatchesAndHex,
  onEnter,
  stopPointerPropagation = false,
}: StudioColorPickerPanelProps) {
  const { t } = useT();
  const initialHex = normalizeHexColor(value) ?? fallbackHex;
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(initialHex));
  const [hexInput, setHexInput] = useState(initialHex.toLowerCase());
  const [dragging, setDragging] = useState<"sv" | "hue" | null>(null);
  const [copied, setCopied] = useState(false);

  const svAreaRef = useRef<HTMLDivElement>(null);
  const hueBarRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  const hasEyeDropper = getEyeDropperCtor() !== null;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const normalized = normalizeHexColor(value);
    if (!normalized) return;
    setHexInput(normalized);
    setHsv((prev) =>
      hsvToHex(prev).toLowerCase() === normalized ? prev : hexToHsv(normalized)
    );
  }, [value]);

  const commitHsv = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setHexInput(hex);
    onChange(hex);
  };

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svAreaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    const v = clamp((1 - (clientY - rect.top) / rect.height) * 100, 0, 100);
    commitHsv({ ...hsv, s, v });
  };

  const updateHueFromPointer = (clientX: number) => {
    const el = hueBarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const h = clamp(((clientX - rect.left) / rect.width) * 360, 0, 360);
    commitHsv({ ...hsv, h });
  };

  const handleSvKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      commitHsv({ ...hsv, s: clamp(hsv.s - step, 0, 100) });
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      commitHsv({ ...hsv, s: clamp(hsv.s + step, 0, 100) });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      commitHsv({ ...hsv, v: clamp(hsv.v + step, 0, 100) });
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      commitHsv({ ...hsv, v: clamp(hsv.v - step, 0, 100) });
    }
  };

  const handleHueKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 12 : 2;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      commitHsv({ ...hsv, h: (hsv.h - step + 360) % 360 });
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      commitHsv({ ...hsv, h: (hsv.h + step) % 360 });
    }
  };

  const handleHexChange = (raw: string) => {
    setHexInput(raw);
    const cleaned = raw.trim().replace(/^#/, "");
    if (cleaned.length !== 6) return;
    const parsed = normalizeHexColor(raw);
    if (parsed) {
      setHsv(hexToHsv(parsed));
      onChange(parsed);
    }
  };

  const commitHexInput = () => {
    const parsed = normalizeHexColor(hexInput);
    if (parsed) {
      setHexInput(parsed);
      setHsv(hexToHsv(parsed));
      if (parsed !== value) onChange(parsed);
    } else if (!isSemanticValue) {
      setHexInput(initialHex);
    }
  };

  const handleCopyHex = async () => {
    const textToCopy = isSemanticValue ? initialHex : normalizeHexColor(value) ?? hexInput;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1200);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handleEyeDropper = async () => {
    const EyeDropperCtor = getEyeDropperCtor();
    if (!EyeDropperCtor) return;
    try {
      const result = await new EyeDropperCtor().open();
      const parsed = normalizeHexColor(result.sRGBHex);
      if (parsed) {
        setHsv(hexToHsv(parsed));
        setHexInput(parsed);
        onChange(parsed);
      }
    } catch {
      // User cancelled eyedropper with Escape.
    }
  };

  const hueColor = hsvToHex({ h: hsv.h, s: 100, v: 100 });
  const activeHex = hsvToHex(hsv);
  const swatchPreview = previewBackground ?? (isSemanticValue ? activeHex : value);

  return (
    <div className="space-y-2.5">
      {/* 2D Saturation / Value matte field (zero border bleed — hairline sits above gradients) */}
      <div
        ref={svAreaRef}
        role="application"
        tabIndex={0}
        aria-label="saturation and brightness"
        onKeyDown={handleSvKeyDown}
        onPointerDown={(e) => {
          if (stopPointerPropagation) e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging("sv");
          updateSvFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (
            (e.buttons & 1) === 1 ||
            e.currentTarget.hasPointerCapture(e.pointerId)
          ) {
            updateSvFromPointer(e.clientX, e.clientY);
          }
        }}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
        className={`relative ${fieldHeightClass} w-full rounded-[10px] overflow-hidden cursor-crosshair select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/30`}
      >
        {/* Base hue layer clipped inside rounded box so it never leaks onto an outer border */}
        <div
          className="absolute inset-0"
          style={{ backgroundColor: hueColor }}
        />
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to right, #ffffff, transparent)" }}
        />
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to top, #000000, transparent)" }}
        />
        {/* Crisp neutral inner hairline painted ON TOP of all gradients */}
        <div className={`${HAIRLINE_OVERLAY} rounded-[10px]`} />

        {/* Tactile studio thumb */}
        <div
          className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 size-[15px] rounded-full border-[2.5px] border-white shadow-[0_1px_5px_rgba(0,0,0,0.34),0_0_0_0.5px_rgba(0,0,0,0.14)] transition-transform duration-100 ease-out ${
            dragging === "sv" ? "scale-[1.22]" : "scale-100"
          }`}
          style={{
            left: `${hsv.s}%`,
            top: `${100 - hsv.v}%`,
            backgroundColor: activeHex,
          }}
        />
      </div>

      {/* Perceptually softened studio Hue slider */}
      <div
        ref={hueBarRef}
        role="slider"
        tabIndex={0}
        aria-label="hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        onKeyDown={handleHueKeyDown}
        onPointerDown={(e) => {
          if (stopPointerPropagation) e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging("hue");
          updateHueFromPointer(e.clientX);
        }}
        onPointerMove={(e) => {
          if (
            (e.buttons & 1) === 1 ||
            e.currentTarget.hasPointerCapture(e.pointerId)
          ) {
            updateHueFromPointer(e.clientX);
          }
        }}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
        className="relative h-3 w-full rounded-full cursor-pointer select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
      >
        <div
          className="absolute inset-0 rounded-full"
          style={{ background: STUDIO_HUE_GRADIENT }}
        />
        <div className={`${HAIRLINE_OVERLAY} rounded-full`} />

        {/* Frosted-white studio thumb */}
        <div
          className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[14px] h-[14px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.28),0_0_0_0.5px_rgba(0,0,0,0.12)] transition-transform duration-100 ease-out ${
            dragging === "hue" ? "scale-[1.18]" : "scale-100"
          }`}
          style={{ left: `${(hsv.h / 360) * 100}%` }}
        />
      </div>

      {/* Curated matte swatches */}
      {swatches.length > 0 && (
        <div className="flex items-center justify-between px-0.5 py-0.5">
          {swatches.map((swatch) => {
            const active = value.toLowerCase() === swatch.toLowerCase();
            return (
              <button
                key={swatch}
                type="button"
                onClick={() => {
                  setHsv(hexToHsv(swatch));
                  setHexInput(swatch);
                  onChange(swatch);
                }}
                aria-label={swatch}
                aria-pressed={active}
                className={`relative size-[17px] rounded-full transition-transform duration-100 cursor-pointer ${
                  active
                    ? "scale-[1.06] ring-[1.5px] ring-ink/75 ring-offset-2 ring-offset-(color:--bg-elevated)"
                    : "hover:scale-[1.14]"
                }`}
                style={{ backgroundColor: swatch }}
              >
                <span className={`${HAIRLINE_OVERLAY} rounded-full`} />
              </button>
            );
          })}
        </div>
      )}

      {betweenSwatchesAndHex}

      {/* Unified matte HEX bar with live preview, copy feedback, and native eyedropper */}
      <div className="flex items-center gap-1.5 h-8 pl-1.5 pr-1 rounded-[9px] bg-ink/[0.045] light:bg-ink/[0.04] ring-1 ring-inset ring-ink/[0.07] light:ring-ink/[0.08] focus-within:ring-ink/[0.22] transition-shadow">
        <div className="relative size-5 rounded-[6px] shrink-0 overflow-hidden">
          <div
            className="absolute inset-0"
            style={{ backgroundColor: swatchPreview }}
          />
          <div className={`${HAIRLINE_OVERLAY} rounded-[6px]`} />
        </div>

        <input
          type="text"
          value={isSemanticValue ? "" : hexInput}
          onChange={(e) => handleHexChange(e.target.value)}
          onBlur={commitHexInput}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (onEnter) onEnter();
              else e.currentTarget.blur();
            }
          }}
          aria-label="HEX"
          maxLength={7}
          spellCheck={false}
          placeholder={hexPlaceholder ?? activeHex}
          className="flex-1 min-w-0 h-full bg-transparent text-[12px] font-mono tracking-[0.01em] text-(color:--text-primary) placeholder:text-(color:--text-muted)/55 focus:outline-none"
        />

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyHex}
            title={copied ? t("colorCopied") : t("colorCopyHex")}
            aria-label={copied ? t("colorCopied") : t("colorCopyHex")}
            className={`size-6 rounded-[6px] flex items-center justify-center transition-colors cursor-pointer ${
              copied
                ? "text-(color:--tone-success) bg-ink/[0.06]"
                : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
            }`}
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>

          {hasEyeDropper && (
            <button
              type="button"
              onClick={handleEyeDropper}
              title={t("colorEyedropper")}
              aria-label={t("colorEyedropper")}
              className="size-6 rounded-[6px] flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07] transition-colors cursor-pointer"
            >
              <Pipette className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface AccentColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  size?: "sm" | "md";
  placement?: "bottom-start" | "bottom-end" | "top-start" | "top-end";
  ringOffsetClass?: string;
  customColorLabel?: string;
  selectColorLabel?: string;
  /** Optional custom trigger renderer (e.g. for a standalone color swatch tile). */
  renderCustomTrigger?: (props: {
    triggerRef: React.RefObject<HTMLButtonElement | null>;
    open: boolean;
    toggle: () => void;
  }) => React.ReactNode;
}

export function AccentColorPicker({
  value,
  onChange,
  size = "sm",
  placement = "bottom-start",
  ringOffsetClass = "ring-offset-(color:--bg-panel)",
  customColorLabel = "custom color",
  selectColorLabel = "select color",
  renderCustomTrigger,
}: AccentColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const isPreset = RGB_ACCENTS.some((c) => c === value.toLowerCase());

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;

    const updatePos = () => {
      const el = triggerRef.current;
      if (!el) return;
      const rect = getFixedAnchorRect(el);
      const vp = getFixedViewportSize();
      const popoverWidth = popoverRef.current?.offsetWidth || 236;
      const popoverHeight = popoverRef.current?.offsetHeight || 250;
      const margin = 10;

      const alignEnd = placement.endsWith("-end");
      let left = alignEnd ? rect.right - popoverWidth : rect.left;
      if (left + popoverWidth > vp.width - margin) {
        left = vp.width - popoverWidth - margin;
      }
      left = Math.max(margin, left);

      const spaceAbove = rect.top - margin;
      const spaceBelow = vp.height - rect.bottom - margin;
      const preferTop = placement.startsWith("top-")
        ? spaceAbove >= popoverHeight + 8 || spaceAbove >= spaceBelow
        : spaceBelow < popoverHeight + 8 && spaceAbove > spaceBelow;
      const top = preferTop
        ? Math.max(margin, rect.top - popoverHeight - 8)
        : Math.min(vp.height - popoverHeight - margin, rect.bottom + 8);

      setPopoverPos({ top, left });
    };

    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  // Exactly 3 RGB presets + 1 square custom color trigger matching the exact diameter of the circles
  const dotClass = size === "md" ? "w-5 h-5" : "w-3.5 h-3.5";
  const ringClass =
    size === "md"
      ? "ring-[1.5px] ring-offset-2"
      : "ring-[1.5px] ring-offset-[1.5px]";

  return (
    <div className={renderCustomTrigger ? "w-full" : "flex items-center gap-2"}>
      {renderCustomTrigger ? (
        renderCustomTrigger({
          triggerRef,
          open,
          toggle: () => setOpen((v) => !v),
        })
      ) : (
        <>
          {RGB_ACCENTS.map((c) => {
            const active = c === value.toLowerCase();
            return (
              <button
                key={c}
                type="button"
                onClick={() => onChange(c)}
                aria-label={`${selectColorLabel} ${c.toUpperCase()}`}
                aria-pressed={active}
                className={`${dotClass} relative rounded-full transition-opacity cursor-pointer ${
                  active
                    ? `opacity-100 ring-ink ${ringClass} ${ringOffsetClass}`
                    : "opacity-75 hover:opacity-100"
                }`}
                style={{ backgroundColor: c }}
              >
                <span className={`${HAIRLINE_OVERLAY} rounded-full`} />
              </button>
            );
          })}

          {/* Custom color trigger: exact square matching the circle size */}
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setOpen((v) => !v)}
            title={customColorLabel}
            aria-label={customColorLabel}
            aria-expanded={open}
            className={`${dotClass} ${
              size === "md" ? "rounded-[6px]" : "rounded-[4px]"
            } border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              !isPreset
                ? `bg-(--bg-control) border-(--border-default) text-(color:--text-primary) ring-ink ${ringClass} ${ringOffsetClass}`
                : open
                  ? "bg-ink/[0.11] border-(--border-strong) text-(color:--text-primary)"
                  : "bg-ink/[0.05] border-(--border-default) text-(color:--text-muted) hover:text-(color:--text-primary) hover:border-(--border-strong)"
            }`}
          >
            {!isPreset ? (
              <span
                className={`relative ${
                  size === "md"
                    ? "w-2.5 h-2.5 rounded-full"
                    : "w-2 h-2 rounded-full"
                }`}
                style={{ backgroundColor: value }}
              >
                <span className={`${HAIRLINE_OVERLAY} rounded-full`} />
              </span>
            ) : (
              <Pipette className={size === "md" ? "w-3 h-3" : "w-2.5 h-2.5"} />
            )}
          </button>
        </>
      )}

      {/* Portal popover so it is never clipped by overflow-hidden or ScrollArea */}
      {open &&
        popoverPos &&
        createPortal(
          <div
            ref={popoverRef}
            data-accent-picker-popover="true"
            style={{ top: popoverPos.top, left: popoverPos.left }}
            className="fixed z-[60] w-[236px] rounded-[16px] bg-(--bg-elevated) border border-(--border-subtle) p-2.5 shadow-(--shadow-popover) popover-enter"
          >
            <StudioColorPickerPanel
              value={value}
              onChange={onChange}
              stopPointerPropagation
            />
          </div>,
          document.body
        )}
    </div>
  );
}
