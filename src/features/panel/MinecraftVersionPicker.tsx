import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Box, Check, RefreshCw, Search, X } from "@/shared/ui/icons";
import { useT } from "@/app/store";
import type { MinecraftVersionSummary } from "@/shared/types";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InstancePickerDialog, InstancePickerTrigger, pickerIconButton } from "./InstancePickerDialog";

const VERSION_TYPES = [
  { id: "release", filter: "releases", label: "versionRelease" },
  { id: "snapshot", filter: "snapshots", label: "versionSnapshot" },
  { id: "old_beta", filter: "betas", label: "versionBeta" },
  { id: "old_alpha", filter: "alphas", label: "versionAlpha" },
] as const;

interface PickerProps {
  versions: MinecraftVersionSummary[];
  selected?: MinecraftVersionSummary;
  isLoading: boolean;
  onRefresh: () => Promise<void>;
  onSelect: (version: string) => void;
}

export function MinecraftVersionPicker(props: PickerProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { selected, isLoading } = props;
  const versionType = VERSION_TYPES.find((type) => type.id === selected?.releaseType);

  return (
    <div>
      <InstancePickerTrigger
        label={t("minecraftVersion")}
        icon={<Box className="size-4" />}
        open={open}
        onOpen={() => setOpen(true)}
        tall
        value={
          <>
            <span className="block truncate font-medium">{selected?.id ?? t(isLoading ? "loaderLoading" : "chooseVersion")}</span>
            {versionType && (
              <span className="block text-[11px] text-(color:--text-muted)">
                {t(selected?.isLatestRelease ? "latestRelease" : versionType.label)}
              </span>
            )}
          </>
        }
      />

      {open && <VersionDialog {...props} onDismiss={() => setOpen(false)} />}
    </div>
  );
}

