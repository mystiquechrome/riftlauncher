import { useEffect, useState } from "react";
import type { Account } from "@/shared/types";
import { AccountAvatar } from "@/shared/ui/AccountAvatar";
import { DEMO_HEADS, isPixelSvgDataUrl } from "@/features/players/demoArt";
import type { PlayerPresence } from "@/features/players/types";

interface PlayerAvatarProps {
  username: string;
  /** Optional real Rift account (for active user's 2D Minecraft head). */
  account?: Pick<Account, "username" | "skinUrl"> | null;
  /** Procedural or cached 2D skin head URL (for remote players). */
  skinHeadData?: string | null;
  /** User-uploaded or preset custom square avatar (overrides 2D head when set). */
  customAvatarData?: string | null;
  size?: "2xs" | "xs" | "sm" | "md" | "preview" | "lg" | "xl";
  presence?: PlayerPresence | null;
  showPresenceDot?: boolean;
  ringClass?: string;
  className?: string;
  wrapperClassName?: string;
  /** Optional overlay rendered inside the clipped avatar bounds (underneath the presence dot). */
  overlay?: React.ReactNode;
}

const BOX_CLASS: Record<NonNullable<PlayerAvatarProps["size"]>, string> = {
  "2xs": "w-4 h-4 rounded-[4px]",
  xs: "w-6 h-6 rounded-[7px]",
  sm: "w-8 h-8 rounded-[9px]",
  md: "w-10 h-10 rounded-xl",
  preview: "w-[52px] h-[52px] rounded-[14px]",
  lg: "w-[72px] h-[72px] rounded-2xl",
  xl: "w-[84px] h-[84px] rounded-2xl",
};

const DOT_SIZE: Record<NonNullable<PlayerAvatarProps["size"]>, string> = {
  "2xs": "w-1.5 h-1.5 -bottom-0.5 -right-0.5 ring-[1.5px]",
  xs: "w-2 h-2 -bottom-0.5 -right-0.5 ring-[1.5px]",
  sm: "w-2.5 h-2.5 -bottom-0.5 -right-0.5 ring-2",
  md: "w-3 h-3 -bottom-0.5 -right-0.5 ring-2",
  preview: "w-3 h-3 -bottom-0.5 -right-0.5 ring-2",
  lg: "w-3.5 h-3.5 bottom-0 right-0 ring-[3px]",
  xl: "w-4 h-4 bottom-0.5 right-0.5 ring-[3px]",
};

export const PRESENCE = {
  in_game: {
    label: "playersStatusInGame",
    text: "text-tone-info",
    dot: "bg-tone-info shadow-[0_0_8px_var(--tone-info)]",
  },
  online: { label: "playersStatusOnline", text: "text-tone-success", dot: "bg-tone-success" },
  dnd: { label: "playersStatusDnd", text: "text-tone-warn", dot: "bg-tone-warn-icon" },
  offline: { label: "playersStatusOffline", text: "text-(color:--text-muted)", dot: null },
} as const satisfies Record<PlayerPresence, { label: string; text: string; dot: string | null }>;

export function PlayerAvatar({
  username,
  account,
  skinHeadData,
  customAvatarData,
  size = "sm",
  presence = null,
  showPresenceDot = false,
  ringClass = "ring-(color:--bg-panel)",
  className = "",
  wrapperClassName = "",
  overlay,
}: PlayerAvatarProps) {
  const box = BOX_CLASS[size];
  const dotColor = showPresenceDot && presence ? PRESENCE[presence].dot : null;

  const primarySrc = customAvatarData || null;
  const fallbackSrc = skinHeadData || DEMO_HEADS.selfFallback;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [primarySrc, fallbackSrc]);

  let avatarImg: React.ReactNode;

  if (primarySrc && failedSrc !== primarySrc) {
    const pixelated = isPixelSvgDataUrl(primarySrc);
    avatarImg = (
      <img
        src={primarySrc}
        alt={username}
        onError={() => setFailedSrc(primarySrc)}
        style={pixelated ? { imageRendering: "pixelated" } : undefined}
        className="w-full h-full object-cover select-none block"
      />
    );
  } else if (account?.skinUrl) {
    avatarImg = (
      <AccountAvatar
        account={account}
        size={size === "2xs" || size === "xs" ? "xs" : size === "sm" ? "sm" : "md"}
        rounded="md"
        className={`!w-full !h-full !rounded-none ${
          size === "lg" || size === "xl"
            ? "!text-[24px]"
            : size === "preview"
              ? "!text-[16px]"
              : ""
        }`}
      />
    );
  } else {
    const src = failedSrc === fallbackSrc ? DEMO_HEADS.selfFallback : fallbackSrc;
    avatarImg = (
      <img
        src={src}
        alt={username}
        onError={() => {
          if (src !== DEMO_HEADS.selfFallback) setFailedSrc(fallbackSrc);
        }}
        style={{ imageRendering: "pixelated" }}
        className="w-full h-full object-cover select-none block"
      />
    );
  }

  return (
    <div className={`relative inline-flex shrink-0 ${wrapperClassName}`}>
      <div
        className={`relative overflow-hidden shrink-0 ${box} border border-(--border-default) bg-(--bg-recessed) ${className}`}
      >
        {avatarImg}
        {overlay}
      </div>
      {dotColor && (
        <span
          className={`pointer-events-none z-10 rounded-full absolute ${DOT_SIZE[size]} ${ringClass} ${dotColor}`}
        />
      )}
    </div>
  );
}
