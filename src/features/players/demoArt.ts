/**
 * Procedural 2D Minecraft skin heads, atmospheric banners, and demo wall screenshots.
 * Everything is self-contained SVG data URLs so the demo works reliably offline with
 * crisp pixelated aesthetics and zero broken image links.
 */

import { useEffect, useState } from "react";
import {
  buildBannerGradient,
  extractAvatarPaletteFromImage,
  getCachedAvatarPalette,
  normalizeHexColor,
  type AvatarColorPair,
} from "@/shared/color";
import {
  findInstanceBannerPreset,
  INSTANCE_BANNER_PRESETS,
  resolveAdaptiveBannerGradient,
  resolveInstanceBannerPresetGradient,
  type InstanceBannerPreset,
} from "@/shared/ui/instanceBanner";
import type { ResolvedTheme } from "@/shared/types";

function toSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

/**
 * Generates an authentic 8×8 Minecraft-style 2D face avatar as a crisp SVG data URL.
 */
function buildPixelHead(rows: string[], palette: Record<string, string>): string {
  const rects: string[] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      const color = palette[ch];
      if (color) {
        rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`);
      }
    }
  }
  return toSvgDataUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">${rects.join("")}</svg>`
  );
}

export const DEMO_HEADS = {
  // Pine ranger with dark-green hood & warm eyes
  alex: buildPixelHead(
    [
      "HHHHHHHH",
      "HHhhhHHH",
      "HhSSSShH",
      "HSSSSSSH",
      "HSWSSWSH",
      "HSSNNSSH",
      "HSSMMSSH",
      "HHSSSSHH",
    ],
    {
      H: "#264632",
      h: "#3b6b4c",
      S: "#e2b58f",
      W: "#1e2e24",
      N: "#d19b72",
      M: "#9d6847",
    }
  ),

  // Cozy cherry/amethyst builder
  mira: buildPixelHead(
    [
      "PPPPPPPP",
      "PPpPPpPP",
      "PpSSSSpP",
      "PSSSSSSP",
      "PSEssESP",
      "PSSSSSSP",
      "PPsmmsPP",
      "PPSSSSPP",
    ],
    {
      P: "#583a5c",
      p: "#8c5b8f",
      S: "#f1cdb5",
      s: "#e4b89c",
      E: "#4b2c59",
      m: "#c77d8b",
    }
  ),

  // Copper goggles engineer (Create mod fan)
  denis: buildPixelHead(
    [
      "BBBBBBBB",
      "GGGGGGGG",
      "GCgGGgCG",
      "BSSSSSSB",
      "BSESSEsB",
      "BSSNNSSB",
      "BSMMMMSB",
      "BBMMMMBB",
    ],
    {
      B: "#4e3424",
      G: "#b87a3d",
      g: "#754721",
      C: "#7bdff2",
      S: "#d9a982",
      s: "#c99670",
      E: "#2d1f18",
      N: "#bf8860",
      M: "#5d3c28",
    }
  ),

  // Discoverable player: cyan-amber tech architect (kaito_builds)
  kaito: buildPixelHead(
    [
      "DDDDDDDD",
      "DDcDDcDD",
      "DSSSSSSD",
      "DSSSSSSD",
      "DSCSCSsD",
      "DSSNNSSD",
      "DDsmmsDD",
      "DDDDDDDD",
    ],
    {
      D: "#232a36",
      c: "#4eaee8",
      S: "#e6bfa0",
      s: "#d6ab8b",
      C: "#38bdf8",
      N: "#cfa07c",
      m: "#8b5e4b",
    }
  ),

  // Discoverable player: warm lantern traveler (lina_cozy)
  lina: buildPixelHead(
    [
      "RRRRRRRR",
      "RRrRRrRR",
      "RrSSSSrR",
      "RSSSSSSR",
      "RSGssGSR",
      "RSSSSSSR",
      "RRsmmsRR",
      "RRSSSSRR",
    ],
    {
      R: "#7d3d2c",
      r: "#b45d3c",
      S: "#f3d1b8",
      s: "#e6bc9e",
      G: "#3c6e47",
      m: "#c87b6b",
    }
  ),

  // Incoming friend request: twilight wanderer (sol_wanderer)
  sol: buildPixelHead(
    [
      "YYYYYYYY",
      "YYyYYyYY",
      "YySSSSyY",
      "YSSSSSSY",
      "YSBssBSY",
      "YSSNNSSY",
      "YYsmmsYY",
      "YYSSSSYY",
    ],
    {
      Y: "#3c3556",
      y: "#e2be4a",
      S: "#deb493",
      s: "#cfa07f",
      B: "#252038",
      N: "#c49371",
      m: "#996452",
    }
  ),

  // Fallback self head when account has no skinUrl
  selfFallback: buildPixelHead(
    [
      "HHHHHHHH",
      "HHhHHhHH",
      "HSSSSSSH",
      "HSSSSSSH",
      "HSEssESH",
      "HSSNNSSH",
      "HHsmmsHH",
      "HHSSSSHH",
    ],
    {
      H: "#3c4a35",
      h: "#708a58",
      S: "#e8c09c",
      s: "#d8ad87",
      E: "#22291f",
      N: "#cc9b74",
      m: "#9b6b50",
    }
  ),
};

