import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Search, X } from "@/shared/ui/icons";
import { useT } from "@/app/store";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InstancePickerDialog, InstancePickerTrigger } from "./InstancePickerDialog";

interface PickerOption<Value extends string> {
  value: Value;
  label: string;
  icon?: ReactNode;
  detail?: string;
  disabled?: boolean;
}

interface OptionPickerProps<Value extends string> {
  label: string;
  icon: ReactNode;
  options: PickerOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  disabled?: boolean;
  searchable?: boolean;
}

export function InstanceOptionPicker<Value extends string>({
  label, icon, options, value, onChange, disabled, searchable,
}: OptionPickerProps<Value>) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value) ?? options[0];

  return (
    <div>
      <InstancePickerTrigger
        label={label}
        icon={icon}
        value={
          <span className="inline-flex max-w-full items-center gap-2 align-middle">
            {selected?.icon}
            <span className="truncate font-medium">{selected?.label}</span>
          </span>
        }
        open={open}
        onOpen={() => setOpen(true)}
        disabled={disabled}
      />
      {open && (
        <OptionDialog
          label={label}
          options={options}
          value={selected?.value ?? value}
          searchable={searchable}
          onSelect={(nextValue) => {
            onChange(nextValue);
            setOpen(false);
          }}
          onDismiss={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function OptionDialog<Value extends string>({
  label, options, value, searchable, onSelect, onDismiss,
}: Pick<OptionPickerProps<Value>, "label" | "options" | "value" | "searchable"> & {
  onSelect: (value: Value) => void;
  onDismiss: () => void;
}) {
  const { t } = useT();
  const [search, setSearch] = useState("");
  const [focusedValue, setFocusedValue] = useState(value);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();
  const results = options.filter((option) => option.label.toLowerCase().includes(query));
  const enabled = results.filter((option) => !option.disabled);
  const tabOption = enabled.find((option) => option.value === focusedValue) ?? enabled[0];

  const handleListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;

    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    event.preventDefault();

    switch (event.key) {
      case "ArrowDown": buttons[index + 1]?.focus(); break;
      case "ArrowUp": buttons[index - 1]?.focus(); break;
      case "Home": buttons[0]?.focus(); break;
      case "End": buttons.at(-1)?.focus(); break;
    }
  };

  return (
    <InstancePickerDialog
      title={label}
      onDismiss={onDismiss}
      className={searchable ? "h-[min(360px,calc(76dvh/var(--app-preview-ratio,1)))]" : undefined}
      controls={searchable && (
        <div className="flex h-9 items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-recessed) px-2.5 transition-colors">
          <Search aria-hidden="true" className="size-3.5 shrink-0 text-(color:--text-muted)" />
          <input
            ref={searchRef}
            data-picker-focus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                listRef.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
              } else if (event.key === "Enter" && tabOption) {
                event.preventDefault();
                const exact = query && enabled.find((option) => option.value.toLowerCase() === query);
                onSelect(exact ? exact.value : tabOption.value);
              }
            }}
            aria-label={t("searchVersion")}
            placeholder={t("searchVersion")}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus-visible:outline-none"
          />
          {search && (
            <button
              type="button"
              aria-label={t("clear")}
              className="cursor-pointer rounded text-(color:--text-muted) hover:text-(color:--text-primary)"
              onClick={() => {
                setSearch("");
                searchRef.current?.focus();
              }}
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      )}
    >
      <ScrollArea className={`min-h-0 border-t border-(--border-subtle) bg-(--bg-recessed) ${searchable ? "flex-1" : "flex-auto"}`}>
        {results.length ? (
          <div ref={listRef} role="listbox" aria-label={label} onKeyDown={handleListKey} className="space-y-0.5 p-2">
            {results.map((option) => {
              const active = option.value === value;
              const tabbable = option === tabOption;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  disabled={option.disabled}
                  tabIndex={tabbable ? 0 : -1}
                  data-picker-focus={!searchable && tabbable ? "" : undefined}
                  onFocus={() => setFocusedValue(option.value)}
                  onClick={() => onSelect(option.value)}
                  className={`flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] focus-visible:-outline-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${active ? "bg-(--bg-selected) text-(color:--text-primary)" : "text-(color:--text-secondary) enabled:hover:bg-ink/[0.055]"}`}
                >
                  <span aria-hidden="true" className="flex w-3.5 shrink-0 items-center">{active && <Check className="size-3.5" />}</span>
                  {option.icon}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{option.label}</span>
                    {option.detail && <span className="block text-[11px] text-(color:--text-muted)">{option.detail}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p role="status" className="p-4 text-center text-[13px] text-(color:--text-muted)">{t("nothingFound")}</p>
        )}
      </ScrollArea>
    </InstancePickerDialog>
  );
}
