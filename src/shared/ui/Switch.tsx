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
      ? "bg-switch-on/80 hover:bg-switch-on/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_-1px_0_rgba(0,0,0,0.14)] light:bg-switch-on/82 light:hover:bg-switch-on light:shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_0_0_1px_rgba(0,0,0,0.12)]"
      : "bg-switch-on hover:bg-switch-on-hover shadow-[inset_0_1px_0_rgba(255,255,255,0.16),inset_0_-1px_0_rgba(0,0,0,0.14)] light:shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_0_0_1px_rgba(0,0,0,0.14)]"
    : "bg-ink/[0.14] hover:bg-ink/[0.19] shadow-[inset_0_1px_1.5px_rgba(0,0,0,0.28)] light:bg-ink/[0.16] light:hover:bg-ink/[0.22] light:shadow-[inset_0_1px_1.5px_rgba(20,20,20,0.13)]";

  const thumbCls = checked
    ? `${isSubtle ? "bg-on-switch/95" : "bg-on-switch"} shadow-[0_1px_2.5px_rgba(0,0,0,0.24)]`
    : "bg-[#dedede] light:bg-white shadow-[0_1px_2.5px_rgba(0,0,0,0.34)] light:shadow-[0_1px_2.5px_rgba(20,20,20,0.22),0_0_0_0.5px_rgba(20,20,20,0.08)]";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-[2px] transition-[background-color,box-shadow] duration-(--motion-quick) ease-(--ease-arrive) cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${trackCls}`}
    >
      <span
        className={`block h-[14px] w-[14px] rounded-full transition-[translate,background-color,box-shadow] duration-(--motion-quick) ease-(--ease-arrive) ${
          checked ? "translate-x-[14px]" : "translate-x-0"
        } ${thumbCls}`}
      />
    </button>
  );
}