export interface StandardAvatarOption {
  id: string;
  labelEn: string;
  labelRu: string;
  dataUrl: string;
}

export const STANDARD_AVATARS: StandardAvatarOption[] = [
  {
    id: "fox",
    labelEn: "fox",
    labelRu: "лиса",
    dataUrl: buildPixelHead(
      [
        "OOooooOO",
        "OooooooO",
        "oooooooo",
        "oWooooWo",
        "oBooooBo",
        "ooWWWWoo",
        "ooWNNWoo",
        "oooWWooo",
      ],
      {
        O: "#b95724",
        o: "#df7634",
        W: "#f5ece0",
        B: "#201916",
        N: "#1f1b1a",
      }
    ),
  },
  {
    id: "axolotl",
    labelEn: "axolotl",
    labelRu: "аксолотль",
    dataUrl: buildPixelHead(
      [
        "GppppppG",
        "gPppppPg",
        "PppppppP",
        "ppEppEpp",
        "pppppppp",
        "ppmmmmpp",
        "PppppppP",
        "gPppppPg",
      ],
      {
        G: "#d95b8b",
        g: "#e57aa2",
        P: "#f2a9c4",
        p: "#f8c9db",
        E: "#2c1d28",
        m: "#e384a6",
      }
    ),
  },
  {
    id: "enderman",
    labelEn: "enderman",
    labelRu: "эндермен",
    dataUrl: buildPixelHead(
      [
        "dddddddd",
        "dDDDDDDd",
        "DDDDDDDD",
        "DDDDDDDD",
        "DMmDDmMD",
        "DDDDDDDD",
        "dDDddDDd",
        "dddddddd",
      ],
      {
        d: "#141418",
        D: "#1c1c22",
        M: "#c85cff",
        m: "#f5c2ff",
      }
    ),
  },
  {
    id: "allay",
    labelEn: "allay",
    labelRu: "аллей",
    dataUrl: buildPixelHead(
      [
        "ccCCCCcc",
        "cCCCCCCc",
        "CCCCCCCC",
        "CCWCCWCC",
        "CCWCCWCC",
        "CCCCCCCC",
        "cCCccCCc",
        "ccCCCCcc",
      ],
      {
        c: "#3da9d9",
        C: "#72daf5",
        W: "#ecfbff",
      }
    ),
  },
  {
    id: "creeper",
    labelEn: "creeper",
    labelRu: "крипер",
    dataUrl: buildPixelHead(
      [
        "gGGgGGgG",
        "GggggGGg",
        "gBBggBBg",
        "gBBggBBg",
        "gggBBggg",
        "ggBBBBgg",
        "ggBBBBgg",
        "ggBggBgg",
      ],
      {
        G: "#589f4b",
        g: "#70ba61",
        B: "#1a2618",
      }
    ),
  },
  {
    id: "knight",
    labelEn: "knight",
    labelRu: "рыцарь",
    dataUrl: buildPixelHead(
      [
        "ssYssYss",
        "sSSSSSSs",
        "sSssssSs",
        "sSVVVVSs",
        "sSVCCVSs",
        "sSSVVSSs",
        "ssSSSSss",
        "sssSSsss",
      ],
      {
        s: "#47505e",
        S: "#6b778a",
        Y: "#e2be4a",
        V: "#1b2029",
        C: "#7cd8ff",
      }
    ),
  },
];

