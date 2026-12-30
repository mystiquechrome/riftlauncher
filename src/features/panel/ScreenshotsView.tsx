import { prefersReducedMotion } from "@/shared/motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownUp,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FolderOpen,
  Forward,
  Grid3x3,
  LayoutGrid,
  Loader2,
  Search,
  Star,
  Trash2,
  X,
} from "@/shared/ui/icons";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { formatFileSize } from "@/shared/i18n";
import type { Instance, Language, ScreenshotItem } from "@/shared/types";
import { useLauncherStore, useT } from "@/app/store";
import { useSocialStore } from "@/features/players/socialStore";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ConfirmMorphIconButton } from "@/shared/ui/ConfirmMorphButton";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { InlineSearchMorph } from "@/shared/ui/SearchMorph";
import { segmentTabClass } from "@/shared/ui/ui";
import { getFixedAnchorRect } from "@/shared/zoom";

const SHOT_TOOLBAR_BTN =
  "h-8 px-2.5 rounded-xl bg-ink/[0.04] hover:bg-ink/[0.08] text-(color:--text-secondary) hover:text-(color:--text-primary) text-[12px] leading-none font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none";

const LIGHTBOX_ICON_BTN =
  "w-8 h-8 rounded-lg bg-ink/[0.08] hover:bg-ink/[0.14] backdrop-blur-md text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer";

interface ScreenshotsViewProps {
  instances: Instance[];
}

type SortOrder = "newest" | "oldest";
type GridDensity = "comfort" | "compact";

interface FixedRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface HeroOriginRect extends FixedRect {
  imgScale: number;
  radius: number;
}

const LIGHTBOX_OPEN_MS = 220;
const LIGHTBOX_CLOSE_MS = 190;
const LIGHTBOX_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const LIGHTBOX_END_RADIUS = 12;
const RESTING_HERO_KEYFRAME: Keyframe = {
  transform: "translate3d(0px, 0px, 0) scale(1)",
  clipPath: `inset(0px 0px 0px 0px round ${LIGHTBOX_END_RADIUS}px)`,
};

function captureCardOrigin(cardEl: HTMLDivElement | null): HeroOriginRect | null {
  if (!cardEl) return null;
  const cardRect = getFixedAnchorRect(cardEl);
  if (cardRect.width < 2 || cardRect.height < 2) return null;

  let imgScale = 1;
  const cardImg = cardEl.querySelector("img");
  if (cardImg) {
    const imgRect = getFixedAnchorRect(cardImg);
    const ratio = imgRect.width / cardRect.width;
    if (Number.isFinite(ratio) && ratio >= 1 && ratio <= 1.08) {
      imgScale = ratio;
    }
  }

  const parsedRadius = Number.parseFloat(
    window.getComputedStyle(cardEl).borderTopLeftRadius
  );
  const radius =
    Number.isFinite(parsedRadius) && parsedRadius >= 0 ? parsedRadius : 16;

  return {
    ...cardRect,
    imgScale,
    radius,
  };
}

