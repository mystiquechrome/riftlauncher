import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  X,
} from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import { useT } from "@/app/store";

export interface LightboxImageItem {
  url: string;
  rawUrl?: string | null;
  title?: string | null;
  description?: string | null;
}

interface ImageLightboxProps {
  images: LightboxImageItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

export function ImageLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: ImageLightboxProps) {
  const { t } = useT();
  const safeIndex = Math.max(0, Math.min(images.length - 1, index));
  const current = images[safeIndex];
  const fullSrc = current?.rawUrl || current?.url || "";
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const isLoaded = loadedSrc === fullSrc;
  const isFailed = failedSrc === fullSrc;
  const displaySrc = isFailed && current?.url && current.url !== fullSrc
    ? current.url
    : fullSrc;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === "ArrowLeft" && images.length > 1) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onIndexChange((safeIndex - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight" && images.length > 1) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onIndexChange((safeIndex + 1) % images.length);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [images.length, safeIndex, onClose, onIndexChange]);

  if (!current) return null;

  const hasMultiple = images.length > 1;
  const goPrev = () =>
    onIndexChange((safeIndex - 1 + images.length) % images.length);
  const goNext = () => onIndexChange((safeIndex + 1) % images.length);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.title || t("catalogScreenshots")}
      onClick={onClose}
      className="rift-titlebar-offset @container fixed inset-0 z-[80] pt-[var(--titlebar-height)] bg-(--bg-recessed)/90 backdrop-blur-md flex flex-col view-enter"
    >
      {/* Top chrome bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="shrink-0 px-4 py-2.5 flex items-center justify-between gap-4 border-t border-(--border-subtle)"
      >
        <div className="min-w-0 flex items-center gap-2.5">
          {hasMultiple && (
            <span className="px-2 py-0.5 rounded-md bg-ink/[0.08] border border-(--border-subtle) text-[11px] font-mono tabular-nums text-(color:--text-secondary) shrink-0">
              {safeIndex + 1} / {images.length}
            </span>
          )}
          {current.title && (
            <span className="text-[13px] font-medium text-(color:--text-primary) truncate">
              {current.title}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {displaySrc && (
            <button
              type="button"
              onClick={() => void riftApi.openUrl(displaySrc)}
              title={t("catalogOpenImage")}
              className="h-8 px-2.5 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) text-[11.5px] text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden @[640px]:inline">{t("catalogOpenImage")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            title={`${t("close")} (Esc)`}
            className="w-8 h-8 rounded-xl bg-(--bg-control) hover:bg-(--bg-selected) border border-(--border-subtle) text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main image stage */}
      <div className="flex-1 min-h-0 relative flex items-center justify-center px-14 py-2">
        {hasMultiple && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label={t("catalogPrevImage")}
            title={t("catalogPrevImage")}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-(--bg-elevated)/90 hover:bg-(--bg-selected) border border-(--border-default) text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center shadow-(--shadow-floating) transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div
          onClick={(e) => e.stopPropagation()}
          className="relative min-w-0 min-h-0 w-full h-full flex items-center justify-center"
        >
          {!isLoaded && !isFailed && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <Loader2 className="w-6 h-6 animate-spin text-(color:--text-muted)" />
            </div>
          )}
          <img
            key={displaySrc}
            src={displaySrc}
            alt={current.title || t("catalogScreenshots")}
            onLoad={() => setLoadedSrc(fullSrc)}
            onError={() => {
              setFailedSrc(fullSrc);
              setLoadedSrc(fullSrc);
            }}
            className={`max-w-full max-h-full rounded-xl object-contain border border-(--border-default) shadow-(--shadow-modal) bg-(--bg-recessed) transition-opacity duration-200 ${
              isLoaded ? "opacity-100" : "opacity-35"
            }`}
          />
        </div>

        {hasMultiple && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label={t("catalogNextImage")}
            title={t("catalogNextImage")}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-(--bg-elevated)/90 hover:bg-(--bg-selected) border border-(--border-default) text-(color:--text-secondary) hover:text-(color:--text-primary) flex items-center justify-center shadow-(--shadow-floating) transition-colors cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Caption + thumbnail rail */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="shrink-0 px-5 pb-4 pt-2 flex flex-col items-center gap-2.5"
      >
        {current.description && (
          <p className="max-w-[680px] text-center text-[12px] text-(color:--text-secondary) leading-relaxed line-clamp-2">
            {current.description}
          </p>
        )}

        {hasMultiple && (
          <div className="max-w-full overflow-x-auto rift-scroll-viewport flex items-center gap-1.5 px-1 py-0.5">
            {images.map((img, i) => {
              const active = i === safeIndex;
              return (
                <button
                  key={`${img.url}-${i}`}
                  type="button"
                  onClick={() => onIndexChange(i)}
                  className={`relative w-14 h-9 rounded-lg overflow-hidden shrink-0 border transition-all cursor-pointer ${
                    active
                      ? "border-ink/80 ring-1 ring-ink/35 opacity-100 scale-[1.03]"
                      : "border-(--border-default) opacity-55 hover:opacity-90"
                  }`}
                >
                  <img
                    src={img.url}
                    alt={img.title || ""}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
