import { useEffect, useMemo, useState } from "react";
import {
  buildAtmosphericGradient,
  buildBannerGradient,
  extractAvatarPaletteFromImage,
  getCachedAvatarPalette,
  normalizeHexColor,
  type AvatarColorPair,
} from "@/shared/color";
import { isDefaultLoaderAccent } from "@/shared/ui/LoaderIcon";
import type { Instance, ModLoader, ResolvedTheme } from "@/shared/types";

export type InstanceBannerPresetId = "sage" | "glacier" | "iris" | "amber";

export interface InstanceBannerPreset {
  id: InstanceBannerPresetId;
  labelEn: string;
  labelRu: string;
  /** Representative base hex used to seed the custom color picker. */
  color: string;
  dark: string;
  light: string;
}

/**
 * Four curated standard gradients hand-tuned for both dark (#202020) and light (#f5f5f5) surfaces.
 */
export const INSTANCE_BANNER_PRESETS: readonly InstanceBannerPreset[] = [
  {
    id: "sage",
    labelEn: "sage",
    labelRu: "шалфей",
    color: "#4c8a6c",
    dark: buildAtmosphericGradient({
      left: "#1d3830",
      mid: "#24473b",
      right: "#1d393d",
      glowA: [148, 214, 168],
      glowAAlpha: 0.28,
      glowB: [94, 182, 180],
      glowBAlpha: 0.2,
    }),
    light: buildAtmosphericGradient({
      left: "#a7d9be",
      mid: "#bce2cb",
      right: "#a9d6da",
      glowA: [164, 232, 184],
      glowAAlpha: 0.5,
      glowB: [134, 212, 222],
      glowBAlpha: 0.4,
    }),
  },
  {
    id: "glacier",
    labelEn: "glacier",
    labelRu: "ледник",
    color: "#4d7fc4",
    dark: buildAtmosphericGradient({
      left: "#1c324e",
      mid: "#253e62",
      right: "#2b3056",
      glowA: [116, 184, 248],
      glowAAlpha: 0.28,
      glowB: [148, 146, 244],
      glowBAlpha: 0.2,
    }),
    light: buildAtmosphericGradient({
      left: "#a6cef5",
      mid: "#b7caf5",
      right: "#c5bff2",
      glowA: [128, 198, 255],
      glowAAlpha: 0.5,
      glowB: [172, 164, 250],
      glowBAlpha: 0.4,
    }),
  },
  {
    id: "iris",
    labelEn: "iris",
    labelRu: "ирис",
    color: "#8263b8",
    dark: buildAtmosphericGradient({
      left: "#2f244a",
      mid: "#43305e",
      right: "#4e2d48",
      glowA: [178, 142, 250],
      glowAAlpha: 0.28,
      glowB: [232, 142, 188],
      glowBAlpha: 0.2,
    }),
    light: buildAtmosphericGradient({
      left: "#c4b2f2",
      mid: "#dab7ea",
      right: "#eebbd6",
      glowA: [186, 154, 252],
      glowAAlpha: 0.48,
      glowB: [244, 164, 206],
      glowBAlpha: 0.42,
    }),
  },
  {
    id: "amber",
    labelEn: "amber",
    labelRu: "янтарь",
    color: "#c47b4b",
    dark: buildAtmosphericGradient({
      left: "#462b22",
      mid: "#553827",
      right: "#4a3724",
      glowA: [246, 166, 122],
      glowAAlpha: 0.28,
      glowB: [240, 198, 122],
      glowBAlpha: 0.2,
    }),
    light: buildAtmosphericGradient({
      left: "#f0bfa6",
      mid: "#f2cca8",
      right: "#ebd5a6",
      glowA: [250, 174, 134],
      glowAAlpha: 0.48,
      glowB: [246, 210, 134],
      glowBAlpha: 0.42,
    }),
  },
];

const PRESET_BY_ID = new Map<string, InstanceBannerPreset>(
  INSTANCE_BANNER_PRESETS.map((preset) => [preset.id, preset])
);

const LEGACY_PRESET_ALIASES: Record<string, InstanceBannerPresetId> = {
  forest: "sage",
  pine: "sage",
  skyforge: "glacier",
  ocean: "glacier",
  amethyst: "iris",
  brass: "amber",
  lantern: "amber",
};

const LEGACY_COLOR_FALLBACKS: Record<string, string> = {
  cherry: "#b05b84",
  slate: "#545d6e",
};

const LOADER_BANNER_PALETTES: Record<ModLoader, AvatarColorPair> = {
  vanilla: { primary: "#62a868", secondary: "#468e82" },
  fabric: { primary: "#c8bfb0", secondary: "#a89f92" },
  forge: { primary: "#7c8ea8", secondary: "#5e6f8c" },
  neoforge: { primary: "#d98757", secondary: "#bd674a" },
  quilt: { primary: "#a682e8", secondary: "#7c6be0" },
};

export type ResolvedInstanceBanner =
  | { kind: "none" }
  | { kind: "image"; src: string }
  | { kind: "gradient"; background: string; color: string };

export function findInstanceBannerPreset(
  rawPreset: string | null | undefined
): InstanceBannerPreset | null {
  const lower = (rawPreset ?? "").trim().toLowerCase();
  if (!lower) return null;
  const direct = PRESET_BY_ID.get(lower);
  if (direct) return direct;
  const aliased = LEGACY_PRESET_ALIASES[lower];
  if (aliased) return PRESET_BY_ID.get(aliased) ?? null;
  const normHex = normalizeHexColor(lower);
  if (normHex) {
    return (
      INSTANCE_BANNER_PRESETS.find((p) => p.color.toLowerCase() === normHex) ??
      null
    );
  }
  return null;
}