function computeHeroKeyframe(
  cardRect: FixedRect,
  imgRect: FixedRect,
  imgScale: number,
  cardRadius: number
): Keyframe | null {
  if (
    cardRect.width < 2 ||
    cardRect.height < 2 ||
    imgRect.width < 2 ||
    imgRect.height < 2
  ) {
    return null;
  }

  const dx =
    cardRect.left + cardRect.width / 2 - (imgRect.left + imgRect.width / 2);
  const dy =
    cardRect.top + cardRect.height / 2 - (imgRect.top + imgRect.height / 2);
  const coverScale = Math.max(
    cardRect.width / imgRect.width,
    cardRect.height / imgRect.height
  );
  const scale = coverScale * imgScale;
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const insetX = Math.max(0, (imgRect.width - cardRect.width / scale) / 2);
  const insetY = Math.max(0, (imgRect.height - cardRect.height / scale) / 2);
  const scaledRadius = Math.max(0, cardRadius / scale);

  return {
    transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${scale.toFixed(5)})`,
    clipPath: `inset(${insetY.toFixed(2)}px ${insetX.toFixed(2)}px ${insetY.toFixed(2)}px ${insetX.toFixed(2)}px round ${scaledRadius.toFixed(2)}px)`,
  };
}

function isCardVisibleInViewport(
  cardRect: FixedRect,
  viewportEl: HTMLDivElement | null
): boolean {
  if (cardRect.width < 2 || cardRect.height < 2) return false;
  if (!viewportEl) return true;
  const vp = getFixedAnchorRect(viewportEl);
  const visW =
    Math.min(cardRect.right, vp.right) - Math.max(cardRect.left, vp.left);
  const visH =
    Math.min(cardRect.bottom, vp.bottom) - Math.max(cardRect.top, vp.top);
  return visW >= cardRect.width * 0.4 && visH >= cardRect.height * 0.4;
}

async function copyDataUrlImageToClipboard(dataUrl: string): Promise<void> {
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  const pngBlob =
    blob.type === "image/png"
      ? blob
      : await new Promise<Blob>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              reject(new Error("Canvas unavailable"));
              return;
            }
            ctx.drawImage(img, 0, 0);
            canvas.toBlob((out) => {
              if (out) resolve(out);
              else reject(new Error("PNG encode failed"));
            }, "image/png");
          };
          img.onerror = () => reject(new Error("Failed to decode image"));
          img.src = dataUrl;
        });

  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("Image clipboard API not supported");
  }
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": pngBlob }),
  ]);
}

function getDateGroupMeta(
  iso: string,
  lang: Language,
  t: ReturnType<typeof useT>["t"]
): { key: string; label: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { key: "other", label: "—" };
  }
  const now = new Date();
  const startToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startTarget = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate()
  ).getTime();
  const diffDays = Math.round((startToday - startTarget) / 86_400_000);

  if (diffDays <= 0) return { key: "today", label: t("screenshotsToday") };
  if (diffDays === 1)
    return { key: "yesterday", label: t("screenshotsYesterday") };
  if (diffDays < 7)
    return { key: "this_week", label: t("screenshotsThisWeek") };

  const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const label = d.toLocaleDateString(lang === "ru" ? "ru-RU" : "en-US", {
    month: "long",
    year: "numeric",
  });
  return { key: monthKey, label };
}

function formatShotTime(iso: string, lang: Language): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(lang === "ru" ? "ru-RU" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShotFullDate(iso: string, lang: Language): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(lang === "ru" ? "ru-RU" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ============================================================================
// LAZY SCREENSHOT CARD
// ============================================================================

interface ScreenshotCardProps {
  item: ScreenshotItem;
  instanceMeta: Pick<Instance, "name" | "loader" | "iconAccent" | "iconData">;
  showInstancePill: boolean;
  cardRefs: React.RefObject<Map<string, HTMLDivElement>>;
  hiddenForLightbox: boolean;
  onOpen: (cardEl: HTMLDivElement | null) => void;
  onToggleFavorite: () => void;
  onCopy: () => void;
  onReveal: () => void;
  onDelete: () => void;
  isDeleting: boolean;
}

function ScreenshotCard({
  item,
  instanceMeta,
  showInstancePill,
  cardRefs,
  hiddenForLightbox,
  onOpen,
  onToggleFavorite,
  onCopy,
  onReveal,
  onDelete,
  isDeleting,
}: ScreenshotCardProps) {
  const { t, lang } = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const map = cardRefs.current;
    map.set(item.id, el);
    return () => {
      if (map.get(item.id) === el) {
        map.delete(item.id);
      }
    };
  }, [cardRefs, item.id]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "260px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  const { data: src, isLoading } = useQuery({
    queryKey: ["screenshot-img", item.instanceId, item.fileName],
    queryFn: () => riftApi.readScreenshotImage(item.instanceId, item.fileName),
    enabled: visible,
    staleTime: Infinity,
    gcTime: 1000 * 60 * 15,
  });

  return (
    <div
      ref={containerRef}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(containerRef.current)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(containerRef.current);
        }
      }}
      className={`group relative aspect-[16/9] rounded-2xl overflow-hidden bg-(--bg-recessed) shadow-(--shadow-floating) transition-shadow duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text/60 ${
        hiddenForLightbox ? "invisible" : ""
      }`}
    >
      {/* Image or shimmer placeholder */}
      {src ? (
        <img
          src={src}
          alt={item.fileName}
          draggable={false}
          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ease-out"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-ink/[0.025] animate-pulse">
          {isLoading ? (
            <Loader2 className="w-4 h-4 text-(color:--text-subtle) animate-spin" />
          ) : (
            <Camera className="w-5 h-5 text-(color:--text-subtle)/70" />
          )}
        </div>
      )}

      {/* Top row: Instance pill + Favorite star */}
      <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-2 pointer-events-none">
        {showInstancePill ? (
          <span className="max-w-[72%] h-6 pl-1.5 pr-2 rounded-lg bg-black/58 backdrop-blur-md text-[11px] font-medium text-white/90 inline-flex items-center gap-1.5 truncate shadow-sm">
            <InstanceAvatar instance={instanceMeta} size="xs" />
            <span className="truncate">{item.instanceName}</span>
          </span>
        ) : (
          <span />
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite();
          }}
          title={
            item.isFavorite
              ? t("screenshotsUnfavorite")
              : t("screenshotsFavorite")
          }
          aria-label={
            item.isFavorite
              ? t("screenshotsUnfavorite")
              : t("screenshotsFavorite")
          }
          className={`pointer-events-auto w-7 h-7 rounded-lg backdrop-blur-md flex items-center justify-center transition-all cursor-pointer ${
            item.isFavorite
              ? "bg-black/62 text-amber-300 opacity-100"
              : "bg-black/52 text-white/75 hover:text-amber-300 hover:bg-black/75 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          }`}
        >
          <Star
            className={`w-3.5 h-3.5 ${item.isFavorite ? "fill-amber-300" : ""}`}
          />
        </button>
      </div>

      {/* Bottom hover scrim — kept as a sibling so buttons keep an unobstructed backdrop-blur */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/65 via-black/24 to-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-has-[[data-armed]]:opacity-100 transition-opacity duration-150"
      />

      {/* Bottom hover controls */}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-end justify-between gap-2">
        <div className="min-w-0 text-[11px] font-mono tabular-nums text-white/85 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)] flex items-center gap-1.5 truncate opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-has-[[data-armed]]:opacity-100 transition-opacity duration-150">
          <span>{formatShotTime(item.takenAt, lang)}</span>
          {item.width && item.height && (
            <>
              <span className="text-white/40">·</span>
              <span className="text-white/65">
                {item.width}×{item.height}
              </span>
            </>
          )}
        </div>

        <div
          className="pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto group-has-[[data-armed]]:pointer-events-auto flex items-center gap-1 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onCopy}
            title={t("screenshotsCopyImage")}
            aria-label={t("screenshotsCopyImage")}
            className="w-7 h-7 rounded-lg bg-black/52 hover:bg-black/75 backdrop-blur-md text-white/80 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-has-[[data-armed]]:opacity-100 transition-all duration-150 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          {isTauriRuntime() && (
            <button
              type="button"
              onClick={onReveal}
              title={t("screenshotsReveal")}
              aria-label={t("screenshotsReveal")}
              className="w-7 h-7 rounded-lg bg-black/52 hover:bg-black/75 backdrop-blur-md text-white/80 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-has-[[data-armed]]:opacity-100 transition-all duration-150 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}
          <ConfirmMorphIconButton
            onConfirm={onDelete}
            disabled={isDeleting}
            title={t("screenshotsDelete")}
            confirmTitle={t("delete")}
            icon={<Trash2 className="w-3.5 h-3.5" />}
            sizeClass="w-7 h-7 rounded-lg backdrop-blur-md"
            className="bg-black/52 hover:bg-red-500/75 text-white/80 hover:text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-has-[[data-armed]]:opacity-100"
            confirmClassName="bg-red-500/85 text-white hover:bg-red-500 scale-[1.04] opacity-100"
          />
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// FILMSTRIP THUMBNAIL (for Lightbox)
// ============================================================================

function FilmstripThumb({
  item,
  active,
  onClick,
}: {
  item: ScreenshotItem;
  active: boolean;
  onClick: () => void;
}) {
  const { data: src } = useQuery({
    queryKey: ["screenshot-img", item.instanceId, item.fileName],
    queryFn: () => riftApi.readScreenshotImage(item.instanceId, item.fileName),
    staleTime: Infinity,
    gcTime: 1000 * 60 * 15,
  });

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative w-[68px] h-[40px] rounded-lg overflow-hidden shrink-0 transition-all cursor-pointer ${
        active
          ? "ring-2 ring-accent-text/70 opacity-100 scale-[1.04]"
          : "opacity-50 hover:opacity-90"
      }`}
    >
      {src ? (
        <img
          src={src}
          alt={item.fileName}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full bg-ink/[0.06]" />
      )}
    </button>
  );
}

// ============================================================================
// FULLSCREEN SCREENSHOT LIGHTBOX
// ============================================================================

interface ScreenshotLightboxProps {
  items: ScreenshotItem[];
  index: number;
  instanceMap: Map<string, Instance>;
  originRect: HeroOriginRect | null;
  cardRefs: React.RefObject<Map<string, HTMLDivElement>>;
  scrollViewportRef: React.RefObject<HTMLDivElement | null>;
  onHiddenCardChange: (itemId: string | null) => void;
  onIndexChange: (idx: number) => void;
  onClose: () => void;
  onToggleFavorite: (item: ScreenshotItem) => void;
  onCopy: (item: ScreenshotItem) => Promise<void>;
  onShareToFeed?: (item: ScreenshotItem) => Promise<void>;
  onReveal: (item: ScreenshotItem) => void;
  onDelete: (item: ScreenshotItem) => void;
  isDeleting: boolean;
}

function ScreenshotLightbox({
  items,
  index,
  instanceMap,
  originRect,
  cardRefs,
  scrollViewportRef,
  onHiddenCardChange,
  onIndexChange,
  onClose,
  onToggleFavorite,
  onCopy,
  onShareToFeed,
  onReveal,
  onDelete,
  isDeleting,
}: ScreenshotLightboxProps) {
  const { t, lang } = useT();
  const safeIdx = Math.max(0, Math.min(items.length - 1, index));
  const current = items[safeIdx];
  const [copiedJustNow, setCopiedJustNow] = useState(false);

  const reducedMotion = prefersReducedMotion();
  const [phase, setPhase] = useState<"preparing" | "open" | "closing">(
    reducedMotion ? "open" : "preparing"
  );
  const [imgVisible, setImgVisible] = useState(reducedMotion);
  const [imgSettled, setImgSettled] = useState(reducedMotion);

  const imgRef = useRef<HTMLImageElement>(null);
  const activeAnimRef = useRef<Animation | null>(null);
  const hasStartedOpenRef = useRef(reducedMotion);
  const frameReadyRef = useRef(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const openFallbackTimerRef = useRef<number | null>(null);
  const originRectRef = useRef(originRect);
  const currentIdRef = useRef(current?.id ?? null);
  currentIdRef.current = current?.id ?? null;

  useEffect(() => {
    setCopiedJustNow(false);
  }, [current?.id]);

  const { data: src, isLoading } = useQuery({
    queryKey: ["screenshot-img", current?.instanceId, current?.fileName],
    queryFn: () =>
      riftApi.readScreenshotImage(current!.instanceId, current!.fileName),
    enabled: Boolean(current),
    staleTime: Infinity,
    gcTime: 1000 * 60 * 15,
  });

  const launchOpen = useCallback(
    (allowHero: boolean) => {
      if (hasStartedOpenRef.current || closingRef.current) return;
      hasStartedOpenRef.current = true;
      if (openFallbackTimerRef.current !== null) {
        window.clearTimeout(openFallbackTimerRef.current);
        openFallbackTimerRef.current = null;
      }

      const imgEl = imgRef.current;
      const origin = originRectRef.current;
      const itemId = currentIdRef.current;

      if (allowHero && origin && imgEl && imgEl.naturalWidth > 0) {
        const imgRect = getFixedAnchorRect(imgEl);
        const startKeyframe = computeHeroKeyframe(
          origin,
          imgRect,
          origin.imgScale,
          origin.radius
        );
        if (startKeyframe) {
          activeAnimRef.current?.cancel();
          const anim = imgEl.animate(
            [startKeyframe, RESTING_HERO_KEYFRAME],
            {
              duration: LIGHTBOX_OPEN_MS,
              easing: LIGHTBOX_EASE,
              fill: "none",
            }
          );
          activeAnimRef.current = anim;
          anim.onfinish = () => {
            if (activeAnimRef.current === anim) {
              activeAnimRef.current = null;
            }
            if (!closingRef.current) {
              setImgSettled(true);
            }
          };
          anim.oncancel = () => {
            if (activeAnimRef.current === anim) {
              activeAnimRef.current = null;
            }
          };
          if (itemId) onHiddenCardChange(itemId);
          setImgVisible(true);
          setPhase("open");
          return;
        }
      }

      // Fallback when source rect or decoded image isn't available yet: gentle zoom-in
      if (imgEl && src) {
        activeAnimRef.current?.cancel();
        const anim = imgEl.animate(
          [
            { transform: "scale(0.94)", opacity: 0 },
            { transform: "scale(1)", opacity: 1 },
          ],
          {
            duration: LIGHTBOX_OPEN_MS,
            easing: LIGHTBOX_EASE,
            fill: "none",
          }
        );
        activeAnimRef.current = anim;
        anim.onfinish = () => {
          if (activeAnimRef.current === anim) {
            activeAnimRef.current = null;
          }
        };
      }
      if (itemId) onHiddenCardChange(itemId);
      setImgVisible(true);
      setImgSettled(true);
      setPhase("open");
    },
    [onHiddenCardChange, src]
  );

  // Wait one paint frame so initial opacity-0 styles commit cleanly, then launch
  // the hero expansion and backdrop/chrome reveal in perfect lockstep.
  useEffect(() => {
    if (reducedMotion) {
      if (currentIdRef.current) onHiddenCardChange(currentIdRef.current);
      return;
    }
    if (hasStartedOpenRef.current) return;

    const rafId = window.requestAnimationFrame(() => {
      frameReadyRef.current = true;
      if (!src) {
        launchOpen(false);
        return;
      }
      const imgEl = imgRef.current;
      if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
        launchOpen(true);
      }
    });

    openFallbackTimerRef.current = window.setTimeout(() => {
      openFallbackTimerRef.current = null;
      launchOpen(true);
    }, 220);

    return () => {
      window.cancelAnimationFrame(rafId);
      frameReadyRef.current = false;
      if (openFallbackTimerRef.current !== null) {
        window.clearTimeout(openFallbackTimerRef.current);
        openFallbackTimerRef.current = null;
      }
    };
  }, [launchOpen, onHiddenCardChange, reducedMotion, src]);

  // Keep the hidden gallery slot synced with whichever screenshot is active inside the lightbox
  useEffect(() => {
    if (phase === "open" && current) {
      onHiddenCardChange(current.id);
    }
  }, [phase, current, onHiddenCardChange]);

  // Cleanup any in-flight WAAPI animations/timers if unmounted early
  useEffect(() => {
    return () => {
      activeAnimRef.current?.cancel();
      activeAnimRef.current = null;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (openFallbackTimerRef.current !== null) {
        window.clearTimeout(openFallbackTimerRef.current);
        openFallbackTimerRef.current = null;
      }
    };
  }, []);

  const handleImgLoad = useCallback(() => {
    if (hasStartedOpenRef.current) return;
    if (frameReadyRef.current) {
      launchOpen(true);
    }
  }, [launchOpen]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;

    if (openFallbackTimerRef.current !== null) {
      window.clearTimeout(openFallbackTimerRef.current);
      openFallbackTimerRef.current = null;
    }

    if (prefersReducedMotion()) {
      activeAnimRef.current?.cancel();
      onClose();
      return;
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      onClose();
    };

    const imgEl = imgRef.current;
    const itemId = currentIdRef.current;
    const destCard = itemId ? cardRefs.current.get(itemId) ?? null : null;

    // Capture current animated visual state before cancelling any in-flight open animation
    let fromTransform = "translate3d(0px, 0px, 0) scale(1)";
    let fromClipPath = `inset(0px 0px 0px 0px round ${LIGHTBOX_END_RADIUS}px)`;
    if (imgEl) {
      const cs = window.getComputedStyle(imgEl);
      if (cs.transform && cs.transform !== "none") {
        fromTransform = cs.transform;
      }
      if (cs.clipPath && cs.clipPath !== "none") {
        fromClipPath = cs.clipPath;
      }
    }

    activeAnimRef.current?.cancel();
    activeAnimRef.current = null;

    setImgSettled(false);
    setPhase("closing");

    if (imgEl && imgEl.naturalWidth > 0 && destCard && destCard.isConnected) {
      const cardRect = getFixedAnchorRect(destCard);
      if (isCardVisibleInViewport(cardRect, scrollViewportRef.current)) {
        const imgRect = getFixedAnchorRect(imgEl);
        const parsedRadius = Number.parseFloat(
          window.getComputedStyle(destCard).borderTopLeftRadius
        );
        const cardRadius =
          Number.isFinite(parsedRadius) && parsedRadius >= 0
            ? parsedRadius
            : 16;
        const endKeyframe = computeHeroKeyframe(
          cardRect,
          imgRect,
          1,
          cardRadius
        );

        if (endKeyframe) {
          if (itemId) onHiddenCardChange(itemId);
          const anim = imgEl.animate(
            [
              {
                transform: fromTransform,
                clipPath: fromClipPath,
              },
              endKeyframe,
            ],
            {
              duration: LIGHTBOX_CLOSE_MS,
              easing: LIGHTBOX_EASE,
              fill: "forwards",
            }
          );
          activeAnimRef.current = anim;
          anim.onfinish = finish;
          closeTimerRef.current = window.setTimeout(
            finish,
            LIGHTBOX_CLOSE_MS + 65
          );
          return;
        }
      }
    }

    // Fallback when destination card is scrolled out of view or unavailable
    onHiddenCardChange(null);
    if (imgEl) {
      const anim = imgEl.animate(
        [
          { transform: fromTransform, opacity: 1 },
          { transform: "translate3d(0px, 0px, 0) scale(0.94)", opacity: 0 },
        ],
        {
          duration: 175,
          easing: LIGHTBOX_EASE,
          fill: "forwards",
        }
      );
      activeAnimRef.current = anim;
      anim.onfinish = finish;
    }
    closeTimerRef.current = window.setTimeout(finish, 210);
  }, [cardRefs, onClose, onHiddenCardChange, scrollViewportRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (closingRef.current) return;
      if (e.key === "Escape") {
        if (document.querySelector('[data-armed="true"]')) {
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        requestClose();
      } else if (e.key === "ArrowLeft" && items.length > 1) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onIndexChange((safeIdx - 1 + items.length) % items.length);
      } else if (e.key === "ArrowRight" && items.length > 1) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onIndexChange((safeIdx + 1) % items.length);
      } else if (
        (e.key === "f" || e.key === "F") &&
        !e.metaKey &&
        !e.ctrlKey &&
        current
      ) {
        e.preventDefault();
        onToggleFavorite(current);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    items.length,
    safeIdx,
    current,
    requestClose,
    onIndexChange,
    onToggleFavorite,
  ]);

  if (!current) return null;

  const hasMultiple = items.length > 1;
  const goPrev = () =>
    onIndexChange((safeIdx - 1 + items.length) % items.length);
  const goNext = () => onIndexChange((safeIdx + 1) % items.length);

  // Windowed filmstrip around current index so even huge libraries stay snappy
  const stripStart = Math.max(0, safeIdx - 6);
  const stripEnd = Math.min(items.length, stripStart + 13);
  const stripItems = items.slice(stripStart, stripEnd);

  const handleCopyClick = async () => {
    await onCopy(current);
    setCopiedJustNow(true);
    window.setTimeout(() => setCopiedJustNow(false), 1500);
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.fileName}
      data-state={phase}
      onClick={requestClose}
      className={`screenshot-lightbox rift-titlebar-offset @container fixed inset-0 z-[80] pt-[var(--titlebar-height)] flex flex-col overscroll-contain ${
        phase === "closing" ? "pointer-events-none" : ""
      }`}
    >
      {/* Frosted backdrop layer — fades smoothly behind the expanding screenshot */}
      <div
        aria-hidden="true"
        className="screenshot-lightbox-backdrop absolute inset-0 bg-(--bg-recessed)/80 backdrop-blur-xl pointer-events-none"
      />

      {/* Top chrome bar */}
      <div className="screenshot-lightbox-top relative z-10 shrink-0 px-4 py-2.5 flex items-center justify-between gap-4 pointer-events-none">
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto min-w-0 flex items-center gap-2 flex-wrap"
        >
          {hasMultiple && (
            <span className="h-7 px-2.5 rounded-lg bg-ink/[0.08] backdrop-blur-md text-[11px] font-mono tabular-nums text-(color:--text-secondary) inline-flex items-center shrink-0">
              {safeIdx + 1} / {items.length}
            </span>
          )}
          <span className="h-7 pl-1.5 pr-2.5 rounded-lg bg-ink/[0.08] backdrop-blur-md text-[11.5px] font-medium text-(color:--text-primary) inline-flex items-center gap-1.5 shrink-0">
            <InstanceAvatar
              instance={
                instanceMap.get(current.instanceId) ?? {
                  name: current.instanceName,
                  loader: current.instanceLoader,
                  iconAccent: current.instanceAccent,
                  iconData: null,
                }
              }
              size="xs"
            />
            <span>{current.instanceName}</span>
            <span className="text-(color:--text-muted) font-mono text-[10.5px]">
              {current.mcVersion}
            </span>
          </span>
          <span className="h-7 px-2.5 rounded-lg bg-ink/[0.06] backdrop-blur-md text-[12px] font-mono text-(color:--text-secondary) inline-flex items-center truncate max-w-[260px]">
            <span className="truncate">{current.fileName}</span>
          </span>
          <span className="hidden @[768px]:inline-flex h-7 px-2.5 rounded-lg bg-ink/[0.06] backdrop-blur-md items-center gap-1.5 text-[11px] font-mono tabular-nums text-(color:--text-muted)">
            {current.width && current.height && (
              <>
                <span>
                  {current.width}×{current.height}
                </span>
                <span>·</span>
              </>
            )}
            <span>{formatFileSize(current.sizeBytes)}</span>
            <span>·</span>
            <span>{formatShotFullDate(current.takenAt, lang)}</span>
          </span>
        </div>

        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-1.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => onToggleFavorite(current)}
            aria-label={
              current.isFavorite
                ? t("screenshotsUnfavorite")
                : t("screenshotsFavorite")
            }
            title={`${current.isFavorite ? t("screenshotsUnfavorite") : t("screenshotsFavorite")} (F)`}
            className={`w-8 h-8 rounded-lg backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer ${
              current.isFavorite
                ? "bg-amber-500/20 text-tone-warn"
                : "bg-ink/[0.08] hover:bg-ink/[0.14] text-(color:--text-secondary) hover:text-(color:--text-primary)"
            }`}
          >
            <Star
              className={`w-3.5 h-3.5 ${current.isFavorite ? "fill-current" : ""}`}
            />
          </button>

          <button
            type="button"
            onClick={() => void handleCopyClick()}
            aria-label={t("screenshotsCopyImage")}
            title={t("screenshotsCopyImage")}
            className={LIGHTBOX_ICON_BTN}
          >
            {copiedJustNow ? (
              <Check className="w-3.5 h-3.5 text-tone-success" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          {onShareToFeed && (
            <button
              type="button"
              onClick={() => void onShareToFeed(current)}
              aria-label={t("shareToFeed")}
              title={t("shareToFeed")}
              className={LIGHTBOX_ICON_BTN}
            >
              <Forward className="w-3.5 h-3.5" />
            </button>
          )}

          {isTauriRuntime() && (
            <button
              type="button"
              onClick={() => onReveal(current)}
              aria-label={t("screenshotsReveal")}
              title={t("screenshotsReveal")}
              className={LIGHTBOX_ICON_BTN}
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}

          <ConfirmMorphIconButton
            key={current.id}
            onConfirm={() => onDelete(current)}
            disabled={isDeleting}
            title={t("screenshotsDelete")}
            confirmTitle={t("delete")}
            icon={<Trash2 className="w-3.5 h-3.5" />}
            sizeClass="w-8 h-8 rounded-lg backdrop-blur-md"
            className="bg-ink/[0.08] hover:bg-red-500/18 text-(color:--text-secondary) hover:text-tone-danger"
            confirmClassName="bg-red-500/24 text-tone-danger-strong hover:bg-red-500/32 scale-[1.04]"
          />

          <button
            type="button"
            onClick={requestClose}
            aria-label={t("close")}
            title={`${t("close")} (Esc)`}
            className={LIGHTBOX_ICON_BTN}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main viewport — higher z-index so hero screenshot glides cleanly over fading chrome */}
      <div className="relative z-20 flex-1 min-h-0 flex items-center py-4 select-none">
        {/* Left side gutter: middle 1/3 navigates prev, top/bottom 2/3 closes */}
        <div className="flex-1 min-w-14 self-stretch relative">
          {hasMultiple && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
              aria-label={t("catalogPrevImage")}
              title={t("catalogPrevImage")}
              className="screenshot-lightbox-nav group/nav absolute inset-x-0 top-1/3 h-1/3 flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-text/50 rounded-xl"
            >
              <ChevronLeft className="w-7 h-7 transition-transform duration-150 group-hover/nav:-translate-x-0.5 group-active/nav:scale-95" />
            </button>
          )}
        </div>

        {src ? (
          <img
            ref={imgRef}
            src={src}
            alt={current.fileName}
            draggable={false}
            onClick={(e) => e.stopPropagation()}
            onLoad={handleImgLoad}
            className={`screenshot-lightbox-img relative z-20 min-w-0 max-h-full max-w-[calc(100%-7rem)] rounded-xl object-contain ${
              imgVisible ? "" : "opacity-0"
            } ${imgSettled ? "screenshot-lightbox-img--settled" : ""}`}
          />
        ) : (
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative z-20 shrink-0 w-[360px] h-[200px] rounded-xl bg-ink/[0.04] backdrop-blur-md flex items-center justify-center"
          >
            {isLoading ? (
              <Loader2 className="w-6 h-6 text-(color:--text-muted) animate-spin" />
            ) : (
              <Camera className="w-6 h-6 text-(color:--text-subtle)" />
            )}
          </div>
        )}

        {/* Right side gutter: middle 1/3 navigates next, top/bottom 2/3 closes */}
        <div className="flex-1 min-w-14 self-stretch relative">
          {hasMultiple && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
              aria-label={t("catalogNextImage")}
              title={t("catalogNextImage")}
              className="screenshot-lightbox-nav group/nav absolute inset-x-0 top-1/3 h-1/3 flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-text/50 rounded-xl"
            >
              <ChevronRight className="w-7 h-7 transition-transform duration-150 group-hover/nav:translate-x-0.5 group-active/nav:scale-95" />
            </button>
          )}
        </div>
      </div>

      {/* Bottom thumbnail filmstrip */}
      {hasMultiple && (
        <div className="screenshot-lightbox-bottom relative z-10 shrink-0 px-4 py-2.5 flex overflow-x-auto rift-scroll-viewport pointer-events-none">
          <div
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto mx-auto flex items-center gap-1.5"
          >
            {stripItems.map((item, idx) => {
              const realIndex = stripStart + idx;
              return (
                <FilmstripThumb
                  key={item.id}
                  item={item}
                  active={realIndex === safeIdx}
                  onClick={() => onIndexChange(realIndex)}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}

// ============================================================================
// MAIN SCREENSHOTS GALLERY VIEW
// ============================================================================

export function ScreenshotsView({ instances }: ScreenshotsViewProps) {
  const { t, lang } = useT();
  const screenshotsFilter = useLauncherStore((s) => s.screenshotsFilter);
  const setScreenshotsFilter = useLauncherStore((s) => s.setScreenshotsFilter);
  const pushToast = useLauncherStore((s) => s.pushToast);
  const queryClient = useQueryClient();

  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [sortOrder, setSortOrder] = useState<SortOrder>("newest");
  const [density, setDensity] = useState<GridDensity>("comfort");
  const [lightboxSession, setLightboxSession] = useState<{
    id: number;
    index: number;
    originRect: HeroOriginRect | null;
  } | null>(null);
  const [hiddenCard, setHiddenCard] = useState<{
    sessionId: number;
    itemId: string;
  } | null>(null);
  const lightboxSessionSeqRef = useRef(0);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const initialFilterRef = useRef(screenshotsFilter);
  const hasChangedFilterRef = useRef(false);
  if (screenshotsFilter !== initialFilterRef.current) {
    hasChangedFilterRef.current = true;
  }
  const animateFilterChange = hasChangedFilterRef.current;

  const {
    data: screenshots = [],
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["all-screenshots"],
    queryFn: riftApi.listAllScreenshots,
    staleTime: 1000 * 30,
  });

  useEffect(() => {
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);

  useEffect(() => {
    if (screenshots.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screenshots.length]);

  const favoriteMutation = useMutation({
    mutationFn: (item: ScreenshotItem) =>
      riftApi.toggleScreenshotFavorite(item.instanceId, item.fileName),
    onMutate: async (item) => {
      await queryClient.cancelQueries({ queryKey: ["all-screenshots"] });
      const prev = queryClient.getQueryData<ScreenshotItem[]>([
        "all-screenshots",
      ]);
      if (prev) {
        queryClient.setQueryData<ScreenshotItem[]>(
          ["all-screenshots"],
          prev.map((s) =>
            s.id === item.id ? { ...s, isFavorite: !s.isFavorite } : s
          )
        );
      }
      return { prev };
    },
    onError: (err, _item, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(["all-screenshots"], ctx.prev);
      }
      pushToast(err, "error");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["all-screenshots"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (item: ScreenshotItem) =>
      riftApi.deleteScreenshot(item.instanceId, item.fileName),
    onSuccess: (_void, deleted) => {
      queryClient.setQueryData<ScreenshotItem[]>(["all-screenshots"], (prev) =>
        prev ? prev.filter((s) => s.id !== deleted.id) : []
      );
      queryClient.removeQueries({
        queryKey: ["screenshot-img", deleted.instanceId, deleted.fileName],
      });
      pushToast(t("screenshotsDeletedToast"));
    },
    onError: (err) => pushToast(err, "error"),
  });

  const instanceMap = useMemo(() => {
    const map = new Map<string, Instance>();
    for (const inst of instances) map.set(inst.id, inst);
    return map;
  }, [instances]);

  const filteredInstance = useMemo(
    () =>
      screenshotsFilter !== "all" && screenshotsFilter !== "favorites"
        ? (instanceMap.get(screenshotsFilter) ?? null)
        : null,
    [instanceMap, screenshotsFilter]
  );

  const visibleShots = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = screenshots.filter((item) => {
      if (screenshotsFilter === "favorites" && !item.isFavorite) return false;
      if (
        screenshotsFilter !== "all" &&
        screenshotsFilter !== "favorites" &&
        item.instanceId !== screenshotsFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.fileName.toLowerCase().includes(q) ||
        item.instanceName.toLowerCase().includes(q) ||
        item.mcVersion.toLowerCase().includes(q)
      );
    });
    if (sortOrder === "oldest") {
      return [...list].reverse();
    }
    return list;
  }, [screenshots, screenshotsFilter, search, sortOrder]);

  // Keep lightbox index valid after deletions/filter changes
  useEffect(() => {
    if (!lightboxSession) return;
    if (visibleShots.length === 0) {
      setLightboxSession(null);
      setHiddenCard(null);
    } else if (lightboxSession.index >= visibleShots.length) {
      setLightboxSession((prev) =>
        prev ? { ...prev, index: visibleShots.length - 1 } : null
      );
    }
  }, [visibleShots.length, lightboxSession]);

  const activeLightboxSessionId = lightboxSession?.id ?? null;

  const openLightbox = useCallback(
    (flatIndex: number, cardEl: HTMLDivElement | null) => {
      const nextId = ++lightboxSessionSeqRef.current;
      const originRect = captureCardOrigin(cardEl);
      setHiddenCard(null);
      setLightboxSession({ id: nextId, index: flatIndex, originRect });
    },
    []
  );

  const handleLightboxHiddenCardChange = useCallback(
    (itemId: string | null) => {
      if (activeLightboxSessionId === null) return;
      if (itemId === null) {
        setHiddenCard((prev) =>
          prev?.sessionId === activeLightboxSessionId ? null : prev
        );
      } else {
        setHiddenCard({ sessionId: activeLightboxSessionId, itemId });
      }
    },
    [activeLightboxSessionId]
  );

  const handleLightboxIndexChange = useCallback((nextIdx: number) => {
    setLightboxSession((prev) => (prev ? { ...prev, index: nextIdx } : null));
  }, []);

  const handleLightboxClose = useCallback(() => {
    if (activeLightboxSessionId === null) return;
    setLightboxSession((prev) =>
      prev?.id === activeLightboxSessionId ? null : prev
    );
    setHiddenCard((prev) =>
      prev?.sessionId === activeLightboxSessionId ? null : prev
    );
  }, [activeLightboxSessionId]);

  const groupedSections = useMemo(() => {
    const sections: Array<{
      key: string;
      label: string;
      items: Array<{ item: ScreenshotItem; flatIndex: number }>;
    }> = [];
    const byKey = new Map<string, (typeof sections)[number]>();

    visibleShots.forEach((item, flatIndex) => {
      const meta = getDateGroupMeta(item.takenAt, lang, t);
      let section = byKey.get(meta.key);
      if (!section) {
        section = { key: meta.key, label: meta.label, items: [] };
        byKey.set(meta.key, section);
        sections.push(section);
      }
      section.items.push({ item, flatIndex });
    });

    return sections;
  }, [visibleShots, lang, t]);

  const handleCopyScreenshot = async (item: ScreenshotItem) => {
    try {
      const dataUrl = await queryClient.fetchQuery({
        queryKey: ["screenshot-img", item.instanceId, item.fileName],
        queryFn: () =>
          riftApi.readScreenshotImage(item.instanceId, item.fileName),
        staleTime: Infinity,
      });
      await copyDataUrlImageToClipboard(dataUrl);
      pushToast(t("screenshotsCopiedImage"));
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleShareScreenshotToFeed = async (item: ScreenshotItem) => {
    try {
      const dataUrl = await queryClient.fetchQuery({
        queryKey: ["screenshot-img", item.instanceId, item.fileName],
        queryFn: () =>
          riftApi.readScreenshotImage(item.instanceId, item.fileName),
        staleTime: Infinity,
      });
      useSocialStore.getState().createWallPost({
        text: item.instanceName ? `#${item.instanceName.toLowerCase().replace(/\s+/g, "-")}` : "",
        images: [{ url: dataUrl, title: item.fileName }],
        wallOwnerId: "me",
        sourceKind: "screenshot",
      });
      pushToast(t("shareToFeedToast"));
    } catch (err) {
      pushToast(err, "error");
    }
  };

  const handleRevealScreenshot = (item: ScreenshotItem) => {
    void riftApi.revealInFileManager(item.fullPath);
  };

  const showInstancePills =
    screenshotsFilter === "all" || screenshotsFilter === "favorites";

  const gridClass =
    density === "compact"
      ? "grid grid-cols-2 @[640px]:grid-cols-3 @[960px]:grid-cols-4 @[1280px]:grid-cols-5 gap-2.5"
      : "grid grid-cols-1 @[520px]:grid-cols-2 @[880px]:grid-cols-3 @[1200px]:grid-cols-4 gap-3";

  const controlsCluster = (
    <div className="flex items-center justify-end gap-1.5 shrink-0">
      {screenshots.length > 0 && (
        <InlineSearchMorph
          open={searchOpen}
          onOpenChange={setSearchOpen}
          value={search}
          onChange={setSearch}
          placeholder={t("screenshotsSearchPlaceholder")}
          ariaLabel={t("screenshotsSearchPlaceholder")}
          title={t("screenshotsSearchPlaceholder")}
          size="sm"
          expandedWidth="min(220px, 42cqw)"
        />
      )}

      {screenshots.length > 1 && (
        <button
          type="button"
          onClick={() =>
            setSortOrder((prev) =>
              prev === "newest" ? "oldest" : "newest"
            )
          }
          title={
            sortOrder === "newest"
              ? t("screenshotsSortNewest")
              : t("screenshotsSortOldest")
          }
          className={SHOT_TOOLBAR_BTN}
        >
          <ArrowDownUp className="w-3.5 h-3.5 text-(color:--text-muted)" />
          <span className="hidden @[640px]:inline">
            {sortOrder === "newest"
              ? t("screenshotsSortNewest")
              : t("screenshotsSortOldest")}
          </span>
        </button>
      )}

      {screenshots.length > 0 && (
        <div className="inline-flex items-center p-0.5 rounded-xl bg-(--bg-recessed)">
          <button
            type="button"
            onClick={() => setDensity("comfort")}
            title={t("screenshotsDensityComfort")}
            aria-label={t("screenshotsDensityComfort")}
            className={segmentTabClass(density === "comfort", "sm")}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDensity("compact")}
            title={t("screenshotsDensityCompact")}
            aria-label={t("screenshotsDensityCompact")}
            className={segmentTabClass(density === "compact", "sm")}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {filteredInstance && (
        <button
          type="button"
          onClick={() =>
            void riftApi.openFolder(`${filteredInstance.path}/screenshots`)
          }
          title={t("screenshotsOpenFolder")}
          className={SHOT_TOOLBAR_BTN}
        >
          <FolderOpen className="w-3.5 h-3.5 text-(color:--text-muted)" />
          <span className="hidden @[720px]:inline">
            {t("screenshotsOpenFolder")}
          </span>
        </button>
      )}
    </div>
  );

  return (
    <div className="h-full flex flex-col">
      {/* Gallery body — controls sit inline with the first date row (Variant 2) */}
      <ScrollArea
        viewportRef={scrollViewportRef}
        className="flex-1 min-h-0 -mr-3"
        viewportClassName="pr-3 pb-3 pt-0.5"
        trackInsetTop={6}
        trackInsetBottom={10}
        fadeEdges
      >
        <div
          key={screenshotsFilter}
          data-view-motion={animateFilterChange ? "fade" : undefined}
          className="flex-1 flex flex-col"
        >
        {isLoading ? (
          <div className={gridClass}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="aspect-[16/9] rounded-2xl bg-ink/[0.03] animate-pulse"
              />
            ))}
          </div>
        ) : screenshots.length === 0 ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-6 py-12">
            <div className="w-14 h-14 rounded-2xl bg-ink/[0.045] flex items-center justify-center text-(color:--text-subtle) mb-3.5">
              <Camera className="w-6 h-6" />
            </div>
            <h2 className="text-[14.5px] font-semibold text-(color:--text-primary)">
              {t("screenshotsEmptyTitle")}
            </h2>
          </div>
        ) : visibleShots.length === 0 ? (
          <div className="h-full min-h-[240px] flex flex-col">
            <div className="flex justify-end pb-2">{controlsCluster}</div>
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-10">
              <div className="w-12 h-12 rounded-2xl bg-ink/[0.04] flex items-center justify-center text-(color:--text-subtle) mb-3">
                {screenshotsFilter === "favorites" && !search ? (
                  <Star className="w-5 h-5" />
                ) : (
                  <Search className="w-5 h-5" />
                )}
              </div>
              <h2 className="text-[14px] font-medium text-(color:--text-primary)">
                {screenshotsFilter === "favorites" && !search
                  ? t("screenshotsEmptyFavTitle")
                  : t("screenshotsEmptyFilter")}
              </h2>
              {screenshotsFilter === "favorites" && !search && (
                <p className="text-[12px] text-(color:--text-muted) mt-1 max-w-[340px] leading-relaxed">
                  {t("screenshotsEmptyFavHint")}
                </p>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSearchOpen(false);
                  if (screenshotsFilter !== "all") setScreenshotsFilter("all");
                }}
                className="mt-3.5 h-8 px-3.5 rounded-xl bg-ink/[0.07] hover:bg-ink/[0.13] text-[12px] text-(color:--text-primary) transition-colors cursor-pointer"
              >
                {t("resetFilter")}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedSections.map((section, sectionIdx) => (
              <section key={section.key} className="space-y-2.5">
                <div className="flex items-center justify-between gap-3 min-h-[32px]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {sectionIdx === 0 && filteredInstance && (
                      <div className="flex items-center gap-2 min-w-0 pr-1">
                        <InstanceAvatar instance={filteredInstance} size="xs" />
                        <span className="text-[12.5px] font-medium text-(color:--text-primary) truncate">
                          {filteredInstance.name}
                        </span>
                      </div>
                    )}
                    <span className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-(color:--text-muted) shrink-0">
                      {section.label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-(color:--text-subtle) shrink-0">
                      {section.items.length}
                    </span>
                  </div>
                  {sectionIdx === 0 && controlsCluster}
                </div>

                <div data-smooth-reflow="grid" className={gridClass}>
                  {section.items.map(({ item, flatIndex }) => {
                    const live = instanceMap.get(item.instanceId);
                    const instanceMeta = live ?? {
                      name: item.instanceName,
                      loader: item.instanceLoader,
                      iconAccent: item.instanceAccent,
                      iconData: null,
                    };
                    return (
                      <ScreenshotCard
                        key={item.id}
                        item={item}
                        instanceMeta={instanceMeta}
                        showInstancePill={showInstancePills}
                        cardRefs={cardRefs}
                        hiddenForLightbox={
                          lightboxSession !== null &&
                          hiddenCard?.sessionId === lightboxSession.id &&
                          hiddenCard.itemId === item.id
                        }
                        onOpen={(cardEl) => openLightbox(flatIndex, cardEl)}
                        onToggleFavorite={() => favoriteMutation.mutate(item)}
                        onCopy={() => void handleCopyScreenshot(item)}
                        onReveal={() => handleRevealScreenshot(item)}
                        onDelete={() => deleteMutation.mutate(item)}
                        isDeleting={deleteMutation.isPending}
                      />
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
        </div>
      </ScrollArea>

      {/* Lightbox */}
      {lightboxSession !== null && visibleShots[lightboxSession.index] && (
        <ScreenshotLightbox
          key={lightboxSession.id}
          items={visibleShots}
          index={lightboxSession.index}
          instanceMap={instanceMap}
          originRect={lightboxSession.originRect}
          cardRefs={cardRefs}
          scrollViewportRef={scrollViewportRef}
          onHiddenCardChange={handleLightboxHiddenCardChange}
          onIndexChange={handleLightboxIndexChange}
          onClose={handleLightboxClose}
          onToggleFavorite={(item) => favoriteMutation.mutate(item)}
          onCopy={handleCopyScreenshot}
          onShareToFeed={handleShareScreenshotToFeed}
          onReveal={handleRevealScreenshot}
          onDelete={(item) => deleteMutation.mutate(item)}
          isDeleting={deleteMutation.isPending}
        />
      )}
    </div>
  );
}
