import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Copy,
  FileCode2,
  Globe,
  Keyboard,
  MessageSquare,
  Monitor,
  Mouse,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "@/shared/ui/icons";
import {
  browserKeyEventToMcKey,
  browserMouseButtonToMcKey,
  formatMcKeyLabel,
  formatModKeybindName,
  getOptionCategoryForKey,
  isKeybindOptionKey,
  KNOWN_KEYBIND_KEYS,
  MC_KEYBIND_GROUP_LABELS,
  MC_KEYBINDS_CATALOG,
  MC_LANGUAGE_PRESETS,
  MC_OPTIONS_CATALOG,
  serializeOptionsTxt,
  type McKeybindDef,
  type McKeybindGroup,
  type McOptionCategory,
  type McOptionDef,
  type McOptionLanguageDef,
  type McOptionSelectDef,
  type McOptionSliderDef,
  type McOptionToggleDef,
} from "@/shared/mcOptionsCatalog";
import type { McOptionsMode } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { RangeSlider } from "@/shared/ui/RangeSlider";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Switch } from "@/shared/ui/Switch";
import { INPUT_SM, SEARCH_INPUT_BASE, SEGMENT_TRACK_SURFACE, segmentTabClass } from "@/shared/ui/ui";

export interface MinecraftSettingsEditorProps {
  scope: "global" | "instance";
  /**
   * In "global" scope: sparse map of options included in the global preset.
   * In "instance" scope: raw options currently present in the instance's options.txt.
   */
  options: Record<string, string>;
  /** Only provided in "instance" scope so we can show preset vs custom badges and effective sync values. */
  globalPresetOptions?: Record<string, string>;
  /** Only provided in "instance" scope. */
  instanceMode?: McOptionsMode;
  /** Whether the instance has an options.txt file on disk yet. */
  fileExists?: boolean;
  /** Optional card rendered at the top of the scrollable editor body so short screens never lose scroll height. */
  topSlot?: ReactNode;
  onSetOption: (key: string, value: string) => void;
  onRemoveOption: (key: string) => void;
}

const CATEGORIES: Array<{
  id: McOptionCategory;
  icon: typeof Monitor;
}> = [
  { id: "video", icon: Monitor },
  { id: "audio", icon: Volume2 },
  { id: "controls", icon: Mouse },
  { id: "keybinds", icon: Keyboard },
  { id: "interface", icon: MessageSquare },
  { id: "raw", icon: FileCode2 },
];

const FOV_QUICK_PRESETS = [70, 80, 90, 100, 110];

const KEYBIND_GROUP_ORDER: McKeybindGroup[] = [
  "movement",
  "gameplay",
  "inventory",
  "multiplayer",
  "misc",
];

function getToggleValue(def: McOptionToggleDef, raw: string): boolean {
  if (def.fromRaw) return def.fromRaw(raw);
  return raw.trim().toLowerCase() === "true";
}

function formatToggleRaw(def: McOptionToggleDef, val: boolean): string {
  if (def.toRaw) return def.toRaw(val);
  return val ? "true" : "false";
}

