import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type MouseEvent,
} from "react";
import { DIALOG_EXIT_MS, prefersReducedMotion } from "@/shared/motion";
import { createPortal } from "react-dom";
import { useLauncherStore, useT } from "@/app/store";
import { getCssZoomFactor } from "@/shared/zoom";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Paperclip,
  Plus,
  Smile,
  X,
} from "@/shared/ui/icons";
import * as MenuIcon from "@/shared/ui/menuIcons";
import { MENU_ITEM } from "@/shared/ui/ui";
import {
  MAX_MEDIA_UPLOAD_BYTES,
  resolveRiftMediaUrl,
  riftBackendApi,
} from "@/features/players/backendApi";
import {
  extractClipboardMediaFiles,
  hasClipboardPlainText,
  isImageFile,
  isVideoFile,
  readClipboardImageFilesFallback,
} from "@/features/players/clipboardMedia";
import { processUploadedImage } from "@/features/players/demoArt";
import type {
  MediaVideo,
  SharedModpack,
  WallPost,
  WallPostImage,
} from "@/features/players/types";
import {
  EMPTY_WALL_FORMAT_STATE,
  WallPostEditor,
  type WallPostEditorHandle,
  type WallPostFormatState,
} from "@/features/players/WallPostEditor";
import type { WallPostText } from "@/features/players/wallPostText";

const MAX_POST_IMAGES = 4;
const ATTACHMENT_EXIT_MS = 240;

interface StagedImage extends WallPostImage {
  id: string;
  removing?: "horizontal" | "vertical";
}

interface StagedVideo extends MediaVideo {
  id: string;
  removing?: boolean;
}

const EMOJI_PICKER_LIST = [
  "😀", "😂", "😅", "😍", "😎", "🤔", "😢", "😡",
  "👍", "👎", "❤️", "🔥", "🎉", "👀", "💀", "🙏",
  "⚔️", "⛏️", "💎", "🛡️", "🏹", "🧱", "🌲", "📦",
];

type ComposerPhase = "closed" | "open" | "closing" | "publishing";
type ActivePopover = "attach" | "packs" | "emoji" | null;

export interface WallPostComposerPayload {
  text: string;
  formattedHtml?: string | null;
  images: WallPostImage[];
  videos: MediaVideo[];
  attachedPackId: string | null;
  repostOfId?: string | null;
}

interface WallPostComposerProps {
  open: boolean;
  onClose: () => void;
  onPublish: (payload: WallPostComposerPayload) => void;
  onDraftChange?: (hasDraft: boolean) => void;
  playerId: string;
  isMe: boolean;
  displayName: string;
  packs: SharedModpack[];
  authToken: string | null;
  isMac: boolean;
  quotedPost?: WallPost | null;
}

function formatFileSizeMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function AlignIcon({ align }: { align: "left" | "center" | "right" }) {
  const lines =
    align === "left"
      ? [
          [2, 14],
          [2, 10],
          [2, 13],
        ]
      : align === "center"
        ? [
            [2, 14],
            [4, 12],
            [2.5, 13.5],
          ]
        : [
            [2, 14],
            [6, 14],
            [3, 14],
          ];
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      className="w-3.5 h-3.5"
      aria-hidden="true"
    >
      {lines.map(([x1, x2], idx) => (
        <line key={idx} x1={x1} y1={4 + idx * 4} x2={x2} y2={4 + idx * 4} />
      ))}
    </svg>
  );
}

function ListBulletsIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      className="w-3.5 h-3.5"
      aria-hidden="true"
    >
      <circle cx="2.75" cy="4" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="2.75" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="2.75" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <line x1="6" y1="4" x2="14" y2="4" />
      <line x1="6" y1="8" x2="14" y2="8" />
      <line x1="6" y1="12" x2="14" y2="12" />
    </svg>
  );
}

function ListOrderedIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      className="w-3.5 h-3.5"
      aria-hidden="true"
    >
      <text
        x="1.5"
        y="5.5"
        fontSize="4.6"
        fontWeight="700"
        fill="currentColor"
        stroke="none"
        fontFamily="ui-monospace, SFMono-Regular, monospace"
      >
        1
      </text>
      <text
        x="1.5"
        y="9.7"
        fontSize="4.6"
        fontWeight="700"
        fill="currentColor"
        stroke="none"
        fontFamily="ui-monospace, SFMono-Regular, monospace"
      >
        2
      </text>
      <text
        x="1.5"
        y="13.8"
        fontSize="4.6"
        fontWeight="700"
        fill="currentColor"
        stroke="none"
        fontFamily="ui-monospace, SFMono-Regular, monospace"
      >
        3
      </text>
      <line x1="6.5" y1="4" x2="14" y2="4" />
      <line x1="6.5" y1="8" x2="14" y2="8" />
      <line x1="6.5" y1="12" x2="14" y2="12" />
    </svg>
  );
}

function ClearFormatIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-3.5 h-3.5"
      aria-hidden="true"
    >
      <path d="M3.5 3.5h9" />
      <path d="M8 3.5 6.4 12.5" />
      <path d="M2.5 13.5 13.5 2.5" />
    </svg>
  );
}

