import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GamepadIcon } from "@solar-icons/react/linear/gamepad";
import {
  AlertTriangle,
  ChevronRight,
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
  Sparkles,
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
import { INPUT_SM, SEGMENT_TRACK_SURFACE } from "@/shared/ui/ui";

export interface MinecraftSettingsEditorProps {
  scope: "global" | "instance";
  /**
   * In "global" scope: sparse map of options included in the global preset.
   * In "instance" scope: raw options currently present in the instance's options.txt.
   */
  options: Record<string, string>;
  /** Only provided in "instance" scope so we can show preset vs custom indicators and effective sync values. */
  globalPresetOptions?: Record<string, string>;
  /** Only provided in "instance" scope. */
  instanceMode?: McOptionsMode;
  /** Whether the instance has an options.txt file on disk yet. */
  fileExists?: boolean;
  /** Optional title rendered at the top of the left sidebar (used in window-in-window modal). */
  sidebarTitle?: string;
  /** Optional heading id for dialog aria-labelledby accessibility. */
  titleId?: string;
  /** Optional muted context label shown next to the active section title (e.g. instance name). */
  contextLabel?: string;
  /** Optional compact control pinned to the bottom of the left sidebar (e.g. preset mode popover trigger). */
  sidebarFooter?: ReactNode;
  /** Optional extra control placed in the right-pane header before the close button. */
  headerExtra?: ReactNode;
  /** Optional close handler (renders the close X button inside the inspector chrome). */
  onClose?: () => void;
  /** Optional outer container classes (e.g. border/radius when used on a full-page view). */
  className?: string;
  onSetOption: (key: string, value: string) => void;
  onRemoveOption: (key: string) => void;
}

type EditorCategory = "quick" | McOptionCategory;

const NAV_CATEGORIES: Array<{
  id: EditorCategory;
  icon: typeof Monitor;
}> = [
  { id: "quick", icon: Sparkles },
  { id: "video", icon: Monitor },
  { id: "audio", icon: Volume2 },
  { id: "controls", icon: Mouse },
  { id: "keybinds", icon: Keyboard },
  { id: "interface", icon: MessageSquare },
  { id: "raw", icon: FileCode2 },
];

const QUICK_OPTION_KEYS = [
  "fov",
  "renderDistance",
  "maxFps",
  "gamma",
  "soundCategory_master",
  "mouseSensitivity",
  "toggleSprint",
  "enableVsync",
  "autoJump",
] as const;

const QUICK_KEYBIND_KEYS = [
  "key_key.sprint",
  "key_key.sneak",
  "key_key.swapOffhand",
  "key_key.drop",
  "key_key.inventory",
  "key_key.togglePerspective",
] as const;

const HOTBAR_KEYS = new Set<string>([
  "key_key.hotbar.1",
  "key_key.hotbar.2",
  "key_key.hotbar.3",
  "key_key.hotbar.4",
  "key_key.hotbar.5",
  "key_key.hotbar.6",
  "key_key.hotbar.7",
  "key_key.hotbar.8",
  "key_key.hotbar.9",
]);

const FOV_QUICK_PRESETS = [70, 80, 90, 100, 110];

const KEYBIND_GROUP_ORDER: McKeybindGroup[] = [
  "movement",
  "gameplay",
  "inventory",
  "multiplayer",
  "misc",
];

const OPTION_BY_KEY = new Map<string, McOptionDef>(
  MC_OPTIONS_CATALOG.map((def) => [def.key, def])
);

const KEYBIND_BY_KEY = new Map<string, McKeybindDef>(
  MC_KEYBINDS_CATALOG.map((kb) => [kb.key, kb])
);

function getToggleValue(def: McOptionToggleDef, raw: string): boolean {
  if (def.fromRaw) return def.fromRaw(raw);
  return raw.trim().toLowerCase() === "true";
}

function formatToggleRaw(def: McOptionToggleDef, val: boolean): string {
  if (def.toRaw) return def.toRaw(val);
  return val ? "true" : "false";
}

function isValueDifferentFromDefault(key: string, raw: string): boolean {
  const opt = OPTION_BY_KEY.get(key);
  if (opt) {
    switch (opt.kind) {
      case "slider":
        return opt.fromRaw(raw) !== opt.fromRaw(opt.defaultRaw);
      case "select": {
        const cur = opt.normalizeRaw ? opt.normalizeRaw(raw) : raw.trim();
        const def = opt.normalizeRaw
          ? opt.normalizeRaw(opt.defaultRaw)
          : opt.defaultRaw.trim();
        return cur !== def;
      }
      case "toggle":
        return getToggleValue(opt, raw) !== getToggleValue(opt, opt.defaultRaw);
      case "language":
        return raw.trim().toLowerCase() !== opt.defaultRaw.trim().toLowerCase();
    }
  }
  const kb = KEYBIND_BY_KEY.get(key);
  if (kb) {
    return raw.trim() !== kb.defaultRaw.trim();
  }
  return true;
}

export function MinecraftSettingsEditor({
  scope,
  options,
  globalPresetOptions = {},
  instanceMode,
  fileExists = true,
  sidebarTitle,
  titleId,
  contextLabel,
  sidebarFooter,
  headerExtra,
  onClose,
  className = "",
  onSetOption,
  onRemoveOption,
}: MinecraftSettingsEditorProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const [activeCategory, setActiveCategory] = useState<EditorCategory>("quick");
  const [search, setSearch] = useState("");
  const [onlyConfigured, setOnlyConfigured] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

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

  // Clear focused search input on Escape before modal Escape closes the window
  useEffect(() => {
    if (!search) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        document.activeElement === searchInputRef.current
      ) {
        e.preventDefault();
        e.stopPropagation();
        setSearch("");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [search]);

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

  // Determine whether a key is meaningfully configured (in global: present in preset;
  // in instance: synced from preset or customized away from vanilla default).
  const isKeyHighlighted = (key: string): boolean => {
    if (!Object.prototype.hasOwnProperty.call(effectiveOptions, key)) {
      return false;
    }
    if (scope === "global") return true;
    if (
      instanceMode === "sync" &&
      Object.prototype.hasOwnProperty.call(globalPresetOptions, key)
    ) {
      return true;
    }
    return isValueDifferentFromDefault(key, effectiveOptions[key] ?? "");
  };

  // Count highlighted/customized entries per category (raw shows total options.txt lines)
  const categoryCounts = useMemo(() => {
    const counts: Record<EditorCategory, number> = {
      quick: 0,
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
      if (!isKeyHighlighted(key)) continue;
      const cat = getOptionCategoryForKey(key);
      if (cat !== "raw") {
        counts[cat] += 1;
      }
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveOptions, scope, instanceMode, globalPresetOptions]);

  const totalConfigured = useMemo(() => {
    if (scope === "global") return Object.keys(effectiveOptions).length;
    return (
      categoryCounts.video +
      categoryCounts.audio +
      categoryCounts.controls +
      categoryCounts.keybinds +
      categoryCounts.interface
    );
  }, [scope, effectiveOptions, categoryCounts]);

  const rawTotalKeys = Object.keys(effectiveOptions).length;

  // Modded / custom keybinds present in effectiveOptions beyond vanilla
  const moddedKeybinds = useMemo(() => {
    return Object.keys(effectiveOptions)
      .filter((k) => isKeybindOptionKey(k) && !KNOWN_KEYBIND_KEYS.has(k))
      .sort((a, b) => a.localeCompare(b));
  }, [effectiveOptions]);

  // Keybind conflict detector (maps mcKey -> array of conflicting action labels)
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

  const conflictCount = keybindConflicts.size;

  const isKeyConfigured = (key: string) => isKeyHighlighted(key);

  const getKeyStatus = (key: string): "preset" | "custom" | null => {
    if (!isKeyHighlighted(key)) return null;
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

  const canResetKey = (key: string, defaultRaw?: string, isModKey = false) => {
    if (!Object.prototype.hasOwnProperty.call(effectiveOptions, key)) {
      return false;
    }
    if (scope === "global") return true;
    const lockedBySync =
      instanceMode === "sync" &&
      Object.prototype.hasOwnProperty.call(globalPresetOptions, key);
    if (lockedBySync) return false;
    if (isModKey || defaultRaw === undefined) return true;
    return isValueDifferentFromDefault(key, effectiveOptions[key] ?? "");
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

  const categoryLabel = (id: EditorCategory) => {
    switch (id) {
      case "quick":
        return t("mcSettingsCatQuick");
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

  const renderStatusDot = (key: string) => {
    const status = getKeyStatus(key);
    if (!status) {
      return (
        <span
          aria-hidden="true"
          className="w-1.5 h-1.5 rounded-full shrink-0 opacity-0"
        />
      );
    }
    const isSyncedPreset = scope === "instance" && status === "preset";
    return (
      <span
        title={
          status === "preset"
            ? t("mcSettingsPresetBadge")
            : t("mcSettingsCustomBadge")
        }
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
          isSyncedPreset ? "bg-tone-success" : "bg-accent-text"
        }`}
      />
    );
  };

  const renderResetButton = (key: string, defaultRaw?: string) => {
    if (!canResetKey(key, defaultRaw)) return null;
    const title =
      scope === "global"
        ? t("mcSettingsRemoveFromPreset")
        : t("mcSettingsResetDefault");
    return (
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
        title={title}
        aria-label={title}
        className="w-5 h-5 rounded-md flex items-center justify-center shrink-0 text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
      >
        <RotateCcw className="w-3 h-3" />
      </button>
    );
  };

  const renderSliderRow = (def: McOptionSliderDef, isAudioMixer = false) => {
    const active = isKeyConfigured(def.key);
    const raw = effectiveOptions[def.key] ?? def.defaultRaw;
    const numericVal = def.fromRaw(raw);
    const isMuted = isAudioMixer && numericVal <= 0;

    return (
      <div key={def.key} className="group py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {isAudioMixer ? (
              <button
                type="button"
                onClick={() =>
                  onSetOption(
                    def.key,
                    def.toRaw(
                      isMuted
                        ? def.key === "soundCategory_master"
                          ? 100
                          : 50
                        : 0
                    )
                  )
                }
                title={
                  isMuted
                    ? t("mcSettingsUnmuteAudio")
                    : t("mcSettingsMuteAudio")
                }
                aria-label={
                  isMuted
                    ? t("mcSettingsUnmuteAudio")
                    : t("mcSettingsMuteAudio")
                }
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isMuted
                    ? "bg-ink/[0.04] text-(color:--text-muted)/70 hover:text-(color:--text-secondary)"
                    : active
                      ? "bg-ink/[0.08] text-(color:--text-primary) hover:bg-ink/[0.13]"
                      : "bg-ink/[0.04] text-(color:--text-muted) hover:text-(color:--text-primary)"
                }`}
              >
                {isMuted ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
            ) : (
              renderStatusDot(def.key)
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`text-[12.5px] truncate ${
                    active
                      ? "text-(color:--text-primary) font-medium"
                      : "text-(color:--text-secondary)"
                  }`}
                >
                  {def.label[lang]}
                </span>
                {isAudioMixer && active && renderStatusDot(def.key)}
                {renderResetButton(def.key, def.defaultRaw)}
              </div>
              {def.hint && (
                <div className="text-[11px] text-(color:--text-muted)/75 truncate mt-0.5">
                  {def.hint[lang]}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 ml-auto">
            <div className="w-[126px] @[520px]:w-[164px] shrink-0">
              <RangeSlider
                min={def.min}
                max={def.max}
                step={def.step}
                value={numericVal}
                onChange={(val) => onSetOption(def.key, def.toRaw(val))}
                ariaLabel={def.label[lang]}
              />
            </div>
            <span
              className={`min-w-[74px] text-right text-[12px] font-mono tabular-nums shrink-0 ${
                active
                  ? "text-(color:--text-primary) font-medium"
                  : "text-(color:--text-muted)"
              }`}
            >
              {def.formatDisplay(numericVal, lang)}
            </span>
          </div>
        </div>

        {def.key === "fov" && (
          <div className="flex items-center justify-end gap-1 -mt-0.5">
            {FOV_QUICK_PRESETS.map((deg) => {
              const selected = numericVal === deg;
              return (
                <button
                  key={deg}
                  type="button"
                  onClick={() => onSetOption(def.key, def.toRaw(deg))}
                  className={`h-5 px-2 rounded-md text-[10.5px] font-mono tabular-nums transition-colors cursor-pointer ${
                    selected
                      ? "bg-(--bg-selected) text-(color:--text-primary) font-medium shadow-[inset_0_1px_0_var(--bevel-subtle)]"
                      : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06]"
                  }`}
                >
                  {deg}°
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderSelectRow = (def: McOptionSelectDef) => {
    const active = isKeyConfigured(def.key);
    const raw = effectiveOptions[def.key] ?? def.defaultRaw;
    const normalized = def.normalizeRaw ? def.normalizeRaw(raw) : raw.trim();

    return (
      <div
        key={def.key}
        className="group py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {renderStatusDot(def.key)}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`text-[12.5px] truncate ${
                  active
                    ? "text-(color:--text-primary) font-medium"
                    : "text-(color:--text-secondary)"
                }`}
              >
                {def.label[lang]}
              </span>
              {renderResetButton(def.key, def.defaultRaw)}
            </div>
            {def.hint && (
              <div className="text-[11px] text-(color:--text-muted)/75 truncate mt-0.5">
                {def.hint[lang]}
              </div>
            )}
          </div>
        </div>

        <div
          className={`inline-flex flex-wrap items-center gap-0.5 shrink-0 ml-auto ${SEGMENT_TRACK_SURFACE}`}
        >
          {def.choices.map((choice) => {
            const isSelected = normalized === choice.value;
            return (
              <button
                key={choice.value}
                type="button"
                onClick={() => onSetOption(def.key, choice.value)}
                title={choice.label[lang]}
                className={`h-6.5 px-2.5 rounded-[8px] text-[11.5px] leading-none transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? active
                      ? "bg-(--bg-selected) text-(color:--text-primary) font-medium shadow-[inset_0_1px_0_var(--bevel-subtle)]"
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

  const renderToggleRow = (def: McOptionToggleDef) => {
    const active = isKeyConfigured(def.key);
    const raw = effectiveOptions[def.key] ?? def.defaultRaw;
    const checked = getToggleValue(def, raw);

    return (
      <div
        key={def.key}
        className="group py-2.5 flex items-center justify-between gap-4"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {renderStatusDot(def.key)}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`text-[12.5px] truncate ${
                  active
                    ? "text-(color:--text-primary) font-medium"
                    : "text-(color:--text-secondary)"
                }`}
              >
                {def.label[lang]}
              </span>
              {renderResetButton(def.key, def.defaultRaw)}
            </div>
            {def.hint && (
              <div className="text-[11px] text-(color:--text-muted)/75 truncate mt-0.5">
                {def.hint[lang]}
              </div>
            )}
          </div>
        </div>

        <Switch
          checked={checked}
          onChange={(val) => onSetOption(def.key, formatToggleRaw(def, val))}
          ariaLabel={def.label[lang]}
          tone={active ? "solid" : "subtle"}
        />
      </div>
    );
  };

  const renderLanguageRow = (def: McOptionLanguageDef) => {
    const active = isKeyConfigured(def.key);
    const currentVal = (effectiveOptions[def.key] ?? def.defaultRaw).trim();

    return (
      <div key={def.key} className="group py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {renderStatusDot(def.key)}
            <Globe className="w-3.5 h-3.5 text-(color:--text-muted) shrink-0" />
            <span
              className={`text-[12.5px] truncate ${
                active
                  ? "text-(color:--text-primary) font-medium"
                  : "text-(color:--text-secondary)"
              }`}
            >
              {def.label[lang]}
            </span>
            {renderResetButton(def.key, def.defaultRaw)}
          </div>

          <span className="px-2 py-0.5 rounded-md bg-ink/[0.06] text-[11px] font-mono text-(color:--text-primary) shrink-0">
            {currentVal}
          </span>
        </div>

        <div className="pl-3.5 flex flex-wrap gap-1.5">
          {MC_LANGUAGE_PRESETS.map((lp) => {
            const selected = currentVal.toLowerCase() === lp.code;
            return (
              <button
                key={lp.code}
                type="button"
                onClick={() => onSetOption(def.key, lp.code)}
                className={`h-6.5 px-2.5 rounded-lg border text-[11.5px] transition-colors cursor-pointer ${
                  selected
                    ? "bg-(--bg-selected) border-(--border-default) text-(color:--text-primary) font-medium"
                    : "bg-ink/[0.02] border-(--border-subtle) text-(color:--text-secondary) hover:bg-ink/[0.065] hover:text-(color:--text-primary)"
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
          className="pl-3.5 flex items-center gap-1.5"
        >
          <input
            type="text"
            value={customLangInput}
            onChange={(e) => setCustomLangInput(e.target.value)}
            placeholder={t("mcSettingsCustomLangPlaceholder")}
            spellCheck={false}
            className="flex-1 max-w-[220px] h-7 px-2.5 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[11.5px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong)"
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
        return renderSliderRow(def, isAudioMixer);
      case "select":
        return renderSelectRow(def);
      case "toggle":
        return renderToggleRow(def);
      case "language":
        return renderLanguageRow(def);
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
    const canRemove = canResetKey(key, defaultRaw, isModKey);

    return (
      <div
        key={key}
        className={`group rounded-lg px-2 py-1.5 -mx-2 flex items-center justify-between gap-2 transition-colors ${
          isRecording
            ? "bg-ink/[0.07]"
            : "hover:bg-ink/[0.045]"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {hasConflict ? (
            <span
              title={`${t("mcSettingsKeyConflict")}: ${conflicts!.join(", ")}`}
              className="w-1.5 h-1.5 rounded-full bg-tone-warn shrink-0"
            />
          ) : (
            renderStatusDot(key)
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`text-[12.5px] truncate ${
                  active || isModKey
                    ? "text-(color:--text-primary)"
                    : "text-(color:--text-secondary)"
                }`}
                title={key}
              >
                {label}
              </span>
              {hasConflict && (
                <span
                  title={`${t("mcSettingsKeyConflict")}: ${conflicts!.join(", ")}`}
                  className="inline-flex items-center text-tone-warn shrink-0"
                >
                  <AlertTriangle className="w-3 h-3" />
                </span>
              )}
            </div>
            {isModKey && (
              <div className="text-[10px] font-mono text-(color:--text-muted)/65 truncate">
                {key}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isUnbound && !isRecording && (
            <button
              type="button"
              onClick={() => onSetOption(key, "key.keyboard.unknown")}
              title={t("mcSettingsUnbindKey")}
              aria-label={t("mcSettingsUnbindKey")}
              className="w-6 h-6 rounded-md flex items-center justify-center text-(color:--text-muted)/70 hover:text-(color:--text-primary) hover:bg-ink/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}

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
              className="w-6 h-6 rounded-md flex items-center justify-center text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
            >
              {isModKey ? (
                <Trash2 className="w-3 h-3" />
              ) : (
                <RotateCcw className="w-3 h-3" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setRecordingKey(isRecording ? null : key)}
            title={isRecording ? t("mcSettingsPressKeyHint") : rawVal}
            className={`min-w-[70px] max-w-[144px] h-7 px-2.5 rounded-lg border text-[11.5px] font-mono truncate transition-all cursor-pointer btn-bevel-subtle ${
              isRecording
                ? "bg-accent text-on-accent border-transparent font-semibold animate-pulse"
                : hasConflict
                  ? "bg-amber-500/12 border-amber-500/35 text-tone-warn-strong hover:bg-amber-500/18"
                  : isUnbound
                    ? "bg-(--bg-recessed) border-(--border-subtle) text-(color:--text-muted)/70 hover:text-(color:--text-secondary) hover:border-(--border-default)"
                    : active
                      ? "bg-(--bg-selected) border-(--border-default) text-(color:--text-primary) hover:border-(--border-strong)"
                      : "bg-(--bg-control) border-(--border-subtle) text-(color:--text-secondary) hover:bg-ink/[0.08] hover:text-(color:--text-primary)"
            }`}
          >
            {isRecording
              ? t("mcSettingsPressKey")
              : formatMcKeyLabel(rawVal, lang)}
          </button>
        </div>
      </div>
    );
  };

  const hotbarKeybinds = useMemo(
    () => MC_KEYBINDS_CATALOG.filter((kb) => HOTBAR_KEYS.has(kb.key)),
    []
  );

  const anyHotbarResettable = useMemo(
    () => hotbarKeybinds.some((kb) => canResetKey(kb.key, kb.defaultRaw)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hotbarKeybinds, effectiveOptions, scope, instanceMode, globalPresetOptions]
  );

  const handleResetHotbar = () => {
    for (const kb of hotbarKeybinds) {
      if (!canResetKey(kb.key, kb.defaultRaw)) continue;
      if (scope === "global") {
        onRemoveOption(kb.key);
      } else {
        onSetOption(kb.key, kb.defaultRaw);
      }
    }
  };

  const renderHotbarStrip = () => {
    const visibleSlots = onlyConfigured
      ? hotbarKeybinds.filter((kb) => isKeyConfigured(kb.key))
      : hotbarKeybinds;
    if (visibleSlots.length === 0) return null;

    return (
      <div className="space-y-2 pb-3 border-b border-(--border-subtle)">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
            {t("mcSettingsHotbarSlots")}
          </span>
          {anyHotbarResettable && (
            <button
              type="button"
              onClick={handleResetHotbar}
              className="text-[11px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
            >
              {t("mcSettingsResetHotbar")}
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 @[420px]:grid-cols-9 gap-1.5">
          {hotbarKeybinds.map((kb, idx) => {
            const active = isKeyConfigured(kb.key);
            const rawVal = effectiveOptions[kb.key] ?? kb.defaultRaw;
            const isRecording = recordingKey === kb.key;
            const conflicts = keybindConflicts.get(kb.key);
            const hasConflict = Boolean(conflicts && conflicts.length > 0);
            const dimmed = onlyConfigured && !active;

            return (
              <button
                key={kb.key}
                type="button"
                onClick={() => setRecordingKey(isRecording ? null : kb.key)}
                title={
                  isRecording
                    ? t("mcSettingsPressKeyHint")
                    : hasConflict
                      ? `${kb.label[lang]}: ${formatMcKeyLabel(rawVal, lang)} (${t("mcSettingsKeyConflict")}: ${conflicts!.join(", ")})`
                      : `${kb.label[lang]}: ${formatMcKeyLabel(rawVal, lang)}`
                }
                className={`rounded-[10px] border py-1.5 px-1 flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer min-w-0 ${
                  dimmed ? "opacity-35" : ""
                } ${
                  isRecording
                    ? "bg-accent text-on-accent border-transparent animate-pulse"
                    : hasConflict
                      ? "bg-amber-500/12 border-amber-500/35 text-tone-warn-strong hover:bg-amber-500/18"
                      : active
                        ? "bg-(--bg-selected) border-(--border-default) text-(color:--text-primary) hover:border-(--border-strong)"
                        : "bg-(--bg-recessed) border-(--border-subtle) text-(color:--text-secondary) hover:bg-ink/[0.06] hover:text-(color:--text-primary)"
                }`}
              >
                <span className="text-[10px] font-mono opacity-55 leading-none">
                  {idx + 1}
                </span>
                <span className="text-[11.5px] font-mono font-semibold truncate max-w-full leading-tight">
                  {isRecording ? "…" : formatMcKeyLabel(rawVal, lang)}
                </span>
              </button>
            );
          })}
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

  // Search results across all categories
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearching, query, onlyConfigured, effectiveOptions, moddedKeybinds, lang]);

  // Quick essentials view data
  const quickOptions = useMemo(() => {
    const byKey = new Map(MC_OPTIONS_CATALOG.map((def) => [def.key, def]));
    const list: McOptionDef[] = [];
    for (const k of QUICK_OPTION_KEYS) {
      const def = byKey.get(k);
      if (def && (!onlyConfigured || isKeyConfigured(def.key))) {
        list.push(def);
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyConfigured, effectiveOptions]);

  const quickKeybinds = useMemo(() => {
    const byKey = new Map(MC_KEYBINDS_CATALOG.map((kb) => [kb.key, kb]));
    const list: McKeybindDef[] = [];
    for (const k of QUICK_KEYBIND_KEYS) {
      const kb = byKey.get(k);
      if (kb && (!onlyConfigured || isKeyConfigured(kb.key))) {
        list.push(kb);
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyConfigured, effectiveOptions]);

  // Filtered options for current standard category
  const currentCategoryOptions = useMemo(() => {
    if (
      activeCategory === "quick" ||
      activeCategory === "keybinds" ||
      activeCategory === "raw"
    ) {
      return [];
    }
    return MC_OPTIONS_CATALOG.filter(
      (def) => def.category === activeCategory && matchesOptionSearch(def)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory, onlyConfigured, effectiveOptions]);

  const rawSortedKeys = useMemo(() => {
    return Object.keys(effectiveOptions).sort((a, b) => a.localeCompare(b));
  }, [effectiveOptions]);

  const renderEmptyFilteredState = () => (
    <div className="py-12 text-center space-y-2">
      <div className="text-[12.5px] text-(color:--text-muted)">
        {t("mcSettingsNoMatches")}
      </div>
      {(onlyConfigured || isSearching) && (
        <button
          type="button"
          onClick={() => {
            setSearch("");
            setOnlyConfigured(false);
          }}
          className="text-[11.5px] text-accent-text hover:underline cursor-pointer"
        >
          {isSearching ? t("resetFilter") : t("mcSettingsFilterAll")}
        </button>
      )}
    </div>
  );

  return (
    <div className={`@container/editor flex-1 min-h-0 flex flex-col ${className}`}>
      <div className="flex-1 min-h-0 flex flex-col @[640px]/editor:flex-row gap-2.5">
        {/* Left floating sidebar island — mirrors VersionSidebar / SidebarShell */}
        <aside className="w-full @[640px]/editor:w-[212px] @[640px]/editor:h-full shrink-0 rounded-2xl bg-(--bg-panel) panel-surface flex flex-col p-2.5 select-none overflow-hidden">
          {sidebarTitle && (
            <div className="h-8 px-1 mb-2 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <GamepadIcon className="size-4 shrink-0 text-(color:--text-muted)" />
                <h2
                  id={titleId}
                  className="text-[13.5px] font-semibold tracking-tight text-(color:--text-primary) truncate"
                >
                  {sidebarTitle}
                </h2>
              </div>

              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  title={`${t("close")} (Esc)`}
                  aria-label={t("close")}
                  className="@[640px]/editor:hidden w-7 h-7 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {/* Recessed borderless search — mirrors SidebarSearchInput */}
          <div className="h-8 rounded-xl bg-(--bg-recessed) px-2.5 flex items-center gap-1.5 mb-2 shrink-0">
            <Search className="w-3.5 h-3.5 text-(color:--text-muted)/65 shrink-0 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("mcSettingsSearchShort")}
              className="flex-1 min-w-0 bg-transparent text-[12px] text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  searchInputRef.current?.focus();
                }}
                aria-label={t("clear")}
                className="text-(color:--text-muted)/65 hover:text-(color:--text-primary) transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Category nav — mirrors VersionSidebar rows */}
          <nav className="flex @[640px]/editor:flex-col gap-1 overflow-x-auto @[640px]/editor:overflow-y-auto @[640px]/editor:flex-1 min-h-0">
            {NAV_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const isActive = !isSearching && activeCategory === cat.id;
              const count = categoryCounts[cat.id];
              const showConflictDot = cat.id === "keybinds" && conflictCount > 0;

              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(cat.id);
                    if (isSearching) setSearch("");
                  }}
                  className={`h-9 px-2.5 rounded-xl text-[12.5px] flex items-center justify-between gap-2 shrink-0 transition-all cursor-pointer select-none ${
                    isActive
                      ? "bg-(--bg-selected) text-(color:--text-primary) font-medium"
                      : "text-(color:--text-secondary) hover:bg-ink/[0.05] hover:text-(color:--text-primary)"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive
                          ? "text-(color:--text-primary)"
                          : "text-(color:--text-muted)"
                      }`}
                    />
                    <span className="truncate">{categoryLabel(cat.id)}</span>
                  </span>

                  <span className="flex items-center gap-1.5 shrink-0">
                    {showConflictDot && (
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-tone-warn"
                      />
                    )}
                    {count > 0 && (
                      <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted)/75">
                        {count}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Pinned sidebar footer — mirrors SidebarFooter */}
          {sidebarFooter && (
            <div className="mt-2 pt-2 border-t border-(--border-subtle) shrink-0">
              {sidebarFooter}
            </div>
          )}
        </aside>

        {/* Right floating content island — mirrors App.tsx workspace panel */}
        <section className="@container flex-1 min-w-0 min-h-0 rounded-2xl bg-(--bg-panel) panel-surface overflow-hidden flex flex-col">
          {/* Compact section header */}
          <div className="h-12 px-4 @[640px]/editor:px-5 border-b border-(--border-subtle) flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13.5px] font-semibold tracking-tight text-(color:--text-primary) truncate">
                {isSearching
                  ? `${t("mcSettingsSearchResults")}: «${search.trim()}»`
                  : categoryLabel(activeCategory)}
              </span>
              {contextLabel && (
                <>
                  <span
                    aria-hidden="true"
                    className="hidden @[420px]:inline text-(color:--text-muted)/45 select-none shrink-0"
                  >
                    ·
                  </span>
                  <span className="hidden @[420px]:inline text-[12px] text-(color:--text-muted) truncate">
                    {contextLabel}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {headerExtra}

              <button
                type="button"
                onClick={() => setOnlyConfigured((v) => !v)}
                className={`h-7 px-2.5 rounded-lg border text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  onlyConfigured
                    ? "bg-(--bg-selected) border-(--border-default) text-(color:--text-primary)"
                    : "bg-(--bg-control) border-(--border-subtle) text-(color:--text-muted) hover:text-(color:--text-primary) hover:border-(--border-default)"
                }`}
              >
                <span>{t("mcSettingsFilterModified")}</span>
                <span className="font-mono tabular-nums text-[10.5px] opacity-75">
                  {totalConfigured}
                </span>
              </button>

              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  title={`${t("close")} (Esc)`}
                  aria-label={t("close")}
                  className={`${
                    sidebarTitle ? "hidden @[640px]/editor:flex" : "flex"
                  } w-7 h-7 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] items-center justify-center shrink-0 transition-colors cursor-pointer`}
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable flat content body */}
          <ScrollArea
            className="flex-1 min-h-0"
            viewportClassName="px-4 @[640px]/editor:px-5"
            contentClassName="py-3 pb-6"
            trackInsetTop={6}
            trackInsetBottom={12}
            fadeEdges
          >
            {scope === "instance" && !fileExists && rawTotalKeys === 0 && (
            <div className="mb-3 rounded-xl bg-ink/[0.025] border border-(--border-subtle) px-3 py-2 text-[11.5px] text-(color:--text-muted) leading-snug">
              {t("mcSettingsEmptyFileHint")}
            </div>
          )}

          {isSearching && searchResults ? (
            searchResults.total === 0 ? (
              renderEmptyFilteredState()
            ) : (
              <div className="space-y-5">
                {searchResults.matchedOptions.length > 0 && (
                  <div className="divide-y divide-(--border-subtle)">
                    {searchResults.matchedOptions.map((def) =>
                      renderOption(
                        def,
                        def.category === "audio" && def.kind === "slider"
                      )
                    )}
                  </div>
                )}

                {(searchResults.matchedKeybinds.length > 0 ||
                  searchResults.matchedModKeys.length > 0) && (
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
                      {t("mcSettingsCatKeybinds")}
                    </div>
                    <div className="grid grid-cols-1 @[540px]:grid-cols-2 gap-x-6 gap-y-0.5">
                      {searchResults.matchedKeybinds.map((kb) =>
                        renderKeybindRow(
                          kb.key,
                          kb.label[lang],
                          kb.defaultRaw,
                          false
                        )
                      )}
                      {searchResults.matchedModKeys.map((mk) =>
                        renderKeybindRow(
                          mk,
                          formatModKeybindName(mk),
                          undefined,
                          true
                        )
                      )}
                    </div>
                  </div>
                )}

                {searchResults.matchedExtraRaw.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
                      options.txt
                    </div>
                    <div className="rounded-xl bg-(--bg-recessed)/55 border border-(--border-subtle) divide-y divide-(--border-subtle) overflow-hidden">
                      {searchResults.matchedExtraRaw.map((k) => (
                        <div
                          key={k}
                          className="px-3 py-1.5 flex items-center gap-2"
                        >
                          <span className="text-[12px] font-mono text-(color:--text-secondary) truncate flex-1">
                            {k}
                          </span>
                          <input
                            type="text"
                            value={effectiveOptions[k] ?? ""}
                            onChange={(e) => onSetOption(k, e.target.value)}
                            className="w-28 @[440px]:w-40 @[560px]:w-48 h-7 px-2 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) focus:outline-none focus:border-(--border-strong)"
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
                  </div>
                )}
              </div>
            )
          ) : activeCategory === "quick" ? (
            quickOptions.length === 0 && quickKeybinds.length === 0 ? (
              renderEmptyFilteredState()
            ) : (
              <div className="space-y-5">
                {quickOptions.length > 0 && (
                  <div>
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80 mb-1">
                      {t("mcSettingsQuickOptions")}
                    </div>
                    <div className="divide-y divide-(--border-subtle)">
                      {quickOptions.map((def) =>
                        renderOption(
                          def,
                          def.category === "audio" && def.kind === "slider"
                        )
                      )}
                    </div>
                  </div>
                )}

                {quickKeybinds.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-(--border-subtle)">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
                        {t("mcSettingsQuickKeybinds")}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveCategory("keybinds")}
                        className="inline-flex items-center gap-0.5 text-[11.5px] text-(color:--text-muted) hover:text-(color:--text-primary) transition-colors cursor-pointer"
                      >
                        <span>{t("mcSettingsAllKeybinds")}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 @[540px]:grid-cols-2 gap-x-6 gap-y-0.5">
                      {quickKeybinds.map((kb) =>
                        renderKeybindRow(
                          kb.key,
                          kb.label[lang],
                          kb.defaultRaw,
                          false
                        )
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          ) : activeCategory === "video" ||
            activeCategory === "controls" ||
            activeCategory === "interface" ? (
            currentCategoryOptions.length === 0 ? (
              renderEmptyFilteredState()
            ) : (
              <div className="divide-y divide-(--border-subtle)">
                {currentCategoryOptions.map((def) => renderOption(def, false))}
              </div>
            )
          ) : activeCategory === "audio" ? (
            currentCategoryOptions.length === 0 ? (
              renderEmptyFilteredState()
            ) : (
              <div className="divide-y divide-(--border-subtle)">
                {currentCategoryOptions.map((def) =>
                  renderOption(def, def.kind === "slider")
                )}
              </div>
            )
          ) : activeCategory === "keybinds" ? (
            <div className="space-y-4">
              {conflictCount > 0 && (
                <div className="rounded-xl bg-amber-500/[0.08] border border-amber-500/25 px-3 py-2 flex items-center gap-2 text-[11.5px] text-tone-warn">
                  <AlertTriangle className="w-3.5 h-3.5 text-tone-warn-icon shrink-0" />
                  <span>
                    {t("mcSettingsConflictsSummary")} ({conflictCount})
                  </span>
                </div>
              )}

              {renderHotbarStrip()}

              {KEYBIND_GROUP_ORDER.map((group) => {
                const items = MC_KEYBINDS_CATALOG.filter(
                  (kb) =>
                    kb.group === group &&
                    !HOTBAR_KEYS.has(kb.key) &&
                    matchesKeybindSearch(kb)
                );
                if (items.length === 0) return null;
                return (
                  <div key={group} className="space-y-1">
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
                      {MC_KEYBIND_GROUP_LABELS[group][lang]}
                    </div>
                    <div className="grid grid-cols-1 @[540px]:grid-cols-2 gap-x-6 gap-y-0.5">
                      {items.map((kb) =>
                        renderKeybindRow(
                          kb.key,
                          kb.label[lang],
                          kb.defaultRaw,
                          false
                        )
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Modded & custom keybinds */}
              <div className="space-y-2 pt-3 border-t border-(--border-subtle)">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-(color:--text-muted)/80">
                    {t("mcSettingsModKeybinds")}
                  </span>
                  {moddedKeybinds.length > 0 && (
                    <span className="text-[10.5px] font-mono tabular-nums text-(color:--text-muted)/70">
                      {moddedKeybinds.length}
                    </span>
                  )}
                </div>

                {moddedKeybinds.length > 0 && (
                  <div className="grid grid-cols-1 @[540px]:grid-cols-2 gap-x-6 gap-y-0.5">
                    {moddedKeybinds.map((mk) =>
                      renderKeybindRow(
                        mk,
                        formatModKeybindName(mk),
                        undefined,
                        true
                      )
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
                    className="h-8 px-3 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) disabled:opacity-40 border border-(--border-subtle) text-[12px] leading-none text-(color:--text-primary) inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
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
              <form
                onSubmit={handleAddRawOption}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={rawNewKey}
                  onChange={(e) => setRawNewKey(e.target.value)}
                  placeholder={t("mcSettingsRawKeyPlaceholder")}
                  spellCheck={false}
                  className="flex-1 min-w-[130px] h-8 px-2.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong)"
                />
                <span className="text-(color:--text-muted)/65 font-mono">:</span>
                <input
                  type="text"
                  value={rawNewVal}
                  onChange={(e) => setRawNewVal(e.target.value)}
                  placeholder={t("mcSettingsRawValPlaceholder")}
                  spellCheck={false}
                  className="flex-1 min-w-[110px] h-8 px-2.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) placeholder:text-(color:--text-muted)/60 focus:outline-none focus:border-(--border-strong)"
                />
                <button
                  type="submit"
                  disabled={!rawNewKey.trim() || rawNewKey.includes(":")}
                  className="h-8 px-3 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) disabled:opacity-40 border border-(--border-subtle) text-[12px] leading-none font-medium text-(color:--text-primary) inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("mcSettingsAddBtn")}</span>
                </button>
                {rawSortedKeys.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleCopyOptionsTxt()}
                    className="h-8 px-2.5 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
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
                <div className="rounded-xl bg-(--bg-recessed)/55 border border-(--border-subtle) divide-y divide-(--border-subtle) overflow-hidden">
                  {rawSortedKeys.map((key) => (
                    <div
                      key={key}
                      className="px-3 py-1.5 flex items-center gap-2 hover:bg-ink/[0.025] transition-colors"
                    >
                      {renderStatusDot(key)}
                      <span className="text-[12px] font-mono text-(color:--text-secondary) truncate flex-1 select-text">
                        {key}
                      </span>
                      <input
                        type="text"
                        value={effectiveOptions[key] ?? ""}
                        onChange={(e) => onSetOption(key, e.target.value)}
                        spellCheck={false}
                        className="w-28 @[440px]:w-40 @[560px]:w-48 h-7 px-2 rounded-lg bg-(--bg-recessed) border border-(--border-subtle) text-[12px] font-mono text-(color:--text-primary) focus:outline-none focus:border-(--border-strong) transition-colors"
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
                  ))}
                </div>
              )}
            </div>
          )}
        </ScrollArea>
        </section>
      </div>
    </div>
  );
}
