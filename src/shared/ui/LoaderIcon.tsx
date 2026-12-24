import fabricIcon from "@/assets/loaders/fabric.png";
import forgeIcon from "@/assets/loaders/forge.png";
import neoForgeIcon from "@/assets/loaders/neoforge.png";
import quiltIcon from "@/assets/loaders/quilt.png";
import vanillaIcon from "@/assets/loaders/vanilla.png";
import type { ModLoader } from "@/shared/types";

export interface LoaderVisual {
  label: string;
  icon: string;
  /** Default brand accent color for the loader. */
  accent: string;
  /** Subtle squircle background tint used in InstanceAvatar by default. */
  bg: string;
}

export const LOADER_VISUALS: Record<ModLoader, LoaderVisual> = {
  vanilla: {
    label: "Vanilla",
    icon: vanillaIcon,
    accent: "#98d494",
    bg: "#98d49424",
  },
  fabric: {
    label: "Fabric",
    icon: fabricIcon,
    accent: "#c8b8a6",
    bg: "#c8b8a624",
  },
  forge: {
    label: "Forge",
    icon: forgeIcon,
    accent: "#9aa4b2",
    bg: "#9aa4b226",
  },
  neoforge: {
    label: "NeoForge",
    icon: neoForgeIcon,
    accent: "#e8a982",
    bg: "#e8a98226",
  },
  quilt: {
    label: "Quilt",
    icon: quiltIcon,
    accent: "#c5a8f5",
    bg: "#c5a8f526",
  },
};

const LEGACY_DEFAULT_ACCENTS = new Set(["#46c97f", "#4ade80"]);

export function isLegacyDefaultAccent(accent?: string | null): boolean {
  if (!accent) return true;
  return LEGACY_DEFAULT_ACCENTS.has(accent.trim().toLowerCase());
}

export function isDefaultLoaderAccent(accent?: string | null): boolean {
  if (!accent) return true;
  const norm = accent.trim().toLowerCase();
  if (LEGACY_DEFAULT_ACCENTS.has(norm)) return true;
  return Object.values(LOADER_VISUALS).some(
    (v) => v.accent.toLowerCase() === norm
  );
}

/** Returns the effective accent color, mapping empty or legacy default green to the loader's brand color. */
export function resolveLoaderAccent(
  loader: ModLoader,
  iconAccent?: string | null
): string {
  const visual = LOADER_VISUALS[loader] ?? LOADER_VISUALS.vanilla;
  return isLegacyDefaultAccent(iconAccent) ? visual.accent : iconAccent!;
}

interface LoaderIconProps {
  loader: ModLoader;
  className?: string;
}

export function LoaderIcon({ loader, className = "w-5 h-5" }: LoaderIconProps) {
  const visual = LOADER_VISUALS[loader] ?? LOADER_VISUALS.vanilla;
  return (
    <img
      src={visual.icon}
      alt=""
      draggable={false}
      aria-hidden="true"
      className={`${className} shrink-0 object-contain select-none pointer-events-none`}
    />
  );
}