export function isPixelSvgDataUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return (
    url.startsWith("data:image/svg+xml") &&
    (url.includes("crispEdges") || url.includes("crispEdges".replace(/E/g, "%45")))
  );
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return [207, 227, 145];
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 207,
    Number.isFinite(g) ? g : 227,
    Number.isFinite(b) ? b : 145,
  ];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

/**
 * Generates a Rift-styled minimalist color monogram avatar SVG data URL.
 */
export function buildColorAvatarUrl(color: string, username: string): string {
  const rgb = hexToRgb(color);
  const topColor = mixRgb(rgb, [255, 255, 255], 0.14);
  const bottomColor = mixRgb(rgb, [16, 17, 20], 0.36);
  const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  const inkColor = luminance > 0.62 ? "#181a15" : "#faf8f4";
  const initial = (username.trim()[0] ?? "R").toUpperCase().replace(/[^A-Z0-9А-ЯЁ]/gi, "R");

  return toSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${topColor}"/>
      <stop offset="100%" stop-color="${bottomColor}"/>
    </linearGradient>
    <radialGradient id="glow" cx="28%" cy="22%" r="68%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="128" height="128" fill="url(#bg)"/>
  <rect width="128" height="128" fill="url(#glow)"/>
  <text x="64" y="68" text-anchor="middle" dominant-baseline="central"
    fill="${inkColor}" fill-opacity="0.92"
    font-family="-apple-system, BlinkMacSystemFont, Inter, system-ui, sans-serif"
    font-size="60" font-weight="700" letter-spacing="-0.03em">${initial}</text>
</svg>`);
}

export type BannerPresetOption = InstanceBannerPreset;

export const DEFAULT_BANNER_PRESET = "auto";

export const BANNER_PRESETS: readonly BannerPresetOption[] =
  INSTANCE_BANNER_PRESETS;

const LEGACY_BANNER_COLOR_FALLBACKS: Record<string, string> = {
  cherry: "#b05b84",
  slate: "#545d6e",
};

const DEFAULT_PROFILE_PALETTE: AvatarColorPair = {
  primary: BANNER_PRESETS[0].color,
  secondary: null,
};

function normalizeProfileImageUrl(
  url: string | null | undefined
): string | null {
  if (!url) return null;
  if (url.startsWith("http://textures.minecraft.net/")) {
    return `https://${url.slice("http://".length)}`;
  }
  return url;
}

function toAvatarPalette(
  accentOrPalette: string | AvatarColorPair | null | undefined
): AvatarColorPair {
  if (!accentOrPalette) return DEFAULT_PROFILE_PALETTE;
  if (typeof accentOrPalette === "string") {
    const norm = normalizeHexColor(accentOrPalette);
    return norm
      ? { primary: norm, secondary: null }
      : DEFAULT_PROFILE_PALETTE;
  }
  const normPrimary = normalizeHexColor(accentOrPalette.primary);
  if (!normPrimary) return DEFAULT_PROFILE_PALETTE;
  const normSecondary = accentOrPalette.secondary
    ? normalizeHexColor(accentOrPalette.secondary)
    : null;
  return { primary: normPrimary, secondary: normSecondary };
}

/**
 * Returns true when the banner should derive its gradient from the player's avatar/skin.
 * Legacy untouched DB default ("pine") is also treated as auto accent.
 */
export function isAutoBannerPreset(bannerPreset: string | undefined): boolean {
  if (!bannerPreset) return true;
  const trimmed = bannerPreset.trim().toLowerCase();
  return (
    trimmed === "" ||
    trimmed === "auto" ||
    trimmed === "skin" ||
    trimmed === "pine"
  );
}

export function findProfileBannerPreset(
  bannerPreset: string | undefined
): BannerPresetOption | null {
  if (!bannerPreset || isAutoBannerPreset(bannerPreset)) return null;
  return findInstanceBannerPreset(bannerPreset);
}

