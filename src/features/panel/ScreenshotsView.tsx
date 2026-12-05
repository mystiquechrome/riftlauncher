import { useEffect, useMemo, useRef, useState } from "react";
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
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { PanelHeader } from "@/shared/ui/PanelHeader";
import {
  BTN_SECONDARY_SM,
  INPUT_SM,
  SEGMENT_TRACK,
  segmentTabClass,
} from "@/shared/ui/ui";

interface ScreenshotsViewProps {
  instances: Instance[];
}

type SortOrder = "newest" | "oldest";
type GridDensity = "comfort" | "compact";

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
  showInstancePill: boolean;
  onOpen: () => void;
  onToggleFavorite: () => void;
  onCopy: () => void;
  onReveal: () => void;
  onDelete: () => void;
  isDeleting: boolean;
}

function ScreenshotCard({
  item,
  showInstancePill,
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
  const [confirmDelete, setConfirmDelete] = useState(false);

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
      onClick={() => {
        if (!confirmDelete) onOpen();
      }}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !confirmDelete) {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group relative aspect-[16/9] rounded-2xl overflow-hidden bg-(--bg-recessed) border border-white/[0.08] hover:border-white/[0.22] shadow-[0_6px_22px_rgba(0,0,0,0.28)] transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text/60"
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
        <div className="w-full h-full flex items-center justify-center bg-white/[0.025] animate-pulse">
          {isLoading ? (
            <Loader2 className="w-4 h-4 text-white/25 animate-spin" />
          ) : (
            <Camera className="w-5 h-5 text-white/15" />
          )}
        </div>
      )}

      {/* Top row: Instance pill + Favorite star */}
      <div className="absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2 pointer-events-none">
        {showInstancePill ? (
          <span className="max-w-[70%] h-6 px-2 rounded-lg bg-black/58 backdrop-blur-md border border-white/[0.12] text-[11px] font-medium text-white/90 inline-flex items-center gap-1.5 truncate shadow-sm">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: item.instanceAccent || "#46c97f" }}
            />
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
          className={`pointer-events-auto w-7 h-7 rounded-lg backdrop-blur-md border flex items-center justify-center transition-all cursor-pointer ${
            item.isFavorite
              ? "bg-black/62 border-amber-300/35 text-amber-300 opacity-100"
              : "bg-black/52 border-white/[0.12] text-white/75 hover:text-amber-300 hover:bg-black/75 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          }`}
        >
          <Star
            className={`w-3.5 h-3.5 ${item.isFavorite ? "fill-amber-300" : ""}`}
          />
        </button>
      </div>

      {/* Inline delete confirmation overlay */}
      {confirmDelete ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 bg-black/78 backdrop-blur-sm flex flex-col items-center justify-center gap-2.5 p-4 text-center view-enter"
        >
          <span className="text-[12px] font-medium text-white/90">
            {t("screenshotsDelete")}?
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="h-7 px-3 rounded-lg bg-white/[0.1] hover:bg-white/[0.18] text-[11.5px] leading-none text-white/85 inline-flex items-center justify-center cursor-pointer"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={onDelete}
              className="h-7 px-3 rounded-lg bg-danger hover:bg-danger-hover text-[11.5px] leading-none font-medium text-white inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              {t("delete")}
            </button>
          </div>
        </div>
      ) : (
        /* Bottom hover chrome */
        <div className="absolute inset-x-0 bottom-0 pt-8 pb-2.5 px-2.5 bg-gradient-to-t from-black/85 via-black/40 to-transparent opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 flex items-end justify-between gap-2">
          <div className="min-w-0 text-[11px] font-mono tabular-nums text-white/80 flex items-center gap-1.5 truncate">
            <span>{formatShotTime(item.takenAt, lang)}</span>
            {item.width && item.height && (
              <>
                <span className="text-white/35">·</span>
                <span className="text-white/62">
                  {item.width}×{item.height}
                </span>
              </>
            )}
          </div>

          <div
            className="flex items-center gap-1 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={onCopy}
              title={t("screenshotsCopyImage")}
              aria-label={t("screenshotsCopyImage")}
              className="w-7 h-7 rounded-lg bg-black/58 hover:bg-white/[0.2] border border-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            {isTauriRuntime() && (
              <button
                type="button"
                onClick={onReveal}
                title={t("screenshotsReveal")}
                aria-label={t("screenshotsReveal")}
                className="w-7 h-7 rounded-lg bg-black/58 hover:bg-white/[0.2] border border-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              title={t("screenshotsDelete")}
              aria-label={t("screenshotsDelete")}
              className="w-7 h-7 rounded-lg bg-black/58 hover:bg-red-500/75 border border-white/[0.12] text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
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
      className={`relative w-[68px] h-[40px] rounded-lg overflow-hidden shrink-0 border transition-all cursor-pointer ${
        active
          ? "border-accent-text ring-2 ring-accent-text/45 opacity-100 scale-[1.04]"
          : "border-white/[0.12] opacity-50 hover:opacity-90"
      }`}
    >
      {src ? (
        <img
          src={src}
          alt={item.fileName}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full bg-white/[0.06]" />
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
  onIndexChange: (idx: number) => void;
  onClose: () => void;
  onToggleFavorite: (item: ScreenshotItem) => void;
  onCopy: (item: ScreenshotItem) => Promise<void>;
  onReveal: (item: ScreenshotItem) => void;
  onDelete: (item: ScreenshotItem) => void;
  isDeleting: boolean;
}

function ScreenshotLightbox({
  items,
  index,
  onIndexChange,
  onClose,
  onToggleFavorite,
  onCopy,
  onReveal,
  onDelete,
  isDeleting,
}: ScreenshotLightboxProps) {
  const { t, lang } = useT();
  const safeIdx = Math.max(0, Math.min(items.length - 1, index));
  const current = items[safeIdx];
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedJustNow, setCopiedJustNow] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (confirmDelete) {
          setConfirmDelete(false);
        } else {
          onClose();
        }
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
  }, [items.length, safeIdx, current, confirmDelete, onClose, onIndexChange, onToggleFavorite]);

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
      onClick={onClose}
      className="fixed inset-0 z-[80] bg-(--bg-recessed)/94 backdrop-blur-lg flex flex-col view-enter"
    >
      {/* Top chrome bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="shrink-0 px-4 py-3 flex items-center justify-between gap-4 border-b border-white/[0.06]"
      >
        <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
          {hasMultiple && (
            <span className="px-2 py-0.5 rounded-md bg-white/[0.08] border border-white/[0.09] text-[11px] font-mono tabular-nums text-white/75 shrink-0">
              {safeIdx + 1} / {items.length}
            </span>
          )}
          <span className="h-6 px-2 rounded-md bg-white/[0.06] border border-white/[0.08] text-[11.5px] font-medium text-white/88 inline-flex items-center gap-1.5 shrink-0">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: current.instanceAccent || "#46c97f" }}
            />
            <span>{current.instanceName}</span>
            <span className="text-white/40 font-mono text-[10.5px]">
              {current.mcVersion}
            </span>
          </span>
          <span className="text-[12px] font-mono text-white/62 truncate max-w-[260px]">
            {current.fileName}
          </span>
          <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-white/38">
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

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onToggleFavorite(current)}
            title={`${current.isFavorite ? t("screenshotsUnfavorite") : t("screenshotsFavorite")} (F)`}
            className={`h-8 px-2.5 rounded-lg border text-[11.5px] flex items-center gap-1.5 transition-colors cursor-pointer ${
              current.isFavorite
                ? "bg-amber-400/15 border-amber-300/35 text-amber-200"
                : "bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.08] text-white/75 hover:text-white"
            }`}
          >
            <Star
              className={`w-3.5 h-3.5 ${current.isFavorite ? "fill-amber-300 text-amber-300" : ""}`}
            />
          </button>

          <button
            type="button"
            onClick={() => void handleCopyClick()}
            title={t("screenshotsCopyImage")}
            className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11.5px] text-white/80 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {copiedJustNow ? (
              <Check className="w-3.5 h-3.5 text-accent-text" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">{t("screenshotsCopyImage")}</span>
          </button>

          {isTauriRuntime() && (
            <button
              type="button"
              onClick={() => onReveal(current)}
              title={t("screenshotsReveal")}
              className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11.5px] text-white/80 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t("screenshotsReveal")}</span>
            </button>
          )}

          {confirmDelete ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-8 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[11.5px] text-white/85 cursor-pointer"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => onDelete(current)}
                className="h-8 px-2.5 rounded-lg bg-danger hover:bg-danger-hover text-[11.5px] font-medium text-white cursor-pointer disabled:opacity-50"
              >
                {t("delete")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              title={t("screenshotsDelete")}
              aria-label={t("screenshotsDelete")}
              className="w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-red-500/25 border border-white/[0.08] text-white/70 hover:text-red-300 flex items-center justify-center transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            title={`${t("close")} (Esc)`}
            className="w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.08] text-white/75 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main viewport */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center px-14 py-4 select-none">
        {hasMultiple && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label={t("catalogPrevImage")}
            className="absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-xl bg-black/55 hover:bg-white/[0.14] border border-white/[0.12] text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div
          onClick={(e) => e.stopPropagation()}
          className="relative min-w-0 min-h-0 w-full h-full flex items-center justify-center"
        >
          {src ? (
            <img
              src={src}
              alt={current.fileName}
              draggable={false}
              className="max-h-full max-w-full rounded-xl object-contain border border-white/[0.1] shadow-[0_24px_80px_rgba(0,0,0,0.75)]"
            />
          ) : (
            <div className="w-[360px] h-[200px] rounded-xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center">
              {isLoading ? (
                <Loader2 className="w-6 h-6 text-white/40 animate-spin" />
              ) : (
                <Camera className="w-6 h-6 text-white/25" />
              )}
            </div>
          )}
        </div>

        {hasMultiple && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label={t("catalogNextImage")}
            className="absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-xl bg-black/55 hover:bg-white/[0.14] border border-white/[0.12] text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom thumbnail filmstrip */}
      {hasMultiple && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 px-4 py-2.5 border-t border-white/[0.06] flex overflow-x-auto rift-scroll-viewport"
        >
          <div className="mx-auto flex items-center gap-1.5">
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

  const [search, setSearch] = useState("");
  const [sortOrder, setSortOrder] = useState<SortOrder>("newest");
  const [density, setDensity] = useState<GridDensity>("comfort");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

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

  const filteredInstance = useMemo(
    () =>
      screenshotsFilter !== "all" && screenshotsFilter !== "favorites"
        ? (instances.find((i) => i.id === screenshotsFilter) ?? null)
        : null,
    [instances, screenshotsFilter]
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
    if (lightboxIndex === null) return;
    if (visibleShots.length === 0) {
      setLightboxIndex(null);
    } else if (lightboxIndex >= visibleShots.length) {
      setLightboxIndex(visibleShots.length - 1);
    }
  }, [visibleShots.length, lightboxIndex]);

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

  const handleRevealScreenshot = (item: ScreenshotItem) => {
    void riftApi.revealInFileManager(item.fullPath);
  };

  const showInstancePills =
    screenshotsFilter === "all" || screenshotsFilter === "favorites";

  const filteredSizeBytes = useMemo(
    () => visibleShots.reduce((sum, s) => sum + s.sizeBytes, 0),
    [visibleShots]
  );

  const gridClass =
    density === "compact"
      ? "grid grid-cols-2 @[640px]:grid-cols-3 @[960px]:grid-cols-4 @[1280px]:grid-cols-5 gap-2.5"
      : "grid grid-cols-1 @[520px]:grid-cols-2 @[880px]:grid-cols-3 @[1200px]:grid-cols-4 gap-3";

  return (
    <div className="h-full flex flex-col">
      {/* Header bar */}
      <PanelHeader
        leading={
          filteredInstance ? (
            <InstanceAvatar instance={filteredInstance} size="md" />
          ) : undefined
        }
        title={
          filteredInstance
            ? filteredInstance.name
            : screenshotsFilter === "favorites"
              ? t("screenshotsFavorites")
              : t("screenshotsAll")
        }
        subtitle={
          <span className="font-mono tabular-nums flex items-center gap-1.5">
            <span>{visibleShots.length}</span>
            {filteredSizeBytes > 0 && (
              <>
                <span className="text-(color:--text-muted)/40">·</span>
                <span>{formatFileSize(filteredSizeBytes)}</span>
              </>
            )}
            {filteredInstance && (
              <>
                <span className="text-(color:--text-muted)/40">·</span>
                <span>MC {filteredInstance.mcVersion}</span>
              </>
            )}
          </span>
        }
        actions={
          <div className="flex items-center justify-end gap-1.5">
            {screenshots.length > 0 && (
              <div className="relative w-[126px] @[520px]:w-[168px]">
                <Search className="w-3.5 h-3.5 text-(color:--text-muted)/60 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("screenshotsSearchPlaceholder")}
                  className={`w-full ${INPUT_SM} pl-8 pr-6`}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label={t("clear")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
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
                className={BTN_SECONDARY_SM}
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
              <div className={SEGMENT_TRACK}>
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
                className={BTN_SECONDARY_SM}
              >
                <FolderOpen className="w-3.5 h-3.5 text-(color:--text-muted)" />
                <span className="hidden @[720px]:inline">
                  {t("screenshotsOpenFolder")}
                </span>
              </button>
            )}
          </div>
        }
      />

      {/* Gallery body */}
      <ScrollArea
        className="flex-1 min-h-0 -mr-3 mt-3"
        viewportClassName="pr-3 pb-3"
        trackInset={4}
        fadeEdges
      >
        {isLoading ? (
          <div className={gridClass}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="aspect-[16/9] rounded-2xl bg-white/[0.03] border border-white/[0.05] animate-pulse"
              />
            ))}
          </div>
        ) : screenshots.length === 0 ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-6 py-12">
            <div className="w-14 h-14 rounded-2xl bg-white/[0.045] border border-white/[0.08] flex items-center justify-center text-white/32 mb-3.5 shadow-[0_10px_28px_rgba(0,0,0,0.35)]">
              <Camera className="w-6 h-6" />
            </div>
            <h2 className="text-[14.5px] font-semibold text-white/82">
              {t("screenshotsEmptyTitle")}
            </h2>
          </div>
        ) : visibleShots.length === 0 ? (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center px-6 py-10">
            <div className="w-12 h-12 rounded-2xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center text-white/30 mb-3">
              {screenshotsFilter === "favorites" && !search ? (
                <Star className="w-5 h-5" />
              ) : (
                <Search className="w-5 h-5" />
              )}
            </div>
            <h2 className="text-[14px] font-medium text-white/78">
              {screenshotsFilter === "favorites" && !search
                ? t("screenshotsEmptyFavTitle")
                : t("screenshotsEmptyFilter")}
            </h2>
            {screenshotsFilter === "favorites" && !search && (
              <p className="text-[12px] text-white/40 mt-1 max-w-[340px] leading-relaxed">
                {t("screenshotsEmptyFavHint")}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                setSearch("");
                if (screenshotsFilter !== "all") setScreenshotsFilter("all");
              }}
              className="mt-3.5 h-8 px-3.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] text-[12px] text-white/85 transition-colors cursor-pointer"
            >
              {t("resetFilter")}
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedSections.map((section) => (
              <section key={section.key} className="space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-white/44 shrink-0">
                    {section.label}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-white/25 shrink-0">
                    {section.items.length}
                  </span>
                  <div className="h-px flex-1 bg-white/[0.055]" />
                </div>

                <div className={gridClass}>
                  {section.items.map(({ item, flatIndex }) => (
                    <ScreenshotCard
                      key={item.id}
                      item={item}
                      showInstancePill={showInstancePills}
                      onOpen={() => setLightboxIndex(flatIndex)}
                      onToggleFavorite={() => favoriteMutation.mutate(item)}
                      onCopy={() => void handleCopyScreenshot(item)}
                      onReveal={() => handleRevealScreenshot(item)}
                      onDelete={() => deleteMutation.mutate(item)}
                      isDeleting={deleteMutation.isPending}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </ScrollArea>

      {/* Lightbox */}
      {lightboxIndex !== null && visibleShots[lightboxIndex] && (
        <ScreenshotLightbox
          items={visibleShots}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onToggleFavorite={(item) => favoriteMutation.mutate(item)}
          onCopy={handleCopyScreenshot}
          onReveal={handleRevealScreenshot}
          onDelete={(item) => deleteMutation.mutate(item)}
          isDeleting={deleteMutation.isPending}
        />
      )}
    </div>
  );
}
