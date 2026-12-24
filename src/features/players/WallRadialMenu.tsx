import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { useT } from "@/app/store";
import { normalizeHexColor } from "@/shared/color";
import {
  ArrowLeft,
  Check,
  Eraser,
  Minus,
  PaintBrush,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Trash2,
  X,
} from "@/shared/ui/icons";
import { RangeSlider } from "@/shared/ui/RangeSlider";
import { Switch } from "@/shared/ui/Switch";
import { getCssZoomFactor } from "@/shared/zoom";
import {
  clampBrushSize,
  clampEraserSize,
  MAX_BRUSH_SIZE,
  MAX_ERASER_SIZE,
  MIN_BRUSH_SIZE,
  MIN_ERASER_SIZE,
  resolveStrokeColor,
  WALL_SHAPE_KINDS,
  type WallShapeKind,
} from "./wallDrawing";
import {
  buildOuterArcPath,
  buildRoundedAnnularSectorPath,
  clampDwellMs,
  computeInnerSectors,
  computeOuterSectors,
  computeWheelVerticalExtents,
  DEFAULT_RADIAL_CONFIG,
  getRadialRadii,
  getVisibleInnerIds,
  hitTestRadial,
  MAX_COLOR_SLOTS,
  MAX_DWELL_MS,
  MAX_SHAPE_SLOTS,
  MAX_SIZE_SLOTS,
  MIN_COLOR_SLOTS,
  MIN_DWELL_MS,
  MIN_SHAPE_SLOTS,
  MIN_SIZE_SLOTS,
  polarToCartesian,
  resizeBrushSizes,
  resizeColorSlots,
  resizeEraserSizes,
  resizeShapeSlots,
  shouldHoldInnerForOuterAim,
  WHEEL_SCALES,
  type RadialEditTrigger,
  type RadialHoldKey,
  type RadialInnerId,
  type RadialMenuConfig,
} from "./wallRadialConfig";

export type WallDrawTool = "brush" | "eraser" | "shape";

export interface WallRadialMenuHandle {
  /** Called when a Blender-style hold key (Space/Tab) is released: commits hovered item and closes unless an editor is open. */
  commitOnHoldRelease: () => boolean;
  hasActiveEditor: () => boolean;
}

interface WallRadialMenuProps {
  anchorX: number;
  anchorY: number;
  overlayWidth: number;
  overlayHeight: number;
  config: RadialMenuConfig;
  tool: WallDrawTool;
  activeShape: WallShapeKind;
  color: string;
  brushSize: number;
  eraserSize: number;
  canUndo: boolean;
  canRedo: boolean;
  hasStrokes: boolean;
  drawPinned: boolean;
  onConfigChange: (next: RadialMenuConfig) => void;
  onSelectBrush: (size?: number) => void;
  onSelectEraser: (size?: number) => void;
  onSelectColor: (color: string) => void;
  onSelectShape: (shape: WallShapeKind) => void;
  onLiveBrushSizeChange: (size: number) => void;
  onLiveEraserSizeChange: (size: number) => void;
  onLiveColorChange: (color: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onExitDrawMode: () => void;
  onBackdropDrawStart?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onClose: () => void;
}

type EditableOuterKind = "brush" | "eraser" | "color" | "shapes";
type SatelliteActionId = "undo" | "redo" | "clear" | "exit";
type SettingsTab = "segments" | "controls";

type SlotEditorState =
  | { kind: "brush"; index: number }
  | { kind: "eraser"; index: number }
  | { kind: "color"; index: number }
  | { kind: "shapes"; index: number }
  | { kind: "settings" };

const HOVER_DWELL_LEAD_MS = 85;
const HOLD_PRESS_LEAD_MS = 65;
const AIM_SWITCH_GRACE_MS = 135;
const TRAIL_WINDOW_MS = 85;

const QUICK_SWATCHES = [
  "#f2a7b8",
  "#f3c699",
  "#f4d394",
  "#9ee3be",
  "#9ce2ce",
  "#9dc7f7",
  "#a8b3ff",
  "#c7aef6",
] as const;

// --- Shape icons ---

export function ShapeGlyph({
  kind,
  className = "size-4",
  style,
}: {
  kind: WallShapeKind;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      {kind === "line" && <line x1="5" y1="19" x2="19" y2="5" />}
      {kind === "arrow" && (
        <>
          <line x1="5" y1="19" x2="19" y2="5" />
          <polyline points="11 5 19 5 19 13" />
        </>
      )}
      {kind === "rect" && <rect x="4.5" y="6" width="15" height="12" rx="1.5" />}
      {kind === "ellipse" && <circle cx="12" cy="12" r="7.5" />}
      {kind === "triangle" && <polygon points="12 4.8 19.5 18.5 4.5 18.5" />}
      {kind === "diamond" && <polygon points="12 4.2 19.8 12 12 19.8 4.2 12" />}
      {kind === "hexagon" && (
        <polygon points="12 4.2 18.8 8.1 18.8 15.9 12 19.8 5.2 15.9 5.2 8.1" />
      )}
      {kind === "star" && (
        <polygon points="12 4 14.35 9.1 20 9.65 15.7 13.4 17 19 12 16 7 19 8.3 13.4 4 9.65 9.65 9.1" />
      )}
    </svg>
  );
}

function ShapesHubIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polygon points="8.5 4.5 13 12 4 12" />
      <circle cx="16.5" cy="8.5" r="3.5" />
      <rect x="11.5" y="14" width="7.5" height="6" rx="1.2" />
    </svg>
  );
}

// --- Shared Card Header ---

