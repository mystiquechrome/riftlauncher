/** Utilities for converting Modrinth colors, extracting icon accents, and resolving banner artwork. */

export const DEFAULT_ACCENT_COLOR = "#cfe391";

export function normalizeHexColor(raw: string): string | null {
  const hex = raw.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${hex.replace(/./g, "$&$&")}`;
  return null;
}

export function applyAccentColor(
  color: string,
  resolvedTheme: "dark" | "light" = "dark"
): void {
  const normalized = normalizeHexColor(color) ?? DEFAULT_ACCENT_COLOR;
  const [r, g, b] = hexToRgb(normalized)!;
  const linear = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const darkFill = luminance < 0.179;
  const style = document.documentElement.style;
  style.setProperty("--accent", normalized);
  style.setProperty("--on-accent", darkFill ? "#fff" : "#000");

  if (resolvedTheme === "light") {
    // In light theme, hovering bright accents darkens slightly instead of washing out to white.
    style.setProperty("--accent-tone", luminance >= 0.45 ? "#000" : "#fff");
    if (luminance > 0.2) {
      const [h, s, l] = rgbToHsl(r, g, b);
      // Keep chromatic hue vivid while deepening lightness for WCAG AA contrast on #e8e4dc.
      const targetS = s < 0.08 ? s : clamp(s * 1.15, 0.35, 0.85);
      const targetL = clamp(l * 0.42, 0.22, 0.31);
      const [dr, dg, db] = hslToRgb(h, targetS, targetL);
      style.setProperty("--accent-text", rgbToHex(dr, dg, db));
    } else {
      style.setProperty("--accent-text", normalized);
    }
  } else {
    style.setProperty("--accent-tone", darkFill ? "#000" : "#fff");
    style.setProperty(
      "--accent-text",
      luminance < 0.35
        ? `color-mix(in srgb, ${normalized} 32%, white)`
        : normalized
    );
  }
}

export interface BannerPalette {
  /** Primary vibrant accent hex (#rrggbb) normalized for dark-mode atmospheric gradients */
  primary: string;
  /** Companion hue-shifted hex for subtle multi-stop depth */
  secondary: string;
  /** RGB triplet string "r, g, b" for rgba() overlays */
  primaryRgb: string;
  secondaryRgb: string;
  /** Whether the color came from an actual icon/project rather than neutral fallback */
  isChromatic: boolean;
}

const DEFAULT_SLATE_PALETTE: BannerPalette = {
  primary: "#5b6b88",
  secondary: "#444d66",
  primaryRgb: "91, 107, 136",
  secondaryRgb: "68, 77, 102",
  isChromatic: false,
};

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Converts Modrinth's 24-bit integer RGB color into a normalized #rrggbb hex string. */
export function modrinthColorToHex(color: number | null | undefined): string | null {
  if (typeof color !== "number" || !Number.isFinite(color) || color < 0) {
    return null;
  }
  const masked = Math.floor(color) & 0xffffff;
  return `#${masked.toString(16).padStart(6, "0")}`;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  h *= 60;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 1);
  const ll = clamp(l, 0, 1);

  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Normalizes an arbitrary avatar color into a refined dark-mode atmospheric banner palette
 * so near-black, neon, or washed-out white icons still produce lush, readable banners.
 */
export function buildBannerPalette(hex: string | null | undefined): BannerPalette {
  if (!hex) return DEFAULT_SLATE_PALETTE;
  const rgb = hexToRgb(hex);
  if (!rgb) return DEFAULT_SLATE_PALETTE;

  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  // Achromatic / grayscale icons get a cool graphite-slate ambient tone
  if (s < 0.08 || l < 0.04 || l > 0.96) {
    return DEFAULT_SLATE_PALETTE;
  }

  const normS = clamp(s < 0.35 ? s * 1.35 : s, 0.36, 0.82);
  const normL = clamp(l, 0.44, 0.56);
  const pRgb = hslToRgb(h, normS, normL);
  const sRgb = hslToRgb(h + 26, clamp(normS * 0.86, 0.28, 0.72), clamp(normL - 0.06, 0.36, 0.5));

  return {
    primary: rgbToHex(pRgb[0], pRgb[1], pRgb[2]),
    secondary: rgbToHex(sRgb[0], sRgb[1], sRgb[2]),
    primaryRgb: `${pRgb[0]}, ${pRgb[1]}, ${pRgb[2]}`,
    secondaryRgb: `${sRgb[0]}, ${sRgb[1]}, ${sRgb[2]}`,
    isChromatic: true,
  };
}

/**
 * Builds a rich, atmospheric multi-color CSS gradient from a base accent hex by shifting
 * hue slightly in both directions (±) for harmonious dark-mode depth.
 */
export function buildBannerGradient(hex: string | null | undefined): string {
  const rgb = hex ? hexToRgb(hex) : null;
  if (!rgb) {
    return "radial-gradient(ellipse 68% 95% at 18% 18%, rgba(105, 124, 158, 0.42) 0%, transparent 68%), radial-gradient(ellipse 62% 90% at 84% 24%, rgba(76, 88, 120, 0.36) 0%, transparent 70%), linear-gradient(128deg, #323a4c 0%, #3d475c 48%, #282c38 100%)";
  }

  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  // Achromatic / grayscale colors still get a refined cool-graphite gradient
  if (s < 0.08 || l < 0.04 || l > 0.96) {
    const baseL = clamp(l, 0.22, 0.36);
    const leftRgb = hslToRgb(220, 0.14, clamp(baseL + 0.05, 0.24, 0.42));
    const midRgb = hslToRgb(232, 0.12, baseL);
    const rightRgb = hslToRgb(206, 0.16, clamp(baseL - 0.06, 0.16, 0.32));
    const glowRgb = hslToRgb(215, 0.2, clamp(baseL + 0.14, 0.34, 0.54));
    return [
      `radial-gradient(ellipse 70% 100% at 18% 15%, rgba(${glowRgb[0]}, ${glowRgb[1]}, ${glowRgb[2]}, 0.38) 0%, transparent 68%)`,
      `radial-gradient(ellipse 60% 90% at 86% 22%, rgba(${rightRgb[0]}, ${rightRgb[1]}, ${rightRgb[2]}, 0.42) 0%, transparent 70%)`,
      `linear-gradient(128deg, ${rgbToHex(...leftRgb)} 0%, ${rgbToHex(...midRgb)} 50%, ${rgbToHex(...rightRgb)} 100%)`,
    ].join(", ");
  }

  const baseS = clamp(s < 0.32 ? s * 1.3 : s, 0.34, 0.72);
  const baseL = clamp(l, 0.3, 0.44);

  const leftRgb = hslToRgb(h - 24, clamp(baseS * 0.95, 0.3, 0.7), clamp(baseL - 0.04, 0.24, 0.42));
  const midRgb = hslToRgb(h, baseS, baseL);
  const rightRgb = hslToRgb(h + 28, clamp(baseS * 0.88, 0.28, 0.66), clamp(baseL - 0.08, 0.2, 0.38));

  const glowLeft = hslToRgb(h - 14, clamp(baseS * 1.08, 0.38, 0.78), clamp(baseL + 0.12, 0.42, 0.58));
  const glowRight = hslToRgb(h + 32, clamp(baseS * 0.96, 0.32, 0.72), clamp(baseL + 0.08, 0.38, 0.54));

  return [
    `radial-gradient(ellipse 70% 100% at 16% 14%, rgba(${glowLeft[0]}, ${glowLeft[1]}, ${glowLeft[2]}, 0.48) 0%, transparent 66%)`,
    `radial-gradient(ellipse 62% 92% at 84% 22%, rgba(${glowRight[0]}, ${glowRight[1]}, ${glowRight[2]}, 0.42) 0%, transparent 68%)`,
    `linear-gradient(128deg, ${rgbToHex(...leftRgb)} 0%, ${rgbToHex(...midRgb)} 48%, ${rgbToHex(...rightRgb)} 100%)`,
  ].join(", ");
}

export function extractSkinAccentColor(
  skinUrlOrDataUrl: string | null | undefined
): Promise<string | null> {
  if (!skinUrlOrDataUrl) return Promise.resolve(null);
  const normalized = skinUrlOrDataUrl.startsWith("http://textures.minecraft.net/")
    ? `https://${skinUrlOrDataUrl.slice("http://".length)}`
    : skinUrlOrDataUrl;
  return extractDominantColorFromImage(normalized);
}

const iconColorCache = new Map<string, string | null>();

/**
 * Extracts the most vibrant dominant accent color from an avatar URL via an offscreen 24×24 canvas.
 * Falls back cleanly to null on CORS restriction or load error.
 */
export function extractDominantColorFromImage(url: string): Promise<string | null> {
  if (!url) return Promise.resolve(null);
  if (iconColorCache.has(url)) {
    return Promise.resolve(iconColorCache.get(url) ?? null);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    const finish = (value: string | null) => {
      iconColorCache.set(url, value);
      resolve(value);
    };

    img.onerror = () => finish(null);
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        // 12 hue buckets (30deg each) weighted by saturation & mid-range luminance
        const buckets = Array.from({ length: 12 }, () => ({
          weight: 0,
          r: 0,
          g: 0,
          b: 0,
        }));
        let fallbackWeight = 0;
        let fr = 0;
        let fg = 0;
        let fb = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 140) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const [h, s, l] = rgbToHsl(r, g, b);

          if (l < 0.08 || l > 0.94) continue;
          const lumScore = 1 - Math.abs(l - 0.52) * 1.4;
          const alphaScore = a / 255;

          fallbackWeight += alphaScore;
          fr += r * alphaScore;
          fg += g * alphaScore;
          fb += b * alphaScore;

          if (s < 0.14) continue;
          const weight = (0.35 + s * 1.65) * Math.max(0.2, lumScore) * alphaScore;
          const idx = Math.floor(((h % 360) + 360) % 360 / 30) % 12;
          buckets[idx].weight += weight;
          buckets[idx].r += r * weight;
          buckets[idx].g += g * weight;
          buckets[idx].b += b * weight;
        }

        let best = buckets[0];
        for (const bucket of buckets) {
          if (bucket.weight > best.weight) best = bucket;
        }

        if (best.weight > 0.5) {
          finish(rgbToHex(best.r / best.weight, best.g / best.weight, best.b / best.weight));
          return;
        }
        if (fallbackWeight > 0) {
          finish(rgbToHex(fr / fallbackWeight, fg / fallbackWeight, fb / fallbackWeight));
          return;
        }
        finish(null);
      } catch {
        // Canvas tainted by CORS or decoding error
        finish(null);
      }
    };

    img.src = url;
  });
}