function VersionDialog({
  versions, selected, isLoading, onRefresh, onSelect, onDismiss,
}: PickerProps & { onDismiss: () => void }) {
  const { t, lang } = useT();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [enabledTypes, setEnabledTypes] = useState([selected?.releaseType ?? "release"]);
  const [focusedId, setFocusedId] = useState(selected?.id);
  const refresh = useMutation({ mutationFn: onRefresh });
  const busy = isLoading || refresh.isPending;
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", year: "numeric" }),
    [lang]
  );
  const results = useMemo(() => {
    const query = search.trim().toLowerCase();
    return versions.filter((version) =>
      enabledTypes.includes(version.releaseType) && version.id.toLowerCase().includes(query)
    );
  }, [versions, enabledTypes, search]);
  const tabId = results.find((version) => version.id === focusedId)?.id ?? results[0]?.id;

  useLayoutEffect(() => {
    listRef.current?.querySelector('[tabindex="0"]')?.scrollIntoView({ block: "nearest" });
  }, [results, tabId]);

  const choose = (id: string) => {
    onSelect(id);
    onDismiss();
  };

  const toggleType = (id: string) => {
    setEnabledTypes((prev) =>
      prev.includes(id) ? prev.filter((type) => type !== id) : [...prev, id]
    );
  };

  const handleListKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const option = event.target as HTMLButtonElement;
    let target: Element | null;
    switch (event.key) {
      case "ArrowDown":
        target = option.nextElementSibling;
        break;
      case "ArrowUp":
        target = option.previousElementSibling;
        break;
      case "Home":
        target = event.currentTarget.firstElementChild;
        break;
      case "End":
        target = event.currentTarget.lastElementChild;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (target instanceof HTMLButtonElement) target.focus();
  };

  return (
    <InstancePickerDialog
      title={t("minecraftVersion")}
      onDismiss={onDismiss}
      className="h-[min(420px,calc(76dvh/var(--app-preview-ratio,1)))]"
      actions={
        <button
          type="button"
          disabled={busy}
          onClick={() => refresh.mutate()}
          aria-label={t("refresh")}
          title={t("refresh")}
          className={pickerIconButton}
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
        </button>
      }
      controls={
        <>
          <div className="flex h-9 items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-recessed) px-2.5 transition-colors">
            <Search className="size-3.5 shrink-0 text-(color:--text-muted)" />
            <input
              ref={searchRef}
              data-picker-focus
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setFocusedId(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  listRef.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
                } else if (event.key === "Enter" && tabId) {
                  event.preventDefault();
                  const query = search.trim().toLowerCase();
                  const exact = results.find((version) => version.id.toLowerCase() === query);
                  choose(exact?.id ?? tabId);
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
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
                className="cursor-pointer rounded text-(color:--text-muted) hover:text-(color:--text-primary)"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <div role="group" aria-label={t("filter")} className="mt-2.5 grid grid-cols-4 gap-1.5">
            {VERSION_TYPES.map((type) => {
              const enabled = enabledTypes.includes(type.id);
              return (
                <button
                  key={type.id}
                  type="button"
                  aria-pressed={enabled}
                  onClick={() => toggleType(type.id)}
                  className={`inline-flex h-7 min-w-0 px-1 cursor-pointer items-center justify-center gap-1 rounded-lg border text-[11.5px] font-medium transition-colors ${
                    enabled
                      ? "border-(--border-default) bg-(--bg-selected) text-(color:--text-primary)"
                      : "border-(--border-subtle) text-(color:--text-muted) hover:bg-ink/[0.05]"
                  }`}
                >
                  {enabled && <Check className="size-3 shrink-0" />}
                  <span className="truncate">{t(type.filter)}</span>
                </button>
              );
            })}
          </div>
          {refresh.isError && <p role="alert" className="mt-2 text-xs text-(color:--text-secondary)">{t("versionsUnavailable")}</p>}
        </>
      }
    >
      <ScrollArea className="min-h-0 flex-1 border-t border-(--border-subtle) bg-(--bg-recessed)" trackInset={6}>
        {results.length ? (
          <div ref={listRef} role="listbox" aria-label={t("minecraftVersion")} aria-busy={busy} onKeyDown={handleListKey} className="space-y-0.5 p-2">
            {results.map((version) => {
              const active = version.id === selected?.id;
              const date = new Date(version.releaseTime);
              const typeLabel = version.isLatestRelease
                ? "latestRelease"
                : enabledTypes.length > 1 && VERSION_TYPES.find((type) => type.id === version.releaseType)?.label;
              return (
                <button
                  key={version.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  tabIndex={version.id === tabId ? 0 : -1}
                  onFocus={() => setFocusedId(version.id)}
                  onClick={() => choose(version.id)}
                  className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-left text-[13px] focus-visible:-outline-offset-1 ${active ? "bg-(--bg-selected) text-(color:--text-primary)" : "text-(color:--text-secondary) hover:bg-ink/[0.055]"}`}
                >
                  <span className="flex w-3.5 shrink-0 items-center">{active && <Check className="size-3.5" />}</span>
                  <span className="truncate font-medium tabular-nums">{version.id}</span>
                  {typeLabel && (
                    <span className="shrink-0 text-[11px] text-(color:--text-muted)">
                      {t(typeLabel)}
                    </span>
                  )}
                  <time dateTime={version.releaseTime} className="ml-auto shrink-0 text-[11.5px] tabular-nums text-(color:--text-muted)">
                    {Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date)}
                  </time>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-[13px] text-(color:--text-muted)">
            <span role="status">{t(versions.length ? "nothingFound" : busy ? "loaderLoading" : "versionsUnavailable")}</span>
            {versions.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setEnabledTypes(VERSION_TYPES.map((type) => type.id));
                  searchRef.current?.focus();
                }}
                className="cursor-pointer rounded-md bg-(--bg-control) px-2.5 py-1 text-xs text-(color:--text-primary) hover:bg-(--bg-selected)"
              >
                {t("modpackMcVersionAll")}
              </button>
            )}
          </div>
        )}
      </ScrollArea>
    </InstancePickerDialog>
  );
}
