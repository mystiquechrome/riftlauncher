/** Utilities for converting Modrinth colors, extracting icon accents, and resolving banner artwork. */

export function normalizeHexColor(raw: string): string | null {
  const hex = raw.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${hex.replace(/./g, "$&$&")}`;
  return null;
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
  primary: "#5c5c5c",
  secondary: "#424242",
  primaryRgb: "92, 92, 92",
  secondaryRgb: "66, 66, 66",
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

function srgbChannelToLinear(v: number): number {
  const c = clamp(v / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearChannelToSrgb(c: number): number {
  const clamped = clamp(c, 0, 1);
  const v =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(clamp(v, 0, 1) * 255);
}

function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbChannelToLinear(r);
  const lg = srgbChannelToLinear(g);
  const lb = srgbChannelToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [
    linearChannelToSrgb(lr),
    linearChannelToSrgb(lg),
    linearChannelToSrgb(lb),
  ];
}

function mixOklabHex(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return hexA;
  const labA = rgbToOklab(a[0], a[1], a[2]);
  const labB = rgbToOklab(b[0], b[1], b[2]);
  const mixed = oklabToRgb(
    labA[0] + (labB[0] - labA[0]) * t,
    labA[1] + (labB[1] - labA[1]) * t,
    labA[2] + (labB[2] - labA[2]) * t
  );
  return rgbToHex(mixed[0], mixed[1], mixed[2]);
}

function buildSmoothRadialGlow(
  rgb: [number, number, number],
  peakAlpha: number,
  shapeAndPosition: string
): string {
  const [r, g, b] = rgb;
  const a = (factor: number) => (peakAlpha * factor).toFixed(3);
  return `radial-gradient(${shapeAndPosition}, rgba(${r}, ${g}, ${b}, ${a(1)}) 0%, rgba(${r}, ${g}, ${b}, ${a(0.72)}) 22%, rgba(${r}, ${g}, ${b}, ${a(0.36)}) 44%, rgba(${r}, ${g}, ${b}, ${a(0.13)}) 64%, rgba(${r}, ${g}, ${b}, ${a(0.03)}) 82%, rgba(${r}, ${g}, ${b}, 0) 100%)`;
}

export interface AtmosphericGradientSpec {
  left: string;
  mid: string;
  right: string;
  glowA: [number, number, number];
  glowAAlpha: number;
  glowB: [number, number, number];
  glowBAlpha: number;
  angleDeg?: number;
}

/**
 * Composes a perceptually smooth multi-stop OKLab linear gradient with eased radial blooms
 * to avoid harsh halo rings, muddy midpoints, and 8-bit banding.
 */
export function buildAtmosphericGradient(spec: AtmosphericGradientSpec): string {
  const {
    left,
    mid,
    right,
    glowA,
    glowAAlpha,
    glowB,
    glowBAlpha,
    angleDeg = 125,
  } = spec;
  const stop25 = mixOklabHex(left, mid, 0.5);
  const stop75 = mixOklabHex(mid, right, 0.5);

  return [
    buildSmoothRadialGlow(glowA, glowAAlpha, "ellipse 72% 112% at 14% 12%"),
    buildSmoothRadialGlow(glowB, glowBAlpha, "ellipse 66% 106% at 86% 20%"),
    `linear-gradient(${angleDeg}deg, ${left} 0%, ${stop25} 25%, ${mid} 50%, ${stop75} 75%, ${right} 100%)`,
  ].join(", ");
}

export interface BannerGradientOptions {
  theme?: "dark" | "light";
  secondaryHex?: string | null;
}

export interface AvatarColorPair {
  primary: string;
  secondary: string | null;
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
 * Builds a rich, silky atmospheric CSS gradient from a base accent hex (and optional
 * companion hue) tuned cleanly for either dark or light UI surfaces.
 */
export function buildBannerGradient(
  hex: string | null | undefined,
  options?: BannerGradientOptions
): string {
  const theme = options?.theme ?? "dark";
  const rgb = hex ? hexToRgb(hex) : null;

  if (!rgb) {
    return theme === "light"
      ? buildAtmosphericGradient({
          left: "#cdd2da",
          mid: "#d7dce4",
          right: "#c7cdd7",
          glowA: [232, 236, 244],
          glowAAlpha: 0.48,
          glowB: [188, 196, 212],
          glowBAlpha: 0.36,
        })
      : buildAtmosphericGradient({
          left: "#2a2d33",
          mid: "#33373f",
          right: "#25282e",
          glowA: [128, 136, 150],
          glowAAlpha: 0.24,
          glowB: [88, 96, 112],
          glowBAlpha: 0.2,
        });
  }

  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  // Achromatic / grayscale colors get a refined neutral stone/graphite mesh
  if (s < 0.06 || l < 0.04 || l > 0.96) {
    if (theme === "light") {
      const baseL = clamp(0.79 + (l - 0.5) * 0.08, 0.75, 0.84);
      const leftRgb = hslToRgb(215, 0.08, clamp(baseL - 0.02, 0.72, 0.82));
      const midRgb = hslToRgb(215, 0.07, baseL);
      const rightRgb = hslToRgb(220, 0.09, clamp(baseL - 0.04, 0.7, 0.8));
      return buildAtmosphericGradient({
        left: rgbToHex(...leftRgb),
        mid: rgbToHex(...midRgb),
        right: rgbToHex(...rightRgb),
        glowA: hslToRgb(210, 0.12, clamp(baseL + 0.08, 0.84, 0.92)),
        glowAAlpha: 0.46,
        glowB: hslToRgb(225, 0.12, clamp(baseL - 0.06, 0.66, 0.78)),
        glowBAlpha: 0.34,
      });
    }

    const baseL = clamp(0.2 + (l - 0.5) * 0.08, 0.17, 0.25);
    const leftRgb = hslToRgb(215, 0.07, clamp(baseL + 0.02, 0.19, 0.28));
    const midRgb = hslToRgb(215, 0.06, baseL + 0.03);
    const rightRgb = hslToRgb(220, 0.08, clamp(baseL - 0.02, 0.15, 0.23));
    return buildAtmosphericGradient({
      left: rgbToHex(...leftRgb),
      mid: rgbToHex(...midRgb),
      right: rgbToHex(...rightRgb),
      glowA: hslToRgb(210, 0.1, clamp(baseL + 0.22, 0.38, 0.52)),
      glowAAlpha: 0.24,
      glowB: hslToRgb(225, 0.1, clamp(baseL + 0.14, 0.3, 0.44)),
      glowBAlpha: 0.18,
    });
  }

  // Optional secondary hue (e.g. second dominant color from an instance icon)
  let rightHue = h + 26;
  let rightSatFactor = 0.92;
  if (options?.secondaryHex) {
    const secRgb = hexToRgb(options.secondaryHex);
    if (secRgb) {
      const [h2, s2] = rgbToHsl(secRgb[0], secRgb[1], secRgb[2]);
      if (s2 >= 0.1) {
        rightHue = h2;
        rightSatFactor = clamp(s2 / Math.max(0.18, s), 0.72, 1.08);
      }
    }
  }

  // Preserve subtle earthy/muted tones (like parchment or steel) without over-saturating them
  const isMuted = s < 0.26;

  if (theme === "light") {
    const baseS = isMuted
      ? clamp(s * 1.15, 0.16, 0.34)
      : clamp(s * 0.84, 0.38, 0.64);
    const baseL = clamp(0.77 + (l - 0.5) * 0.06, 0.74, 0.81);

    const leftRgb = hslToRgb(
      h - 14,
      clamp(baseS * 0.96, 0.15, 0.62),
      clamp(baseL - 0.02, 0.72, 0.8)
    );
    const midRgb = hslToRgb(h, baseS, clamp(baseL + 0.015, 0.75, 0.83));
    const rightRgb = hslToRgb(
      rightHue,
      clamp(baseS * rightSatFactor, 0.15, 0.62),
      clamp(baseL - 0.015, 0.72, 0.81)
    );

    const glowA = hslToRgb(
      h - 8,
      clamp(baseS * 1.15, 0.22, 0.76),
      clamp(baseL + 0.03, 0.76, 0.85)
    );
    const glowB = hslToRgb(
      rightHue + 8,
      clamp(baseS * rightSatFactor * 1.08, 0.2, 0.72),
      clamp(baseL + 0.01, 0.74, 0.84)
    );

    return buildAtmosphericGradient({
      left: rgbToHex(...leftRgb),
      mid: rgbToHex(...midRgb),
      right: rgbToHex(...rightRgb),
      glowA,
      glowAAlpha: 0.48,
      glowB,
      glowBAlpha: 0.38,
    });
  }

  // Dark theme
  const baseS = isMuted
    ? clamp(s * 0.92, 0.11, 0.24)
    : clamp(s * 0.86, 0.3, 0.62);
  const baseL = clamp(0.24 + (l - 0.5) * 0.08, 0.2, 0.31);
  const leftShift = isMuted ? 6 : 16;

  const leftRgb = hslToRgb(
    h - leftShift,
    clamp(baseS * 0.96, 0.11, 0.6),
    clamp(baseL - 0.02, 0.17, 0.29)
  );
  const midRgb = hslToRgb(h, baseS, clamp(baseL + 0.03, 0.22, 0.34));
  const rightRgb = hslToRgb(
    rightHue,
    clamp(baseS * rightSatFactor, 0.14, 0.58),
    clamp(baseL - 0.03, 0.16, 0.28)
  );

  const glowA = hslToRgb(
    h - 8,
    clamp(baseS * 1.18, 0.24, 0.74),
    clamp(baseL + 0.3, 0.52, 0.68)
  );
  const glowB = hslToRgb(
    rightHue + 10,
    clamp(baseS * rightSatFactor * 1.1, 0.22, 0.7),
    clamp(baseL + 0.26, 0.48, 0.64)
  );

  return buildAtmosphericGradient({
    left: rgbToHex(...leftRgb),
    mid: rgbToHex(...midRgb),
    right: rgbToHex(...rightRgb),
    glowA,
    glowAAlpha: 0.28,
    glowB,
    glowBAlpha: 0.2,
  });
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

const MAX_PALETTE_CACHE_ENTRIES = 96;
const iconPaletteCache = new Map<string, AvatarColorPair | null>();

function cacheKeyForImageSource(url: string): string {
  if (url.length <= 160) return url;
  // Compact fingerprint for large base64 data URLs so the cache never retains raw image payloads
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const step = Math.max(1, Math.floor(url.length / 256));
  for (let i = 0; i < url.length; i += step) {
    const ch = url.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  return `d:${url.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function setCachedPalette(key: string, value: AvatarColorPair | null): void {
  if (iconPaletteCache.size >= MAX_PALETTE_CACHE_ENTRIES) {
    const oldest = iconPaletteCache.keys().next().value;
    if (oldest !== undefined) iconPaletteCache.delete(oldest);
  }
  iconPaletteCache.set(key, value);
}

export function getCachedAvatarPalette(
  url: string | null | undefined
): AvatarColorPair | null | undefined {
  if (!url) return undefined;
  const key = cacheKeyForImageSource(url);
  return iconPaletteCache.has(key) ? iconPaletteCache.get(key) ?? null : undefined;
}

/**
 * Extracts primary and optional companion accent colors from an avatar image URL via
 * an offscreen 24×24 canvas. Falls back cleanly to null on CORS restriction or load error.
 */
export function extractAvatarPaletteFromImage(
  url: string
): Promise<AvatarColorPair | null> {
  if (!url) return Promise.resolve(null);
  const cacheKey = cacheKeyForImageSource(url);
  if (iconPaletteCache.has(cacheKey)) {
    return Promise.resolve(iconPaletteCache.get(cacheKey) ?? null);
  }

  return new Promise((resolve) => {
    const img = new Image();
    if (!url.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }

    const finish = (value: AvatarColorPair | null) => {
      setCachedPalette(cacheKey, value);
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
        const buckets = Array.from({ length: 12 }, (_, idx) => ({
          idx,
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
          const primary = rgbToHex(
            best.r / best.weight,
            best.g / best.weight,
            best.b / best.weight
          );

          // Look for a distinct companion hue bucket (30deg..150deg away)
          let second: (typeof buckets)[number] | null = null;
          for (const bucket of buckets) {
            if (bucket.idx === best.idx || bucket.weight <= 0.35) continue;
            const dist = Math.min(
              Math.abs(bucket.idx - best.idx),
              12 - Math.abs(bucket.idx - best.idx)
            );
            if (dist < 1 || dist > 5) continue;
            if (!second || bucket.weight > second.weight) {
              second = bucket;
            }
          }

          const secondary =
            second && second.weight >= best.weight * 0.28
              ? rgbToHex(
                  second.r / second.weight,
                  second.g / second.weight,
                  second.b / second.weight
                )
              : null;

          finish({ primary, secondary });
          return;
        }

        if (fallbackWeight > 0) {
          finish({
            primary: rgbToHex(
              fr / fallbackWeight,
              fg / fallbackWeight,
              fb / fallbackWeight
            ),
            secondary: null,
          });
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

/**
 * Extracts the most vibrant dominant accent color from an avatar URL via an offscreen 24×24 canvas.
 * Falls back cleanly to null on CORS restriction or load error.
 */
export function extractDominantColorFromImage(url: string): Promise<string | null> {
  return extractAvatarPaletteFromImage(url).then((pair) => pair?.primary ?? null);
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