const BADGE_OR_PROMO_URL_PATTERNS: RegExp[] = [
  /img\.shields\.io/i,
  /badgen\.net/i,
  /bstats\.org/i,
  /cfwidget/i,
  /bisecthosting/i,
  /apexminecrafthosting/i,
  /kinetichosting/i,
  /patreon\.com/i,
  /ko-fi\.com/i,
  /buymeacoffee\.com/i,
  /opencollective\.com/i,
  /paypalobjects\.com/i,
  /discord\.com\/api/i,
  /discordapp\.com\/api/i,
  /cdn\.jsdelivr\.net\/npm\/@intergrav\/devins-badges/i,
  /devins-badges/i,
  /\/badges?\//i,
  /[?&]style=(?:flat|for-the-badge|plastic)/i,
  /\.svg(?:[?#].*)?$/i,
  /favicon/i,
];

export function isLikelyBadgeImageUrl(url: string): boolean {
  return BADGE_OR_PROMO_URL_PATTERNS.some((re) => re.test(url));
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Extracts candidate showcase image URLs from Markdown or HTML text (e.g. version changelogs),
 * skipping badges, SVGs, and sponsor buttons.
 */
export function extractShowcaseImagesFromMarkdown(markdown: string): string[] {
  if (!markdown) return [];
  const results: string[] = [];
  const seen = new Set<string>();

  const pushCandidate = (rawUrl: string) => {
    const trimmed = rawUrl.trim().replace(/^<|>$/g, "");
    if (!isSafeHttpUrl(trimmed)) return;
    if (isLikelyBadgeImageUrl(trimmed)) return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    results.push(trimmed);
  };

  // Markdown images: ![alt](url "title")
  const mdImageRe = /!\[[^\]]*\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdImageRe.exec(markdown)) !== null) {
    pushCandidate(match[1]);
  }

  // HTML <img src="...">
  const htmlImgRe = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
  while ((match = htmlImgRe.exec(markdown)) !== null) {
    const url = match[1] || match[2];
    if (url) pushCandidate(url);
  }

  return results;
}
