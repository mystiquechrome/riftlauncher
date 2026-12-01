import type { Language } from "@/shared/types";

export type McOptionCategory =
  | "video"
  | "audio"
  | "controls"
  | "keybinds"
  | "interface"
  | "raw";

export type McKeybindGroup =
  | "movement"
  | "gameplay"
  | "inventory"
  | "multiplayer"
  | "misc";

export interface LocalizedText {
  en: string;
  ru: string;
}

export interface McSelectChoice {
  value: string;
  label: LocalizedText;
}

export interface McOptionSliderDef {
  kind: "slider";
  key: string;
  category: Exclude<McOptionCategory, "keybinds" | "raw">;
  label: LocalizedText;
  hint?: LocalizedText;
  defaultRaw: string;
  min: number;
  max: number;
  step: number;
  /** Convert raw options.txt string -> slider numeric value */
  fromRaw: (raw: string) => number;
  /** Convert slider numeric value -> options.txt string */
  toRaw: (val: number) => string;
  /** Display formatted value to user */
  formatDisplay: (val: number, lang: Language) => string;
  /** Featured full-width row (e.g. Master volume or FOV) */
  featured?: boolean;
}

export interface McOptionToggleDef {
  kind: "toggle";
  key: string;
  category: Exclude<McOptionCategory, "keybinds" | "raw">;
  label: LocalizedText;
  hint?: LocalizedText;
  defaultRaw: string;
  fromRaw?: (raw: string) => boolean;
  toRaw?: (val: boolean) => string;
}

export interface McOptionSelectDef {
  kind: "select";
  key: string;
  category: Exclude<McOptionCategory, "keybinds" | "raw">;
  label: LocalizedText;
  hint?: LocalizedText;
  defaultRaw: string;
  choices: McSelectChoice[];
  normalizeRaw?: (raw: string) => string;
}

export interface McOptionLanguageDef {
  kind: "language";
  key: string;
  category: "interface";
  label: LocalizedText;
  hint?: LocalizedText;
  defaultRaw: string;
}

export type McOptionDef =
  | McOptionSliderDef
  | McOptionToggleDef
  | McOptionSelectDef
  | McOptionLanguageDef;

export interface McKeybindDef {
  key: string;
  group: McKeybindGroup;
  label: LocalizedText;
  defaultRaw: string;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function formatCleanFloat(n: number, decimals = 2): string {
  const fixed = n.toFixed(decimals);
  // Keep at least one decimal place for Minecraft floats like 0.0 / 1.0
  const trimmed = fixed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, ".0");
  return trimmed;
}

const pctFromRaw = (raw: string, fallback = 100): number => {
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.round(clamp(parsed, 0, 1) * 100);
};

const pctToRaw = (val: number): string => formatCleanFloat(clamp(val, 0, 100) / 100, 2);

const intFromRaw = (raw: string, fallback: number, min: number, max: number): number => {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return clamp(parsed, min, max);
};

export const MC_LANGUAGE_PRESETS: Array<{ code: string; label: string }> = [
  { code: "en_us", label: "English (US)" },
  { code: "ru_ru", label: "Русский" },
  { code: "uk_ua", label: "Українська" },
  { code: "be_by", label: "Беларуская" },
  { code: "en_gb", label: "English (UK)" },
  { code: "de_de", label: "Deutsch" },
  { code: "fr_fr", label: "Français" },
  { code: "es_es", label: "Español" },
  { code: "pt_br", label: "Português (BR)" },
  { code: "pl_pl", label: "Polski" },
  { code: "it_it", label: "Italiano" },
  { code: "tr_tr", label: "Türkçe" },
  { code: "zh_cn", label: "简体中文" },
  { code: "ja_jp", label: "日本語" },
  { code: "ko_kr", label: "한국어" },
];

