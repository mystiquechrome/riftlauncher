import { isTauriRuntime, riftApi } from "@/shared/api/rift";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "tif",
  "tiff",
  "avif",
  "heic",
  "heif",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v"]);

function getExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx < 0 || idx === name.length - 1) return "";
  return name.slice(idx + 1).toLowerCase();
}

export function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  if (!file.type || file.type === "application/octet-stream") {
    return IMAGE_EXTENSIONS.has(getExtension(file.name));
  }
  return false;
}

export function isVideoFile(file: File): boolean {
  if (file.type.startsWith("video/")) return true;
  if (!file.type || file.type === "application/octet-stream") {
    return VIDEO_EXTENSIONS.has(getExtension(file.name));
  }
  return false;
}

export function hasClipboardPlainText(data: DataTransfer | null | undefined): boolean {
  if (!data) return false;
  return data.getData("text/plain").length > 0;
}

const GENERIC_CLIPBOARD_BASE_NAMES = new Set([
  "",
  "image",
  "screenshot",
  "clipboard",
  "pasted image",
]);

function getBaseName(name: string): string {
  const trimmed = name.trim().toLowerCase();
  const idx = trimmed.lastIndexOf(".");
  return idx > 0 ? trimmed.slice(0, idx) : trimmed;
}

function imageFormatPriority(file: File): number {
  const type = file.type.toLowerCase();
  if (type === "image/png") return 5;
  if (type === "image/webp") return 4;
  if (type === "image/jpeg" || type === "image/jpg") return 3;
  if (type === "image/gif") return 2;
  if (type === "image/tiff" || type === "image/bmp") return 0;
  return 1;
}

/**
 * Extracts image (and optionally video) File objects from a ClipboardEvent's DataTransfer.
 * Prefers `files` over `items` (since WebKit/Blink mirror file items in both collections)
 * and collapses duplicate macOS clipboard representations (e.g. PNG + TIFF for one screenshot).
 */
export function extractClipboardMediaFiles(
  data: DataTransfer | null | undefined,
  options: { allowVideo?: boolean } = {}
): File[] {
  if (!data) return [];
  const allowVideo = options.allowVideo ?? false;
  const out: File[] = [];
  const seen = new Set<string>();
  const genericImageIdxByBase = new Map<string, number>();

  const pushIfMedia = (file: File | null) => {
    if (!file || file.size === 0) return;
    const isImg = isImageFile(file);
    if (!isImg && !(allowVideo && isVideoFile(file))) return;
    const key = `${file.name}:${file.size}:${file.type}`;
    if (seen.has(key)) return;
    seen.add(key);

    if (isImg) {
      const base = getBaseName(file.name);
      if (GENERIC_CLIPBOARD_BASE_NAMES.has(base)) {
        const existingIdx = genericImageIdxByBase.get(base);
        if (existingIdx !== undefined) {
          const existing = out[existingIdx];
          if (existing && existing.type !== file.type) {
            if (imageFormatPriority(file) > imageFormatPriority(existing)) {
              out[existingIdx] = file;
            }
            return;
          }
        } else {
          genericImageIdxByBase.set(base, out.length);
        }
      }
    }

    out.push(file);
  };

  if (data.files && data.files.length > 0) {
    for (const file of Array.from(data.files)) {
      pushIfMedia(file);
    }
  }

  if (out.length === 0 && data.items && data.items.length > 0) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== "file") continue;
      if (
        item.type.startsWith("image/") ||
        (allowVideo && item.type.startsWith("video/")) ||
        !item.type ||
        item.type === "application/octet-stream"
      ) {
        pushIfMedia(item.getAsFile());
      }
    }
  }

  return out;
}

async function dataUrlToFile(
  dataUrl: string,
  fileName: string,
  mimeType: string
): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], fileName, { type: mimeType || blob.type || "image/png" });
}

/**
 * Fallback clipboard image reader for cases where WKWebView doesn't expose
 * clipboard images on the DOM paste event (e.g. macOS screenshots / TIFF / Finder copy).
 */
export async function readClipboardImageFilesFallback(): Promise<File[]> {
  if (isTauriRuntime()) {
    try {
      const items = await riftApi.readClipboardImages();
      if (items.length > 0) {
        const files: File[] = [];
        for (const item of items) {
          files.push(
            await dataUrlToFile(item.dataUrl, item.fileName, item.mimeType)
          );
        }
        return files;
      }
    } catch {
      // Fall through to Async Clipboard API.
    }
  }

  if (typeof navigator !== "undefined" && navigator.clipboard?.read) {
    try {
      const entries = await navigator.clipboard.read();
      const files: File[] = [];
      for (const entry of entries) {
        const imgType = entry.types.find((t) => t.startsWith("image/"));
        if (!imgType) continue;
        const blob = await entry.getType(imgType);
        const ext = imgType.split("/")[1]?.replace("jpeg", "jpg") || "png";
        files.push(
          new File([blob], `screenshot.${ext}`, { type: imgType })
        );
      }
      return files;
    } catch {
      // Permission denied or unsupported in this WebView.
    }
  }

  return [];
}