function EditorCardHeader({
  title,
  onBack,
  onClose,
}: {
  title: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t } = useT();
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={onBack}
          className="size-6 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer shrink-0"
          aria-label={t("back")}
          title={t("back")}
        >
          <ArrowLeft className="size-3.5" />
        </button>
        <span className="text-[12.5px] font-semibold text-(color:--text-primary) truncate">
          {title}
        </span>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="size-6 rounded-lg flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer shrink-0"
        aria-label={t("close")}
        title={t("close")}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

// --- Inline HSV Color Editor ---

interface Hsv {
  h: number;
  s: number;
  v: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function hexToHsv(hex: string): Hsv {
  const norm = normalizeHexColor(hex) ?? "#9dc7f7";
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

function RadialColorEditor({
  slots,
  activeIndex,
  onSelectSlot,
  onChange,
  onBack,
  onClose,
}: {
  slots: readonly string[];
  activeIndex: number;
  onSelectSlot: (index: number) => void;
  onChange: (next: string) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const value = slots[activeIndex] ?? "ink";
  const initialHex = value.startsWith("#") ? value : "#9dc7f7";
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(initialHex));
  const [hexInput, setHexInput] = useState(initialHex.toLowerCase());
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const norm = normalizeHexColor(value);
    if (!norm) return;
    setHexInput(norm);
    setHsv((prev) => (hsvToHex(prev).toLowerCase() === norm ? prev : hexToHsv(norm)));
  }, [value]);

  const commitHsv = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setHexInput(hex);
    onChange(hex);
  };

  const updateSv = (clientX: number, clientY: number) => {
    const el = svRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    const v = clamp((1 - (clientY - rect.top) / rect.height) * 100, 0, 100);
    commitHsv({ ...hsv, s, v });
  };

  const updateHue = (clientX: number) => {
    const el = hueRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const h = clamp(((clientX - rect.left) / rect.width) * 360, 0, 360);
    commitHsv({ ...hsv, h });
  };

  const hueColor = hsvToHex({ h: hsv.h, s: 100, v: 100 });
  const previewBg = resolveStrokeColor(value);

  return (
    <div className="space-y-2.5">
      <EditorCardHeader
        title={t("playersWallRadialColorSlot")}
        onBack={onBack}
        onClose={onClose}
      />

      {/* Interactive wheel color slot switcher strip */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) px-2 py-1.5">
        {slots.map((slotColor, idx) => {
          const isCurrent = idx === activeIndex;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSelectSlot(idx)}
              className={`size-5 rounded-full border border-black/20 dark:border-white/20 transition-transform cursor-pointer ${
                isCurrent
                  ? "scale-110 ring-[2px] ring-accent ring-offset-[2px] ring-offset-(color:--bg-recessed)"
                  : "opacity-80 hover:opacity-100 hover:scale-105"
              }`}
              style={{ backgroundColor: resolveStrokeColor(slotColor) }}
              aria-label={`${idx + 1}`}
              aria-pressed={isCurrent}
            />
          );
        })}
      </div>

      {/* 2D Saturation / Value area */}
      <div
        ref={svRef}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          updateSv(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (
            (e.buttons & 1) === 1 ||
            e.currentTarget.hasPointerCapture(e.pointerId)
          ) {
            updateSv(e.clientX, e.clientY);
          }
        }}
        className="relative h-[108px] w-full rounded-[10px] overflow-hidden cursor-crosshair select-none touch-none border border-(--border-subtle)"
        style={{ backgroundColor: hueColor }}
      >
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to right, #ffffff, transparent)" }}
        />
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to top, #000000, transparent)" }}
        />
        <div
          className="pointer-events-none absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
          style={{
            left: `${hsv.s}%`,
            top: `${100 - hsv.v}%`,
            backgroundColor: hsvToHex(hsv),
          }}
        />
      </div>

      {/* Hue bar */}
      <div
        ref={hueRef}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          updateHue(e.clientX);
        }}
        onPointerMove={(e) => {
          if (
            (e.buttons & 1) === 1 ||
            e.currentTarget.hasPointerCapture(e.pointerId)
          ) {
            updateHue(e.clientX);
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

      {/* Quick palette dots */}
      <div className="flex items-center justify-between px-0.5">
        {QUICK_SWATCHES.map((swatch) => {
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
              className={`size-4 rounded-full transition-transform cursor-pointer ${
                active
                  ? "scale-110 ring-[1.5px] ring-ink ring-offset-1 ring-offset-(color:--bg-elevated)"
                  : "opacity-80 hover:opacity-100 hover:scale-105"
              }`}
              style={{ backgroundColor: swatch }}
              aria-label={swatch}
            />
          );
        })}
      </div>

      {/* Semantic theme pills: ink & accent */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onChange("ink")}
          className={`h-7 px-2 rounded-lg border text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            value === "ink"
              ? "bg-(--bg-selected) border-(--border-strong) text-(color:--text-primary)"
              : "bg-(--bg-control) border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary)"
          }`}
        >
          <span
            className="size-2.5 rounded-full border border-black/20 dark:border-white/20 shrink-0"
            style={{ backgroundColor: "var(--text-primary)" }}
          />
          <span className="truncate">{t("playersWallDrawColorInk")}</span>
        </button>
        <button
          type="button"
          onClick={() => onChange("accent")}
          className={`h-7 px-2 rounded-lg border text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            value === "accent"
              ? "bg-(--bg-selected) border-(--border-strong) text-(color:--text-primary)"
              : "bg-(--bg-control) border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary)"
          }`}
        >
          <span
            className="size-2.5 rounded-full border border-black/20 dark:border-white/20 shrink-0"
            style={{ backgroundColor: "var(--accent)" }}
          />
          <span className="truncate">{t("playersWallDrawColorAccent")}</span>
        </button>
      </div>

      {/* Hex input */}
      <div className="flex items-center gap-2">
        <div
          className="size-7 rounded-lg border border-(--border-default) shrink-0"
          style={{ backgroundColor: previewBg }}
        />
        <input
          type="text"
          value={value === "ink" || value === "accent" ? "" : hexInput}
          placeholder={value === "ink" || value === "accent" ? value : hexInput}
          onChange={(e) => {
            const raw = e.target.value;
            setHexInput(raw);
            if (raw.replace(/^#/, "").length !== 6) return;
            const parsed = normalizeHexColor(raw);
            if (parsed) {
              setHsv(hexToHsv(parsed));
              onChange(parsed);
            }
          }}
          onBlur={() => {
            const parsed = normalizeHexColor(hexInput);
            if (parsed) {
              setHexInput(parsed);
              onChange(parsed);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onClose();
            }
          }}
          aria-label="HEX"
          maxLength={7}
          spellCheck={false}
          className="flex-1 min-w-0 h-7 px-2.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/55 focus:outline-none focus:border-(--border-strong)"
        />
      </div>
    </div>
  );
}

// --- Settings Stepper Row ---

function CountStepperRow({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] text-(color:--text-secondary) truncate">
        {label}
      </span>
      <div className="inline-flex items-center gap-1 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) p-0.5 shrink-0">
        <button
          type="button"
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="size-6 rounded-[6px] flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-(--bg-selected) disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
          aria-label="-"
        >
          <Minus className="size-3" />
        </button>
        <span className="w-6 text-center font-mono text-[11.5px] tabular-nums text-(color:--text-primary) select-none">
          {value}
        </span>
        <button
          type="button"
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="size-6 rounded-[6px] flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-(--bg-selected) disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
          aria-label="+"
        >
          <Plus className="size-3" />
        </button>
      </div>
    </div>
  );
}

// --- Main Radial Menu Component ---

export const WallRadialMenu = forwardRef<WallRadialMenuHandle, WallRadialMenuProps>(
  function WallRadialMenu(
    {
      anchorX,
      anchorY,
      overlayWidth,
      overlayHeight,
      config,
      tool,
      activeShape,
      color,
      brushSize,
      eraserSize,
      canUndo,
      canRedo,
      hasStrokes,
      drawPinned,
      onConfigChange,
      onSelectBrush,
      onSelectEraser,
      onSelectColor,
      onSelectShape,
      onLiveBrushSizeChange,
      onLiveEraserSizeChange,
      onLiveColorChange,
      onUndo,
      onRedo,
      onClear,
      onExitDrawMode,
      onBackdropDrawStart,
      onClose,
    },
    ref
  ) {
    const { t } = useT();
    const rootRef = useRef<HTMLDivElement>(null);
    const wheelSvgRef = useRef<SVGSVGElement>(null);
    const dwellArcRef = useRef<SVGPathElement>(null);
    const dwellRafRef = useRef<number | null>(null);
    const dwellTargetKeyRef = useRef<string | null>(null);
    const dwellSuppressedKeyRef = useRef<string | null>(null);
    const longPressOpenedRef = useRef(false);
    const holdPressRef = useRef<{
      kind: EditableOuterKind;
      index: number;
      pointerId: number;
    } | null>(null);

    // Smart diagonal aim state
    const pointerTrailRef = useRef<Array<{ x: number; y: number; t: number }>>([]);
    const lastZoneRef = useRef<"hub" | "inner" | "outer" | "outside">("hub");
    const aimTimerRef = useRef<number | null>(null);
    const pendingInnerRef = useRef<RadialInnerId | null>(null);
    const slotWheelRef = useRef({ accum: 0, lastTime: 0 });

    const [activeInner, setActiveInner] = useState<RadialInnerId | null>(null);
    const [hoveredOuterIndex, setHoveredOuterIndex] = useState<number | null>(null);
    const [hoveredHub, setHoveredHub] = useState(false);
    const [hoveredSatellite, setHoveredSatellite] = useState<SatelliteActionId | null>(
      null
    );
    const [hoveredShapeChoice, setHoveredShapeChoice] = useState<WallShapeKind | null>(
      null
    );
    const [holdTarget, setHoldTarget] = useState<{
      kind: EditableOuterKind;
      index: number;
    } | null>(null);
    const [editor, setEditor] = useState<SlotEditorState | null>(null);
    const [settingsTab, setSettingsTab] = useState<SettingsTab>("segments");
    const [confirmClear, setConfirmClear] = useState(false);

    // Refs synced for imperative handle & non-passive wheel listener
    const activeInnerRef = useRef(activeInner);
    const hoveredOuterIndexRef = useRef(hoveredOuterIndex);
    const hoveredHubRef = useRef(hoveredHub);
    const editorRef = useRef(editor);
    const configRef = useRef(config);
    const toolRef = useRef(tool);
    const activeShapeRef = useRef(activeShape);
    const brushSizeRef = useRef(brushSize);
    const eraserSizeRef = useRef(eraserSize);

    activeInnerRef.current = activeInner;
    hoveredOuterIndexRef.current = hoveredOuterIndex;
    hoveredHubRef.current = hoveredHub;
    editorRef.current = editor;
    configRef.current = config;
    toolRef.current = tool;
    activeShapeRef.current = activeShape;
    brushSizeRef.current = brushSize;
    eraserSizeRef.current = eraserSize;

    const clearAimTimer = useCallback(() => {
      if (aimTimerRef.current !== null) {
        window.clearTimeout(aimTimerRef.current);
        aimTimerRef.current = null;
      }
      pendingInnerRef.current = null;
    }, []);

    const stopDwell = useCallback(() => {
      if (dwellRafRef.current !== null) {
        cancelAnimationFrame(dwellRafRef.current);
        dwellRafRef.current = null;
      }
      dwellTargetKeyRef.current = null;
      if (dwellArcRef.current) {
        dwellArcRef.current.style.opacity = "0";
        dwellArcRef.current.style.strokeDashoffset = "1";
      }
    }, []);

    const cancelHoldPress = useCallback(() => {
      holdPressRef.current = null;
      setHoldTarget(null);
      stopDwell();
    }, [stopDwell]);

    useEffect(
      () => () => {
        clearAimTimer();
        stopDwell();
      },
      [clearAimTimer, stopDwell]
    );

    // Cancel any in-progress LMB long-press if user releases pointer anywhere in window
    useEffect(() => {
      const onPointerEnd = (e: globalThis.PointerEvent) => {
        if (holdPressRef.current && holdPressRef.current.pointerId === e.pointerId) {
          cancelHoldPress();
        }
      };
      window.addEventListener("pointerup", onPointerEnd, true);
      window.addEventListener("pointercancel", onPointerEnd, true);
      return () => {
        window.removeEventListener("pointerup", onPointerEnd, true);
        window.removeEventListener("pointercancel", onPointerEnd, true);
      };
    }, [cancelHoldPress]);

    const returnToWheel = useCallback(() => {
      setEditor((prev) => {
        if (prev && "index" in prev) {
          dwellSuppressedKeyRef.current = `${prev.kind}:${prev.index}`;
        }
        return null;
      });
      setHoveredShapeChoice(null);
      setHoveredOuterIndex(null);
      pointerTrailRef.current = [];
      lastZoneRef.current = "hub";
    }, []);

    const radii = useMemo(() => getRadialRadii(config.wheelScale), [config.wheelScale]);
    const innerIds = useMemo(() => getVisibleInnerIds(config), [config]);
    const innerSectors = useMemo(() => computeInnerSectors(innerIds), [innerIds]);

    // If an optional sector was hidden in settings while active, clear it safely.
    useEffect(() => {
      if (activeInner && !innerIds.includes(activeInner)) {
        setActiveInner(null);
        setHoveredOuterIndex(null);
      }
    }, [activeInner, innerIds]);

    // Clamp wheel center cleanly inside overlay with room for top label pill & bottom satellite bar.
    const horizontalMargin = radii.outerEnd + 16;
    const topMargin = radii.outerEnd + 44;
    const bottomMargin = radii.outerEnd + (config.showActions ? 58 : 20);
    const cx =
      overlayWidth > horizontalMargin * 2
        ? clamp(anchorX, horizontalMargin, overlayWidth - horizontalMargin)
        : overlayWidth * 0.5;
    const cy =
      overlayHeight > topMargin + bottomMargin
        ? clamp(anchorY, topMargin, overlayHeight - bottomMargin)
        : overlayHeight * 0.5;

    const activeInnerSector = useMemo(
      () => innerSectors.find((s) => s.id === activeInner) ?? null,
      [innerSectors, activeInner]
    );

    const outerCount = useMemo(() => {
      if (!activeInner) return 0;
      switch (activeInner) {
        case "brush":
          return config.brushSizes.length;
        case "color":
          return config.colorSlots.length;
        case "eraser":
          return config.eraserSizes.length;
        case "shapes":
          return config.shapeSlots.length;
        case "settings":
          return 0;
      }
    }, [activeInner, config]);

    const outerSectors = useMemo(() => {
      if (!activeInnerSector || outerCount <= 0) return [];
      return computeOuterSectors(activeInnerSector.midDeg, outerCount);
    }, [activeInnerSector, outerCount]);

    // Dynamic vertical extents so top pill & bottom action bar hug the wheel closely
    // and glide out smoothly only when an outer ring expands into their corridor.
    const verticalExtents = useMemo(
      () => computeWheelVerticalExtents(radii, outerSectors, 96),
      [radii, outerSectors]
    );

    const isEditableOuterKind = (
      id: RadialInnerId | null
    ): id is EditableOuterKind =>
      id === "brush" || id === "eraser" || id === "color" || id === "shapes";

    const startDwellAnimation = useCallback(
      (
        kind: EditableOuterKind,
        index: number,
        leadMs: number,
        isHoldPress: boolean
      ) => {
        stopDwell();
        const key = `${kind}:${index}`;
        dwellTargetKeyRef.current = key;
        const startAt = performance.now() + leadMs;
        const duration = configRef.current.dwellMs;

        const tick = (now: number) => {
          if (dwellTargetKeyRef.current !== key) return;
          const elapsed = now - startAt;
          if (elapsed < 0) {
            if (dwellArcRef.current) {
              dwellArcRef.current.style.opacity = "0";
              dwellArcRef.current.style.strokeDashoffset = "1";
            }
            dwellRafRef.current = requestAnimationFrame(tick);
            return;
          }
          const progress = Math.min(1, elapsed / duration);
          if (dwellArcRef.current) {
            dwellArcRef.current.style.opacity = "1";
            dwellArcRef.current.style.strokeDashoffset = String(1 - progress);
          }
          if (progress >= 1) {
            dwellRafRef.current = null;
            dwellTargetKeyRef.current = null;
            longPressOpenedRef.current = true;
            if (isHoldPress) {
              holdPressRef.current = null;
              setHoldTarget(null);
            }
            if (dwellArcRef.current) {
              dwellArcRef.current.style.opacity = "0";
              dwellArcRef.current.style.strokeDashoffset = "1";
            }
            setEditor({ kind, index });
            return;
          }
          dwellRafRef.current = requestAnimationFrame(tick);
        };

        dwellRafRef.current = requestAnimationFrame(tick);
      },
      [stopDwell]
    );

    // Passive hover-to-edit mode (optional in settings; default is intentional LMB long-press)
    useEffect(() => {
      if (config.editTrigger !== "hover") {
        if (!holdPressRef.current) stopDwell();
        return;
      }
      stopDwell();
      if (editor || !isEditableOuterKind(activeInner) || hoveredOuterIndex === null) {
        if (!editor && hoveredOuterIndex === null) {
          dwellSuppressedKeyRef.current = null;
        }
        return;
      }
      const sector = outerSectors[hoveredOuterIndex];
      if (!sector) return;

      const key = `${activeInner}:${hoveredOuterIndex}`;
      if (dwellSuppressedKeyRef.current === key) {
        return;
      }
      dwellSuppressedKeyRef.current = null;
      startDwellAnimation(
        activeInner,
        hoveredOuterIndex,
        HOVER_DWELL_LEAD_MS,
        false
      );
      return () => stopDwell();
    }, [
      activeInner,
      hoveredOuterIndex,
      outerSectors,
      editor,
      config.editTrigger,
      config.dwellMs,
      startDwellAnimation,
      stopDwell,
    ]);

    // Helpers to edit a specific slot & apply live
    const updateBrushSlot = useCallback(
      (index: number, nextSize: number) => {
        const cfg = configRef.current;
        const clamped = clampBrushSize(nextSize);
        const nextSizes = cfg.brushSizes.slice();
        nextSizes[index] = clamped;
        onConfigChange({ ...cfg, brushSizes: nextSizes });
        onLiveBrushSizeChange(clamped);
      },
      [onConfigChange, onLiveBrushSizeChange]
    );

    const updateEraserSlot = useCallback(
      (index: number, nextSize: number) => {
        const cfg = configRef.current;
        const clamped = clampEraserSize(nextSize);
        const nextSizes = cfg.eraserSizes.slice();
        nextSizes[index] = clamped;
        onConfigChange({ ...cfg, eraserSizes: nextSizes });
        onLiveEraserSizeChange(clamped);
      },
      [onConfigChange, onLiveEraserSizeChange]
    );

    const updateColorSlot = useCallback(
      (index: number, nextColor: string) => {
        const cfg = configRef.current;
        const nextSlots = cfg.colorSlots.slice();
        nextSlots[index] = nextColor;
        onConfigChange({ ...cfg, colorSlots: nextSlots });
        onLiveColorChange(nextColor);
      },
      [onConfigChange, onLiveColorChange]
    );

    const updateShapeSlot = useCallback(
      (index: number, nextShape: WallShapeKind) => {
        const cfg = configRef.current;
        const nextSlots = cfg.shapeSlots.slice();
        nextSlots[index] = nextShape;
        onConfigChange({ ...cfg, shapeSlots: nextSlots });
        onSelectShape(nextShape);
      },
      [onConfigChange, onSelectShape]
    );

    // Quick-commit outer item helper
    const triggerOuterAction = useCallback(
      (innerId: RadialInnerId, index: number, closeAfter: boolean): boolean => {
        stopDwell();
        const cfg = configRef.current;
        if (innerId === "brush") {
          const size = cfg.brushSizes[index];
          if (size === undefined) return false;
          onSelectBrush(size);
          if (closeAfter) onClose();
          return true;
        }
        if (innerId === "eraser") {
          const size = cfg.eraserSizes[index];
          if (size === undefined) return false;
          onSelectEraser(size);
          if (closeAfter) onClose();
          return true;
        }
        if (innerId === "color") {
          const c = cfg.colorSlots[index];
          if (!c) return false;
          onSelectColor(c);
          if (closeAfter) onClose();
          return true;
        }
        if (innerId === "shapes") {
          const shape = cfg.shapeSlots[index];
          if (!shape) return false;
          onSelectShape(shape);
          if (closeAfter) onClose();
          return true;
        }
        return false;
      },
      [stopDwell, onSelectBrush, onSelectEraser, onSelectColor, onSelectShape, onClose]
    );

    // Imperative handle for Blender-style hold-key flick commit on release
    useImperativeHandle(
      ref,
      () => ({
        hasActiveEditor: () => Boolean(editorRef.current),
        commitOnHoldRelease: () => {
          if (editorRef.current) return false;
          const inner = activeInnerRef.current;
          const outerIdx = hoveredOuterIndexRef.current;
          if (inner && outerIdx !== null) {
            return triggerOuterAction(inner, outerIdx, true);
          }
          if (inner === "brush") {
            onSelectBrush();
            onClose();
            return true;
          }
          if (inner === "eraser") {
            onSelectEraser();
            onClose();
            return true;
          }
          if (inner === "shapes") {
            onSelectShape(activeShapeRef.current);
            onClose();
            return true;
          }
          onClose();
          return false;
        },
      }),
      [triggerOuterAction, onSelectBrush, onSelectEraser, onSelectShape, onClose]
    );

    // Non-passive wheel listener: scroll directly on size slots or center hub to adjust px live
    useEffect(() => {
      const el = rootRef.current;
      if (!el) return;

      const onWheel = (e: WheelEvent) => {
        if (
          e.target instanceof HTMLElement &&
          e.target.closest("[data-radial-popover]")
        ) {
          return;
        }

        const inner = activeInnerRef.current;
        const outerIdx = hoveredOuterIndexRef.current;
        const onHub = hoveredHubRef.current;
        const overBrushSlot = inner === "brush" && outerIdx !== null;
        const overEraserSlot = inner === "eraser" && outerIdx !== null;

        // Always prevent accidental wall scrolling while wheel is open (outside popovers)
        e.preventDefault();
        e.stopPropagation();

        if (editorRef.current) return;

        const canAdjustSize =
          overBrushSlot ||
          overEraserSlot ||
          onHub ||
          inner === "brush" ||
          inner === "eraser";
        if (!canAdjustSize) return;

        const rawDelta =
          Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (rawDelta === 0) return;

        const now = performance.now();
        const state = slotWheelRef.current;
        if (
          now - state.lastTime > 160 ||
          (state.accum !== 0 && Math.sign(rawDelta) !== Math.sign(state.accum))
        ) {
          state.accum = 0;
        }
        const idle = now - state.lastTime > 140;
        state.lastTime = now;

        let steps = 0;
        if (e.deltaMode !== 0) {
          steps = Math.sign(rawDelta);
        } else if (Math.abs(rawDelta) >= 40) {
          steps = Math.sign(rawDelta);
        } else if (idle && Math.abs(rawDelta) >= 3) {
          steps = Math.sign(rawDelta);
        } else {
          state.accum += rawDelta;
          const threshold = 18;
          if (Math.abs(state.accum) >= threshold) {
            steps = Math.trunc(state.accum / threshold);
            state.accum -= steps * threshold;
          }
        }
        if (steps === 0) return;

        const delta = -steps;
        cancelHoldPress();

        if (overBrushSlot && outerIdx !== null) {
          const cur = configRef.current.brushSizes[outerIdx] ?? brushSizeRef.current;
          updateBrushSlot(outerIdx, cur + delta);
          dwellSuppressedKeyRef.current = `brush:${outerIdx}`;
        } else if (overEraserSlot && outerIdx !== null) {
          const cur = configRef.current.eraserSizes[outerIdx] ?? eraserSizeRef.current;
          updateEraserSlot(outerIdx, cur + delta * 2);
          dwellSuppressedKeyRef.current = `eraser:${outerIdx}`;
        } else if (onHub || inner === "brush" || inner === "eraser") {
          const isEraser =
            inner === "eraser" ||
            (!inner && toolRef.current === "eraser") ||
            (onHub && toolRef.current === "eraser");
          if (isEraser) {
            onLiveEraserSizeChange(clampEraserSize(eraserSizeRef.current + delta * 2));
          } else {
            onLiveBrushSizeChange(clampBrushSize(brushSizeRef.current + delta));
          }
        }
      };

      el.addEventListener("wheel", onWheel, { passive: false });
      return () => el.removeEventListener("wheel", onWheel);
    }, [
      cancelHoldPress,
      updateBrushSlot,
      updateEraserSlot,
      onLiveBrushSizeChange,
      onLiveEraserSizeChange,
    ]);

    const handleWheelPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
      if (editor) return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("[data-radial-popover], [data-radial-satellites]")
      ) {
        return;
      }
      const svg = wheelSvgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const zoom = getCssZoomFactor();
      const dx = (e.clientX - (rect.left + rect.width * 0.5)) / zoom;
      const dy = (e.clientY - (rect.top + rect.height * 0.5)) / zoom;

      const now = performance.now();
      const trail = pointerTrailRef.current;
      trail.push({ x: dx, y: dy, t: now });
      while (trail.length > 2 && now - trail[0].t > TRAIL_WINDOW_MS) {
        trail.shift();
      }
      let recentPt = trail[0];
      for (let i = trail.length - 2; i >= 0; i--) {
        if (Math.hypot(dx - trail[i].x, dy - trail[i].y) >= 6) {
          recentPt = trail[i];
          break;
        }
      }

      const hit = hitTestRadial(
        dx,
        dy,
        radii,
        innerSectors,
        outerSectors,
        outerSectors.length > 0
      );

      // Cancel active LMB long-press if pointer drifts away from the held outer slot
      if (holdPressRef.current) {
        const stillOnHeldSlot =
          hit.zone === "outer" &&
          activeInner === holdPressRef.current.kind &&
          hit.sector.index === holdPressRef.current.index;
        if (!stillOnHeldSlot) {
          cancelHoldPress();
        }
      }

      if (hit.zone === "hub") {
        clearAimTimer();
        lastZoneRef.current = "hub";
        setHoveredHub(true);
        setHoveredOuterIndex(null);
        return;
      }
      if (hoveredHub) setHoveredHub(false);

      if (hit.zone === "outer") {
        clearAimTimer();
        lastZoneRef.current = "outer";
        if (hoveredOuterIndex !== hit.sector.index) {
          setHoveredOuterIndex(hit.sector.index);
        }
        return;
      }

      if (hit.zone === "inner") {
        setHoveredOuterIndex(null);
        if (hit.sector.id === activeInner) {
          clearAimTimer();
          lastZoneRef.current = "inner";
          return;
        }

        // Smart diagonal aim protection ("menu-aim"): while moving outward diagonally
        // from the active inner sector toward its outer sub-ring fan, don't collapse on corner graze.
        const shouldProtect =
          activeInnerSector !== null &&
          outerSectors.length > 0 &&
          lastZoneRef.current !== "outer" &&
          lastZoneRef.current !== "hub" &&
          shouldHoldInnerForOuterAim(
            recentPt,
            { x: dx, y: dy },
            radii,
            activeInnerSector,
            outerSectors
          );

        if (shouldProtect) {
          const candidateId = hit.sector.id;
          if (pendingInnerRef.current !== candidateId) {
            clearAimTimer();
            pendingInnerRef.current = candidateId;
            aimTimerRef.current = window.setTimeout(() => {
              aimTimerRef.current = null;
              pendingInnerRef.current = null;
              lastZoneRef.current = "inner";
              setActiveInner(candidateId);
            }, AIM_SWITCH_GRACE_MS);
          }
          return;
        }

        clearAimTimer();
        lastZoneRef.current = "inner";
        setActiveInner(hit.sector.id);
        return;
      }

      clearAimTimer();
      lastZoneRef.current = "outside";
      setHoveredOuterIndex(null);
    };

    const handleInnerClick = (sector: { id: RadialInnerId }) => {
      clearAimTimer();
      cancelHoldPress();

      if (sector.id === "settings") {
        setActiveInner("settings");
        setHoveredOuterIndex(null);
        setEditor({ kind: "settings" });
        return;
      }

      setActiveInner(sector.id);
      lastZoneRef.current = "inner";

      if (sector.id === "brush") {
        onSelectBrush();
        if (config.closeOnSelect) onClose();
        return;
      }
      if (sector.id === "eraser") {
        onSelectEraser();
        if (config.closeOnSelect) onClose();
        return;
      }
      if (sector.id === "shapes") {
        onSelectShape(activeShape);
        if (config.closeOnSelect) onClose();
        return;
      }
    };

    const handleOuterContextMenu = (
      e: ReactMouseEvent,
      innerId: RadialInnerId,
      index: number
    ) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isEditableOuterKind(innerId)) return;
      clearAimTimer();
      cancelHoldPress();
      setEditor({ kind: innerId, index });
    };

    const shapeLabel = useCallback(
      (kind: WallShapeKind): string => {
        switch (kind) {
          case "line":
            return t("playersWallShapeLine");
          case "arrow":
            return t("playersWallShapeArrow");
          case "rect":
            return t("playersWallShapeRect");
          case "ellipse":
            return t("playersWallShapeEllipse");
          case "triangle":
            return t("playersWallShapeTriangle");
          case "diamond":
            return t("playersWallShapeDiamond");
          case "star":
            return t("playersWallShapeStar");
          case "hexagon":
            return t("playersWallShapeHexagon");
        }
      },
      [t]
    );

    const innerLabel = useCallback(
      (id: RadialInnerId): string => {
        switch (id) {
          case "brush":
            return t("playersWallDrawBrush");
          case "color":
            return t("playersWallRadialColor");
          case "shapes":
            return t("playersWallRadialShapes");
          case "eraser":
            return t("playersWallDrawEraser");
          case "settings":
            return t("playersWallRadialSettings");
        }
      },
      [t]
    );

    // Live center hub visual preview (reflects hovered slots before clicking!)
    const hubPreview = useMemo(() => {
      let previewTool: WallDrawTool = tool;
      let previewColor = color;
      let previewSize = tool === "eraser" ? eraserSize : brushSize;
      let previewShape: WallShapeKind = activeShape;

      if (activeInner && hoveredOuterIndex !== null) {
        if (activeInner === "brush") {
          const sz = config.brushSizes[hoveredOuterIndex];
          if (sz !== undefined) {
            previewTool = "brush";
            previewSize = sz;
          }
        } else if (activeInner === "eraser") {
          const sz = config.eraserSizes[hoveredOuterIndex];
          if (sz !== undefined) {
            previewTool = "eraser";
            previewSize = sz;
          }
        } else if (activeInner === "color") {
          const c = config.colorSlots[hoveredOuterIndex];
          if (c) {
            previewColor = c;
            if (previewTool === "eraser") {
              previewTool = "brush";
              previewSize = brushSize;
            }
          }
        } else if (activeInner === "shapes") {
          const sh = config.shapeSlots[hoveredOuterIndex];
          if (sh) {
            previewTool = "shape";
            previewShape = sh;
            previewSize = brushSize;
          }
        }
      }

      return { previewTool, previewColor, previewSize, previewShape };
    }, [
      activeInner,
      hoveredOuterIndex,
      config,
      tool,
      color,
      brushSize,
      eraserSize,
      activeShape,
    ]);

    // Non-truncating top floating label pill readout
    const topLabel = useMemo((): {
      text: string;
      swatchColor?: string;
      danger?: boolean;
      muted?: boolean;
    } => {
      if (hoveredSatellite === "undo") return { text: t("playersWallDrawUndo") };
      if (hoveredSatellite === "redo") return { text: t("playersWallDrawRedo") };
      if (hoveredSatellite === "clear") {
        return confirmClear
          ? { text: t("playersWallRadialClearConfirmShort"), danger: true }
          : { text: t("playersWallRadialClearShort") };
      }
      if (hoveredSatellite === "exit") return { text: t("playersWallRadialExit") };

      if (activeInner && hoveredOuterIndex !== null) {
        if (activeInner === "brush") {
          const sz = config.brushSizes[hoveredOuterIndex];
          return {
            text: `${t("playersWallDrawBrush")} · ${sz} px`,
            swatchColor: resolveStrokeColor(color),
          };
        }
        if (activeInner === "eraser") {
          const sz = config.eraserSizes[hoveredOuterIndex];
          return { text: `${t("playersWallDrawEraser")} · ${sz} px` };
        }
        if (activeInner === "color") {
          const c = config.colorSlots[hoveredOuterIndex];
          const label =
            c === "ink"
              ? t("playersWallDrawColorInk")
              : c === "accent"
                ? t("playersWallDrawColorAccent")
                : c?.toUpperCase() ?? "";
          return { text: label, swatchColor: c ? resolveStrokeColor(c) : undefined };
        }
        if (activeInner === "shapes") {
          const sh = config.shapeSlots[hoveredOuterIndex];
          return {
            text: sh ? shapeLabel(sh) : "",
            swatchColor: resolveStrokeColor(color),
          };
        }
      }

      if (activeInner) {
        return { text: innerLabel(activeInner) };
      }

      if (tool === "eraser") {
        return { text: `${t("playersWallDrawEraser")} · ${eraserSize} px`, muted: true };
      }
      if (tool === "shape") {
        return {
          text: `${shapeLabel(activeShape)} · ${brushSize} px`,
          swatchColor: resolveStrokeColor(color),
          muted: true,
        };
      }
      return {
        text: `${t("playersWallDrawBrush")} · ${brushSize} px`,
        swatchColor: resolveStrokeColor(color),
        muted: true,
      };
    }, [
      hoveredSatellite,
      confirmClear,
      activeInner,
      hoveredOuterIndex,
      config,
      color,
      tool,
      brushSize,
      eraserSize,
      activeShape,
      innerLabel,
      shapeLabel,
      t,
    ]);

    // Centered in-place card geometry right at (cx, cy): never teleports to far edges or overlaps the wheel.
    const editorCardLayout = useMemo(() => {
      if (!editor) return null;
      const width = editor.kind === "settings" ? 280 : 248;
      const estHeight =
        editor.kind === "color"
          ? 344
          : editor.kind === "settings"
            ? 304
            : editor.kind === "shapes"
              ? 226
              : 184;
      const margin = 12;
      const left = Math.round(
        clamp(cx - width * 0.5, margin, Math.max(margin, overlayWidth - width - margin))
      );
      const top = Math.round(
        clamp(
          cy - estHeight * 0.5,
          margin,
          Math.max(margin, overlayHeight - estHeight - margin)
        )
      );
      return { left, top, width };
    }, [editor, cx, cy, overlayWidth, overlayHeight]);

    // SVG box size covers the outer ring + room for hover lift and drop shadow
    const svgHalf = radii.outerEnd + 22;
    const svgSize = svgHalf * 2;
    const innerMidR = (radii.innerStart + radii.innerEnd) * 0.5;
    const outerMidR = (radii.outerStart + radii.outerEnd) * 0.5;

    // Arc geometry for whichever outer slot is currently charging hold/dwell
    const arcSectorIndex =
      holdTarget && holdTarget.kind === activeInner
        ? holdTarget.index
        : config.editTrigger === "hover" && !editor && isEditableOuterKind(activeInner)
          ? hoveredOuterIndex
          : null;
    const arcSector =
      arcSectorIndex !== null ? outerSectors[arcSectorIndex] ?? null : null;
    const dwellArcPath = arcSector
      ? buildOuterArcPath(radii.outerEnd + 6, arcSector.startDeg, arcSector.endDeg, 3)
      : "";

    const handleSizeEditorWheel = (
      e: ReactWheelEvent<HTMLDivElement>,
      kind: "brush" | "eraser",
      index: number
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const step = e.deltaY < 0 ? 1 : -1;
      if (kind === "brush") {
        updateBrushSlot(index, (config.brushSizes[index] ?? brushSize) + step);
      } else {
        updateEraserSlot(index, (config.eraserSizes[index] ?? eraserSize) + step * 2);
      }
    };

    const hubPreviewDotPx = Math.round(
      clamp(
        hubPreview.previewTool === "eraser"
          ? 8 + hubPreview.previewSize * 0.42
          : 6 + hubPreview.previewSize * 0.62,
        6,
        Math.round(26 * config.wheelScale)
      )
    );

    return (
      <div
        ref={rootRef}
        data-wall-draw-ui="true"
        className="absolute inset-0 z-30 select-none"
        onPointerMove={handleWheelPointerMove}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.target === e.currentTarget) {
            if (editor) {
              // Dismissing an in-place editor card closes cleanly back to wall without stray marks
              onClose();
            } else if (e.button === 0 && onBackdropDrawStart) {
              onBackdropDrawStart(e);
            } else {
              onClose();
            }
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {/* Radial Wheel View (morphs cleanly into the centered editor card when editing a slot or settings) */}
        {!editor && (
          <>
            {/* Top Floating Label Pill — hugs the active wheel bounds cleanly */}
            <div
              className="rift-radial-pill pointer-events-none absolute z-35 -translate-x-1/2 -translate-y-full rounded-full px-3 py-1 bg-(--bg-elevated)/95 backdrop-blur-md border border-(--border-default) shadow-(--shadow-floating) flex items-center gap-1.5 whitespace-nowrap transition-[top] duration-150 ease-out"
              style={{
                left: cx,
                top: Math.max(36, cy - verticalExtents.top - 12),
              }}
            >
              {topLabel.swatchColor && (
                <span
                  className="size-2.5 rounded-full border border-black/20 dark:border-white/20 shrink-0"
                  style={{ backgroundColor: topLabel.swatchColor }}
                />
              )}
              <span
                className={`text-[11.5px] leading-tight font-medium ${
                  topLabel.danger
                    ? "text-tone-danger-icon"
                    : topLabel.muted
                      ? "text-(color:--text-secondary)"
                      : "text-(color:--text-primary)"
                }`}
              >
                {topLabel.text}
              </span>
            </div>

            {/* Radial Wheel Container centered at (cx, cy) */}
            <div
              className="rift-radial-wheel pointer-events-none absolute"
              style={{
                left: cx - svgHalf,
                top: cy - svgHalf,
                width: svgSize,
                height: svgSize,
              }}
            >
              <svg
                ref={wheelSvgRef}
                width={svgSize}
                height={svgSize}
                viewBox={`${-svgHalf} ${-svgHalf} ${svgSize} ${svgSize}`}
                className="overflow-visible block"
              >
                {/* Outer Sub-Ring */}
                {outerSectors.length > 0 && activeInner && (
                  <g key={activeInner} className="rift-radial-outer-ring">
                    {outerSectors.map((sector) => {
                      const i = sector.index;
                      const isHovered = hoveredOuterIndex === i;
                      const isHoldingThis =
                        holdTarget !== null &&
                        holdTarget.kind === activeInner &&
                        holdTarget.index === i;

                      let isSelected = false;
                      if (activeInner === "brush") {
                        isSelected = tool === "brush" && config.brushSizes[i] === brushSize;
                      } else if (activeInner === "eraser") {
                        isSelected =
                          tool === "eraser" && config.eraserSizes[i] === eraserSize;
                      } else if (activeInner === "color") {
                        const slotColor = config.colorSlots[i];
                        isSelected =
                          tool !== "eraser" &&
                          Boolean(slotColor) &&
                          slotColor.toLowerCase() === color.toLowerCase();
                      } else if (activeInner === "shapes") {
                        isSelected = tool === "shape" && config.shapeSlots[i] === activeShape;
                      }

                      const lift = isHovered || isHoldingThis ? 3 : 0;
                      const liftVec = polarToCartesian(lift, sector.midDeg);
                      const d = buildRoundedAnnularSectorPath(
                        radii.outerStart,
                        radii.outerEnd,
                        sector.startDeg,
                        sector.endDeg,
                        outerSectors.length >= 9 ? 1.5 : 2,
                        9 * config.wheelScale
                      );

                      return (
                        <g
                          key={i}
                          transform={
                            lift > 0
                              ? `translate(${liftVec.x.toFixed(2)} ${liftVec.y.toFixed(2)})`
                              : undefined
                          }
                          className="rift-radial-sector pointer-events-auto cursor-pointer"
                          data-hovered={isHovered || isHoldingThis || undefined}
                          data-selected={isSelected || undefined}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            longPressOpenedRef.current = false;
                            if (
                              e.button === 0 &&
                              config.editTrigger === "hold" &&
                              isEditableOuterKind(activeInner)
                            ) {
                              holdPressRef.current = {
                                kind: activeInner,
                                index: i,
                                pointerId: e.pointerId,
                              };
                              setHoldTarget({ kind: activeInner, index: i });
                              startDwellAnimation(
                                activeInner,
                                i,
                                HOLD_PRESS_LEAD_MS,
                                true
                              );
                            }
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            cancelHoldPress();
                            if (longPressOpenedRef.current) {
                              longPressOpenedRef.current = false;
                              return;
                            }
                            if (
                              config.editTrigger === "hover" &&
                              isEditableOuterKind(activeInner)
                            ) {
                              dwellSuppressedKeyRef.current = `${activeInner}:${i}`;
                            }
                            triggerOuterAction(activeInner, i, config.closeOnSelect);
                          }}
                          onContextMenu={(e) =>
                            handleOuterContextMenu(e, activeInner, i)
                          }
                        >
                          <path d={d} className="rift-radial-wedge" />
                        </g>
                      );
                    })}

                    {/* Hold / Dwell progress arc sweeping along outer rim */}
                    <path
                      ref={dwellArcRef}
                      d={dwellArcPath}
                      pathLength={1}
                      strokeDasharray="1"
                      strokeDashoffset="1"
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={3}
                      strokeLinecap="round"
                      className="pointer-events-none"
                      style={{ opacity: 0 }}
                    />
                  </g>
                )}

                {/* Inner Ring */}
                <g className="rift-radial-inner-ring">
                  {innerSectors.map((sector) => {
                    const isActiveBranch = activeInner === sector.id;
                    const isCurrentTool =
                      (sector.id === "brush" && tool === "brush") ||
                      (sector.id === "eraser" && tool === "eraser") ||
                      (sector.id === "shapes" && tool === "shape");

                    const lift = isActiveBranch ? 2.4 : 0;
                    const liftVec = polarToCartesian(lift, sector.midDeg);
                    const d = buildRoundedAnnularSectorPath(
                      radii.innerStart,
                      radii.innerEnd,
                      sector.startDeg,
                      sector.endDeg,
                      2.4,
                      9 * config.wheelScale
                    );

                    return (
                      <g
                        key={sector.id}
                        transform={
                          lift > 0
                            ? `translate(${liftVec.x.toFixed(2)} ${liftVec.y.toFixed(2)})`
                            : undefined
                        }
                        className="rift-radial-sector pointer-events-auto cursor-pointer"
                        data-hovered={isActiveBranch || undefined}
                        data-selected={isCurrentTool || undefined}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleInnerClick(sector);
                        }}
                      >
                        <path d={d} className="rift-radial-wedge" />
                      </g>
                    );
                  })}
                </g>

                {/* Larger Center Hub */}
                <g
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                  }}
                >
                  <circle
                    cx={0}
                    cy={0}
                    r={radii.hubRadius}
                    className="rift-radial-hub"
                    data-hovered={hoveredHub || undefined}
                  />
                  <circle
                    cx={0}
                    cy={0}
                    r={radii.hubRadius - 2.5}
                    fill="none"
                    stroke={
                      hubPreview.previewTool === "eraser"
                        ? "var(--text-muted)"
                        : resolveStrokeColor(hubPreview.previewColor)
                    }
                    strokeWidth={1.75}
                    strokeOpacity={0.68}
                    strokeDasharray={
                      hubPreview.previewTool === "eraser" ? "3 3" : undefined
                    }
                  />
                </g>
              </svg>

              {/* Crisp HTML Overlay for Icons, Micro-Labels & Live Hub Preview */}
              <div className="pointer-events-none absolute inset-0">
                {/* Inner ring icons + micro-labels */}
                {innerSectors.map((sector) => {
                  const isActiveBranch = activeInner === sector.id;
                  const isCurrentTool =
                    (sector.id === "brush" && tool === "brush") ||
                    (sector.id === "eraser" && tool === "eraser") ||
                    (sector.id === "shapes" && tool === "shape");
                  const pos = polarToCartesian(
                    innerMidR + (isActiveBranch ? 2.4 : 0),
                    sector.midDeg
                  );

                  return (
                    <div
                      key={sector.id}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center gap-0.5 transition-colors duration-100 ${
                        isCurrentTool
                          ? "text-accent-text"
                          : isActiveBranch
                            ? "text-(color:--text-primary)"
                            : "text-(color:--text-secondary)"
                      }`}
                      style={{ left: svgHalf + pos.x, top: svgHalf + pos.y }}
                    >
                      {sector.id === "brush" && <PaintBrush className="size-[17px]" />}
                      {sector.id === "eraser" && <Eraser className="size-[17px]" />}
                      {sector.id === "shapes" &&
                        (tool === "shape" ? (
                          <ShapeGlyph kind={activeShape} className="size-[17px]" />
                        ) : (
                          <ShapesHubIcon className="size-[17px]" />
                        ))}
                      {sector.id === "color" && (
                        <span
                          className="size-[17px] rounded-full border-2 border-(--bg-elevated) shadow-[0_0_0_1.4px_var(--border-strong)]"
                          style={{ backgroundColor: resolveStrokeColor(color) }}
                        />
                      )}
                      {sector.id === "settings" && <Settings className="size-[17px]" />}
                      <span
                        className={`text-[9px] leading-none font-medium tracking-tight ${
                          isCurrentTool
                            ? "text-accent-text/90"
                            : isActiveBranch
                              ? "text-(color:--text-primary)/90"
                              : "text-(color:--text-muted)"
                        }`}
                      >
                        {innerLabel(sector.id)}
                      </span>
                    </div>
                  );
                })}

                {/* Outer ring content */}
                {outerSectors.length > 0 &&
                  activeInner &&
                  outerSectors.map((sector) => {
                    const i = sector.index;
                    const isHovered = hoveredOuterIndex === i;
                    const isHoldingThis =
                      holdTarget !== null &&
                      holdTarget.kind === activeInner &&
                      holdTarget.index === i;
                    const lift = isHovered || isHoldingThis ? 3 : 0;
                    const pos = polarToCartesian(outerMidR + lift, sector.midDeg);

                    if (activeInner === "brush") {
                      const sz = config.brushSizes[i];
                      if (sz === undefined) return null;
                      const dotPx = Math.round(clamp(4 + sz * 0.48, 5, 19));
                      const selected = tool === "brush" && sz === brushSize;
                      return (
                        <div
                          key={i}
                          className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center gap-0.5"
                          style={{ left: svgHalf + pos.x, top: svgHalf + pos.y }}
                        >
                          <span
                            className="rounded-full shrink-0 border border-black/15 dark:border-white/15"
                            style={{
                              width: dotPx,
                              height: dotPx,
                              backgroundColor: resolveStrokeColor(color),
                            }}
                          />
                          <span
                            className={`font-mono text-[10px] leading-none tabular-nums ${
                              selected
                                ? "text-accent-text font-semibold"
                                : "text-(color:--text-muted)"
                            }`}
                          >
                            {sz}
                          </span>
                        </div>
                      );
                    }

                    if (activeInner === "eraser") {
                      const sz = config.eraserSizes[i];
                      if (sz === undefined) return null;
                      const dotPx = Math.round(clamp(7 + sz * 0.28, 8, 20));
                      const selected = tool === "eraser" && sz === eraserSize;
                      return (
                        <div
                          key={i}
                          className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center gap-0.5"
                          style={{ left: svgHalf + pos.x, top: svgHalf + pos.y }}
                        >
                          <span
                            className={`rounded-full shrink-0 border-[1.5px] border-dashed ${
                              selected
                                ? "border-accent-text"
                                : "border-(color:--text-primary)/80"
                            }`}
                            style={{ width: dotPx, height: dotPx }}
                          />
                          <span
                            className={`font-mono text-[10px] leading-none tabular-nums ${
                              selected
                                ? "text-accent-text font-semibold"
                                : "text-(color:--text-muted)"
                            }`}
                          >
                            {sz}
                          </span>
                        </div>
                      );
                    }

                    if (activeInner === "color") {
                      const c = config.colorSlots[i];
                      if (!c) return null;
                      const selected =
                        tool !== "eraser" && c.toLowerCase() === color.toLowerCase();
                      const swatchPx = outerSectors.length >= 9 ? 18 : 22;
                      return (
                        <div
                          key={i}
                          className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
                          style={{ left: svgHalf + pos.x, top: svgHalf + pos.y }}
                        >
                          <span
                            className={`rounded-full border border-black/20 dark:border-white/20 flex items-center justify-center transition-transform ${
                              selected
                                ? "scale-110 ring-[2px] ring-ink ring-offset-[2px] ring-offset-(color:--bg-elevated)"
                                : ""
                            }`}
                            style={{
                              width: swatchPx,
                              height: swatchPx,
                              backgroundColor: resolveStrokeColor(c),
                            }}
                          />
                        </div>
                      );
                    }

                    if (activeInner === "shapes") {
                      const kind = config.shapeSlots[i];
                      if (!kind) return null;
                      const selected = tool === "shape" && kind === activeShape;
                      return (
                        <div
                          key={i}
                          className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center ${
                            selected
                              ? "text-accent-text"
                              : isHovered
                                ? "text-(color:--text-primary)"
                                : "text-(color:--text-secondary)"
                          }`}
                          style={{ left: svgHalf + pos.x, top: svgHalf + pos.y }}
                        >
                          <ShapeGlyph kind={kind} className="size-[19px]" />
                        </div>
                      );
                    }

                    return null;
                  })}

                {/* Center hub live brush / eraser / shape preview */}
                <div
                  className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center gap-1"
                  style={{
                    left: svgHalf,
                    top: svgHalf,
                    width: radii.hubRadius * 1.75,
                    height: radii.hubRadius * 1.75,
                  }}
                >
                  <div className="flex items-center justify-center h-[26px]">
                    {hubPreview.previewTool === "eraser" ? (
                      <span
                        className="rounded-full border-[1.5px] border-dashed border-(color:--text-primary)/85 transition-all duration-100"
                        style={{
                          width: hubPreviewDotPx,
                          height: hubPreviewDotPx,
                        }}
                      />
                    ) : hubPreview.previewTool === "shape" ? (
                      <ShapeGlyph
                        kind={hubPreview.previewShape}
                        className="size-[21px] transition-colors duration-100"
                        style={{ color: resolveStrokeColor(hubPreview.previewColor) }}
                      />
                    ) : (
                      <span
                        className="rounded-full border border-black/15 dark:border-white/15 transition-all duration-100"
                        style={{
                          width: hubPreviewDotPx,
                          height: hubPreviewDotPx,
                          backgroundColor: resolveStrokeColor(hubPreview.previewColor),
                        }}
                      />
                    )}
                  </div>
                  <span className="font-mono text-[10px] leading-none tabular-nums font-medium text-(color:--text-secondary)">
                    {hubPreview.previewSize} px
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom Satellite Quick Actions Bar — hugs wheel cleanly */}
            {config.showActions && (
              <div
                data-radial-satellites="true"
                className="rift-radial-pill absolute z-35 -translate-x-1/2 rounded-full p-1 bg-(--bg-elevated)/95 backdrop-blur-md border border-(--border-default) shadow-(--shadow-floating) flex items-center gap-0.5 transition-[top] duration-150 ease-out"
                style={{
                  left: cx,
                  top: Math.min(overlayHeight - 44, cy + verticalExtents.bottom + 12),
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseLeave={() => {
                  setHoveredSatellite(null);
                  setConfirmClear(false);
                }}
              >
                <button
                  type="button"
                  disabled={!canUndo}
                  onMouseEnter={() => setHoveredSatellite("undo")}
                  onMouseLeave={() => setHoveredSatellite(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canUndo) onUndo();
                  }}
                  className="size-8 rounded-full flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-(--bg-selected) disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
                  aria-label={t("playersWallDrawUndo")}
                >
                  <RotateCcw className="size-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onMouseEnter={() => setHoveredSatellite("redo")}
                  onMouseLeave={() => setHoveredSatellite(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (canRedo) onRedo();
                  }}
                  className="size-8 rounded-full flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-(--bg-selected) disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
                  aria-label={t("playersWallDrawRedo")}
                >
                  <RotateCw className="size-3.5" />
                </button>

                <div className="w-px h-4 bg-(--border-subtle) mx-0.5" />

                <button
                  type="button"
                  disabled={!hasStrokes}
                  onMouseEnter={() => setHoveredSatellite("clear")}
                  onMouseLeave={() => {
                    setHoveredSatellite(null);
                    setConfirmClear(false);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!hasStrokes) return;
                    if (!confirmClear) {
                      setConfirmClear(true);
                      return;
                    }
                    setConfirmClear(false);
                    onClear();
                  }}
                  className={`size-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 disabled:pointer-events-none cursor-pointer ${
                    confirmClear
                      ? "bg-danger/25 text-tone-danger-icon ring-1 ring-tone-danger-icon/60"
                      : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-(--bg-selected)"
                  }`}
                  aria-label={
                    confirmClear
                      ? t("playersWallDrawClearConfirm")
                      : t("playersWallDrawClear")
                  }
                >
                  {confirmClear ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Trash2 className="size-3.5" />
                  )}
                </button>

                {drawPinned && (
                  <>
                    <div className="w-px h-4 bg-(--border-subtle) mx-0.5" />
                    <button
                      type="button"
                      onMouseEnter={() => setHoveredSatellite("exit")}
                      onMouseLeave={() => setHoveredSatellite(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onExitDrawMode();
                        onClose();
                      }}
                      className="size-8 rounded-full flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-(--bg-selected) transition-colors cursor-pointer"
                      aria-label={t("playersWallRadialExit")}
                    >
                      <X className="size-3.5" />
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}

        {/* In-Place Centered Slot Editor / Settings Card (replaces wheel cleanly right at (cx, cy)) */}
        {editor && editorCardLayout && (
          <div
            data-wall-draw-ui="true"
            data-radial-popover="true"
            className="rift-radial-card absolute z-40 rounded-2xl bg-(--bg-elevated)/96 backdrop-blur-md border border-(--border-default) shadow-(--shadow-popover) p-3.5 max-h-[calc(100%-24px)] overflow-y-auto"
            style={{
              left: editorCardLayout.left,
              top: editorCardLayout.top,
              width: editorCardLayout.width,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Brush / Eraser Size Slot Editor */}
            {(editor.kind === "brush" || editor.kind === "eraser") &&
              (() => {
                const isEraser = editor.kind === "eraser";
                const slots = isEraser ? config.eraserSizes : config.brushSizes;
                const safeIdx = clamp(editor.index, 0, Math.max(0, slots.length - 1));
                const currentVal = slots[safeIdx] ?? (isEraser ? eraserSize : brushSize);
                const min = isEraser ? MIN_ERASER_SIZE : MIN_BRUSH_SIZE;
                const max = isEraser ? MAX_ERASER_SIZE : MAX_BRUSH_SIZE;
                const previewPx = Math.round(
                  clamp(isEraser ? currentVal * 0.7 : currentVal * 0.9, 6, 30)
                );

                return (
                  <div
                    className="space-y-3"
                    onWheel={(e) =>
                      handleSizeEditorWheel(
                        e,
                        editor.kind as "brush" | "eraser",
                        safeIdx
                      )
                    }
                  >
                    <EditorCardHeader
                      title={
                        isEraser
                          ? t("playersWallDrawEraserSize")
                          : t("playersWallDrawSize")
                      }
                      onBack={returnToWheel}
                      onClose={onClose}
                    />

                    {/* Interactive slot switcher strip */}
                    <div className="flex flex-wrap items-center justify-center gap-1 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) p-1">
                      {slots.map((sz, idx) => {
                        const isCurrent = idx === safeIdx;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setEditor({ kind: editor.kind, index: idx });
                              if (isEraser) onLiveEraserSizeChange(sz);
                              else onLiveBrushSizeChange(sz);
                            }}
                            className={`h-7 min-w-[34px] px-1.5 rounded-lg font-mono text-[11px] tabular-nums transition-colors cursor-pointer ${
                              isCurrent
                                ? "bg-(--bg-selected) text-accent-text font-semibold ring-1 ring-(--border-strong)"
                                : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.05]"
                            }`}
                            aria-pressed={isCurrent}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="size-10 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) flex items-center justify-center shrink-0">
                        <span
                          className={`rounded-full ${
                            isEraser
                              ? "border-[1.5px] border-dashed border-(color:--text-primary)"
                              : "border border-black/15 dark:border-white/15"
                          }`}
                          style={{
                            width: previewPx,
                            height: previewPx,
                            backgroundColor: isEraser
                              ? "transparent"
                              : resolveStrokeColor(color),
                          }}
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={currentVal <= min}
                          onClick={() =>
                            isEraser
                              ? updateEraserSlot(safeIdx, currentVal - 1)
                              : updateBrushSlot(safeIdx, currentVal - 1)
                          }
                          className="size-8 rounded-lg bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) disabled:opacity-35 transition-colors cursor-pointer"
                          aria-label="-"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="w-12 text-center font-mono text-[12.5px] tabular-nums font-medium text-(color:--text-primary)">
                          {currentVal} px
                        </span>
                        <button
                          type="button"
                          disabled={currentVal >= max}
                          onClick={() =>
                            isEraser
                              ? updateEraserSlot(safeIdx, currentVal + 1)
                              : updateBrushSlot(safeIdx, currentVal + 1)
                          }
                          className="size-8 rounded-lg bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) flex items-center justify-center text-(color:--text-secondary) hover:text-(color:--text-primary) disabled:opacity-35 transition-colors cursor-pointer"
                          aria-label="+"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                    </div>

                    <RangeSlider
                      value={currentVal}
                      min={min}
                      max={max}
                      step={1}
                      ariaLabel={
                        isEraser
                          ? t("playersWallDrawEraserSize")
                          : t("playersWallDrawSize")
                      }
                      onChange={(next) =>
                        isEraser
                          ? updateEraserSlot(safeIdx, next)
                          : updateBrushSlot(safeIdx, next)
                      }
                    />
                  </div>
                );
              })()}

            {/* Color Slot Editor */}
            {editor.kind === "color" && (
              <RadialColorEditor
                slots={config.colorSlots}
                activeIndex={clamp(
                  editor.index,
                  0,
                  Math.max(0, config.colorSlots.length - 1)
                )}
                onSelectSlot={(idx) => {
                  setEditor({ kind: "color", index: idx });
                  const nextC = config.colorSlots[idx];
                  if (nextC) onLiveColorChange(nextC);
                }}
                onChange={(next) => updateColorSlot(editor.index, next)}
                onBack={returnToWheel}
                onClose={onClose}
              />
            )}

            {/* Shape Slot Editor */}
            {editor.kind === "shapes" &&
              (() => {
                const safeIdx = clamp(
                  editor.index,
                  0,
                  Math.max(0, config.shapeSlots.length - 1)
                );
                const currentShape = config.shapeSlots[safeIdx] ?? activeShape;
                const displayLabel = shapeLabel(hoveredShapeChoice ?? currentShape);

                return (
                  <div className="space-y-2.5">
                    <EditorCardHeader
                      title={t("playersWallRadialShapeSlot")}
                      onBack={returnToWheel}
                      onClose={onClose}
                    />

                    {/* Interactive shape slot switcher strip */}
                    <div className="flex flex-wrap items-center justify-center gap-1 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) p-1">
                      {config.shapeSlots.map((kind, idx) => {
                        const isCurrent = idx === safeIdx;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setEditor({ kind: "shapes", index: idx });
                              onSelectShape(kind);
                            }}
                            className={`size-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                              isCurrent
                                ? "bg-(--bg-selected) text-accent-text ring-1 ring-(--border-strong)"
                                : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.05]"
                            }`}
                            aria-label={shapeLabel(kind)}
                            aria-pressed={isCurrent}
                          >
                            <ShapeGlyph kind={kind} className="size-3.5" />
                          </button>
                        );
                      })}
                    </div>

                    {/* 4x2 shape choice grid */}
                    <div className="grid grid-cols-4 gap-1.5">
                      {WALL_SHAPE_KINDS.map((kind) => {
                        const selected = currentShape === kind;
                        return (
                          <button
                            key={kind}
                            type="button"
                            title={shapeLabel(kind)}
                            aria-label={shapeLabel(kind)}
                            aria-pressed={selected}
                            onMouseEnter={() => setHoveredShapeChoice(kind)}
                            onMouseLeave={() => setHoveredShapeChoice(null)}
                            onClick={() => updateShapeSlot(safeIdx, kind)}
                            className={`h-10 rounded-xl border flex flex-col items-center justify-center transition-colors cursor-pointer ${
                              selected
                                ? "bg-(--bg-selected) border-(--border-strong) text-accent-text"
                                : "bg-(--bg-control) border-(--border-subtle) text-(color:--text-secondary) hover:text-(color:--text-primary) hover:border-(--border-default)"
                            }`}
                          >
                            <ShapeGlyph kind={kind} className="size-[18px]" />
                          </button>
                        );
                      })}
                    </div>

                    <div className="text-center text-[11px] font-medium text-(color:--text-muted)">
                      {displayLabel}
                    </div>
                  </div>
                );
              })()}

            {/* Compact Two-Tab Radial Menu Settings */}
            {editor.kind === "settings" && (
              <div className="space-y-3">
                <EditorCardHeader
                  title={t("playersWallRadialSettingsTitle")}
                  onBack={returnToWheel}
                  onClose={onClose}
                />

                {/* Segmented tabs: segments | controls */}
                <div className="grid grid-cols-2 p-0.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle)">
                  {(
                    [
                      { id: "segments", key: "playersWallRadialSegmentsCount" },
                      { id: "controls", key: "playersWallRadialControls" },
                    ] as const
                  ).map((tab) => {
                    const active = settingsTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSettingsTab(tab.id)}
                        className={`h-7 rounded-[9px] text-[11.5px] font-medium transition-colors cursor-pointer ${
                          active
                            ? "bg-(--bg-selected) text-(color:--text-primary) shadow-xs"
                            : "text-(color:--text-muted) hover:text-(color:--text-secondary)"
                        }`}
                      >
                        {t(tab.key)}
                      </button>
                    );
                  })}
                </div>

                {settingsTab === "segments" ? (
                  <div className="space-y-2.5">
                    <div className="space-y-1.5">
                      <CountStepperRow
                        label={t("playersWallDrawBrush")}
                        value={config.brushSizes.length}
                        min={MIN_SIZE_SLOTS}
                        max={MAX_SIZE_SLOTS}
                        onChange={(n) =>
                          onConfigChange({
                            ...config,
                            brushSizes: resizeBrushSizes(config.brushSizes, n),
                          })
                        }
                      />
                      <CountStepperRow
                        label={t("playersWallRadialColor")}
                        value={config.colorSlots.length}
                        min={MIN_COLOR_SLOTS}
                        max={MAX_COLOR_SLOTS}
                        onChange={(n) =>
                          onConfigChange({
                            ...config,
                            colorSlots: resizeColorSlots(config.colorSlots, n),
                          })
                        }
                      />
                      <CountStepperRow
                        label={t("playersWallDrawEraser")}
                        value={config.eraserSizes.length}
                        min={MIN_SIZE_SLOTS}
                        max={MAX_SIZE_SLOTS}
                        onChange={(n) =>
                          onConfigChange({
                            ...config,
                            eraserSizes: resizeEraserSizes(config.eraserSizes, n),
                          })
                        }
                      />
                      {config.showShapes && (
                        <CountStepperRow
                          label={t("playersWallRadialShapes")}
                          value={config.shapeSlots.length}
                          min={MIN_SHAPE_SLOTS}
                          max={MAX_SHAPE_SLOTS}
                          onChange={(n) =>
                            onConfigChange({
                              ...config,
                              shapeSlots: resizeShapeSlots(config.shapeSlots, n),
                            })
                          }
                        />
                      )}
                    </div>

                    <div className="h-px bg-(--border-subtle)" />

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] text-(color:--text-secondary)">
                          {t("playersWallRadialShowShapes")}
                        </span>
                        <Switch
                          checked={config.showShapes}
                          onChange={(checked) =>
                            onConfigChange({ ...config, showShapes: checked })
                          }
                          ariaLabel={t("playersWallRadialShowShapes")}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] text-(color:--text-secondary)">
                          {t("playersWallRadialShowActions")}
                        </span>
                        <Switch
                          checked={config.showActions}
                          onChange={(checked) =>
                            onConfigChange({ ...config, showActions: checked })
                          }
                          ariaLabel={t("playersWallRadialShowActions")}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] text-(color:--text-secondary)">
                          {t("playersWallRadialSize")}
                        </span>
                        <div className="inline-flex items-center p-0.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle)">
                          {(
                            [
                              { scale: WHEEL_SCALES[0], key: "playersWallRadialSizeSm" },
                              { scale: WHEEL_SCALES[1], key: "playersWallRadialSizeMd" },
                              { scale: WHEEL_SCALES[2], key: "playersWallRadialSizeLg" },
                            ] as const
                          ).map(({ scale, key }) => {
                            const active = Math.abs(config.wheelScale - scale) < 0.03;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() =>
                                  onConfigChange({ ...config, wheelScale: scale })
                                }
                                className={`h-6 px-2 rounded-[6px] text-[11px] leading-none font-medium transition-colors cursor-pointer ${
                                  active
                                    ? "bg-(--bg-selected) text-(color:--text-primary)"
                                    : "text-(color:--text-muted) hover:text-(color:--text-secondary)"
                                }`}
                              >
                                {t(key)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] text-(color:--text-secondary)">
                        {t("playersWallRadialHoldKey")}
                      </span>
                      <div className="inline-flex items-center p-0.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle)">
                        {(
                          [
                            { id: "space", label: "Space" },
                            { id: "tab", label: "Tab" },
                            { id: "off", label: t("playersWallRadialOff") },
                          ] as const
                        ).map((opt) => {
                          const active = config.holdKey === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                onConfigChange({
                                  ...config,
                                  holdKey: opt.id as RadialHoldKey,
                                })
                              }
                              className={`h-6 px-2 rounded-[6px] text-[11px] leading-none font-medium transition-colors cursor-pointer ${
                                active
                                  ? "bg-(--bg-selected) text-(color:--text-primary)"
                                  : "text-(color:--text-muted) hover:text-(color:--text-secondary)"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] text-(color:--text-secondary)">
                        {t("playersWallRadialEditTrigger")}
                      </span>
                      <div className="inline-flex items-center p-0.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle)">
                        {(
                          [
                            { id: "hold", key: "playersWallRadialEditHold" },
                            { id: "hover", key: "playersWallRadialEditHover" },
                          ] as const
                        ).map((opt) => {
                          const active = config.editTrigger === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                onConfigChange({
                                  ...config,
                                  editTrigger: opt.id as RadialEditTrigger,
                                })
                              }
                              className={`h-6 px-2 rounded-[6px] text-[11px] leading-none font-medium transition-colors cursor-pointer ${
                                active
                                  ? "bg-(--bg-selected) text-(color:--text-primary)"
                                  : "text-(color:--text-muted) hover:text-(color:--text-secondary)"
                              }`}
                            >
                              {t(opt.key)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-(color:--text-secondary)">
                          {t("playersWallRadialDwellDelay")}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-(color:--text-muted)">
                          {config.dwellMs} ms
                        </span>
                      </div>
                      <RangeSlider
                        value={config.dwellMs}
                        min={MIN_DWELL_MS}
                        max={MAX_DWELL_MS}
                        step={50}
                        ariaLabel={t("playersWallRadialDwellDelay")}
                        onChange={(ms) =>
                          onConfigChange({ ...config, dwellMs: clampDwellMs(ms) })
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] text-(color:--text-secondary)">
                        {t("playersWallRadialCloseOnSelect")}
                      </span>
                      <Switch
                        checked={config.closeOnSelect}
                        onChange={(checked) =>
                          onConfigChange({ ...config, closeOnSelect: checked })
                        }
                        ariaLabel={t("playersWallRadialCloseOnSelect")}
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onConfigChange({
                      ...DEFAULT_RADIAL_CONFIG,
                      brushSizes: [...DEFAULT_RADIAL_CONFIG.brushSizes],
                      colorSlots: [...DEFAULT_RADIAL_CONFIG.colorSlots],
                      eraserSizes: [...DEFAULT_RADIAL_CONFIG.eraserSizes],
                      shapeSlots: [...DEFAULT_RADIAL_CONFIG.shapeSlots],
                    })
                  }
                  className="w-full h-7.5 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) text-[11.5px] font-medium text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="size-3" />
                  <span>{t("playersWallRadialReset")}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);
