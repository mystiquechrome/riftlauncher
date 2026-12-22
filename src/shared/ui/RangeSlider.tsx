interface RangeSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  ariaLabel?: string;
  /** Optional [min, max] recommended sub-range highlighted on the track. */
  recommendedRange?: [number, number];
}

export function RangeSlider({
  value,
  min,
  max,
  step = 1,
  onChange,
  ariaLabel,
  recommendedRange,
}: RangeSliderProps) {
  const clamped = Math.min(max, Math.max(min, value));
  const span = Math.max(1, max - min);
  const percent = max > min ? ((clamped - min) / span) * 100 : 0;

  let recStartPct = 0;
  let recWidthPct = 0;
  if (recommendedRange && max > min) {
    const rMin = Math.min(max, Math.max(min, recommendedRange[0]));
    const rMax = Math.min(max, Math.max(rMin, recommendedRange[1]));
    recStartPct = ((rMin - min) / span) * 100;
    recWidthPct = ((rMax - rMin) / span) * 100;
  }

  return (
    <div className="relative h-5 flex items-center select-none group">
      {/* Recessed track */}
      <div className="relative w-full h-[4px] rounded-full bg-ink/[0.11] overflow-hidden">
        {recWidthPct > 0 && (
          <div
            aria-hidden="true"
            className="absolute top-0 bottom-0 bg-accent-text/35"
            style={{ left: `${recStartPct}%`, width: `${recWidthPct}%` }}
          />
        )}
        <div
          className="relative h-full rounded-full bg-ink/75 group-hover:bg-ink/90 transition-colors"
          style={{ width: `${percent}%` }}
        />
      </div>

      {/* Custom tactile thumb */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-(color:--text-primary) border border-(--bg-panel)/50 shadow-[0_1px_4px_rgba(0,0,0,0.35)] transition-transform duration-100 group-hover:scale-110 group-active:scale-105"
        style={{ left: `${percent}%` }}
      />

      {/* Native accessible range overlay */}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      />
    </div>
  );
}