export function isAutoInstanceBannerPreset(
  bannerPreset: string | null | undefined,
  bannerData: string | null | undefined
): boolean {
  if (bannerData) return false;
  const lower = (bannerPreset ?? "").trim().toLowerCase();
  return (
    lower === "" ||
    lower === "auto" ||
    lower === "dusk" ||
    lower === "sunset"
  );
}

export function isCustomInstanceBannerColor(
  bannerPreset: string | null | undefined,
  bannerData: string | null | undefined
): boolean {
  if (bannerData || !bannerPreset) return false;
  const lower = bannerPreset.trim().toLowerCase();
  if (
    lower === "" ||
    lower === "auto" ||
    lower === "none" ||
    lower === "dusk" ||
    lower === "sunset"
  ) {
    return false;
  }
  if (findInstanceBannerPreset(lower)) return false;
  return Boolean(normalizeHexColor(lower) || LEGACY_COLOR_FALLBACKS[lower]);
}

export function resolveInstanceBannerPresetGradient(
  preset: InstanceBannerPreset,
  theme: ResolvedTheme
): string {
  return theme === "light" ? preset.light : preset.dark;
}

export function fallbackAvatarPalette(
  loader: ModLoader,
  iconAccent?: string | null
): AvatarColorPair {
  if (!isDefaultLoaderAccent(iconAccent)) {
    const norm = normalizeHexColor(iconAccent ?? "");
    if (norm) return { primary: norm, secondary: null };
  }
  return LOADER_BANNER_PALETTES[loader] ?? LOADER_BANNER_PALETTES.vanilla;
}

export function resolveAdaptiveBannerGradient(
  palette: AvatarColorPair,
  theme: ResolvedTheme
): string {
  return buildBannerGradient(palette.primary, {
    theme,
    secondaryHex: palette.secondary,
  });
}

export function resolveInstanceBannerColor(
  bannerPreset: string | null | undefined,
  avatarPalette: AvatarColorPair
): string {
  const lower = (bannerPreset ?? "").trim().toLowerCase();
  if (
    !lower ||
    lower === "auto" ||
    lower === "none" ||
    lower === "dusk" ||
    lower === "sunset"
  ) {
    return avatarPalette.primary;
  }
  const preset = findInstanceBannerPreset(lower);
  if (preset) return preset.color;
  if (LEGACY_COLOR_FALLBACKS[lower]) return LEGACY_COLOR_FALLBACKS[lower];
  return normalizeHexColor(lower) ?? avatarPalette.primary;
}

export function resolveInstanceBanner(
  instance: Pick<Instance, "loader" | "iconAccent" | "bannerPreset" | "bannerData">,
  options: {
    theme: ResolvedTheme;
    avatarPalette?: AvatarColorPair | null;
  }
): ResolvedInstanceBanner {
  if (instance.bannerData) {
    return { kind: "image", src: instance.bannerData };
  }

  const theme = options.theme;
  const palette =
    options.avatarPalette ??
    fallbackAvatarPalette(instance.loader, instance.iconAccent);
  const lower = (instance.bannerPreset ?? "").trim().toLowerCase();

  if (lower === "none") {
    return { kind: "none" };
  }

  if (
    lower === "" ||
    lower === "auto" ||
    lower === "dusk" ||
    lower === "sunset"
  ) {
    return {
      kind: "gradient",
      background: resolveAdaptiveBannerGradient(palette, theme),
      color: palette.primary,
    };
  }

  const preset = findInstanceBannerPreset(lower);
  if (preset) {
    return {
      kind: "gradient",
      background: resolveInstanceBannerPresetGradient(preset, theme),
      color: preset.color,
    };
  }

  const customHex =
    LEGACY_COLOR_FALLBACKS[lower] ?? normalizeHexColor(lower) ?? palette.primary;
  return {
    kind: "gradient",
    background: buildBannerGradient(customHex, { theme }),
    color: customHex,
  };
}

/**
 * Extracts a live 1–2 color accent palette from an instance's avatar image (or custom
 * loader accent / loader brand palette) with synchronous cache lookup to avoid flicker.
 */
export function useInstanceAvatarPalette(
  instance: Pick<Instance, "loader" | "iconAccent" | "iconData">
): AvatarColorPair {
  const iconData = instance.iconData ?? null;
  const fallback = useMemo(
    () => fallbackAvatarPalette(instance.loader, instance.iconAccent),
    [instance.loader, instance.iconAccent]
  );

  const [extracted, setExtracted] = useState<{
    src: string;
    palette: AvatarColorPair | null;
  } | null>(() => {
    if (!iconData) return null;
    const cached = getCachedAvatarPalette(iconData);
    return cached !== undefined ? { src: iconData, palette: cached } : null;
  });

  useEffect(() => {
    if (!iconData) return;
    const cached = getCachedAvatarPalette(iconData);
    if (cached !== undefined) {
      setExtracted({ src: iconData, palette: cached });
      return;
    }

    let cancelled = false;
    void extractAvatarPaletteFromImage(iconData).then((palette) => {
      if (!cancelled) {
        setExtracted({ src: iconData, palette });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [iconData]);

  if (!iconData) return fallback;
  const cachedSync = getCachedAvatarPalette(iconData);
  if (cachedSync !== undefined) {
    return cachedSync ?? fallback;
  }
  if (extracted && extracted.src === iconData) {
    return extracted.palette ?? fallback;
  }
  return fallback;
}