export const MC_OPTIONS_CATALOG: McOptionDef[] = [
  // =========================================================================
  // VIDEO & GRAPHICS
  // =========================================================================
  {
    kind: "slider",
    key: "fov",
    category: "video",
    label: { en: "Field of View (FOV)", ru: "Поле зрения (FOV)" },
    hint: { en: "70° normal · 110° Quake Pro", ru: "70° обычно · 110° Quake Pro" },
    defaultRaw: "0.0",
    min: 30,
    max: 110,
    step: 1,
    featured: true,
    fromRaw: (raw) => {
      const n = Number.parseFloat(raw);
      if (!Number.isFinite(n)) return 70;
      // Handle both normalized [-1.0..1.0] (vanilla options.txt) and direct degrees
      if (Math.abs(n) <= 2.5) {
        return clamp(Math.round(70 + n * 40), 30, 110);
      }
      return clamp(Math.round(n), 30, 110);
    },
    toRaw: (deg) => formatCleanFloat((clamp(deg, 30, 110) - 70) / 40, 4),
    formatDisplay: (deg, lang) => {
      if (deg === 70) return lang === "ru" ? "70° (обычно)" : "70° (Normal)";
      if (deg === 110) return "110° (Quake Pro)";
      return `${deg}°`;
    },
  },
  {
    kind: "slider",
    key: "renderDistance",
    category: "video",
    label: { en: "Render Distance", ru: "Дальность прорисовки" },
    defaultRaw: "12",
    min: 2,
    max: 32,
    step: 1,
    fromRaw: (raw) => intFromRaw(raw, 12, 2, 32),
    toRaw: (val) => String(Math.round(val)),
    formatDisplay: (val, lang) =>
      lang === "ru" ? `${val} чанков` : `${val} chunks`,
  },
  {
    kind: "slider",
    key: "simulationDistance",
    category: "video",
    label: { en: "Simulation Distance", ru: "Дальность симуляции" },
    defaultRaw: "12",
    min: 5,
    max: 32,
    step: 1,
    fromRaw: (raw) => intFromRaw(raw, 12, 5, 32),
    toRaw: (val) => String(Math.round(val)),
    formatDisplay: (val, lang) =>
      lang === "ru" ? `${val} чанков` : `${val} chunks`,
  },
  {
    kind: "slider",
    key: "maxFps",
    category: "video",
    label: { en: "Max Framerate", ru: "Макс. частота кадров" },
    defaultRaw: "120",
    min: 10,
    max: 260,
    step: 10,
    fromRaw: (raw) => intFromRaw(raw, 120, 10, 260),
    toRaw: (val) => String(Math.round(val)),
    formatDisplay: (val, lang) =>
      val >= 260
        ? lang === "ru"
          ? "без лимита"
          : "unlimited"
        : `${val} FPS`,
  },
  {
    kind: "slider",
    key: "gamma",
    category: "video",
    label: { en: "Brightness", ru: "Яркость" },
    defaultRaw: "0.5",
    min: 0,
    max: 100,
    step: 5,
    fromRaw: (raw) => pctFromRaw(raw, 50),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) => {
      if (val <= 0) return lang === "ru" ? "тускло (0%)" : "Moody (0%)";
      if (val >= 100) return lang === "ru" ? "ярко (100%)" : "Bright (100%)";
      return `${val}%`;
    },
  },
  {
    kind: "select",
    key: "graphicsMode",
    category: "video",
    label: { en: "Graphics", ru: "Графика" },
    defaultRaw: "1",
    choices: [
      { value: "0", label: { en: "Fast", ru: "Быстрая" } },
      { value: "1", label: { en: "Fancy", ru: "Детальная" } },
      { value: "2", label: { en: "Fabulous!", ru: "Потрясающая" } },
    ],
  },
  {
    kind: "select",
    key: "renderClouds",
    category: "video",
    label: { en: "Clouds", ru: "Облака" },
    defaultRaw: "true",
    choices: [
      { value: "false", label: { en: "Off", ru: "Выкл" } },
      { value: "fast", label: { en: "Fast", ru: "Быстрые" } },
      { value: "true", label: { en: "Fancy", ru: "Детальные" } },
    ],
    normalizeRaw: (raw) => {
      const l = raw.trim().toLowerCase();
      if (l === "false" || l === "off" || l === "0") return "false";
      if (l === "fast") return "fast";
      return "true";
    },
  },
  {
    kind: "select",
    key: "particles",
    category: "video",
    label: { en: "Particles", ru: "Частицы" },
    defaultRaw: "0",
    choices: [
      { value: "0", label: { en: "All", ru: "Все" } },
      { value: "1", label: { en: "Decreased", ru: "Меньше" } },
      { value: "2", label: { en: "Minimal", ru: "Минимум" } },
    ],
  },
  {
    kind: "select",
    key: "guiScale",
    category: "video",
    label: { en: "GUI Scale", ru: "Интерфейс" },
    defaultRaw: "0",
    choices: [
      { value: "0", label: { en: "Auto", ru: "Авто" } },
      { value: "1", label: { en: "1×", ru: "1×" } },
      { value: "2", label: { en: "2×", ru: "2×" } },
      { value: "3", label: { en: "3×", ru: "3×" } },
      { value: "4", label: { en: "4×", ru: "4×" } },
    ],
  },
  {
    kind: "select",
    key: "attackIndicator",
    category: "video",
    label: { en: "Attack Indicator", ru: "Индикатор атаки" },
    defaultRaw: "1",
    choices: [
      { value: "0", label: { en: "Off", ru: "Выкл" } },
      { value: "1", label: { en: "Crosshair", ru: "Прицел" } },
      { value: "2", label: { en: "Hotbar", ru: "Панель" } },
    ],
  },
  {
    kind: "toggle",
    key: "enableVsync",
    category: "video",
    label: { en: "Use VSync", ru: "Вертикальная синхронизация" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "fullscreen",
    category: "video",
    label: { en: "Fullscreen", ru: "Полноэкранный режим" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "ao",
    category: "video",
    label: { en: "Smooth Lighting", ru: "Мягкое освещение" },
    defaultRaw: "true",
    fromRaw: (raw) => {
      const l = raw.trim().toLowerCase();
      return l !== "false" && l !== "0";
    },
    toRaw: (val) => (val ? "true" : "false"),
  },
  {
    kind: "toggle",
    key: "entityShadows",
    category: "video",
    label: { en: "Entity Shadows", ru: "Тени сущностей" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "bobView",
    category: "video",
    label: { en: "View Bobbing", ru: "Покачивание камеры" },
    defaultRaw: "true",
  },
  {
    kind: "slider",
    key: "mipmapLevels",
    category: "video",
    label: { en: "Mipmap Levels", ru: "Уровни детализации (Mipmap)" },
    defaultRaw: "4",
    min: 0,
    max: 4,
    step: 1,
    fromRaw: (raw) => intFromRaw(raw, 4, 0, 4),
    toRaw: (val) => String(Math.round(val)),
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}×`,
  },
  {
    kind: "slider",
    key: "biomeBlendRadius",
    category: "video",
    label: { en: "Biome Blend", ru: "Переход биомов" },
    defaultRaw: "2",
    min: 0,
    max: 7,
    step: 1,
    fromRaw: (raw) => intFromRaw(raw, 2, 0, 7),
    toRaw: (val) => String(Math.round(val)),
    formatDisplay: (val, lang) => {
      if (val === 0) return lang === "ru" ? "выкл" : "off";
      const grid = val * 2 + 1;
      return `${grid}×${grid}`;
    },
  },
  {
    kind: "slider",
    key: "entityDistanceScaling",
    category: "video",
    label: { en: "Entity Distance", ru: "Дальность сущностей" },
    defaultRaw: "1.0",
    min: 50,
    max: 500,
    step: 25,
    fromRaw: (raw) => {
      const n = Number.parseFloat(raw);
      if (!Number.isFinite(n)) return 100;
      return Math.round(clamp(n, 0.5, 5.0) * 100);
    },
    toRaw: (val) => formatCleanFloat(clamp(val, 50, 500) / 100, 2),
    formatDisplay: (val) => `${val}%`,
  },
  {
    kind: "slider",
    key: "fovEffectScale",
    category: "video",
    label: { en: "FOV Effects", ru: "Эффекты поля зрения" },
    hint: { en: "Speed & sprint camera stretch", ru: "Искажение FOV при беге и эффектах" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 5,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "screenEffectScale",
    category: "video",
    label: { en: "Distortion Effects", ru: "Искажения экрана" },
    hint: { en: "Nausea & Nether portal swirl", ru: "Тошнота и эффект портала Незера" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 5,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },

  // =========================================================================
  // AUDIO & SOUNDS
  // =========================================================================
  {
    kind: "slider",
    key: "soundCategory_master",
    category: "audio",
    label: { en: "Master Volume", ru: "Общая громкость" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    featured: true,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_music",
    category: "audio",
    label: { en: "Music", ru: "Музыка" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_record",
    category: "audio",
    label: { en: "Jukebox / Note Blocks", ru: "Пластинки и нотные блоки" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_weather",
    category: "audio",
    label: { en: "Weather", ru: "Погода" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_block",
    category: "audio",
    label: { en: "Blocks", ru: "Блоки" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_hostile",
    category: "audio",
    label: { en: "Hostile Creatures", ru: "Враждебные мобы" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_neutral",
    category: "audio",
    label: { en: "Friendly Creatures", ru: "Дружелюбные мобы" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_player",
    category: "audio",
    label: { en: "Players", ru: "Игроки" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_ambient",
    category: "audio",
    label: { en: "Ambient / Environment", ru: "Окружение" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "soundCategory_voice",
    category: "audio",
    label: { en: "Voice / Speech", ru: "Голос и диктор" },
    defaultRaw: "1.0",
    min: 0,
    max: 100,
    step: 1,
    fromRaw: (raw) => pctFromRaw(raw, 100),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "toggle",
    key: "showSubtitles",
    category: "audio",
    label: { en: "Show Subtitles", ru: "Показывать субтитры" },
    hint: { en: "Directional sound captions in corner", ru: "Отображение направления звуков в углу" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "directionalAudio",
    category: "audio",
    label: { en: "Directional Audio (HRTF)", ru: "Объёмный звук (HRTF)" },
    hint: { en: "Best with headphones", ru: "Улучшенное позиционирование в наушниках" },
    defaultRaw: "false",
  },

  // =========================================================================
  // CONTROLS & MOUSE
  // =========================================================================
  {
    kind: "slider",
    key: "mouseSensitivity",
    category: "controls",
    label: { en: "Mouse Sensitivity", ru: "Чувствительность мыши" },
    hint: { en: "100% is Minecraft default (0.5)", ru: "100% — стандарт Minecraft (0.5)" },
    defaultRaw: "0.5",
    min: 0,
    max: 200,
    step: 1,
    featured: true,
    fromRaw: (raw) => {
      const n = Number.parseFloat(raw);
      if (!Number.isFinite(n)) return 100;
      return Math.round(clamp(n, 0, 1) * 200);
    },
    toRaw: (val) => formatCleanFloat(clamp(val, 0, 200) / 200, 4),
    formatDisplay: (val) => {
      if (val === 0) return "0% (*yawn*)";
      if (val === 200) return "200% (HYPERSPEED)";
      return `${val}%`;
    },
  },
  {
    kind: "slider",
    key: "mouseWheelSensitivity",
    category: "controls",
    label: { en: "Scroll Sensitivity", ru: "Чувствительность колёсика" },
    defaultRaw: "1.0",
    min: 0.25,
    max: 5.0,
    step: 0.25,
    fromRaw: (raw) => {
      const n = Number.parseFloat(raw);
      if (!Number.isFinite(n)) return 1.0;
      return clamp(Math.round(n * 4) / 4, 0.25, 5.0);
    },
    toRaw: (val) => formatCleanFloat(clamp(val, 0.25, 5.0), 2),
    formatDisplay: (val) => `${val.toFixed(2)}×`,
  },
  {
    kind: "select",
    key: "toggleSprint",
    category: "controls",
    label: { en: "Sprint", ru: "Бег (Спринт)" },
    defaultRaw: "false",
    choices: [
      { value: "false", label: { en: "Hold", ru: "Удерживать" } },
      { value: "true", label: { en: "Toggle", ru: "Переключать" } },
    ],
  },
  {
    kind: "select",
    key: "toggleCrouch",
    category: "controls",
    label: { en: "Sneak", ru: "Красться" },
    defaultRaw: "false",
    choices: [
      { value: "false", label: { en: "Hold", ru: "Удерживать" } },
      { value: "true", label: { en: "Toggle", ru: "Переключать" } },
    ],
  },
  {
    kind: "select",
    key: "mainHand",
    category: "controls",
    label: { en: "Main Hand", ru: "Основная рука" },
    defaultRaw: "right",
    choices: [
      { value: "left", label: { en: "Left", ru: "Левая" } },
      { value: "right", label: { en: "Right", ru: "Правая" } },
    ],
    normalizeRaw: (raw) => (raw.trim().toLowerCase() === "left" ? "left" : "right"),
  },
  {
    kind: "toggle",
    key: "autoJump",
    category: "controls",
    label: { en: "Auto-Jump", ru: "Автопрыжок" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "rawMouseInput",
    category: "controls",
    label: { en: "Raw Mouse Input", ru: "Прямой ввод мыши" },
    hint: { en: "Bypass OS mouse acceleration", ru: "Без ускорения курсора ОС" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "invertYMouse",
    category: "controls",
    label: { en: "Invert Mouse Y", ru: "Инвертировать мышь" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "discrete_mouse_scroll",
    category: "controls",
    label: { en: "Discrete Scrolling", ru: "Дискретная прокрутка" },
    hint: { en: "Recommended on macOS trackpads", ru: "Полезно на трекпадах macOS" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "touchscreen",
    category: "controls",
    label: { en: "Touchscreen Mode", ru: "Сенсорный режим" },
    defaultRaw: "false",
  },

  // =========================================================================
  // CHAT, INTERFACE & ACCESSIBILITY
  // =========================================================================
  {
    kind: "language",
    key: "lang",
    category: "interface",
    label: { en: "In-Game Language", ru: "Язык игры" },
    hint: { en: "Minecraft UI language code", ru: "Код языка интерфейса Minecraft" },
    defaultRaw: "en_us",
  },
  {
    kind: "select",
    key: "chatVisibility",
    category: "interface",
    label: { en: "Chat Visibility", ru: "Отображение чата" },
    defaultRaw: "0",
    choices: [
      { value: "0", label: { en: "Shown", ru: "Виден" } },
      { value: "1", label: { en: "Commands Only", ru: "Только команды" } },
      { value: "2", label: { en: "Hidden", ru: "Скрыт" } },
    ],
  },
  {
    kind: "slider",
    key: "chatOpacity",
    category: "interface",
    label: { en: "Chat Text Opacity", ru: "Непрозрачность чата" },
    defaultRaw: "1.0",
    min: 10,
    max: 100,
    step: 5,
    fromRaw: (raw) => clamp(pctFromRaw(raw, 100), 10, 100),
    toRaw: pctToRaw,
    formatDisplay: (val) => `${val}%`,
  },
  {
    kind: "slider",
    key: "textBackgroundOpacity",
    category: "interface",
    label: { en: "Text Background Opacity", ru: "Фон текста и чата" },
    defaultRaw: "0.5",
    min: 0,
    max: 100,
    step: 5,
    fromRaw: (raw) => pctFromRaw(raw, 50),
    toRaw: pctToRaw,
    formatDisplay: (val, lang) =>
      val === 0 ? (lang === "ru" ? "выкл" : "off") : `${val}%`,
  },
  {
    kind: "slider",
    key: "chatScale",
    category: "interface",
    label: { en: "Chat Scale", ru: "Масштаб чата" },
    defaultRaw: "1.0",
    min: 20,
    max: 100,
    step: 5,
    fromRaw: (raw) => clamp(pctFromRaw(raw, 100), 20, 100),
    toRaw: pctToRaw,
    formatDisplay: (val) => `${val}%`,
  },
  {
    kind: "slider",
    key: "chatWidth",
    category: "interface",
    label: { en: "Chat Width", ru: "Ширина чата" },
    defaultRaw: "1.0",
    min: 20,
    max: 100,
    step: 5,
    fromRaw: (raw) => clamp(pctFromRaw(raw, 100), 20, 100),
    toRaw: pctToRaw,
    formatDisplay: (val) => `${val}%`,
  },
  {
    kind: "select",
    key: "narrator",
    category: "interface",
    label: { en: "Narrator", ru: "Диктор" },
    defaultRaw: "0",
    choices: [
      { value: "0", label: { en: "Off", ru: "Выкл" } },
      { value: "1", label: { en: "All", ru: "Всё" } },
      { value: "2", label: { en: "Chat", ru: "Чат" } },
      { value: "3", label: { en: "System", ru: "Система" } },
    ],
  },
  {
    kind: "toggle",
    key: "chatColors",
    category: "interface",
    label: { en: "Chat Colors", ru: "Цвета в чате" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "chatLinks",
    category: "interface",
    label: { en: "Web Links in Chat", ru: "Ссылки в чате" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "chatLinksPrompt",
    category: "interface",
    label: { en: "Prompt on Links", ru: "Подтверждать переход по ссылкам" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "autoSuggestions",
    category: "interface",
    label: { en: "Command Suggestions", ru: "Подсказки команд" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "pauseOnLostFocus",
    category: "interface",
    label: { en: "Pause on Lost Focus", ru: "Пауза при сворачивании" },
    hint: { en: "F3+P behavior when Alt-Tabbing", ru: "Ставить игру на паузу при потере фокуса" },
    defaultRaw: "true",
  },
  {
    kind: "toggle",
    key: "advancedItemTooltips",
    category: "interface",
    label: { en: "Advanced Tooltips", ru: "Подробные подсказки (F3+H)" },
    hint: { en: "Shows item IDs and durability numbers", ru: "ID предметов и точная прочность" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "reducedDebugInfo",
    category: "interface",
    label: { en: "Reduced Debug Info", ru: "Сокращённый экран F3" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "darkMojangStudiosBackground",
    category: "interface",
    label: { en: "Monochrome Loading Logo", ru: "Тёмный экран загрузки" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "highContrast",
    category: "interface",
    label: { en: "High Contrast UI", ru: "Высокая контрастность" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "hideLightningFlashes",
    category: "interface",
    label: { en: "Hide Lightning Flashes", ru: "Скрывать вспышки молний" },
    defaultRaw: "false",
  },
  {
    kind: "toggle",
    key: "skipMultiplayerWarning",
    category: "interface",
    label: { en: "Skip Multiplayer Warning", ru: "Пропускать предупреждение сети" },
    defaultRaw: "false",
  },
];

export const MC_KEYBINDS_CATALOG: McKeybindDef[] = [
  // Movement
  { key: "key_key.forward", group: "movement", label: { en: "Walk Forward", ru: "Идти вперёд" }, defaultRaw: "key.keyboard.w" },
  { key: "key_key.back", group: "movement", label: { en: "Walk Backward", ru: "Идти назад" }, defaultRaw: "key.keyboard.s" },
  { key: "key_key.left", group: "movement", label: { en: "Strafe Left", ru: "Шаг влево" }, defaultRaw: "key.keyboard.a" },
  { key: "key_key.right", group: "movement", label: { en: "Strafe Right", ru: "Шаг вправо" }, defaultRaw: "key.keyboard.d" },
  { key: "key_key.jump", group: "movement", label: { en: "Jump", ru: "Прыжок" }, defaultRaw: "key.keyboard.space" },
  { key: "key_key.sneak", group: "movement", label: { en: "Sneak", ru: "Красться" }, defaultRaw: "key.keyboard.left.shift" },
  { key: "key_key.sprint", group: "movement", label: { en: "Sprint", ru: "Бег (Спринт)" }, defaultRaw: "key.keyboard.left.control" },

  // Gameplay
  { key: "key_key.attack", group: "gameplay", label: { en: "Attack / Destroy", ru: "Атака / Ломать" }, defaultRaw: "key.mouse.left" },
  { key: "key_key.use", group: "gameplay", label: { en: "Use Item / Place Block", ru: "Использовать / Ставить" }, defaultRaw: "key.mouse.right" },
  { key: "key_key.pickItem", group: "gameplay", label: { en: "Pick Block", ru: "Выбрать блок" }, defaultRaw: "key.mouse.middle" },
  { key: "key_key.drop", group: "gameplay", label: { en: "Drop Selected Item", ru: "Выбросить предмет" }, defaultRaw: "key.keyboard.q" },
  { key: "key_key.swapOffhand", group: "gameplay", label: { en: "Swap Item With Offhand", ru: "Сменить руку" }, defaultRaw: "key.keyboard.f" },

  // Inventory & Hotbar
  { key: "key_key.inventory", group: "inventory", label: { en: "Open / Close Inventory", ru: "Инвентарь" }, defaultRaw: "key.keyboard.e" },
  { key: "key_key.hotbar.1", group: "inventory", label: { en: "Hotbar Slot 1", ru: "Слот 1" }, defaultRaw: "key.keyboard.1" },
  { key: "key_key.hotbar.2", group: "inventory", label: { en: "Hotbar Slot 2", ru: "Слот 2" }, defaultRaw: "key.keyboard.2" },
  { key: "key_key.hotbar.3", group: "inventory", label: { en: "Hotbar Slot 3", ru: "Слот 3" }, defaultRaw: "key.keyboard.3" },
  { key: "key_key.hotbar.4", group: "inventory", label: { en: "Hotbar Slot 4", ru: "Слот 4" }, defaultRaw: "key.keyboard.4" },
  { key: "key_key.hotbar.5", group: "inventory", label: { en: "Hotbar Slot 5", ru: "Слот 5" }, defaultRaw: "key.keyboard.5" },
  { key: "key_key.hotbar.6", group: "inventory", label: { en: "Hotbar Slot 6", ru: "Слот 6" }, defaultRaw: "key.keyboard.6" },
  { key: "key_key.hotbar.7", group: "inventory", label: { en: "Hotbar Slot 7", ru: "Слот 7" }, defaultRaw: "key.keyboard.7" },
  { key: "key_key.hotbar.8", group: "inventory", label: { en: "Hotbar Slot 8", ru: "Слот 8" }, defaultRaw: "key.keyboard.8" },
  { key: "key_key.hotbar.9", group: "inventory", label: { en: "Hotbar Slot 9", ru: "Слот 9" }, defaultRaw: "key.keyboard.9" },

  // Multiplayer & Chat
  { key: "key_key.chat", group: "multiplayer", label: { en: "Open Chat", ru: "Открыть чат" }, defaultRaw: "key.keyboard.t" },
  { key: "key_key.command", group: "multiplayer", label: { en: "Open Command", ru: "Ввести команду" }, defaultRaw: "key.keyboard.slash" },
  { key: "key_key.playerlist", group: "multiplayer", label: { en: "List Players", ru: "Список игроков" }, defaultRaw: "key.keyboard.tab" },
  { key: "key_key.socialInteractions", group: "multiplayer", label: { en: "Social Interactions", ru: "Общение" }, defaultRaw: "key.keyboard.p" },

  // Camera & Misc
  { key: "key_key.togglePerspective", group: "misc", label: { en: "Toggle Perspective", ru: "Сменить камеру" }, defaultRaw: "key.keyboard.f5" },
  { key: "key_key.screenshot", group: "misc", label: { en: "Take Screenshot", ru: "Сделать скриншот" }, defaultRaw: "key.keyboard.f2" },
  { key: "key_key.fullscreen", group: "misc", label: { en: "Toggle Fullscreen", ru: "Полный экран" }, defaultRaw: "key.keyboard.f11" },
  { key: "key_key.advancements", group: "misc", label: { en: "Advancements", ru: "Достижения" }, defaultRaw: "key.keyboard.l" },
  { key: "key_key.smoothCamera", group: "misc", label: { en: "Toggle Cinematic Camera", ru: "Плавная камера" }, defaultRaw: "key.keyboard.unknown" },
  { key: "key_key.spectatorOutlines", group: "misc", label: { en: "Highlight Players (Spectator)", ru: "Подсветка игроков (Наблюдатель)" }, defaultRaw: "key.keyboard.unknown" },
  { key: "key_key.loadToolbarActivator", group: "misc", label: { en: "Load Hotbar Activator", ru: "Загрузить панель инструментов" }, defaultRaw: "key.keyboard.x" },
  { key: "key_key.saveToolbarActivator", group: "misc", label: { en: "Save Hotbar Activator", ru: "Сохранить панель инструментов" }, defaultRaw: "key.keyboard.c" },
];

export const KNOWN_OPTION_KEYS = new Set<string>(
  MC_OPTIONS_CATALOG.map((o) => o.key)
);

export const KNOWN_KEYBIND_KEYS = new Set<string>(
  MC_KEYBINDS_CATALOG.map((k) => k.key)
);

export const MC_KEYBIND_GROUP_LABELS: Record<McKeybindGroup, LocalizedText> = {
  movement: { en: "Movement", ru: "Передвижение" },
  gameplay: { en: "Gameplay", ru: "Игровой процесс" },
  inventory: { en: "Inventory & Hotbar", ru: "Инвентарь и панель" },
  multiplayer: { en: "Multiplayer & Chat", ru: "Сетевая игра и чат" },
  misc: { en: "Camera & Miscellaneous", ru: "Камера и прочее" },
};

export function isKeybindOptionKey(key: string): boolean {
  return key.startsWith("key_");
}

export function getOptionCategoryForKey(key: string): McOptionCategory {
  if (isKeybindOptionKey(key)) return "keybinds";
  const found = MC_OPTIONS_CATALOG.find((o) => o.key === key);
  return found ? found.category : "raw";
}

export function formatModKeybindName(rawKey: string): string {
  const stripped = rawKey
    .replace(/^key_/, "")
    .replace(/^key\./, "");
  const parts = stripped.split(/[._-]+/).filter(Boolean);
  if (parts.length === 0) return rawKey;
  return parts
    .map((p) => {
      // Split camelCase segments nicely (e.g. toggleShaders -> Toggle Shaders)
      const spaced = p.replace(/([a-z])([A-Z])/g, "$1 $2");
      return spaced.charAt(0).toUpperCase() + spaced.slice(1);
    })
    .join(" · ");
}

// ===========================================================================
// Browser KeyboardEvent / MouseEvent -> Minecraft GLFW key strings
// ===========================================================================

const BROWSER_CODE_TO_MC_KEY: Record<string, string> = {
  Space: "key.keyboard.space",
  Enter: "key.keyboard.enter",
  Tab: "key.keyboard.tab",
  Backspace: "key.keyboard.backspace",
  Delete: "key.keyboard.delete",
  Insert: "key.keyboard.insert",
  Home: "key.keyboard.home",
  End: "key.keyboard.end",
  PageUp: "key.keyboard.page.up",
  PageDown: "key.keyboard.page.down",
  CapsLock: "key.keyboard.caps.lock",
  ScrollLock: "key.keyboard.scroll.lock",
  NumLock: "key.keyboard.num.lock",
  PrintScreen: "key.keyboard.print.screen",
  Pause: "key.keyboard.pause",
  ArrowUp: "key.keyboard.up",
  ArrowDown: "key.keyboard.down",
  ArrowLeft: "key.keyboard.left",
  ArrowRight: "key.keyboard.right",
  ShiftLeft: "key.keyboard.left.shift",
  ShiftRight: "key.keyboard.right.shift",
  ControlLeft: "key.keyboard.left.control",
  ControlRight: "key.keyboard.right.control",
  AltLeft: "key.keyboard.left.alt",
  AltRight: "key.keyboard.right.alt",
  MetaLeft: "key.keyboard.left.win",
  MetaRight: "key.keyboard.right.win",
  Backquote: "key.keyboard.grave.accent",
  Minus: "key.keyboard.minus",
  Equal: "key.keyboard.equal",
  BracketLeft: "key.keyboard.left.bracket",
  BracketRight: "key.keyboard.right.bracket",
  Backslash: "key.keyboard.backslash",
  Semicolon: "key.keyboard.semicolon",
  Quote: "key.keyboard.apostrophe",
  Comma: "key.keyboard.comma",
  Period: "key.keyboard.period",
  Slash: "key.keyboard.slash",
  NumpadAdd: "key.keyboard.keypad.add",
  NumpadSubtract: "key.keyboard.keypad.subtract",
  NumpadMultiply: "key.keyboard.keypad.multiply",
  NumpadDivide: "key.keyboard.keypad.divide",
  NumpadDecimal: "key.keyboard.keypad.decimal",
  NumpadEnter: "key.keyboard.keypad.enter",
  NumpadEqual: "key.keyboard.keypad.equal",
};

export function browserKeyEventToMcKey(e: KeyboardEvent): string | null {
  const code = e.code;
  if (!code || code === "Escape") return null;

  if (BROWSER_CODE_TO_MC_KEY[code]) {
    return BROWSER_CODE_TO_MC_KEY[code];
  }

  if (/^Key([A-Z])$/.test(code)) {
    return `key.keyboard.${code.slice(3).toLowerCase()}`;
  }
  if (/^Digit([0-9])$/.test(code)) {
    return `key.keyboard.${code.slice(5)}`;
  }
  if (/^F([1-9]|1[0-9]|2[0-5])$/.test(code)) {
    return `key.keyboard.${code.toLowerCase()}`;
  }
  if (/^Numpad([0-9])$/.test(code)) {
    return `key.keyboard.keypad.${code.slice(6)}`;
  }

  return null;
}

export function browserMouseButtonToMcKey(button: number): string | null {
  if (button === 0) return "key.mouse.left";
  if (button === 1) return "key.mouse.middle";
  if (button === 2) return "key.mouse.right";
  if (button === 3) return "key.mouse.4";
  if (button === 4) return "key.mouse.5";
  if (button >= 5 && button <= 7) return `key.mouse.${button + 1}`;
  return null;
}

const MC_KEY_PRETTY_EN: Record<string, string> = {
  "key.keyboard.unknown": "Not Bound",
  "key.mouse.left": "LMB",
  "key.mouse.right": "RMB",
  "key.mouse.middle": "MMB",
  "key.mouse.4": "Mouse 4",
  "key.mouse.5": "Mouse 5",
  "key.mouse.6": "Mouse 6",
  "key.mouse.7": "Mouse 7",
  "key.mouse.8": "Mouse 8",
  "key.keyboard.space": "Space",
  "key.keyboard.left.shift": "L-Shift",
  "key.keyboard.right.shift": "R-Shift",
  "key.keyboard.left.control": "L-Ctrl",
  "key.keyboard.right.control": "R-Ctrl",
  "key.keyboard.left.alt": "L-Alt",
  "key.keyboard.right.alt": "R-Alt",
  "key.keyboard.left.win": "L-Super",
  "key.keyboard.right.win": "R-Super",
  "key.keyboard.tab": "Tab",
  "key.keyboard.caps.lock": "Caps",
  "key.keyboard.enter": "Enter",
  "key.keyboard.backspace": "Bksp",
  "key.keyboard.delete": "Del",
  "key.keyboard.insert": "Ins",
  "key.keyboard.home": "Home",
  "key.keyboard.end": "End",
  "key.keyboard.page.up": "PgUp",
  "key.keyboard.page.down": "PgDn",
  "key.keyboard.up": "↑",
  "key.keyboard.down": "↓",
  "key.keyboard.left": "←",
  "key.keyboard.right": "→",
  "key.keyboard.grave.accent": "`",
  "key.keyboard.minus": "-",
  "key.keyboard.equal": "=",
  "key.keyboard.left.bracket": "[",
  "key.keyboard.right.bracket": "]",
  "key.keyboard.backslash": "\\",
  "key.keyboard.semicolon": ";",
  "key.keyboard.apostrophe": "'",
  "key.keyboard.comma": ",",
  "key.keyboard.period": ".",
  "key.keyboard.slash": "/",
};

const MC_KEY_PRETTY_RU: Record<string, string> = {
  "key.keyboard.unknown": "Не назначено",
  "key.mouse.left": "ЛКМ",
  "key.mouse.right": "ПКМ",
  "key.mouse.middle": "СКМ",
  "key.mouse.4": "Мышь 4",
  "key.mouse.5": "Мышь 5",
  "key.keyboard.space": "Пробел",
};

export function formatMcKeyLabel(mcKey: string, lang: Language): string {
  const clean = mcKey.trim();
  if (!clean || clean === "key.keyboard.unknown") {
    return lang === "ru" ? "Не назначено" : "Not Bound";
  }
  if (lang === "ru" && MC_KEY_PRETTY_RU[clean]) {
    return MC_KEY_PRETTY_RU[clean];
  }
  if (MC_KEY_PRETTY_EN[clean]) {
    return MC_KEY_PRETTY_EN[clean];
  }
  if (clean.startsWith("key.keyboard.keypad.")) {
    return `Num ${clean.slice("key.keyboard.keypad.".length).toUpperCase()}`;
  }
  if (clean.startsWith("key.keyboard.")) {
    const rest = clean.slice("key.keyboard.".length);
    return rest.length <= 3 ? rest.toUpperCase() : rest.replace(/\./g, " ");
  }
  if (clean.startsWith("key.mouse.")) {
    const rest = clean.slice("key.mouse.".length);
    return lang === "ru" ? `Мышь ${rest}` : `Mouse ${rest}`;
  }
  return clean;
}

export function serializeOptionsTxt(options: Record<string, string>): string {
  return Object.keys(options)
    .sort((a, b) => a.localeCompare(b))
    .map((k) => `${k}:${options[k]}`)
    .join("\n");
}
