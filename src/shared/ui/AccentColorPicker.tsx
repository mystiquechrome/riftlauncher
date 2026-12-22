import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pipette } from "@/shared/ui/icons";
import { normalizeHexColor } from "@/shared/color";
import { getFixedAnchorRect, getFixedViewportSize } from "@/shared/zoom";

export const RGB_ACCENTS = ["#ef6c6c", "#46c97f", "#5b9cf5"] as const;

const CUSTOM_SWATCHES = [
  "#ec8c4c",
  "#e2be4a",
  "#38bda8",
  "#4eaee8",
  "#9b82ec",
  "#e272a8",
  "#d4d8e0",
];

interface Hsv {
  h: number;
  s: number;
  v: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function hexToHsv(hex: string): Hsv {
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

function hsvToHex({ h, s, v }: Hsv): string {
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

interface AccentColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  size?: "sm" | "md";
  placement?: "bottom-start" | "bottom-end" | "top-start" | "top-end";
  ringOffsetClass?: string;
  presets?: readonly string[];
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
  presets = RGB_ACCENTS,
  customColorLabel = "Custom color",
  selectColorLabel = "Select color",
  renderCustomTrigger,
}: AccentColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const [hexInput, setHexInput] = useState(value.toLowerCase());
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const svAreaRef = useRef<HTMLDivElement>(null);
  const hueBarRef = useRef<HTMLDivElement>(null);

  const isPreset = presets.some(
    (c) => c.toLowerCase() === value.toLowerCase()
  );

  useEffect(() => {
    const normalized = normalizeHexColor(value);
    if (!normalized) return;
    setHexInput(normalized);
    if (hsvToHex(hsv).toLowerCase() !== normalized) {
      setHsv(hexToHsv(normalized));
    }
  }, [value]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;

    const updatePos = () => {
      const el = triggerRef.current;
      if (!el) return;
      const rect = getFixedAnchorRect(el);
      const vp = getFixedViewportSize();
      const popoverWidth = 224;
      const popoverHeight = 232;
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

  const handleHexChange = (raw: string) => {
    setHexInput(raw);
    if (raw.replace(/^#/, "").length !== 6) return;
    const parsed = normalizeHexColor(raw);
    if (parsed) {
      setHsv(hexToHsv(parsed));
      onChange(parsed);
    }
  };

  const commitHexInput = () => {
    const parsed = normalizeHexColor(hexInput) ?? value;
    setHexInput(parsed);
    if (parsed !== value) onChange(parsed);
  };

  // Exactly 3 RGB presets + 1 square custom color trigger matching the exact diameter of the circles
  const dotClass = size === "md" ? "w-5 h-5" : "w-3.5 h-3.5";
  const ringClass =
    size === "md"
      ? "ring-[1.5px] ring-offset-2"
      : "ring-[1.5px] ring-offset-[1.5px]";
  const hueColor = hsvToHex({ h: hsv.h, s: 100, v: 100 });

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
          {presets.map((c) => {
            const active = value.toLowerCase() === c.toLowerCase();
            return (
              <button
                key={c}
                type="button"
                onClick={() => onChange(c)}
                aria-label={`${selectColorLabel} ${c.toUpperCase()}`}
                aria-pressed={active}
                className={`${dotClass} rounded-full transition-opacity cursor-pointer ${
                  active
                    ? `opacity-100 ring-ink ${ringClass} ${ringOffsetClass}`
                    : "opacity-65 hover:opacity-100"
                }`}
                style={{ backgroundColor: c }}
              />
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
                className={
                  size === "md"
                    ? "w-2.5 h-2.5 rounded-full"
                    : "w-2 h-2 rounded-full"
                }
                style={{ backgroundColor: value }}
              />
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
            className="fixed z-[60] w-[224px] rounded-[12px] bg-(--bg-elevated) border border-(--border-default) p-3 shadow-(--shadow-popover) space-y-2.5 popover-enter"
          >
            {/* 2D Saturation / Value square */}
            <div
              ref={svAreaRef}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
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
              className="relative h-[118px] w-full rounded-[8px] overflow-hidden cursor-crosshair select-none touch-none border border-(--border-subtle)"
              style={{ backgroundColor: hueColor }}
            >
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(to right, #ffffff, transparent)",
                }}
              />
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(to top, #000000, transparent)",
                }}
              />
              <div
                className="pointer-events-none absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
                style={{
                  left: `${hsv.s}%`,
                  top: `${100 - hsv.v}%`,
                  backgroundColor: value,
                }}
              />
            </div>

            {/* Hue slider */}
            <div
              ref={hueBarRef}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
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
              className="relative h-2.5 w-full rounded-full cursor-pointer select-none touch-none border border-(--border-subtle)"
              style={{
                background:
                  "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)",
              }}
            >
              <div
                className="pointer-events-none absolute top-1/2 w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
                style={{
                  left: `${(hsv.h / 360) * 100}%`,
                  backgroundColor: hueColor,
                }}
              />
            </div>

            {/* Curated quick swatches */}
            <div className="flex items-center justify-between px-0.5 pt-0.5">
              {CUSTOM_SWATCHES.map((swatch) => {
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
                    className={`w-4 h-4 rounded-full transition-opacity cursor-pointer ${
                      active
                        ? "opacity-100 ring-[1.5px] ring-ink ring-offset-1 ring-offset-(color:--bg-elevated)"
                        : "opacity-75 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                );
              })}
            </div>

            {/* Hex input + live preview */}
            <div className="flex items-center gap-2">
              <div
                className="w-7 h-7 rounded-lg border border-(--border-default) shrink-0"
                style={{ backgroundColor: value }}
              />
              <input
                type="text"
                value={hexInput}
                onChange={(e) => handleHexChange(e.target.value)}
                onBlur={commitHexInput}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                aria-label="HEX"
                maxLength={7}
                spellCheck={false}
                placeholder={value}
                className="flex-1 min-w-0 h-7 px-2.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/50 focus:outline-none focus:border-(--border-strong)"
              />
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
