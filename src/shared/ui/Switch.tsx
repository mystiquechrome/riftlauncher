interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /** "subtle" slightly softens the active fill in dense lists and inherited settings */
  tone?: "solid" | "subtle";
}

export function Switch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  tone = "solid",
}: SwitchProps) {
  const isSubtle = tone === "subtle";

  const trackCls = checked
    ? isSubtle
      ? "bg-play/80 hover:bg-play/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),inset_0_-1px_0_rgba(0,0,0,0.14)] light:bg-play/90 light:hover:bg-play light:shadow-[inset_0_0_0_1px_rgba(52,64,20,0.24),inset_0_1px_0_rgba(255,255,255,0.24)]"
      : "bg-play hover:bg-play-hover shadow-[inset_0_1px_0_rgba(255,255,255,0.24),inset_0_-1px_0_rgba(0,0,0,0.12)] light:shadow-[inset_0_0_0_1px_rgba(52,64,20,0.24),inset_0_1px_0_rgba(255,255,255,0.28)]"
    : "bg-ink/[0.14] hover:bg-ink/[0.19] shadow-[inset_0_1px_1.5px_rgba(0,0,0,0.28)] light:bg-ink/[0.16] light:hover:bg-ink/[0.22] light:shadow-[inset_0_1px_1.5px_rgba(20,20,20,0.13)]";

  const thumbCls = checked
    ? `${isSubtle ? "bg-on-play/90" : "bg-on-play"} shadow-[0_1px_2px_rgba(0,0,0,0.22)]`
    : "bg-[#dedede] light:bg-white shadow-[0_1px_2.5px_rgba(0,0,0,0.34)] light:shadow-[0_1px_2.5px_rgba(20,20,20,0.22),0_0_0_0.5px_rgba(20,20,20,0.08)]";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-[2px] transition-[background-color,box-shadow] duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${trackCls}`}
    >
      <span
        style={{
          transform: checked ? "translate3d(14px, 0, 0)" : "translate3d(0, 0, 0)",
          transition:
            "transform 200ms cubic-bezier(0.4, 0, 0.2, 1), background-color 200ms cubic-bezier(0.4, 0, 0.2, 1), box-shadow 200ms cubic-bezier(0.4, 0, 0.2, 1)",
        }}
        className={`block h-[14px] w-[14px] rounded-full will-change-transform ${thumbCls}`}
      />
    </button>
  );
}
