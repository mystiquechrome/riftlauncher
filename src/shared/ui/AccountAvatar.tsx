import { useEffect, useState } from "react";
import type { Account } from "@/shared/types";

interface AccountAvatarProps {
  account: Pick<Account, "username" | "skinUrl"> | null | undefined;
  size?: "xs" | "sm" | "md";
  rounded?: "full" | "md";
  className?: string;
}

const headCache = new Map<string, string>();
const headPromises = new Map<string, Promise<string | null>>();

function normalizeSkinUrl(skinUrl: string): string {
  if (skinUrl.startsWith("http://textures.minecraft.net/")) {
    return `https://${skinUrl.slice("http://".length)}`;
  }
  return skinUrl;
}

export function renderSkinHeadDataUrl(skinUrl: string): Promise<string | null> {
  const normalizedUrl = normalizeSkinUrl(skinUrl);
  const cached = headCache.get(normalizedUrl);
  if (cached) return Promise.resolve(cached);

  const pending = headPromises.get(normalizedUrl);
  if (pending) return pending;

  const task = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.imageSmoothingEnabled = false;
        // Base face (8x8 at x=8, y=8)
        ctx.drawImage(img, 8, 8, 8, 8, 0, 0, 64, 64);
        // Hat / outer overlay (8x8 at x=40, y=8)
        if (img.width >= 64 && img.height >= 32) {
          ctx.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
        }
        const url = canvas.toDataURL("image/png");
        headCache.set(normalizedUrl, url);
        resolve(url);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = normalizedUrl;
  });

  headPromises.set(normalizedUrl, task);
  void task.finally(() => headPromises.delete(normalizedUrl));
  return task;
}

const SIZE_CLASSES: Record<NonNullable<AccountAvatarProps["size"]>, string> = {
  xs: "w-4 h-4 text-[9px]",
  sm: "w-7 h-7 text-[11px]",
  md: "w-8 h-8 text-[12px]",
};

export function AccountAvatar({
  account,
  size = "sm",
  rounded = "md",
  className = "",
}: AccountAvatarProps) {
  const skinUrl = account?.skinUrl ? normalizeSkinUrl(account.skinUrl) : null;
  const [headUrl, setHeadUrl] = useState<string | null>(() =>
    skinUrl ? (headCache.get(skinUrl) ?? null) : null
  );

  useEffect(() => {
    if (!skinUrl) {
      setHeadUrl(null);
      return;
    }
    const cached = headCache.get(skinUrl);
    if (cached) {
      setHeadUrl(cached);
      return;
    }
    let cancelled = false;
    void renderSkinHeadDataUrl(skinUrl).then((url) => {
      if (!cancelled) setHeadUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [skinUrl]);

  const shape =
    rounded === "full"
      ? "rounded-full"
      : size === "xs"
        ? "rounded-[4px]"
        : "rounded-lg";
  const initials = account?.username
    ? account.username.slice(0, 2).toUpperCase()
    : "?";

  if (headUrl) {
    return (
      <img
        src={headUrl}
        alt={account?.username ?? ""}
        style={{ imageRendering: "pixelated" }}
        className={`${SIZE_CLASSES[size]} ${shape} object-cover shrink-0 bg-(--bg-recessed) ${className}`}
      />
    );
  }

  return (
    <span
      className={`${SIZE_CLASSES[size]} ${shape} bg-ink/[0.09] flex items-center justify-center font-semibold text-(color:--text-primary) shrink-0 ${className}`}
    >
      {initials}
    </span>
  );
}