export function resolveBannerColor(
  bannerPreset: string | undefined,
  accentOrPalette?: string | AvatarColorPair | null
): string {
  const palette = toAvatarPalette(accentOrPalette);
  if (isAutoBannerPreset(bannerPreset)) {
    return palette.primary;
  }
  const trimmed = bannerPreset!.trim().toLowerCase();
  const preset = findInstanceBannerPreset(trimmed);
  if (preset) return preset.color;
  if (LEGACY_BANNER_COLOR_FALLBACKS[trimmed]) {
    return LEGACY_BANNER_COLOR_FALLBACKS[trimmed];
  }
  return normalizeHexColor(trimmed) ?? palette.primary;
}

export function resolveBannerBackground(
  bannerPreset: string | undefined,
  accentOrPalette?: string | AvatarColorPair | null,
  theme: ResolvedTheme = "dark"
): string {
  const palette = toAvatarPalette(accentOrPalette);
  if (isAutoBannerPreset(bannerPreset)) {
    return resolveAdaptiveBannerGradient(palette, theme);
  }
  const trimmed = bannerPreset!.trim().toLowerCase();
  const preset = findInstanceBannerPreset(trimmed);
  if (preset) {
    return resolveInstanceBannerPresetGradient(preset, theme);
  }
  const customHex =
    LEGACY_BANNER_COLOR_FALLBACKS[trimmed] ??
    normalizeHexColor(trimmed) ??
    palette.primary;
  return buildBannerGradient(customHex, { theme });
}

export function isCustomBannerColor(bannerPreset: string | undefined): boolean {
  if (!bannerPreset || isAutoBannerPreset(bannerPreset)) return false;
  const trimmed = bannerPreset.trim().toLowerCase();
  if (findInstanceBannerPreset(trimmed)) return false;
  return Boolean(
    normalizeHexColor(trimmed) || LEGACY_BANNER_COLOR_FALLBACKS[trimmed]
  );
}

/**
 * Extracts a live 1–2 color palette from the player's displayed avatar (falling back to
 * their Minecraft skin or an explicit monogram color) with synchronous cache lookup.
 */