export function WallPostComposer({
  open,
  onClose,
  onPublish,
  onDraftChange,
  playerId,
  isMe,
  displayName,
  packs,
  authToken,
  isMac,
  quotedPost = null,
}: WallPostComposerProps) {
  const { t, lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const [phase, setPhase] = useState<ComposerPhase>("closed");
  const [postDraft, setPostDraft] = useState<WallPostText>({ text: "" });
  const [postImages, setPostImages] = useState<StagedImage[]>([]);
  const [postVideos, setPostVideos] = useState<StagedVideo[]>([]);
  const [videoUploadProgress, setVideoUploadProgress] = useState<number | null>(null);
  const [postPackId, setPostPackId] = useState<string | null>(null);
  const [exitingPack, setExitingPack] = useState<SharedModpack | null>(null);
  const [activePopover, setActivePopover] = useState<ActivePopover>(null);
  const [formatBarOpen, setFormatBarOpen] = useState(false);
  const [formatState, setFormatState] = useState<WallPostFormatState>(EMPTY_WALL_FORMAT_STATE);
  const [dragOver, setDragOver] = useState(false);

  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const editorWrapRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<WallPostEditorHandle>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const attachBtnRef = useRef<HTMLButtonElement>(null);
  const emojiBtnRef = useRef<HTMLButtonElement>(null);
  const popoverMenuRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
  const popoverDismissedOnPointerDownRef = useRef(false);
  const caretScrollRafRef = useRef<number | null>(null);
  const dragDepthRef = useRef(0);
  const pasteSeqRef = useRef(0);
  const handledPasteSeqRef = useRef(-1);
  const lastPasteKeyDownAtRef = useRef(0);
  const pasteFallbackTimerRef = useRef<number | null>(null);
  const mediaSeqRef = useRef(0);
  const attachmentTimersRef = useRef<Set<number>>(new Set());
  const packExitTimerRef = useRef<number | null>(null);
  const imagesCountRef = useRef(0);
  const closingReasonRef = useRef<"cancel" | "publish">("cancel");
  const pendingResetAfterPublishRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  const activeImages = useMemo(
    () => postImages.filter((img) => !img.removing),
    [postImages]
  );
  const activeVideos = useMemo(
    () => postVideos.filter((vid) => !vid.removing),
    [postVideos]
  );

  imagesCountRef.current = activeImages.length;

  const clearAttachmentTimers = useCallback(() => {
    for (const timer of attachmentTimersRef.current) {
      window.clearTimeout(timer);
    }
    attachmentTimersRef.current.clear();
    if (packExitTimerRef.current !== null) {
      window.clearTimeout(packExitTimerRef.current);
      packExitTimerRef.current = null;
    }
  }, []);

  const clearDraft = useCallback(() => {
    clearAttachmentTimers();
    setPostDraft({ text: "" });
    setPostImages([]);
    setPostVideos([]);
    setPostPackId(null);
    setExitingPack(null);
    setFormatBarOpen(false);
    setFormatState(EMPTY_WALL_FORMAT_STATE);
    setActivePopover(null);
    pendingResetAfterPublishRef.current = false;
  }, [clearAttachmentTimers]);

  const cancelAnimationTimers = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    if (caretScrollRafRef.current !== null) {
      window.cancelAnimationFrame(caretScrollRafRef.current);
      caretScrollRafRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      cancelAnimationTimers();
      clearAttachmentTimers();
    },
    [cancelAnimationTimers, clearAttachmentTimers]
  );

  // Reset cleanly when switching profiles
  useLayoutEffect(() => {
    cancelAnimationTimers();
    closingReasonRef.current = "cancel";
    setDragOver(false);
    dragDepthRef.current = 0;
    setVideoUploadProgress(null);
    clearDraft();
    setPhase("closed");
  }, [playerId, cancelAnimationTimers, clearDraft]);

  const hasDraft = Boolean(
    !pendingResetAfterPublishRef.current &&
      (postDraft.text.trim() ||
        activeImages.length > 0 ||
        activeVideos.length > 0 ||
        postPackId !== null)
  );

  useEffect(() => {
    onDraftChange?.(hasDraft);
  }, [hasDraft, onDraftChange]);

  useLayoutEffect(() => {
    if (open) {
      cancelAnimationTimers();
      if (pendingResetAfterPublishRef.current) {
        clearDraft();
      }
      closingReasonRef.current = "cancel";
      setActivePopover(null);
      setDragOver(false);
      dragDepthRef.current = 0;

      setPhase("open");
      return;
    }

    setActivePopover(null);
    setDragOver(false);
    dragDepthRef.current = 0;

    setPhase((current) => {
      if (current === "closed") return "closed";
      return closingReasonRef.current === "publish" ? "publishing" : "closing";
    });
  }, [open, cancelAnimationTimers, clearDraft]);

  useLayoutEffect(() => {
    if (phase === "open") editorRef.current?.focusEnd();
  }, [phase]);

  useEffect(() => {
    if (phase !== "closing" && phase !== "publishing") return;
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
    }
    const delay = prefersReducedMotion() ? 0 : DIALOG_EXIT_MS;
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      if (pendingResetAfterPublishRef.current) {
        clearDraft();
      }
      closingReasonRef.current = "cancel";
      setPhase("closed");
    }, delay);
  }, [phase, clearDraft]);

  const attachablePacks = useMemo(
    () =>
      packs.filter(
        (pack) => pack.ownerId === "me" || pack.visibility !== "private"
      ),
    [packs]
  );

  const attachedPack = useMemo(
    () => (postPackId ? packs.find((p) => p.id === postPackId) ?? null : null),
    [packs, postPackId]
  );

  const attachImageFiles = useCallback(
    async (files: File[]) => {
      const imageFiles = files.filter((f) => isImageFile(f));
      if (imageFiles.length === 0) return;

      const available = MAX_POST_IMAGES - imagesCountRef.current;
      if (available <= 0) {
        pushToast(t("playersWallMaxImagesToast"), "error");
        return;
      }
      if (imageFiles.length > available) {
        pushToast(t("playersWallMaxImagesToast"), "error");
      }

      const toProcess = imageFiles.slice(0, available);
      for (const file of toProcess) {
        try {
          const data = await processUploadedImage(file, {
            width: 1200,
            height: 800,
            fit: "contain",
          });
          setPostImages((prev) => {
            const kept = prev.filter((item) => item.removing !== "vertical");
            const activeCount = kept.filter((item) => !item.removing).length;
            if (activeCount >= MAX_POST_IMAGES) return kept;
            return [
              ...kept,
              {
                id: `img-${++mediaSeqRef.current}`,
                url: data,
                title: file.name || undefined,
              },
            ];
          });
        } catch (err) {
          pushToast(err, "error");
        }
      }
    },
    [pushToast, t]
  );

  const uploadVideoBlob = useCallback(
    async (file: File) => {
      if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
        pushToast(
          lang === "ru"
            ? "видео превышает лимит 100 МБ"
            : "video exceeds 100 MB limit",
          "error"
        );
        return;
      }
      if (!authToken) {
        pushToast(
          lang === "ru"
            ? "подключитесь к Rift для загрузки видео"
            : "connect to Rift to upload video",
          "error"
        );
        return;
      }
      setVideoUploadProgress(1);
      try {
        const uploaded = await riftBackendApi.uploadMediaFile(
          authToken,
          file,
          (pct) => setVideoUploadProgress(pct)
        );
        setPostVideos([
          {
            id: `vid-${++mediaSeqRef.current}`,
            url: uploaded.mediaUrl,
            fileName: file.name,
            mimeType: uploaded.contentType,
            sizeBytes: uploaded.sizeBytes,
          },
        ]);
      } catch (err) {
        pushToast(err, "error");
      } finally {
        setVideoUploadProgress(null);
      }
    },
    [authToken, lang, pushToast]
  );

  const handleMediaInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const imgs = files.filter((f) => isImageFile(f));
    const vid = files.find((f) => isVideoFile(f));
    if (imgs.length > 0) await attachImageFiles(imgs);
    if (vid && videoUploadProgress === null) await uploadVideoBlob(vid);
  };

  const keepCaretInView = useCallback(() => {
    const vp = scrollViewportRef.current;
    if (!vp || vp.scrollHeight <= vp.clientHeight + 1) return;

    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || !selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const editorWrap = editorWrapRef.current;
    if (!editorWrap || !editorWrap.contains(range.startContainer)) return;

    let caretRect = range.getBoundingClientRect();
    if (caretRect.height === 0 && caretRect.top === 0 && caretRect.bottom === 0) {
      const container = range.startContainer;
      if (container instanceof HTMLElement) {
        const child =
          container.childNodes[range.startOffset] ??
          container.childNodes[range.startOffset - 1];
        caretRect =
          child instanceof HTMLElement
            ? child.getBoundingClientRect()
            : container.getBoundingClientRect();
      } else if (container.parentElement) {
        caretRect = container.parentElement.getBoundingClientRect();
      }
    }
    if (caretRect.height === 0 && caretRect.top === 0 && caretRect.bottom === 0) {
      return;
    }

    const zoom = getCssZoomFactor();
    const vpRect = vp.getBoundingClientRect();
    const topMargin = 28 * zoom;
    const bottomMargin = 88 * zoom;

    if (caretRect.bottom > vpRect.bottom - bottomMargin) {
      vp.scrollTop += (caretRect.bottom - (vpRect.bottom - bottomMargin)) / zoom;
    } else if (caretRect.top < vpRect.top + topMargin) {
      vp.scrollTop -= (vpRect.top + topMargin - caretRect.top) / zoom;
    }
  }, []);

  const handleDraftChange = useCallback(
    (next: WallPostText) => {
      setPostDraft(next);
      if (caretScrollRafRef.current !== null) {
        window.cancelAnimationFrame(caretScrollRafRef.current);
      }
      caretScrollRafRef.current = window.requestAnimationFrame(() => {
        caretScrollRafRef.current = null;
        keepCaretInView();
      });
    },
    [keepCaretInView]
  );

  const claimPasteEvent = useCallback(() => {
    if (pasteFallbackTimerRef.current !== null) {
      window.clearTimeout(pasteFallbackTimerRef.current);
      pasteFallbackTimerRef.current = null;
      handledPasteSeqRef.current = pasteSeqRef.current;
      return true;
    }
    if (
      Date.now() - lastPasteKeyDownAtRef.current < 450 &&
      handledPasteSeqRef.current === pasteSeqRef.current
    ) {
      return false;
    }
    pasteSeqRef.current += 1;
    handledPasteSeqRef.current = pasteSeqRef.current;
    return true;
  }, []);

  const handleComposerPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (!claimPasteEvent()) {
      e.preventDefault();
      return;
    }
    const mediaFiles = extractClipboardMediaFiles(e.clipboardData, {
      allowVideo: true,
    });
    if (mediaFiles.length > 0) {
      e.preventDefault();
      const imgs = mediaFiles.filter(isImageFile);
      const vid = mediaFiles.find(isVideoFile);
      if (imgs.length > 0) void attachImageFiles(imgs);
      if (vid) void uploadVideoBlob(vid);
      return;
    }
    if (!hasClipboardPlainText(e.clipboardData)) {
      e.preventDefault();
      void readClipboardImageFilesFallback().then((files) => {
        if (files.length > 0) void attachImageFiles(files);
      });
    }
  };

  // Window-level paste & Escape handlers while open
  useEffect(() => {
    if (!open) return;

    const pasteFallback = async () => {
      const files = await readClipboardImageFilesFallback();
      if (files.length > 0) {
        await attachImageFiles(files);
      }
    };

    const onWindowPaste = (e: globalThis.ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!claimPasteEvent()) {
        e.preventDefault();
        return;
      }
      const mediaFiles = extractClipboardMediaFiles(e.clipboardData, {
        allowVideo: false,
      });
      if (mediaFiles.length > 0) {
        e.preventDefault();
        void attachImageFiles(mediaFiles);
        return;
      }
      if (!hasClipboardPlainText(e.clipboardData)) {
        void pasteFallback();
      }
    };

    const onWindowKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        if (activePopover) {
          const prev = activePopover;
          setActivePopover(null);
          if (prev === "attach" || prev === "packs") attachBtnRef.current?.focus();
          else if (prev === "emoji") emojiBtnRef.current?.focus();
        } else {
          closingReasonRef.current = "cancel";
          onClose();
        }
        return;
      }
      if (
        e.repeat ||
        !(e.metaKey || e.ctrlKey) ||
        e.shiftKey ||
        e.altKey ||
        e.code !== "KeyV"
      ) {
        return;
      }
      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
      }
      const seq = (pasteSeqRef.current += 1);
      lastPasteKeyDownAtRef.current = Date.now();
      pasteFallbackTimerRef.current = window.setTimeout(() => {
        pasteFallbackTimerRef.current = null;
        if (handledPasteSeqRef.current === seq) return;
        handledPasteSeqRef.current = seq;
        void pasteFallback();
      }, 180);
    };

    window.addEventListener("paste", onWindowPaste);
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
        pasteFallbackTimerRef.current = null;
      }
      window.removeEventListener("paste", onWindowPaste);
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [open, activePopover, onClose, attachImageFiles, claimPasteEvent]);

  // Dismiss open popover on outside pointerdown
  useEffect(() => {
    if (!activePopover) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        popoverMenuRef.current?.contains(target) ||
        attachBtnRef.current?.contains(target) ||
        emojiBtnRef.current?.contains(target)
      ) {
        return;
      }
      popoverDismissedOnPointerDownRef.current = true;
      const clearDismissFlag = () => {
        popoverDismissedOnPointerDownRef.current = false;
      };
      window.addEventListener("pointerup", clearDismissFlag, {
        once: true,
        capture: true,
      });
      window.addEventListener("pointercancel", clearDismissFlag, {
        once: true,
        capture: true,
      });
      setActivePopover(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [activePopover]);

  const removeStagedImage = useCallback((id: string) => {
    if (prefersReducedMotion()) {
      setPostImages((prev) => prev.filter((item) => item.id !== id));
      return;
    }

    setPostImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (!target || target.removing) return prev;
      const remainingActive = prev.filter(
        (item) => item.id !== id && !item.removing
      ).length;
      const mode: "horizontal" | "vertical" =
        remainingActive > 0 ? "horizontal" : "vertical";
      return prev.map((item) =>
        item.id === id ? { ...item, removing: mode } : item
      );
    });

    const timer = window.setTimeout(() => {
      attachmentTimersRef.current.delete(timer);
      setPostImages((prev) => prev.filter((item) => item.id !== id));
    }, ATTACHMENT_EXIT_MS);
    attachmentTimersRef.current.add(timer);
  }, []);

  const removeStagedVideo = useCallback((id: string) => {
    if (prefersReducedMotion()) {
      setPostVideos((prev) => prev.filter((item) => item.id !== id));
      return;
    }

    setPostVideos((prev) =>
      prev.map((item) => (item.id === id ? { ...item, removing: true } : item))
    );

    const timer = window.setTimeout(() => {
      attachmentTimersRef.current.delete(timer);
      setPostVideos((prev) => prev.filter((item) => item.id !== id));
    }, ATTACHMENT_EXIT_MS);
    attachmentTimersRef.current.add(timer);
  }, []);

  const selectStagedPack = useCallback(
    (nextPackId: string | null) => {
      if (packExitTimerRef.current !== null) {
        window.clearTimeout(packExitTimerRef.current);
        packExitTimerRef.current = null;
      }

      if (nextPackId !== null) {
        setExitingPack(null);
        setPostPackId(nextPackId);
        return;
      }

      if (attachedPack && !prefersReducedMotion()) {
        setExitingPack(attachedPack);
        setPostPackId(null);
        packExitTimerRef.current = window.setTimeout(() => {
          packExitTimerRef.current = null;
          setExitingPack(null);
        }, ATTACHMENT_EXIT_MS);
        return;
      }

      setExitingPack(null);
      setPostPackId(null);
    },
    [attachedPack]
  );

  const canPublish =
    phase !== "publishing" &&
    phase !== "closing" &&
    videoUploadProgress === null &&
    Boolean(
      postDraft.text.trim() ||
        activeImages.length > 0 ||
        activeVideos.length > 0 ||
        postPackId ||
        quotedPost
    );

  const handlePublish = () => {
    if (!canPublish) return;
    closingReasonRef.current = "publish";
    pendingResetAfterPublishRef.current = true;
    setActivePopover(null);
    onPublish({
      text: postDraft.text,
      formattedHtml: postDraft.formattedHtml,
      images: activeImages.map(({ url, title }) => ({ url, title })),
      videos: activeVideos.map(({ url, fileName, mimeType, sizeBytes }) => ({
        url,
        fileName,
        mimeType,
        sizeBytes,
      })),
      attachedPackId: postPackId,
      repostOfId: quotedPost?.id ?? null,
    });
    onClose();
  };

  const handleRequestClose = () => {
    closingReasonRef.current = "cancel";
    setActivePopover(null);
    onClose();
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    if (!dragOver) setDragOver(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    const imgs = files.filter((f) => isImageFile(f));
    const vid = files.find((f) => isVideoFile(f));
    if (imgs.length > 0) void attachImageFiles(imgs);
    if (vid && videoUploadProgress === null) void uploadVideoBlob(vid);
  };

  const handleBackdropMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (popoverDismissedOnPointerDownRef.current || activePopover !== null) {
      backdropMouseDownRef.current = false;
      return;
    }
    backdropMouseDownRef.current = e.target === e.currentTarget;
  };

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (backdropMouseDownRef.current && e.target === e.currentTarget) {
      handleRequestClose();
    }
    backdropMouseDownRef.current = false;
  };

  const handleBodyClick = (e: MouseEvent<HTMLDivElement>) => {
    if (window.getSelection()?.toString()) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, a, video, [contenteditable]")) return;
    editorRef.current?.focusEnd();
  };

  if (phase === "closed") return null;

  const hasAttachments =
    videoUploadProgress !== null ||
    activeImages.length > 0 ||
    activeVideos.length > 0 ||
    attachedPack !== null;

  const displayedPack = attachedPack ?? exitingPack;

  const hasActiveFormat =
    formatState.bold ||
    formatState.italic ||
    formatState.underline ||
    formatState.strikeThrough ||
    formatState.insertUnorderedList ||
    formatState.insertOrderedList ||
    formatState.justifyCenter ||
    formatState.justifyRight;

  const pasteShortcut = isMac ? "⌘V" : "Ctrl+V";
  const mediaCount = activeImages.length + activeVideos.length;

  return createPortal(
    <>
      <div
        data-state={phase}
        onMouseDown={handleBackdropMouseDown}
        onClick={handleBackdropClick}
        className="rift-titlebar-offset wall-composer-backdrop fixed inset-0 z-50 pt-[var(--titlebar-height)] flex flex-col"
      >
        <ScrollArea
          viewportRef={scrollViewportRef}
          trackInset={10}
          fadeEdges
          alwaysShowScrollbar
          className="flex-1 min-h-0 w-full"
        >
          <div
            onMouseDown={handleBackdropMouseDown}
            onClick={handleBackdropClick}
            className="grow shrink-0 w-full flex flex-col items-center px-4 py-6"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={
                isMe
                  ? t("playersWallPlaceholder")
                  : `${t("playersWallGuestPlaceholder")} ${displayName}`
              }
              data-state={phase}
              data-drag-over={dragOver ? "true" : undefined}
              onClick={(e) => e.stopPropagation()}
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className="wall-composer-card my-auto relative w-full max-w-[580px] rounded-[20px] flex flex-col"
            >
              {/* Drag-and-drop overlay */}
              <div
                data-visible={dragOver ? "true" : undefined}
                aria-hidden={!dragOver}
                className="wall-composer-drop-overlay absolute inset-0 z-30 rounded-[19px] flex items-center justify-center p-4"
              >
                <div className="w-full h-full rounded-[14px] border border-dashed border-accent/65 flex flex-col items-center justify-center gap-1.5 text-center">
                  <ImagePlus className="w-5 h-5 text-accent-text" />
                  <span className="text-[12.5px] font-medium text-(color:--text-primary)">
                    {t("playersWallDropMedia")}
                  </span>
                </div>
              </div>

              {/* Main writing surface (grows naturally with full post content) */}
              <div
                onClick={handleBodyClick}
                className="px-4 pt-3.5 pb-3 flex flex-col cursor-text"
              >
                <div className="flex items-start gap-2.5">
                  <div ref={editorWrapRef} className="min-w-0 flex-1 flex flex-col">
                    {!isMe && (
                      <div className="mb-1 inline-flex items-center gap-1 text-[11px] text-(color:--text-muted) select-none">
                        <span>→</span>
                        <span className="font-medium text-(color:--text-secondary) truncate">
                          {displayName}
                        </span>
                      </div>
                    )}
                    <WallPostEditor
                      ref={editorRef}
                      value={postDraft}
                      onChange={handleDraftChange}
                      onPaste={handleComposerPaste}
                      onSubmit={handlePublish}
                      onFormatStateChange={setFormatState}
                      placeholder={
                        isMe
                          ? t("playersWallPlaceholder")
                          : `${t("playersWallGuestPlaceholder")} (${displayName})`
                      }
                      className={`wall-composer-editor min-w-0 w-full bg-transparent text-[13.5px] text-(color:--text-primary) leading-relaxed pt-0.5 pr-1 ${
                        hasAttachments ? "min-h-[36px]" : "min-h-[82px]"
                      }`}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleRequestClose}
                    title={`${t("close")} (Esc)`}
                    aria-label={t("close")}
                    className="-mt-0.5 -mr-1 w-7 h-7 rounded-lg text-(color:--text-muted)/75 hover:text-(color:--text-primary) hover:bg-ink/[0.08] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Video upload progress */}
                <div
                  data-open={videoUploadProgress !== null ? "true" : "false"}
                  data-spaced="true"
                  aria-hidden={videoUploadProgress === null}
                  inert={videoUploadProgress === null}
                  className="wall-composer-collapse"
                >
                  <div className="wall-composer-collapse-inner">
                    {videoUploadProgress !== null && (
                      <div className="wall-composer-item-enter rounded-xl bg-(--bg-recessed) border border-(--border-subtle) px-3 py-2 space-y-1.5">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="inline-flex items-center gap-1.5 text-(color:--text-secondary)">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-tone-info" />
                            <span>{t("playersWallUploading")}…</span>
                          </span>
                          <span className="font-mono tabular-nums text-tone-info">
                            {videoUploadProgress}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-ink/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-tone-info transition-all duration-150"
                            style={{ width: `${videoUploadProgress}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Staged image previews */}
                <div
                  data-open={activeImages.length > 0 ? "true" : "false"}
                  data-spaced="true"
                  aria-hidden={activeImages.length === 0}
                  inert={activeImages.length === 0}
                  className="wall-composer-collapse"
                >
                  <div className="wall-composer-collapse-inner">
                    {postImages.length > 0 && (
                      <div className="flex flex-wrap items-center gap-y-2">
                        {postImages.map((img) => (
                          <div
                            key={img.id}
                            data-removing={img.removing ?? undefined}
                            className="wall-composer-thumb-slot"
                          >
                            <div className="wall-composer-thumb wall-composer-item-enter group/img relative rounded-xl overflow-hidden border border-(--border-default) bg-(--bg-recessed)">
                              <img
                                src={img.url}
                                alt=""
                                className="w-full h-full object-cover transition-transform duration-200 group-hover/img:scale-[1.03]"
                              />
                              <button
                                type="button"
                                disabled={Boolean(img.removing)}
                                onClick={() => removeStagedImage(img.id)}
                                aria-label={t("delete")}
                                className="wall-composer-thumb-remove absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-black/70 hover:bg-danger text-white hover:text-on-danger border border-white/15 backdrop-blur-sm flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                        <div
                          data-hidden={
                            activeImages.length >= MAX_POST_IMAGES ? "true" : "false"
                          }
                          aria-hidden={activeImages.length >= MAX_POST_IMAGES}
                          inert={activeImages.length >= MAX_POST_IMAGES}
                          className="wall-composer-add-slot"
                        >
                          <button
                            type="button"
                            onClick={() => mediaInputRef.current?.click()}
                            title={t("playersWallAddMoreImages")}
                            aria-label={t("playersWallAddMoreImages")}
                            className="w-[72px] h-[72px] rounded-xl border border-dashed border-(--border-default) hover:border-(--border-strong) bg-ink/[0.02] hover:bg-ink/[0.05] text-(color:--text-muted) hover:text-(color:--text-primary) flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Staged video preview */}
                <div
                  data-open={activeVideos.length > 0 ? "true" : "false"}
                  data-spaced="true"
                  aria-hidden={activeVideos.length === 0}
                  inert={activeVideos.length === 0}
                  className="wall-composer-collapse"
                >
                  <div className="wall-composer-collapse-inner">
                    {postVideos.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {postVideos.map((vid) => (
                          <div
                            key={vid.id}
                            data-removing={vid.removing ? "true" : undefined}
                            className="wall-composer-attachment wall-composer-item-enter inline-flex items-center gap-2.5 p-1.5 pr-2.5 rounded-xl bg-(--bg-recessed) border border-(--border-default) max-w-full"
                          >
                            <video
                              src={resolveRiftMediaUrl(vid.url)}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-16 h-11 rounded-lg object-cover bg-black shrink-0"
                            />
                            <div className="min-w-0 text-[11.5px]">
                              <div className="font-medium text-(color:--text-primary) truncate max-w-[240px]">
                                {vid.fileName || t("playersChatVideoLabel")}
                              </div>
                              <div className="text-[10.5px] font-mono text-(color:--text-muted)">
                                {formatFileSizeMb(vid.sizeBytes)}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(vid.removing)}
                              onClick={() => removeStagedVideo(vid.id)}
                              aria-label={t("removeVideo")}
                              className="w-6 h-6 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.09] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Quoted post preview */}
                {quotedPost && (
                  <div className="mt-2.5 rounded-xl bg-(--bg-recessed)/80 border border-(--border-subtle) px-3 py-2 text-left">
                    <div className="text-[11px] font-medium text-(color:--text-muted)">
                      {t("postQuoteTitle")}
                    </div>
                    {quotedPost.text.trim() ? (
                      <p className="mt-1 text-[12.5px] leading-snug text-(color:--text-primary)/90 line-clamp-3 break-words">
                        {quotedPost.text}
                      </p>
                    ) : (
                      <p className="mt-1 text-[12px] text-(color:--text-muted)">
                        {t("playersWallSharedPost")}
                      </p>
                    )}
                  </div>
                )}

                {/* Staged modpack card */}
                <div
                  data-open={attachedPack !== null ? "true" : "false"}
                  data-spaced="true"
                  aria-hidden={attachedPack === null}
                  inert={attachedPack === null}
                  className="wall-composer-collapse"
                >
                  <div className="wall-composer-collapse-inner">
                    {displayedPack && (
                      <div
                        data-removing={attachedPack === null ? "true" : undefined}
                        className="wall-composer-attachment wall-composer-item-enter inline-flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) max-w-full"
                      >
                        <InstanceAvatar
                          instance={{
                            name: displayedPack.name,
                            loader: displayedPack.loader,
                            iconAccent: displayedPack.iconAccent,
                            iconData: displayedPack.iconData,
                          }}
                          size="sm"
                        />
                        <div className="min-w-0 text-[12px]">
                          <div className="font-medium text-(color:--text-primary) truncate max-w-[240px]">
                            {displayedPack.name}
                          </div>
                          <div className="text-[10.5px] font-mono text-(color:--text-muted)">
                            {displayedPack.mcVersion} · {displayedPack.loader}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={attachedPack === null}
                          onClick={() => selectStagedPack(null)}
                          aria-label={t("delete")}
                          className="w-6 h-6 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.09] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Collapsible text formatting bar */}
              <div
                data-open={formatBarOpen ? "true" : "false"}
                aria-hidden={!formatBarOpen}
                inert={!formatBarOpen}
                className="wall-composer-collapse"
              >
                <div className="wall-composer-collapse-inner">
                  <div
                    role="toolbar"
                    aria-label={t("playersWallFormatText")}
                    className="px-3.5 py-1.5 border-t border-(--border-subtle) bg-ink/[0.015] flex items-center gap-0.5 flex-wrap"
                  >
                    {(
                      [
                        ["bold", "B", "font-bold", t("playersWallFormatBold"), formatState.bold],
                        ["italic", "I", "italic font-serif", t("playersWallFormatItalic"), formatState.italic],
                        ["underline", "U", "underline", t("playersWallFormatUnderline"), formatState.underline],
                        ["strikeThrough", "S", "line-through", t("playersWallFormatStrike"), formatState.strikeThrough],
                      ] as const
                    ).map(([cmd, glyph, glyphCls, label, active]) => (
                      <button
                        key={cmd}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => editorRef.current?.execFormat(cmd)}
                        title={label}
                        aria-label={label}
                        aria-pressed={active}
                        className={`w-7 h-7 rounded-lg text-[12px] flex items-center justify-center transition-colors cursor-pointer ${
                          active
                            ? "bg-accent/16 text-accent-text"
                            : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                        }`}
                      >
                        <span className={glyphCls}>{glyph}</span>
                      </button>
                    ))}

                    <div className="w-px h-4 bg-(--border-subtle) mx-1" />

                    {(
                      [
                        ["justifyLeft", "left", t("playersWallFormatLeft"), formatState.justifyLeft],
                        ["justifyCenter", "center", t("playersWallFormatCenter"), formatState.justifyCenter],
                        ["justifyRight", "right", t("playersWallFormatRight"), formatState.justifyRight],
                      ] as const
                    ).map(([cmd, align, label, active]) => (
                      <button
                        key={cmd}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => editorRef.current?.execFormat(cmd)}
                        title={label}
                        aria-label={label}
                        aria-pressed={active}
                        className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                          active
                            ? "bg-accent/16 text-accent-text"
                            : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                        }`}
                      >
                        <AlignIcon align={align} />
                      </button>
                    ))}

                    <div className="w-px h-4 bg-(--border-subtle) mx-1" />

                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.execFormat("insertUnorderedList")}
                      title={t("playersWallFormatBullets")}
                      aria-label={t("playersWallFormatBullets")}
                      aria-pressed={formatState.insertUnorderedList}
                      className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                        formatState.insertUnorderedList
                          ? "bg-accent/16 text-accent-text"
                          : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                      }`}
                    >
                      <ListBulletsIcon />
                    </button>

                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.execFormat("insertOrderedList")}
                      title={t("playersWallFormatNumbered")}
                      aria-label={t("playersWallFormatNumbered")}
                      aria-pressed={formatState.insertOrderedList}
                      className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                        formatState.insertOrderedList
                          ? "bg-accent/16 text-accent-text"
                          : "text-(color:--text-secondary) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                      }`}
                    >
                      <ListOrderedIcon />
                    </button>

                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.execFormat("removeFormat")}
                      title={t("playersWallFormatClear")}
                      aria-label={t("playersWallFormatClear")}
                      className="ml-auto w-7 h-7 rounded-lg text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07] flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ClearFormatIcon />
                    </button>
                  </div>
                </div>
              </div>

              {/* Unified bottom action bar */}
              <div className="wall-composer-toolbar px-3.5 py-2.5 border-t border-(--border-subtle) flex items-center justify-between gap-2">
                <input
                  ref={mediaInputRef}
                  type="file"
                  accept="image/*,video/mp4,video/webm,video/quicktime"
                  multiple
                  onChange={(e) => void handleMediaInputChange(e)}
                  className="hidden"
                />

                <div className="flex items-center gap-1 min-w-0">
                  {/* Unified attachments paperclip menu */}
                  <button
                    ref={attachBtnRef}
                    type="button"
                    onClick={() =>
                      setActivePopover((cur) =>
                        cur === "attach" || cur === "packs" ? null : "attach"
                      )
                    }
                    title={`${t("playersChatAttachments")} · ${pasteShortcut}`}
                    aria-label={t("playersChatAttachments")}
                    aria-haspopup="menu"
                    aria-expanded={
                      activePopover === "attach" || activePopover === "packs"
                    }
                    className={`w-8 h-8 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer ${
                      activePopover === "attach" ||
                      activePopover === "packs" ||
                      hasAttachments
                        ? "bg-accent/14 text-accent-text hover:bg-accent/20"
                        : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                    }`}
                  >
                    {videoUploadProgress !== null ? (
                      <Loader2 className="w-[17px] h-[17px] animate-spin" />
                    ) : (
                      <Paperclip className="w-[17px] h-[17px]" />
                    )}
                  </button>

                  {/* Emoji picker */}
                  <button
                    ref={emojiBtnRef}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                      setActivePopover((cur) => (cur === "emoji" ? null : "emoji"))
                    }
                    title={t("playersWallEmoji")}
                    aria-label={t("playersWallEmoji")}
                    aria-expanded={activePopover === "emoji"}
                    className={`w-8 h-8 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer ${
                      activePopover === "emoji"
                        ? "bg-accent/14 text-accent-text"
                        : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                    }`}
                  >
                    <Smile className="w-[18px] h-[18px]" />
                  </button>

                  <div className="w-px h-4 bg-(--border-subtle) mx-1" />

                  {/* Expandable text formatting toggle */}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setActivePopover(null);
                      setFormatBarOpen((v) => !v);
                    }}
                    title={t("playersWallFormatText")}
                    aria-label={t("playersWallFormatText")}
                    aria-expanded={formatBarOpen}
                    className={`relative h-8 px-2 rounded-xl inline-flex items-center justify-center text-[12px] font-semibold tracking-tight transition-colors cursor-pointer ${
                      formatBarOpen
                        ? "bg-accent/14 text-accent-text"
                        : hasActiveFormat
                          ? "text-accent-text hover:bg-ink/[0.07]"
                          : "text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.07]"
                    }`}
                  >
                    <span>Aa</span>
                    {!formatBarOpen && hasActiveFormat && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1 w-1.5 h-1.5 rounded-full bg-accent"
                      />
                    )}
                  </button>
                </div>

                <div className="flex items-center shrink-0">
                  <button
                    type="button"
                    disabled={!canPublish}
                    onClick={handlePublish}
                    className="h-8 px-3.5 rounded-xl bg-accent hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100 disabled:pointer-events-none text-on-accent btn-bevel text-[12px] leading-none font-semibold inline-flex items-center justify-center transition-[background-color,opacity,transform] duration-150 cursor-pointer"
                  >
                    {t("playersWallPostBtn")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>

      {/* Attachment context menu */}
      {activePopover === "attach" && (
        <FixedMenu
          key="attach"
          ref={popoverMenuRef}
          anchorRef={attachBtnRef}
          align="left"
          aria-label={t("playersChatAttachments")}
          className="z-[60] min-w-[176px]"
        >
          <button
            role="menuitem"
            type="button"
            disabled={
              activeImages.length >= MAX_POST_IMAGES &&
              videoUploadProgress !== null
            }
            onClick={() => {
              setActivePopover(null);
              mediaInputRef.current?.click();
            }}
            className={MENU_ITEM}
          >
            <MenuIcon.ImagePlus className="text-(color:--text-muted)" />
            <span className="flex-1">{t("playersWallAttachMedia")}</span>
            {mediaCount > 0 && (
              <span className="text-[11px] font-mono tabular-nums text-(color:--text-muted)">
                {mediaCount}
              </span>
            )}
          </button>
          <button
            role="menuitem"
            type="button"
            onClick={() => setActivePopover("packs")}
            className={MENU_ITEM}
          >
            <MenuIcon.Layers className="text-(color:--text-muted)" />
            <span className="flex-1">{t("playersWallAttachPack")}</span>
            {postPackId !== null ? (
              <Check className="!w-3.5 !h-3.5 text-accent-text" />
            ) : (
              <ChevronRight className="!w-3.5 !h-3.5 text-(color:--text-muted)" />
            )}
          </button>
        </FixedMenu>
      )}

      {/* Modpack picker sub-menu */}
      {activePopover === "packs" && (
        <FixedMenu
          key="packs"
          ref={popoverMenuRef}
          anchorRef={attachBtnRef}
          align="left"
          aria-label={t("playersWallAttachPack")}
          className="z-[60] !w-[264px]"
        >
          <button
            type="button"
            onClick={() => setActivePopover("attach")}
            className="w-full px-2 py-1.5 mb-0.5 rounded-lg flex items-center gap-1.5 text-[12px] font-medium text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.065] transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
            <span>{t("playersWallAttachPack")}</span>
          </button>
          <div className="h-px bg-(--border-subtle) mx-1 mb-1" />
          {attachablePacks.length === 0 ? (
            <p className="px-2.5 py-2 text-[12px] text-(color:--text-muted)">
              {t("playersChatAttachmentsEmptyPacks")}
            </p>
          ) : (
            <ScrollArea
              className="max-h-[212px]"
              viewportClassName="max-h-[212px] pr-2"
              contentClassName="space-y-0.5"
              trackInset={6}
            >
              {attachablePacks.map((pack) => {
                const selected = postPackId === pack.id;
                return (
                  <button
                    role="menuitem"
                    key={pack.id}
                    type="button"
                    onClick={() => {
                      selectStagedPack(selected ? null : pack.id);
                      setActivePopover(null);
                    }}
                    className={`w-full px-2 py-1.5 rounded-[8px] flex items-center gap-2 text-left transition-colors cursor-pointer ${
                      selected
                        ? "bg-accent/14 text-(color:--text-primary)"
                        : "hover:bg-ink/[0.065] text-(color:--text-primary)"
                    }`}
                  >
                    <InstanceAvatar
                      instance={{
                        name: pack.name,
                        loader: pack.loader,
                        iconAccent: pack.iconAccent,
                        iconData: pack.iconData,
                      }}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium truncate">
                        {pack.name}
                      </div>
                      <div className="text-[10.5px] font-mono text-(color:--text-muted) truncate">
                        {pack.mcVersion} · {pack.loader}
                      </div>
                    </div>
                    {selected && (
                      <Check className="w-3.5 h-3.5 text-accent-text shrink-0" />
                    )}
                  </button>
                );
              })}
            </ScrollArea>
          )}
        </FixedMenu>
      )}

      {/* Emoji picker popover */}
      {activePopover === "emoji" && (
        <FixedMenu
          key="emoji"
          ref={popoverMenuRef}
          anchorRef={emojiBtnRef}
          align="left"
          role="group"
          aria-label={t("playersWallEmoji")}
          onMouseDown={(e) => e.preventDefault()}
          className="z-[60] !w-[264px]"
        >
          <div className="grid grid-cols-8 gap-1 p-0.5">
            {EMOJI_PICKER_LIST.map((em) => (
              <button
                key={em}
                type="button"
                data-emoji-btn
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  editorRef.current?.insertText(em);
                }}
                className="w-7 h-7 rounded-[7px] hover:bg-ink/[0.1] flex items-center justify-center text-[15px] transition-transform hover:scale-110 cursor-pointer"
              >
                {em}
              </button>
            ))}
          </div>
        </FixedMenu>
      )}
    </>,
    document.body
  );
}