export function MinecraftSettingsEditor({
  scope,
  options,
  globalPresetOptions = {},
  instanceMode,
  fileExists = true,
  topSlot,
  onSetOption,
  onRemoveOption,
}: MinecraftSettingsEditorProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const [activeCategory, setActiveCategory] = useState<McOptionCategory>("video");
  const [search, setSearch] = useState("");
  const [onlyConfigured, setOnlyConfigured] = useState(false);

  const searchTarget = useLauncherStore((s) => s.searchTarget);
  useEffect(() => {
    if (scope !== "global" || searchTarget?.view !== "minecraft") return;
    setOnlyConfigured(false);
    setSearch(searchTarget.value);
    useLauncherStore.setState({ searchTarget: null });
  }, [scope, searchTarget]);

  // Interactive keybind recorder state
  const [recordingKey, setRecordingKey] = useState<string | null>(null);
  const recordGuardRef = useRef<number>(0);

  // Custom mod keybind & raw option inputs
  const [newModKeyName, setNewModKeyName] = useState("");
  const [rawNewKey, setRawNewKey] = useState("");
  const [rawNewVal, setRawNewVal] = useState("");
  const [customLangInput, setCustomLangInput] = useState("");

  // Effective options map (for instance in sync mode, global preset overlays options.txt)
  const effectiveOptions = useMemo<Record<string, string>>(() => {
    if (scope === "instance" && instanceMode === "sync") {
      return { ...options, ...globalPresetOptions };
    }
    return options;
  }, [scope, instanceMode, options, globalPresetOptions]);

  // Capture keyboard & mouse events when recording a keybind
  useEffect(() => {
    if (!recordingKey) return;
    recordGuardRef.current = performance.now();

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setRecordingKey(null);
        return;
      }
      const mapped = browserKeyEventToMcKey(e);
      if (mapped) {
        onSetOption(recordingKey, mapped);
        setRecordingKey(null);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      // Ignore the very click that initiated recording (< 60ms)
      if (performance.now() - recordGuardRef.current < 60) return;
      e.preventDefault();
      e.stopPropagation();
      const mapped = browserMouseButtonToMcKey(e.button);
      if (mapped) {
        onSetOption(recordingKey, mapped);
        setRecordingKey(null);
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("contextmenu", onContextMenu, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [recordingKey, onSetOption]);

  // Count active/configured entries per category
  const categoryCounts = useMemo(() => {
    const counts: Record<McOptionCategory, number> = {
      video: 0,
      audio: 0,
      controls: 0,
      keybinds: 0,
      interface: 0,
      raw: 0,
    };
    const keys = Object.keys(effectiveOptions);
    counts.raw = keys.length;
    for (const key of keys) {
      const cat = getOptionCategoryForKey(key);
      if (cat !== "raw") {
        counts[cat] += 1;
      }
    }
    return counts;
  }, [effectiveOptions]);

  const totalConfigured = Object.keys(effectiveOptions).length;

  // Modded / custom keybinds present in effectiveOptions beyond vanilla
  const moddedKeybinds = useMemo(() => {
    return Object.keys(effectiveOptions)
      .filter((k) => isKeybindOptionKey(k) && !KNOWN_KEYBIND_KEYS.has(k))
      .sort((a, b) => a.localeCompare(b));
  }, [effectiveOptions]);

  // Keybind conflict detector (maps mcKey -> array of action labels)
  const keybindConflicts = useMemo(() => {
    const byBinding = new Map<string, Array<{ key: string; label: string }>>();

    for (const def of MC_KEYBINDS_CATALOG) {
      const val = (effectiveOptions[def.key] ?? def.defaultRaw).trim();
      if (!val || val === "key.keyboard.unknown") continue;
      const list = byBinding.get(val) ?? [];
      list.push({ key: def.key, label: def.label[lang] });
      byBinding.set(val, list);
    }

    for (const modKey of moddedKeybinds) {
      const val = (effectiveOptions[modKey] ?? "key.keyboard.unknown").trim();
      if (!val || val === "key.keyboard.unknown") continue;
      const list = byBinding.get(val) ?? [];
      list.push({ key: modKey, label: formatModKeybindName(modKey) });
      byBinding.set(val, list);
    }

    const conflicts = new Map<string, string[]>();
    for (const entries of byBinding.values()) {
      if (entries.length > 1) {
        for (const entry of entries) {
          const others = entries
            .filter((o) => o.key !== entry.key)
            .map((o) => o.label);
          conflicts.set(entry.key, others);
        }
      }
    }
    return conflicts;
  }, [effectiveOptions, moddedKeybinds, lang]);

  const isKeyConfigured = (key: string) =>
    Object.prototype.hasOwnProperty.call(effectiveOptions, key);

  const getKeyStatusBadge = (
    key: string
  ): "preset" | "custom" | null => {
    const inEffective = isKeyConfigured(key);
    if (!inEffective) return null;
    if (scope === "global") return "preset";

    const inGlobal = Object.prototype.hasOwnProperty.call(
      globalPresetOptions,
      key
    );
    if (instanceMode === "sync" && inGlobal) {
      return "preset";
    }
    if (inGlobal && effectiveOptions[key] === globalPresetOptions[key]) {
      return "preset";
    }
    return "custom";
  };

  const query = search.trim().toLowerCase();
  const isSearching = query.length > 0;

  const matchesOptionSearch = (def: McOptionDef) => {
    if (onlyConfigured && !isKeyConfigured(def.key)) return false;
    if (!isSearching) return true;
    return (
      def.key.toLowerCase().includes(query) ||
      def.label.en.toLowerCase().includes(query) ||
      def.label.ru.toLowerCase().includes(query) ||
      (def.hint?.en.toLowerCase().includes(query) ?? false) ||
      (def.hint?.ru.toLowerCase().includes(query) ?? false)
    );
  };

  const matchesKeybindSearch = (def: McKeybindDef) => {
    if (onlyConfigured && !isKeyConfigured(def.key)) return false;
    if (!isSearching) return true;
    const rawVal = effectiveOptions[def.key] ?? def.defaultRaw;
    const prettyVal = formatMcKeyLabel(rawVal, lang).toLowerCase();
    return (
      def.key.toLowerCase().includes(query) ||
      def.label.en.toLowerCase().includes(query) ||
      def.label.ru.toLowerCase().includes(query) ||
      prettyVal.includes(query) ||
      rawVal.toLowerCase().includes(query)
    );
  };

  const categoryLabel = (id: McOptionCategory) => {
    switch (id) {
      case "video":
        return t("mcSettingsCatVideo");
      case "audio":
        return t("mcSettingsCatAudio");
      case "controls":
        return t("mcSettingsCatControls");
      case "keybinds":
        return t("mcSettingsCatKeybinds");
      case "interface":
        return t("mcSettingsCatInterface");
      case "raw":
        return t("mcSettingsCatRaw");
    }
  };

  const renderBadgeAndReset = (key: string, defaultRaw?: string) => {
    const badge = getKeyStatusBadge(key);
    const hasOverride = isKeyConfigured(key);
    const canReset =
      scope === "global"
        ? hasOverride
        : hasOverride &&
          !(instanceMode === "sync" && Object.prototype.hasOwnProperty.call(globalPresetOptions, key)) &&
          (defaultRaw === undefined || effectiveOptions[key] !== defaultRaw);

    return (
      <div className="flex items-center gap-1.5 shrink-0">
        {badge === "preset" && (
          <span className="h-4 px-1.5 rounded bg-accent/15 text-accent-text text-[9.5px] font-medium uppercase tracking-wide inline-flex items-center">
            {t("mcSettingsPresetBadge")}
          </span>
        )}
        {badge === "custom" && (
          <span className="h-4 px-1.5 rounded bg-ink/[0.08] text-(color:--text-secondary) text-[9.5px] font-medium uppercase tracking-wide inline-flex items-center">
            {t("mcSettingsCustomBadge")}
          </span>
        )}
        {canReset && (
          <button
            type="button"
            onClick={() => {
              if (scope === "global") {
                onRemoveOption(key);
              } else if (defaultRaw !== undefined) {
                onSetOption(key, defaultRaw);
              } else {
                onRemoveOption(key);
              }
            }}
            title={
              scope === "global"
                ? t("mcSettingsRemoveFromPreset")
                : t("mcSettingsResetDefault")
            }
            aria-label={
              scope === "global"
                ? t("mcSettingsRemoveFromPreset")
                : t("mcSettingsResetDefault")
            }
            className="w-5 h-5 rounded-md flex items-center justify-center text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  const renderSliderControl = (def: McOptionSliderDef, isAudioMixer = false) => {
    const active = isKeyConfigured(def.key);
    const raw = effectiveOptions[def.key] ?? def.defaultRaw;
    const numericVal = def.fromRaw(raw);
    const isMuted = isAudioMixer && numericVal <= 0;

    return (
      <div
        key={def.key}
        className={`rounded-xl border p-3 space-y-2 transition-colors ${
          active
            ? "bg-ink/[0.032] border-(--border-default)"
            : "bg-ink/[0.018] border-(--border-subtle)"
        } ${def.featured ? "@[640px]:col-span-2" : ""}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isAudioMixer && (
              <button
                type="button"
                onClick={() =>
                  onSetOption(
                    def.key,
                    def.toRaw(isMuted ? (def.key === "soundCategory_master" ? 100 : 50) : 0)
                  )
                }
                title={isMuted ? "Unmute" : "Mute"}
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isMuted
                    ? "bg-ink/[0.04] text-(color:--text-muted)/75 hover:text-(color:--text-secondary)"
                    : active
                      ? "bg-accent/15 text-accent-text hover:bg-accent/22"
                      : "bg-ink/[0.05] text-(color:--text-secondary) hover:text-(color:--text-primary)"
                }`}
              >
                {isMuted ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {active && !isAudioMixer && (
                  <span className="w-1.5 h-1.5 rounded-full bg-accent-text shrink-0" />
                )}
                <span
                  className={`text-[12.5px] font-medium truncate ${
                    active ? "text-(color:--text-primary)" : "text-(color:--text-secondary)"
                  }`}
                >
                  {def.label[lang]}
                </span>
              </div>
              {def.hint && (
                <div className="text-[10.5px] text-(color:--text-muted)/75 truncate mt-0.5">
                  {def.hint[lang]}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {renderBadgeAndReset(def.key, def.defaultRaw)}
            <span
              className={`px-2 py-0.5 rounded-md text-[11.5px] font-semibold tabular-nums ${
                active
                  ? "bg-ink/[0.08] text-(color:--text-primary)"
                  : "bg-ink/[0.04] text-(color:--text-muted)"
              }`}
            >
              {def.formatDisplay(numericVal, lang)}
            </span>
          </div>
        </div>

        <RangeSlider
          min={def.min}
          max={def.max}
          step={def.step}
          value={numericVal}
          onChange={(val) => onSetOption(def.key, def.toRaw(val))}
          ariaLabel={def.label[lang]}
        />

        {def.key === "fov" && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[10.5px] text-(color:--text-muted)/70 tabular-nums">30°</span>
            <div className="flex flex-wrap items-center justify-center gap-1">
              {FOV_QUICK_PRESETS.map((deg) => {
                const selected = numericVal === deg && active;
                return (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => onSetOption(def.key, def.toRaw(deg))}
                    className={`h-5 px-2 rounded-md text-[10.5px] tabular-nums transition-colors cursor-pointer ${
                      selected
                        ? "bg-accent text-on-accent font-medium"
                        : "bg-ink/[0.045] hover:bg-ink/[0.1] text-(color:--text-muted) hover:text-(color:--text-primary)"
                    }`}
                  >
                    {deg}°
                  </button>
                );
              })}
            </div>
            <span className="text-[10.5px] text-(color:--text-muted)/70 tabular-nums">110°</span>
          </div>
        )}
      </div>
    );
  };

  const renderSelectControl = (def: McOptionSelectDef) => {
    const active = isKeyConfigured(def.key);
    const raw = effectiveOptions[def.key] ?? def.defaultRaw;
    const normalized = def.normalizeRaw ? def.normalizeRaw(raw) : raw.trim();

    return (
      <div
        key={def.key}
        className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition-colors ${
          active
            ? "bg-ink/[0.032] border-(--border-default)"
            : "bg-ink/[0.018] border-(--border-subtle)"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {active && (
                <span className="w-1.5 h-1.5 rounded-full bg-accent-text shrink-0" />
              )}
              <span
                className={`text-[12.5px] font-medium truncate ${
                  active ? "text-(color:--text-primary)" : "text-(color:--text-secondary)"
                }`}
              >
                {def.label[lang]}
              </span>
            </div>
            {def.hint && (
              <div className="text-[10.5px] text-(color:--text-muted)/75 truncate mt-0.5">
                {def.hint[lang]}
              </div>
            )}
          </div>
          {renderBadgeAndReset(def.key, def.defaultRaw)}
        </div>

        <div className={`flex items-center gap-0.5 ${SEGMENT_TRACK_SURFACE}`}>
          {def.choices.map((choice) => {
            const isSelected = normalized === choice.value;
            return (
              <button
                key={choice.value}
                type="button"
                onClick={() => onSetOption(def.key, choice.value)}
                title={choice.label[lang]}
                className={`flex-1 min-w-0 h-7 px-2 rounded-[9px] text-[11.5px] transition-colors cursor-pointer truncate ${
                  isSelected
                    ? active
                      ? "bg-(--bg-selected) text-(color:--text-primary) font-medium"
                      : "bg-ink/[0.08] text-(color:--text-primary) font-medium"
                    : "text-(color:--text-muted) hover:text-(color:--text-primary)"
                }`}
              >
                {choice.label[lang]}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderToggleControl = (def: McOptionToggleDef) => {
    const active = isKeyConfigured(def.key);
    const raw = effectiveOptions[def.key] ?? def.defaultRaw;
    const checked = getToggleValue(def, raw);

    return (
      <div
        key={def.key}
        className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-3 transition-colors ${
          active
            ? "bg-ink/[0.032] border-(--border-default)"
            : "bg-ink/[0.018] border-(--border-subtle)"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {active && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent-text shrink-0" />
            )}
            <span
              className={`text-[12.5px] font-medium truncate ${
                active ? "text-(color:--text-primary)" : "text-(color:--text-secondary)"
              }`}
            >
              {def.label[lang]}
            </span>
          </div>
          {def.hint && (
            <div className="text-[10.5px] text-(color:--text-muted)/75 truncate mt-0.5">
              {def.hint[lang]}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {renderBadgeAndReset(def.key, def.defaultRaw)}
          <Switch
            checked={checked}
            onChange={(val) => onSetOption(def.key, formatToggleRaw(def, val))}
            ariaLabel={def.label[lang]}
            tone={active ? "solid" : "subtle"}
          />
        </div>
      </div>
    );
  };

  const renderLanguageControl = (def: McOptionLanguageDef) => {
    const active = isKeyConfigured(def.key);
    const currentVal = (effectiveOptions[def.key] ?? def.defaultRaw).trim();

    return (
      <div
        key={def.key}
        className={`rounded-xl border p-3 space-y-2.5 @[640px]:col-span-2 transition-colors ${
          active
            ? "bg-ink/[0.032] border-(--border-default)"
            : "bg-ink/[0.018] border-(--border-subtle)"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Globe className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {active && (
                  <span className="w-1.5 h-1.5 rounded-full bg-accent-text shrink-0" />
                )}
                <span className="text-[12.5px] font-medium text-(color:--text-primary)">
                  {def.label[lang]}
                </span>
              </div>
              {def.hint && (
                <div className="text-[10.5px] text-(color:--text-muted)/75 mt-0.5">
                  {def.hint[lang]}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {renderBadgeAndReset(def.key, def.defaultRaw)}
            <span className="px-2 py-0.5 rounded-md bg-ink/[0.06] text-[11px] font-mono text-(color:--text-primary)">
              {currentVal}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {MC_LANGUAGE_PRESETS.map((lp) => {
            const selected = currentVal.toLowerCase() === lp.code;
            return (
              <button
                key={lp.code}
                type="button"
                onClick={() => onSetOption(def.key, lp.code)}
                className={`h-7 px-2.5 rounded-lg border text-[11.5px] transition-colors cursor-pointer ${
                  selected
                    ? active
                      ? "bg-accent/18 border-accent/45 text-(color:--text-primary) font-medium"
                      : "bg-ink/[0.09] border-(--border-default) text-(color:--text-primary) font-medium"
                    : "bg-ink/[0.025] border-(--border-subtle) text-(color:--text-secondary) hover:bg-ink/[0.07] hover:text-(color:--text-primary)"
                }`}
              >
                {lp.label}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = customLangInput.trim().toLowerCase();
            if (!clean) return;
            onSetOption(def.key, clean);
            setCustomLangInput("");
          }}
          className="flex items-center gap-1.5 pt-0.5"
        >
          <input
            type="text"
            value={customLangInput}
            onChange={(e) => setCustomLangInput(e.target.value)}
            placeholder={t("mcSettingsCustomLangPlaceholder")}
            spellCheck={false}
            className="flex-1 max-w-[240px] h-7 px-2.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[11.5px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong)"
          />
          {customLangInput.trim() && (
            <button
              type="submit"
              className="h-7 px-2.5 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] text-[11.5px] leading-none text-(color:--text-primary) inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              {t("mcSettingsAddBtn")}
            </button>
          )}
        </form>
      </div>
    );
  };

  const renderOption = (def: McOptionDef, isAudioMixer = false) => {
    switch (def.kind) {
      case "slider":
        return renderSliderControl(def, isAudioMixer);
      case "select":
        return renderSelectControl(def);
      case "toggle":
        return renderToggleControl(def);
      case "language":
        return renderLanguageControl(def);
    }
  };

  const renderKeybindRow = (
    key: string,
    label: string,
    defaultRaw?: string,
    isModKey = false
  ) => {
    const active = isKeyConfigured(key);
    const rawVal = effectiveOptions[key] ?? defaultRaw ?? "key.keyboard.unknown";
    const isRecording = recordingKey === key;
    const isUnbound = !rawVal || rawVal === "key.keyboard.unknown";
    const conflicts = keybindConflicts.get(key);
    const hasConflict = Boolean(conflicts && conflicts.length > 0);
    const badge = getKeyStatusBadge(key);
    const canRemove =
      scope === "global"
        ? active
        : isModKey
          ? active && !(instanceMode === "sync" && Object.prototype.hasOwnProperty.call(globalPresetOptions, key))
          : active &&
            !(instanceMode === "sync" && Object.prototype.hasOwnProperty.call(globalPresetOptions, key)) &&
            defaultRaw !== undefined &&
            rawVal !== defaultRaw;

    return (
      <div
        key={key}
        className={`group rounded-xl border px-3 py-2 flex items-center justify-between gap-2.5 transition-colors ${
          isRecording
            ? "bg-accent/[0.09] border-accent/45"
            : active
              ? "bg-ink/[0.032] border-(--border-default)"
              : "bg-ink/[0.018] border-(--border-subtle)"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            {active && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent-text shrink-0" />
            )}
            <span
              className={`text-[12.5px] font-medium truncate ${
                active ? "text-(color:--text-primary)" : "text-(color:--text-secondary)"
              }`}
              title={key}
            >
              {label}
            </span>
            {hasConflict && (
              <span
                title={`${t("mcSettingsKeyConflict")}: ${conflicts!.join(", ")}`}
                className="inline-flex items-center gap-1 px-1.5 h-4 rounded bg-amber-500/12 border border-amber-500/30 text-[9.5px] text-tone-warn shrink-0"
              >
                <AlertTriangle className="w-2.5 h-2.5" />
              </span>
            )}
          </div>
          {isModKey && (
            <div className="text-[10px] font-mono text-(color:--text-muted)/65 truncate mt-0.5">
              {key}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {badge === "preset" && (
            <span className="hidden @[500px]:inline-flex h-4 px-1.5 rounded bg-accent/15 text-accent-text text-[9.5px] font-medium uppercase tracking-wide items-center">
              {t("mcSettingsPresetBadge")}
            </span>
          )}
          {badge === "custom" && (
            <span className="hidden @[500px]:inline-flex h-4 px-1.5 rounded bg-ink/[0.08] text-(color:--text-secondary) text-[9.5px] font-medium uppercase tracking-wide items-center">
              {t("mcSettingsCustomBadge")}
            </span>
          )}

          {/* Keycap recorder button */}
          <button
            type="button"
            onClick={() => setRecordingKey(isRecording ? null : key)}
            title={isRecording ? t("mcSettingsPressKeyHint") : rawVal}
            className={`min-w-[82px] max-w-[164px] h-7 px-2.5 rounded-lg border text-[11.5px] font-mono truncate transition-all cursor-pointer btn-bevel-subtle ${
              isRecording
                ? "bg-accent text-on-accent border-transparent font-semibold animate-pulse"
                : hasConflict
                  ? "bg-amber-500/12 border-amber-500/30 text-tone-warn-strong hover:bg-amber-500/18"
                  : isUnbound
                    ? "bg-(--bg-recessed) border-(--border-subtle) text-(color:--text-muted)/75 hover:text-(color:--text-secondary) hover:border-(--border-default)"
                    : active
                      ? "bg-(--bg-selected) border-(--border-default) text-(color:--text-primary) hover:border-(--border-strong)"
                      : "bg-(--bg-control) border-(--border-subtle) text-(color:--text-secondary) hover:bg-ink/[0.08] hover:text-(color:--text-primary)"
            }`}
          >
            {isRecording ? t("mcSettingsPressKey") : formatMcKeyLabel(rawVal, lang)}
          </button>

          {/* Unbind button */}
          {!isUnbound && !isRecording && (
            <button
              type="button"
              onClick={() => onSetOption(key, "key.keyboard.unknown")}
              title={t("mcSettingsUnbindKey")}
              aria-label={t("mcSettingsUnbindKey")}
              className="w-6 h-6 rounded-md flex items-center justify-center text-(color:--text-muted)/70 hover:text-(color:--text-primary) hover:bg-ink/[0.08] opacity-60 group-hover:opacity-100 transition-all cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}

          {/* Reset / remove button */}
          {canRemove && !isRecording && (
            <button
              type="button"
              onClick={() => {
                if (scope === "global" || isModKey) {
                  onRemoveOption(key);
                } else if (defaultRaw !== undefined) {
                  onSetOption(key, defaultRaw);
                }
              }}
              title={
                scope === "global" || isModKey
                  ? t("mcSettingsRemoveFromPreset")
                  : t("mcSettingsResetDefault")
              }
              aria-label={
                scope === "global" || isModKey
                  ? t("mcSettingsRemoveFromPreset")
                  : t("mcSettingsResetDefault")
              }
              className="w-6 h-6 rounded-md flex items-center justify-center text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08] transition-colors cursor-pointer"
            >
              {isModKey ? (
                <Trash2 className="w-3 h-3" />
              ) : (
                <RotateCcw className="w-3 h-3" />
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  const handleAddCustomKeybind = (e: React.FormEvent) => {
    e.preventDefault();
    let clean = newModKeyName.trim().replace(/\s+/g, ".");
    if (!clean) return;
    if (!clean.startsWith("key_")) {
      clean = clean.startsWith("key.") ? `key_${clean}` : `key_key.${clean}`;
    }
    onSetOption(clean, "key.keyboard.unknown");
    setNewModKeyName("");
    setRecordingKey(clean);
  };

  const handleAddRawOption = (e: React.FormEvent) => {
    e.preventDefault();
    const k = rawNewKey.trim();
    if (!k || k.includes(":")) return;
    onSetOption(k, rawNewVal);
    setRawNewKey("");
    setRawNewVal("");
  };

  const handleCopyOptionsTxt = async () => {
    const text = serializeOptionsTxt(effectiveOptions);
    try {
      await navigator.clipboard.writeText(text);
      pushToast(t("copied"));
    } catch {
      pushToast(t("failedToCopy"), "error");
    }
  };

  // Search results across all categories when user types in the search bar
  const searchResults = useMemo(() => {
    if (!isSearching) return null;
    const matchedOptions = MC_OPTIONS_CATALOG.filter(matchesOptionSearch);
    const matchedKeybinds = MC_KEYBINDS_CATALOG.filter(matchesKeybindSearch);
    const matchedModKeys = moddedKeybinds.filter((k) => {
      const pretty = formatModKeybindName(k).toLowerCase();
      const val = (effectiveOptions[k] ?? "").toLowerCase();
      return (
        k.toLowerCase().includes(query) ||
        pretty.includes(query) ||
        val.includes(query)
      );
    });
    const knownAll = new Set([
      ...MC_OPTIONS_CATALOG.map((o) => o.key),
      ...MC_KEYBINDS_CATALOG.map((k) => k.key),
      ...moddedKeybinds,
    ]);
    const matchedExtraRaw = Object.keys(effectiveOptions)
      .filter((k) => !knownAll.has(k))
      .filter(
        (k) =>
          k.toLowerCase().includes(query) ||
          (effectiveOptions[k] ?? "").toLowerCase().includes(query)
      )
      .sort((a, b) => a.localeCompare(b));

    return {
      matchedOptions,
      matchedKeybinds,
      matchedModKeys,
      matchedExtraRaw,
      total:
        matchedOptions.length +
        matchedKeybinds.length +
        matchedModKeys.length +
        matchedExtraRaw.length,
    };
  }, [isSearching, query, onlyConfigured, effectiveOptions, moddedKeybinds, lang]);

  // Filtered options for current non-search category
  const currentCategoryOptions = useMemo(() => {
    if (activeCategory === "keybinds" || activeCategory === "raw") return [];
    return MC_OPTIONS_CATALOG.filter(
      (def) => def.category === activeCategory && matchesOptionSearch(def)
    );
  }, [activeCategory, onlyConfigured, effectiveOptions]);

  const rawSortedKeys = useMemo(() => {
    return Object.keys(effectiveOptions).sort((a, b) => a.localeCompare(b));
  }, [effectiveOptions]);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 mx-auto w-full max-w-[1160px]">
      {/* Toolbar: Categories + Search + Configured filter */}
      <div className="flex flex-col gap-2 shrink-0">
        <div
          data-smooth-reflow="flex"
          className="flex flex-col items-center gap-2 @[1080px]:flex-row @[1080px]:items-center @[1080px]:justify-between @[1080px]:gap-2.5"
        >
          {/* Category pill tabs */}
          <div className={`w-full @[720px]:w-auto max-w-full min-w-0 grid grid-cols-3 @[720px]:inline-flex items-center ${SEGMENT_TRACK_SURFACE}`}>
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const isActive = !isSearching && activeCategory === cat.id;
              const count = categoryCounts[cat.id];
              return (
                <button
                  key={cat.id}
                  type="button"
                  title={categoryLabel(cat.id)}
                  onClick={() => {
                    setActiveCategory(cat.id);
                    if (isSearching) setSearch("");
                  }}
                  className={`${segmentTabClass(isActive, "custom")} px-2 @[720px]:px-2.5 @[1080px]:px-2 @[1140px]:px-2.5 text-[11px] @[720px]:text-[11.5px] whitespace-nowrap min-w-0`}
                >
                  <Icon
                    className={`hidden @[360px]:block w-3 h-3 @[720px]:w-3.5 @[720px]:h-3.5 shrink-0 ${
                      isActive ? "text-accent-text" : "opacity-65"
                    }`}
                  />
                  <span className="truncate">{categoryLabel(cat.id)}</span>
                  {count > 0 && (
                    <span
                      className={`text-[10px] font-mono tabular-nums px-1 rounded shrink-0 ${
                        isActive
                          ? "bg-accent/20 text-accent-text"
                          : "bg-ink/[0.06] text-(color:--text-muted)"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Search & Configured filter */}
          <div className="w-full max-w-[440px] @[1080px]:w-auto @[1080px]:max-w-none flex items-center justify-center @[1080px]:justify-end gap-1.5 shrink-0">
            <div className="relative flex-1 min-w-0 @[1080px]:w-[208px] @[1140px]:w-[236px] @[1080px]:flex-initial">
              <Search className="w-3.5 h-3.5 text-(color:--text-muted)/75 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("mcSettingsSearchPlaceholder")}
                className={`w-full ${SEARCH_INPUT_BASE} pl-8 pr-7 text-[12px]`}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label={t("clear")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted)/75 hover:text-(color:--text-primary) cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setOnlyConfigured((v) => !v)}
              className={`h-9 px-2.5 rounded-xl border text-[11.5px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                onlyConfigured
                  ? "bg-accent/15 border-accent/35 text-accent-text"
                  : "bg-(--bg-recessed) border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary)"
              }`}
            >
              <span>{t("mcSettingsFilterModified")}</span>
              <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                {totalConfigured}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable content body */}
      <ScrollArea
        className="flex-1 min-h-0"
        viewportClassName="pr-2.5"
        contentClassName="gap-3.5 pb-2"
        trackInset={4}
        fadeEdges
      >
        {topSlot}
        {/* Helpful empty-state hint for instances without options.txt yet */}
        {scope === "instance" && !fileExists && totalConfigured === 0 && (
          <div className="rounded-xl bg-ink/[0.025] border border-(--border-subtle) px-3 py-2 text-[11.5px] text-(color:--text-muted)">
            {t("mcSettingsEmptyFileHint")}
          </div>
        )}
        {isSearching && searchResults ? (
          searchResults.total === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="text-[12.5px] text-(color:--text-muted)">
                {t("mcSettingsNoMatches")}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setOnlyConfigured(false);
                }}
                className="text-[11.5px] text-accent-text hover:underline cursor-pointer"
              >
                {t("resetFilter")}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {searchResults.matchedOptions.length > 0 && (
                <div data-smooth-reflow="grid" className="grid grid-cols-1 @[640px]:grid-cols-2 gap-2">
                  {searchResults.matchedOptions.map((def) =>
                    renderOption(def, def.category === "audio" && def.kind === "slider")
                  )}
                </div>
              )}

              {(searchResults.matchedKeybinds.length > 0 ||
                searchResults.matchedModKeys.length > 0) && (
                <div className="space-y-2">
                  <div className="text-[10.5px] font-medium uppercase tracking-wider text-(color:--text-muted)/80 px-0.5">
                    {t("mcSettingsCatKeybinds")}
                  </div>
                  <div data-smooth-reflow="grid" className="grid grid-cols-1 @[720px]:grid-cols-2 gap-1.5">
                    {searchResults.matchedKeybinds.map((kb) =>
                      renderKeybindRow(kb.key, kb.label[lang], kb.defaultRaw, false)
                    )}
                    {searchResults.matchedModKeys.map((mk) =>
                      renderKeybindRow(mk, formatModKeybindName(mk), undefined, true)
                    )}
                  </div>
                </div>
              )}

              {searchResults.matchedExtraRaw.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-wider text-(color:--text-muted)/80 px-0.5">
                    options.txt
                  </div>
                  {searchResults.matchedExtraRaw.map((k) => (
                    <div
                      key={k}
                      className="rounded-xl bg-ink/[0.025] border border-(--border-subtle) px-3 py-2 flex items-center gap-2"
                    >
                      <span className="text-[12px] font-mono text-(color:--text-secondary) truncate flex-1">
                        {k}
                      </span>
                      <input
                        type="text"
                        value={effectiveOptions[k] ?? ""}
                        onChange={(e) => onSetOption(k, e.target.value)}
                        className="w-28 @[440px]:w-40 @[560px]:w-56 h-7 px-2 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) focus:outline-none focus:border-(--border-strong)"
                      />
                      <button
                        type="button"
                        onClick={() => onRemoveOption(k)}
                        aria-label={t("delete")}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted)/75 hover:text-tone-danger-icon hover:bg-red-500/12 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        ) : activeCategory === "video" ||
          activeCategory === "controls" ||
          activeCategory === "interface" ? (
          currentCategoryOptions.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="text-[12.5px] text-(color:--text-muted)">
                {t("mcSettingsNoMatches")}
              </div>
              {onlyConfigured && (
                <button
                  type="button"
                  onClick={() => setOnlyConfigured(false)}
                  className="text-[11.5px] text-accent-text hover:underline cursor-pointer"
                >
                  {t("mcSettingsFilterAll")}
                </button>
              )}
            </div>
          ) : (
            <div data-smooth-reflow="grid" className="grid grid-cols-1 @[640px]:grid-cols-2 gap-2">
              {currentCategoryOptions.map((def) => renderOption(def, false))}
            </div>
          )
        ) : activeCategory === "audio" ? (
          currentCategoryOptions.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="text-[12.5px] text-(color:--text-muted)">
                {t("mcSettingsNoMatches")}
              </div>
              {onlyConfigured && (
                <button
                  type="button"
                  onClick={() => setOnlyConfigured(false)}
                  className="text-[11.5px] text-accent-text hover:underline cursor-pointer"
                >
                  {t("mcSettingsFilterAll")}
                </button>
              )}
            </div>
          ) : (
            <div data-smooth-reflow="grid" className="grid grid-cols-1 @[640px]:grid-cols-2 gap-2">
              {currentCategoryOptions.map((def) =>
                renderOption(def, def.kind === "slider")
              )}
            </div>
          )
        ) : activeCategory === "keybinds" ? (
          <div className="space-y-4">
            {KEYBIND_GROUP_ORDER.map((group) => {
              const items = MC_KEYBINDS_CATALOG.filter(
                (kb) => kb.group === group && matchesKeybindSearch(kb)
              );
              if (items.length === 0) return null;
              return (
                <div key={group} className="space-y-2">
                  <div className="text-[10.5px] font-medium uppercase tracking-wider text-(color:--text-muted)/80 px-0.5">
                    {MC_KEYBIND_GROUP_LABELS[group][lang]}
                  </div>
                  <div data-smooth-reflow="grid" className="grid grid-cols-1 @[720px]:grid-cols-2 gap-1.5">
                    {items.map((kb) =>
                      renderKeybindRow(kb.key, kb.label[lang], kb.defaultRaw, false)
                    )}
                  </div>
                </div>
              );
            })}

            {/* Modded & custom keybinds */}
            <div className="space-y-2 pt-1 border-t border-(--border-subtle)">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-[10.5px] font-medium uppercase tracking-wider text-(color:--text-muted)/80">
                  {t("mcSettingsModKeybinds")}
                </span>
                {moddedKeybinds.length > 0 && (
                  <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted)/70">
                    {moddedKeybinds.length}
                  </span>
                )}
              </div>

              {moddedKeybinds.length > 0 && (
                <div data-smooth-reflow="grid" className="grid grid-cols-1 @[720px]:grid-cols-2 gap-1.5">
                  {moddedKeybinds.map((mk) =>
                    renderKeybindRow(mk, formatModKeybindName(mk), undefined, true)
                  )}
                </div>
              )}

              <form
                onSubmit={handleAddCustomKeybind}
                className="flex items-center gap-2 pt-1"
              >
                <input
                  type="text"
                  value={newModKeyName}
                  onChange={(e) => setNewModKeyName(e.target.value)}
                  placeholder={t("mcSettingsAddCustomKeyPlaceholder")}
                  spellCheck={false}
                  className={`flex-1 min-w-0 ${INPUT_SM} font-mono`}
                />
                <button
                  type="submit"
                  disabled={!newModKeyName.trim()}
                  className="h-8 px-3 rounded-xl bg-ink/[0.06] hover:bg-ink/[0.11] disabled:opacity-40 border border-(--border-subtle) text-[12px] leading-none text-(color:--text-primary) inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("mcSettingsAddCustomKeybind")}</span>
                </button>
              </form>
            </div>
          </div>
        ) : (
          /* Raw options.txt inspector */
          <div className="space-y-3">
            {/* Add raw key-value pair */}
            <form
              onSubmit={handleAddRawOption}
              className="rounded-xl bg-ink/[0.025] border border-(--border-subtle) p-3 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={rawNewKey}
                onChange={(e) => setRawNewKey(e.target.value)}
                placeholder={t("mcSettingsRawKeyPlaceholder")}
                spellCheck={false}
                className="flex-1 min-w-[140px] h-8 px-2.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong)"
              />
              <span className="text-(color:--text-muted)/65 font-mono">:</span>
              <input
                type="text"
                value={rawNewVal}
                onChange={(e) => setRawNewVal(e.target.value)}
                placeholder={t("mcSettingsRawValPlaceholder")}
                spellCheck={false}
                className="flex-1 min-w-[120px] h-8 px-2.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong)"
              />
              <button
                type="submit"
                disabled={!rawNewKey.trim() || rawNewKey.includes(":")}
                className="h-8 px-3 rounded-xl bg-ink/[0.08] hover:bg-ink/[0.14] disabled:opacity-40 text-[12px] leading-none font-medium text-(color:--text-primary) inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("mcSettingsAddBtn")}</span>
              </button>
              {rawSortedKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleCopyOptionsTxt()}
                  className="h-8 px-2.5 rounded-xl bg-ink/[0.045] hover:bg-ink/[0.09] border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{t("mcSettingsCopyOptionsTxt")}</span>
                </button>
              )}
            </form>

            {rawSortedKeys.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <div className="text-[13px] font-medium text-(color:--text-secondary)">
                  {t("mcSettingsEmptyPresetTitle")}
                </div>
                <p className="text-[11.5px] text-(color:--text-muted)/80 max-w-[360px] mx-auto leading-relaxed">
                  {t("mcSettingsEmptyPresetHint")}
                </p>
              </div>
            ) : (
              <div className="rounded-xl bg-ink/[0.02] border border-(--border-subtle) divide-y divide-(--border-subtle) overflow-hidden">
                {rawSortedKeys.map((key) => {
                  const badge = getKeyStatusBadge(key);
                  return (
                    <div
                      key={key}
                      className="px-3 py-1.5 flex items-center gap-2 hover:bg-ink/[0.02] transition-colors"
                    >
                      <span className="text-[12px] font-mono text-(color:--text-secondary) truncate flex-1 select-text">
                        {key}
                      </span>
                      {badge === "preset" && scope === "instance" && (
                        <span className="h-4 px-1.5 rounded bg-accent/15 text-accent-text text-[9.5px] font-medium uppercase tracking-wide inline-flex items-center shrink-0">
                          {t("mcSettingsPresetBadge")}
                        </span>
                      )}
                      <input
                        type="text"
                        value={effectiveOptions[key] ?? ""}
                        onChange={(e) => onSetOption(key, e.target.value)}
                        spellCheck={false}
                        className="w-28 @[440px]:w-40 @[560px]:w-56 h-7 px-2 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) focus:outline-none focus:border-(--border-strong) transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => onRemoveOption(key)}
                        title={
                          scope === "global"
                            ? t("mcSettingsRemoveFromPreset")
                            : t("delete")
                        }
                        aria-label={t("delete")}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-(color:--text-muted)/70 hover:text-tone-danger-icon hover:bg-red-500/12 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
