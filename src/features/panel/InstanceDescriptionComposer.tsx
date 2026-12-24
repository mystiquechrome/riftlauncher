import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useT } from "@/app/store";
import { getCssZoomFactor } from "@/shared/zoom";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { ScrollArea } from "@/shared/ui/ScrollArea";
import { Smile, X } from "@/shared/ui/icons";
import {
  EMPTY_WALL_FORMAT_STATE,
  WallPostEditor,
  type WallPostEditorHandle,
  type WallPostFormatState,
} from "@/features/players/WallPostEditor";
import {
  sanitizeWallPostHtml,
  type WallPostText,
} from "@/features/players/wallPostText";

const EXIT_DURATION_MS = 215;

const EMOJI_PICKER_LIST = [
  "😀", "😂", "😅", "😍", "😎", "🤔", "😢", "😡",
  "👍", "👎", "❤️", "🔥", "🎉", "👀", "💀", "🙏",
  "⚔️", "⛏️", "💎", "🛡️", "🏹", "🧱", "🌲", "📦",
];

type ComposerPhase = "closed" | "entering" | "open" | "closing" | "publishing";

interface InstanceDescriptionComposerProps {
  open: boolean;
  value: WallPostText;
  instanceName: string;
  onClose: () => void;
  onSave: (next: WallPostText) => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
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

function normalizeDescriptionValue(v: WallPostText): WallPostText {
  const text = v.text ?? "";
  const formattedHtml = text.trim() ? sanitizeWallPostHtml(v.formattedHtml) : null;
  return { text, formattedHtml };
}

export function InstanceDescriptionComposer({
  open,
  value,
  instanceName,
  onClose,
  onSave,
}: InstanceDescriptionComposerProps) {
  const { t } = useT();

  const [phase, setPhase] = useState<ComposerPhase>("closed");
  const [draft, setDraft] = useState<WallPostText>(() =>
    normalizeDescriptionValue(value)
  );
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [formatBarOpen, setFormatBarOpen] = useState(false);
  const [formatState, setFormatState] = useState<WallPostFormatState>(
    EMPTY_WALL_FORMAT_STATE
  );

  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const editorWrapRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<WallPostEditorHandle>(null);
  const emojiBtnRef = useRef<HTMLButtonElement>(null);
  const emojiPopoverRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
  const popoverDismissedOnPointerDownRef = useRef(false);
  const caretScrollRafRef = useRef<number | null>(null);
  const closingReasonRef = useRef<"cancel" | "save">("cancel");
  const exitTimerRef = useRef<number | null>(null);
  const enterRaf1Ref = useRef<number | null>(null);
  const enterRaf2Ref = useRef<number | null>(null);
  const initialSnapshotRef = useRef<WallPostText>(normalizeDescriptionValue(value));

  const cancelTimers = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    if (enterRaf1Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf1Ref.current);
      enterRaf1Ref.current = null;
    }
    if (enterRaf2Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf2Ref.current);
      enterRaf2Ref.current = null;
    }
    if (caretScrollRafRef.current !== null) {
      window.cancelAnimationFrame(caretScrollRafRef.current);
      caretScrollRafRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelTimers(), [cancelTimers]);

  // Drive silky mount / open / exit transitions matching WallPostComposer
  useEffect(() => {
    if (open) {
      cancelTimers();
      const snapshot = normalizeDescriptionValue(value);
      initialSnapshotRef.current = snapshot;
      setDraft(snapshot);
      setEmojiOpen(false);
      setFormatBarOpen(false);
      setFormatState(EMPTY_WALL_FORMAT_STATE);
      closingReasonRef.current = "cancel";

      if (prefersReducedMotion()) {
        setPhase("open");
        enterRaf1Ref.current = window.requestAnimationFrame(() => {
          enterRaf1Ref.current = null;
          editorRef.current?.focusEnd();
        });
        return;
      }

      setPhase("entering");
      enterRaf1Ref.current = window.requestAnimationFrame(() => {
        enterRaf1Ref.current = null;
        editorRef.current?.focusEnd();
        enterRaf2Ref.current = window.requestAnimationFrame(() => {
          enterRaf2Ref.current = null;
          setPhase("open");
        });
      });
      return;
    }

    setEmojiOpen(false);
    setPhase((current) => {
      if (current === "closed") return "closed";
      return closingReasonRef.current === "save" ? "publishing" : "closing";
    });
  }, [open, cancelTimers]);

  useEffect(() => {
    if (phase !== "closing" && phase !== "publishing") return;
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
    }
    const delay = prefersReducedMotion() ? 0 : EXIT_DURATION_MS;
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      closingReasonRef.current = "cancel";
      setPhase("closed");
    }, delay);
  }, [phase]);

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
      setDraft(next);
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

  // Escape handler while open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        if (emojiOpen) {
          setEmojiOpen(false);
          emojiBtnRef.current?.focus();
        } else {
          closingReasonRef.current = "cancel";
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, emojiOpen, onClose]);

  // Dismiss emoji popover on outside pointerdown
  useEffect(() => {
    if (!emojiOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        emojiPopoverRef.current?.contains(target) ||
        emojiBtnRef.current?.contains(target)
      ) {
        return;
      }
      popoverDismissedOnPointerDownRef.current = true;
      const clearFlag = () => {
        popoverDismissedOnPointerDownRef.current = false;
      };
      window.addEventListener("pointerup", clearFlag, {
        once: true,
        capture: true,
      });
      window.addEventListener("pointercancel", clearFlag, {
        once: true,
        capture: true,
      });
      setEmojiOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [emojiOpen]);

  const normalizedDraft = normalizeDescriptionValue(draft);
  const isDirty =
    normalizedDraft.text.trim() !== initialSnapshotRef.current.text.trim() ||
    (normalizedDraft.formattedHtml ?? null) !==
      (initialSnapshotRef.current.formattedHtml ?? null);

  const handleSave = () => {
    if (phase === "publishing" || phase === "closing") return;
    closingReasonRef.current = "save";
    setEmojiOpen(false);
    onSave({
      text: normalizedDraft.text,
      formattedHtml: normalizedDraft.text.trim()
        ? normalizedDraft.formattedHtml
        : null,
    });
    onClose();
  };

  const handleRequestClose = () => {
    closingReasonRef.current = "cancel";
    setEmojiOpen(false);
    onClose();
  };

  const handleBackdropMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (popoverDismissedOnPointerDownRef.current || emojiOpen) {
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
    if (target.closest("button, a, [contenteditable]")) return;
    editorRef.current?.focusEnd();
  };

  if (phase === "closed") return null;

  const hasActiveFormat =
    formatState.bold ||
    formatState.italic ||
    formatState.underline ||
    formatState.strikeThrough ||
    formatState.insertUnorderedList ||
    formatState.insertOrderedList;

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
              aria-label={t("instanceDescriptionHint")}
              data-state={phase}
              onClick={(e) => e.stopPropagation()}
              className="wall-composer-card my-auto relative w-full max-w-[580px] rounded-[20px] flex flex-col"
            >
              {/* Main writing surface (grows naturally — identical to Profile WallPostComposer) */}
              <div
                onClick={handleBodyClick}
                className="px-4 pt-3.5 pb-3 flex flex-col cursor-text"
              >
                <div className="flex items-start gap-2.5">
                  <div ref={editorWrapRef} className="min-w-0 flex-1 flex flex-col">
                    <div className="mb-1 inline-flex items-center gap-1.5 text-[11px] text-(color:--text-muted) select-none">
                      <span>{t("instanceDescriptionHint")}</span>
                      <span className="opacity-45">·</span>
                      <span className="font-medium text-(color:--text-secondary) truncate">
                        {instanceName}
                      </span>
                    </div>
                    <WallPostEditor
                      ref={editorRef}
                      value={draft}
                      onChange={handleDraftChange}
                      onSubmit={handleSave}
                      onFormatStateChange={setFormatState}
                      allowAlign={false}
                      placeholder={t("instanceDescriptionPlaceholder")}
                      className="wall-composer-editor min-w-0 w-full bg-transparent text-[13.5px] text-(color:--text-primary) leading-relaxed pt-0.5 pr-1 min-h-[108px]"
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
              </div>

              {/* Collapsible text formatting bar (exact match to WallPostComposer) */}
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

              {/* Unified bottom action bar (exact match to WallPostComposer) */}
              <div className="wall-composer-toolbar px-3.5 py-2.5 border-t border-(--border-subtle) flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 min-w-0">
                  {/* Emoji picker */}
                  <button
                    ref={emojiBtnRef}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setEmojiOpen((v) => !v)}
                    title={t("playersWallEmoji")}
                    aria-label={t("playersWallEmoji")}
                    aria-expanded={emojiOpen}
                    className={`w-8 h-8 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer ${
                      emojiOpen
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
                      setEmojiOpen(false);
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

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={!isDirty && phase === "open"}
                    className="h-8 px-3.5 rounded-xl bg-accent hover:bg-accent-hover active:scale-[0.97] disabled:opacity-45 disabled:active:scale-100 text-on-accent btn-bevel text-[12px] leading-none font-semibold inline-flex items-center justify-center transition-[background-color,opacity,transform] duration-150 cursor-pointer"
                  >
                    {t("save")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>

      {/* Emoji picker popover */}
      {emojiOpen && (
        <FixedMenu
          ref={emojiPopoverRef}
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
