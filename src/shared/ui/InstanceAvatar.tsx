import { useState } from "react";
import type { Instance, ModLoader } from "@/shared/types";
import {
  LoaderIcon,
  isDefaultLoaderAccent,
  resolveLoaderAccent,
} from "@/shared/ui/LoaderIcon";

interface InstanceAvatarProps {
  instance: Pick<Instance, "name" | "iconAccent" | "iconData"> & {
    loader?: ModLoader;
  };
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  /** Adds inner breathing room for transparent loader icons inside bordered slots or banner cutouts */
  framed?: boolean;
  /** Optional 0..100 preparing progress outline rendered around the avatar */
  progress?: number;
}

export function InstanceAvatar({
  instance,
  size = "sm",
  framed = false,
  progress,
}: InstanceAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const sizeClass =
    size === "xl"
      ? "w-24 h-24"
      : size === "lg"
        ? "w-[68px] h-[68px]"
        : size === "md"
          ? "w-11 h-11"
          : size === "xs"
            ? "w-4 h-4"
            : "w-8 h-8";

  const radiusClass =
    size === "xl"
      ? "rounded-[20px]"
      : size === "lg"
        ? "rounded-2xl"
        : size === "md"
          ? "rounded-xl"
          : size === "xs"
            ? "rounded-[4px]"
            : "rounded-[9px]";

  const boxClass = `${sizeClass} ${radiusClass}`;

  const glyphClass =
    size === "xl"
      ? "w-[70%] h-[70%] [image-rendering:pixelated]"
      : "w-[70%] h-[70%]";

  const loader: ModLoader = instance.loader ?? "vanilla";
  const hasCustomAccent = !isDefaultLoaderAccent(instance.iconAccent);
  const accent = resolveLoaderAccent(loader, instance.iconAccent);
  const showRing =
    typeof progress === "number" && progress >= 0 && progress < 100;
  const clampedProgress = Math.min(100, Math.max(0, progress ?? 0));

  const ringBox =
    size === "xl" ? 102 : size === "lg" ? 74 : size === "md" ? 50 : size === "xs" ? 20 : 38;
  const ringRadius =
    size === "xl" ? 21.5 : size === "lg" ? 17.5 : size === "md" ? 13.5 : size === "xs" ? 5.5 : 10.5;

  const showImage = Boolean(instance.iconData && failedSrc !== instance.iconData);

  const core = showImage ? (
    <img
      src={instance.iconData!}
      alt={instance.name}
      onError={() => setFailedSrc(instance.iconData)}
      className={`${boxClass} object-cover shrink-0`}
    />
  ) : hasCustomAccent ? (
    <div
      className={`${boxClass} overflow-hidden flex items-center justify-center shrink-0 select-none`}
      style={{
        backgroundColor: `${instance.iconAccent}24`,
        color: accent,
      }}
    >
      <LoaderIcon loader={loader} className={glyphClass} />
    </div>
  ) : framed ? (
    <div
      className={`${sizeClass} flex items-center justify-center shrink-0 select-none`}
    >
      <LoaderIcon
        loader={loader}
        className={`w-[78%] h-[78%]${size === "xl" ? " [image-rendering:pixelated]" : ""}`}
      />
    </div>
  ) : (
    <LoaderIcon
      loader={loader}
      className={`${sizeClass}${size === "xl" ? " [image-rendering:pixelated]" : ""}`}
    />
  );

  if (!showRing) return core;

  return (
    <div className="relative inline-flex items-center justify-center shrink-0">
      {core}
      <svg
        width={ringBox}
        height={ringBox}
        viewBox={`0 0 ${ringBox} ${ringBox}`}
        className="pointer-events-none absolute -inset-[3px]"
        aria-hidden="true"
      >
        <rect
          x="1.5"
          y="1.5"
          width={ringBox - 3}
          height={ringBox - 3}
          rx={ringRadius}
          fill="none"
          stroke="var(--border-default)"
          strokeWidth={1.75}
        />
        <rect
          x="1.5"
          y="1.5"
          width={ringBox - 3}
          height={ringBox - 3}
          rx={ringRadius}
          fill="none"
          stroke="var(--tone-info)"
          strokeWidth={1.75}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={100}
          strokeDashoffset={100 - clampedProgress}
          className="transition-[stroke-dashoffset] duration-200"
        />
      </svg>
    </div>
  );
}

/** Resizes a user-picked image file into a crisp square 256x256 data URL. */
export function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("failed to read file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("unsupported image format"));
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("canvas unavailable"));
          return;
        }
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL("image/webp", 0.9));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
