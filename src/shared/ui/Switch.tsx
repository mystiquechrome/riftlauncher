interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /** "subtle" lowers saturation in dense lists so primary actions keep visual focus */
  tone?: "solid" | "subtle";
}

export function Switch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  tone = "solid",
}: SwitchProps) {
  if (tone === "subtle") {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-[2px] border transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
          checked
            ? "bg-accent/30 border-accent-text/45 hover:bg-accent/40"
            : "bg-ink/[0.06] border-(--border-default) hover:bg-ink/[0.11]"
        }`}
      >
        <span
          className={`block h-[12px] w-[12px] rounded-full transition-all duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            checked
              ? "translate-x-[14px] bg-accent-text"
              : "translate-x-0 bg-ink/45"
          }`}
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        checked
          ? "bg-accent"
          : "bg-ink/[0.15] hover:bg-ink/[0.22]"
      }`}
    >
      <span
        className={`block h-[14px] w-[14px] rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.28)] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          checked ? "translate-x-[14px] bg-on-accent" : "translate-x-0 bg-(--bg-elevated) dark:bg-(color:--text-primary)"
        }`}
      />
    </button>
  );
}
