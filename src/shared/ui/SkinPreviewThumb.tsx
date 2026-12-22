import { useEffect, useState } from "react";
import type { SkinVariant } from "@/shared/types";

interface SkinPreviewThumbProps {
  textureData: string | null | undefined;
  variant?: SkinVariant;
  mode?: "head" | "body";
  size?: number;
  className?: string;
  alt?: string;
}

const thumbCache = new Map<string, string>();

function renderThumb(
  src: string,
  mode: "head" | "body",
  variant: SkinVariant
): Promise<string | null> {
  const key = `${mode}:${variant}:${src.slice(0, 40)}:${src.slice(-32)}:${src.length}`;
  const cached = thumbCache.get(key);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const isLegacy = img.height <= 32;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }

        if (mode === "head") {
          canvas.width = 64;
          canvas.height = 64;
          ctx.imageSmoothingEnabled = false;
          // Base head front (8x8 at 8,8)
          ctx.drawImage(img, 8, 8, 8, 8, 4, 4, 56, 56);
          // Hat overlay (8x8 at 40,8) slightly larger for depth
          ctx.drawImage(img, 40, 8, 8, 8, 1, 1, 62, 62);
        } else {
          // Front full-body miniature (16x32 pixel grid scaled 4x -> 64x128)
          const scale = 4;
          canvas.width = 16 * scale;
          canvas.height = 32 * scale;
          ctx.imageSmoothingEnabled = false;

          const armW = variant === "slim" ? 3 : 4;
          const rArmX = variant === "slim" ? 1 : 0;
          const lArmX = 12;

          // Base layer
          // Head
          ctx.drawImage(img, 8, 8, 8, 8, 4 * scale, 0, 8 * scale, 8 * scale);
          // Torso
          ctx.drawImage(img, 20, 20, 8, 12, 4 * scale, 8 * scale, 8 * scale, 12 * scale);
          // Right arm (viewer left)
          ctx.drawImage(img, 44, 20, armW, 12, rArmX * scale, 8 * scale, armW * scale, 12 * scale);
          // Left arm (viewer right)
          if (isLegacy) {
            ctx.save();
            ctx.translate((lArmX + armW) * scale, 8 * scale);
            ctx.scale(-1, 1);
            ctx.drawImage(img, 44, 20, armW, 12, 0, 0, armW * scale, 12 * scale);
            ctx.restore();
          } else {
            ctx.drawImage(img, 36, 52, armW, 12, lArmX * scale, 8 * scale, armW * scale, 12 * scale);
          }
          // Right leg (viewer left)
          ctx.drawImage(img, 4, 20, 4, 12, 4 * scale, 20 * scale, 4 * scale, 12 * scale);
          // Left leg (viewer right)
          if (isLegacy) {
            ctx.save();
            ctx.translate(12 * scale, 20 * scale);
            ctx.scale(-1, 1);
            ctx.drawImage(img, 4, 20, 4, 12, 0, 0, 4 * scale, 12 * scale);
            ctx.restore();
          } else {
            ctx.drawImage(img, 20, 52, 4, 12, 8 * scale, 20 * scale, 4 * scale, 12 * scale);
          }

          // Outer layer overlays
          ctx.drawImage(img, 40, 8, 8, 8, 4 * scale, 0, 8 * scale, 8 * scale);
          if (!isLegacy) {
            ctx.drawImage(img, 20, 36, 8, 12, 4 * scale, 8 * scale, 8 * scale, 12 * scale);
            ctx.drawImage(img, 44, 36, armW, 12, rArmX * scale, 8 * scale, armW * scale, 12 * scale);
            ctx.drawImage(img, 52, 52, armW, 12, lArmX * scale, 8 * scale, armW * scale, 12 * scale);
            ctx.drawImage(img, 4, 36, 4, 12, 4 * scale, 20 * scale, 4 * scale, 12 * scale);
            ctx.drawImage(img, 4, 52, 4, 12, 8 * scale, 20 * scale, 4 * scale, 12 * scale);
          }
        }

        const out = canvas.toDataURL("image/png");
        thumbCache.set(key, out);
        resolve(out);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function SkinPreviewThumb({
  textureData,
  variant = "classic",
  mode = "head",
  size = 34,
  className = "",
  alt = "",
}: SkinPreviewThumbProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!textureData) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    void renderThumb(textureData, mode, variant).then((res) => {
      if (!cancelled) setUrl(res);
    });
    return () => {
      cancelled = true;
    };
  }, [textureData, mode, variant]);

  if (!url) {
    return (
      <span
        style={{ width: size, height: mode === "body" ? size * 2 : size }}
        className={`inline-flex items-center justify-center rounded-lg bg-ink/[0.06] text-(color:--text-muted)/60 text-[11px] font-semibold shrink-0 ${className}`}
      >
        ?
      </span>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      style={{
        width: size,
        height: mode === "body" ? size * 2 : size,
        imageRendering: "pixelated",
      }}
      className={`object-contain shrink-0 select-none ${
        mode === "head" ? "rounded-lg bg-(--bg-recessed)" : ""
      } ${className}`}
    />
  );
}