export function useProfileAvatarPalette(options: {
  avatarSrc?: string | null;
  skinSrc?: string | null;
  overrideColor?: string | null;
  enabled?: boolean;
}): AvatarColorPair {
  const enabled = options.enabled ?? true;
  const overrideHex = options.overrideColor
    ? normalizeHexColor(options.overrideColor)
    : null;
  const primaryUrl = normalizeProfileImageUrl(options.avatarSrc);
  const fallbackUrl = normalizeProfileImageUrl(options.skinSrc);
  const targetUrl = primaryUrl ?? fallbackUrl;

  const [extracted, setExtracted] = useState<{
    key: string;
    palette: AvatarColorPair | null;
  } | null>(() => {
    if (!enabled || overrideHex || !targetUrl) return null;
    const cached = getCachedAvatarPalette(targetUrl);
    return cached !== undefined ? { key: targetUrl, palette: cached } : null;
  });

  useEffect(() => {
    if (!enabled || overrideHex) return;
    const requestKey = `${primaryUrl ?? ""}|${fallbackUrl ?? ""}`;
    if (!targetUrl) return;

    const cachedPrimary = primaryUrl
      ? getCachedAvatarPalette(primaryUrl)
      : undefined;
    if (cachedPrimary) {
      setExtracted({ key: requestKey, palette: cachedPrimary });
      return;
    }

    let cancelled = false;
    void (async () => {
      let palette: AvatarColorPair | null = null;
      if (primaryUrl) {
        palette = await extractAvatarPaletteFromImage(primaryUrl);
      }
      if (!palette && fallbackUrl && fallbackUrl !== primaryUrl) {
        palette = await extractAvatarPaletteFromImage(fallbackUrl);
      }
      if (!cancelled) {
        setExtracted({ key: requestKey, palette });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, overrideHex, primaryUrl, fallbackUrl, targetUrl]);

  if (overrideHex) {
    return { primary: overrideHex, secondary: null };
  }
  if (!enabled || !targetUrl) {
    return DEFAULT_PROFILE_PALETTE;
  }

  const cachedSync = getCachedAvatarPalette(targetUrl);
  if (cachedSync) {
    return cachedSync;
  }
  const requestKey = `${primaryUrl ?? ""}|${fallbackUrl ?? ""}`;
  if (extracted && (extracted.key === requestKey || extracted.key === targetUrl)) {
    return extracted.palette ?? DEFAULT_PROFILE_PALETTE;
  }
  if (primaryUrl && fallbackUrl) {
    const cachedFallback = getCachedAvatarPalette(fallbackUrl);
    if (cachedFallback) return cachedFallback;
  }
  return DEFAULT_PROFILE_PALETTE;
}

/** Stylized voxel-inspired demo screenshots for wall posts (openable in ImageLightbox). */
export const DEMO_SCREENSHOTS = {
  pineCabin: toSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">
  <defs>
    <linearGradient id="s1" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#17242c"/>
      <stop offset="52%" stop-color="#2a4842"/>
      <stop offset="100%" stop-color="#17221c"/>
    </linearGradient>
    <radialGradient id="sun1" cx="72%" cy="28%" r="32%">
      <stop offset="0%" stop-color="#fde49b" stop-opacity="0.72"/>
      <stop offset="50%" stop-color="#f2a96b" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#2a4842" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="800" height="450" fill="url(#s1)"/>
  <rect width="800" height="450" fill="url(#sun1)"/>
  <rect x="556" y="88" width="46" height="46" rx="4" fill="#fff0b8" opacity="0.9"/>
  <path d="M0 300 L140 210 L290 278 L460 182 L630 258 L800 205 L800 450 L0 450 Z" fill="#1c3228"/>
  <path d="M0 345 L800 322 L800 450 L0 450 Z" fill="#162820"/>
  <!-- Voxel cabin -->
  <g transform="translate(275,222)">
    <rect x="24" y="56" width="180" height="92" fill="#4f3624"/>
    <rect x="24" y="56" width="180" height="10" fill="#3b2618"/>
    <polygon points="0,62 114,4 228,62" fill="#2d3b32"/>
    <polygon points="16,62 114,14 212,62" fill="#3a4c40"/>
    <rect x="52" y="84" width="32" height="32" fill="#ffd984"/>
    <rect x="142" y="84" width="32" height="32" fill="#ffd984"/>
    <rect x="98" y="96" width="32" height="52" fill="#2b1b11"/>
    <rect x="172" y="6" width="22" height="36" fill="#52565c"/>
  </g>
  <!-- Water reflection -->
  <rect x="0" y="370" width="800" height="80" fill="#13252c" opacity="0.88"/>
  <rect x="328" y="384" width="32" height="8" fill="#ffd984" opacity="0.35"/>
  <rect x="418" y="384" width="32" height="8" fill="#ffd984" opacity="0.35"/>
  <rect x="552" y="382" width="54" height="10" fill="#fde49b" opacity="0.28"/>
</svg>`),

  cherryGarden: toSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">
  <defs>
    <linearGradient id="s2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2a1f36"/>
      <stop offset="55%" stop-color="#5d3654"/>
      <stop offset="100%" stop-color="#241c24"/>
    </linearGradient>
  </defs>
  <rect width="800" height="450" fill="url(#s2)"/>
  <circle cx="620" cy="115" r="46" fill="#ffd7e8" opacity="0.72"/>
  <path d="M0 320 Q220 265 440 302 T800 282 L800 450 L0 450 Z" fill="#2c3a2c"/>
  <!-- Cherry tree -->
  <rect x="195" y="210" width="28" height="122" fill="#4f332c"/>
  <rect x="122" y="118" width="174" height="98" rx="10" fill="#e88eb9"/>
  <rect x="150" y="88" width="118" height="54" rx="8" fill="#f5b1d1"/>
  <!-- Bridge & lanterns -->
  <rect x="350" y="294" width="220" height="18" fill="#6b4538"/>
  <rect x="366" y="260" width="12" height="36" fill="#4e3026"/>
  <rect x="542" y="260" width="12" height="36" fill="#4e3026"/>
  <rect x="364" y="246" width="16" height="16" fill="#ffe08a"/>
  <rect x="540" y="246" width="16" height="16" fill="#ffe08a"/>
  <g fill="#ffc7e2" opacity="0.75">
    <rect x="320" y="150" width="8" height="8"/>
    <rect x="440" y="180" width="7" height="7"/>
    <rect x="510" y="135" width="9" height="9"/>
    <rect x="660" y="205" width="8" height="8"/>
  </g>
</svg>`),

  skyIsland: toSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">
  <defs>
    <linearGradient id="s3" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#111d2f"/>
      <stop offset="50%" stop-color="#1c3857"/>
      <stop offset="100%" stop-color="#141e2b"/>
    </linearGradient>
    <radialGradient id="g3" cx="50%" cy="44%" r="38%">
      <stop offset="0%" stop-color="#60c8ff" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="#111d2f" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="800" height="450" fill="url(#s3)"/>
  <rect width="800" height="450" fill="url(#g3)"/>
  <!-- Floating island -->
  <polygon points="220,235 400,165 580,235 400,300" fill="#3a6e54"/>
  <polygon points="220,235 400,300 400,368 262,285" fill="#4d443d"/>
  <polygon points="580,235 400,300 400,368 538,285" fill="#38312c"/>
  <!-- Beacon tower -->
  <rect x="372" y="108" width="56" height="104" fill="#d9e4ec"/>
  <rect x="386" y="132" width="28" height="28" fill="#5ce1ff"/>
  <rect x="394" y="0" width="12" height="114" fill="#8be8ff" opacity="0.55"/>
  <!-- Secondary island -->
  <polygon points="95,180 155,154 210,180 155,204" fill="#36624d"/>
  <polygon points="95,180 155,204 155,232 115,202" fill="#443c36"/>
</svg>`),

  brassFactory: toSvgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">
  <defs>
    <linearGradient id="s4" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1e1713"/>
      <stop offset="60%" stop-color="#352418"/>
      <stop offset="100%" stop-color="#1a1512"/>
    </linearGradient>
  </defs>
  <rect width="800" height="450" fill="url(#s4)"/>
  <g stroke="#e09a4f" fill="none" stroke-width="14" opacity="0.5">
    <circle cx="245" cy="215" r="88" stroke-dasharray="22 14"/>
    <circle cx="430" cy="255" r="64" stroke-dasharray="16 12"/>
    <circle cx="565" cy="185" r="52" stroke-dasharray="14 10"/>
  </g>
  <rect x="80" y="310" width="640" height="28" fill="#5b4331"/>
  <rect x="130" y="274" width="44" height="36" fill="#d48e45"/>
  <rect x="315" y="274" width="44" height="36" fill="#d48e45"/>
  <rect x="510" y="274" width="44" height="36" fill="#d48e45"/>
</svg>`),
};

/** Resizes an uploaded image file to fit within target dimensions (cover crop for avatars/banners, contain for posts). */
export function processUploadedImage(
  file: File,
  options: { width: number; height: number; fit: "cover" | "contain" }
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("failed to read image"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("unsupported image format"));
      img.onload = () => {
        let outW = options.width;
        let outH = options.height;
        let drawW = options.width;
        let drawH = options.height;
        let dx = 0;
        let dy = 0;

        if (options.fit === "cover") {
          const scale = Math.max(outW / img.width, outH / img.height);
          drawW = img.width * scale;
          drawH = img.height * scale;
          dx = (outW - drawW) / 2;
          dy = (outH - drawH) / 2;
        } else {
          const scale = Math.min(1, outW / img.width, outH / img.height);
          outW = Math.max(1, Math.round(img.width * scale));
          outH = Math.max(1, Math.round(img.height * scale));
          drawW = outW;
          drawH = outH;
        }

        const canvas = document.createElement("canvas");
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("canvas unavailable"));
          return;
        }
        ctx.drawImage(img, dx, dy, drawW, drawH);
        const usePng = outW <= 256 && outH <= 256;
        resolve(
          usePng
            ? canvas.toDataURL("image/png")
            : canvas.toDataURL("image/jpeg", 0.88)
        );
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
