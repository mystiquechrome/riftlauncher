import dusk from "@/assets/instances/dusk.png";
import sunset from "@/assets/instances/sunset.png";
import {
  BANNER_PRESETS,
  resolveBannerBackground,
  resolveBannerColor,
} from "@/features/players/demoArt";
import type { Instance, ModLoader } from "@/shared/types";

export interface InstanceBannerArtPreset {
  id: "dusk" | "sunset";
  labelEn: string;
  labelRu: string;
  src: string;
}

export const INSTANCE_BANNER_ART_PRESETS: readonly InstanceBannerArtPreset[] = [
  { id: "dusk", labelEn: "dusk", labelRu: "сумерки", src: dusk },
  { id: "sunset", labelEn: "sunset", labelRu: "закат", src: sunset },
];

export type ResolvedInstanceBanner =
  | { kind: "none" }
  | { kind: "image"; src: string; pixelated: boolean }
  | { kind: "gradient"; background: string; color: string };

export function defaultInstanceArtPreset(loader: ModLoader): "dusk" | "sunset" {
  return loader === "fabric" || loader === "quilt" ? "dusk" : "sunset";
}

export function resolveInstanceBanner(
  instance: Pick<Instance, "loader" | "bannerPreset" | "bannerData">
): ResolvedInstanceBanner {
  if (instance.bannerData) {
    return { kind: "image", src: instance.bannerData, pixelated: false };
  }

  const raw = instance.bannerPreset?.trim() ?? "";
  const lower = raw.toLowerCase();

  if (lower === "none") {
    return { kind: "none" };
  }

  if (lower === "" || lower === "auto") {
    const art = defaultInstanceArtPreset(instance.loader);
    return {
      kind: "image",
      src: art === "dusk" ? dusk : sunset,
      pixelated: true,
    };
  }

  if (lower === "dusk") {
    return { kind: "image", src: dusk, pixelated: true };
  }
  if (lower === "sunset") {
    return { kind: "image", src: sunset, pixelated: true };
  }

  const color = resolveBannerColor(raw);
  return {
    kind: "gradient",
    background: resolveBannerBackground(raw),
    color,
  };
}

export function isCustomInstanceBannerColor(
  bannerPreset: string | null | undefined,
  bannerData: string | null | undefined
): boolean {
  if (bannerData || !bannerPreset) return false;
  const trimmed = bannerPreset.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(trimmed)) return false;
  return !BANNER_PRESETS.some(
    (b) => b.color.toLowerCase() === trimmed.toLowerCase()
  );
}
