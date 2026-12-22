import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent, Ref } from "react";
import { createPortal } from "react-dom";
import { TextBoldIcon } from "@solar-icons/react/linear/text-bold";
import { TextItalicIcon } from "@solar-icons/react/linear/text-italic";
import { TextUnderlineIcon } from "@solar-icons/react/linear/text-underline";
import { TextCrossIcon } from "@solar-icons/react/linear/text-cross";
import { TextAlignLeftIcon } from "@solar-icons/react/linear/text-align-left";
import { TextAlignCenterIcon } from "@solar-icons/react/linear/text-align-center";
import { TextAlignRightIcon } from "@solar-icons/react/linear/text-align-right";
import { ListUnorderedIcon } from "@solar-icons/react/linear/list-unordered";
import { ListOrderedIcon } from "@solar-icons/react/linear/list-ordered";
import { EraserIcon } from "@solar-icons/react/linear/eraser";
import { FixedMenu } from "@/shared/ui/FixedMenu";
import { useT } from "@/app/store";
import { MENU_ITEM } from "@/shared/ui/ui";
import { getFixedPoint } from "@/shared/zoom";
import { sanitizeWallPostHtml, WALL_POST_TEXT_LAYOUT, type WallPostText } from "./wallPostText";

export interface WallPostFormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeThrough: boolean;
  insertUnorderedList: boolean;
  insertOrderedList: boolean;
  justifyLeft: boolean;
  justifyCenter: boolean;
  justifyRight: boolean;
}

export const EMPTY_WALL_FORMAT_STATE: WallPostFormatState = {
  bold: false,
  italic: false,
  underline: false,
  strikeThrough: false,
  insertUnorderedList: false,
  insertOrderedList: false,
  justifyLeft: false,
  justifyCenter: false,
  justifyRight: false,
};

export interface WallPostEditorHandle {
  focusEnd: () => void;
  execFormat: (command: string) => void;
  insertText: (text: string) => void;
}

function queryCmdState(command: string): boolean {
  try {
    return document.queryCommandState(command);
  } catch {
    return false;
  }
}

function readFormatState(): WallPostFormatState {
  return {
    bold: queryCmdState("bold"),
    italic: queryCmdState("italic"),
    underline: queryCmdState("underline"),
    strikeThrough: queryCmdState("strikeThrough"),
    insertUnorderedList: queryCmdState("insertUnorderedList"),
    insertOrderedList: queryCmdState("insertOrderedList"),
    justifyLeft: queryCmdState("justifyLeft"),
    justifyCenter: queryCmdState("justifyCenter"),
    justifyRight: queryCmdState("justifyRight"),
  };
}

function formatStateEquals(a: WallPostFormatState, b: WallPostFormatState): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strikeThrough === b.strikeThrough &&
    a.insertUnorderedList === b.insertUnorderedList &&
    a.insertOrderedList === b.insertOrderedList &&
    a.justifyLeft === b.justifyLeft &&
    a.justifyCenter === b.justifyCenter &&
    a.justifyRight === b.justifyRight
  );
}

function JustifyIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M3 5h18M3 10h18M3 15h18M3 20h18" />
    </svg>
  );
}

const formatGroups = [
  [
    ["bold", "playersWallFormatBold", TextBoldIcon],
    ["italic", "playersWallFormatItalic", TextItalicIcon],
    ["underline", "playersWallFormatUnderline", TextUnderlineIcon],
    ["strikeThrough", "playersWallFormatStrike", TextCrossIcon],
  ],
  [
    ["justifyLeft", "playersWallFormatLeft", TextAlignLeftIcon],
    ["justifyCenter", "playersWallFormatCenter", TextAlignCenterIcon],
    ["justifyRight", "playersWallFormatRight", TextAlignRightIcon],
    ["justifyFull", "playersWallFormatJustify", JustifyIcon],
  ],
  [
    ["insertUnorderedList", "playersWallFormatBullets", ListUnorderedIcon],
    ["insertOrderedList", "playersWallFormatNumbered", ListOrderedIcon],
    ["removeFormat", "playersWallFormatClear", EraserIcon],
  ],
] as const;

interface WallPostEditorProps {
  ref?: Ref<WallPostEditorHandle>;
  value: WallPostText;
  onChange: (value: WallPostText) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  onPaste?: (event: ClipboardEvent<HTMLDivElement>) => void;
  onFormatStateChange?: (state: WallPostFormatState) => void;
  placeholder: string;
  className: string;
  autoFocus?: boolean;
  allowAlign?: boolean;
}

export function WallPostEditor({
  ref,
  value,
  onChange,
  onSubmit,
  onCancel,
  onPaste,
  onFormatStateChange,
  placeholder,
  className,
  autoFocus,
  allowAlign = true,
}: WallPostEditorProps) {
  const { t } = useT();
  const editorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const lastInput = useRef<WallPostText | null>(null);
  const menuRange = useRef<Range | null>(null);
  const savedRange = useRef<Range | null>(null);
  const lastFormatState = useRef<WallPostFormatState>(EMPTY_WALL_FORMAT_STATE);
  const [menu, setMenu] = useState<{ x: number; y: number; focusFirst: boolean } | null>(null);
  const [hasListBlock, setHasListBlock] = useState(false);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || value === lastInput.current) return;
    const html = sanitizeWallPostHtml(value.formattedHtml);
    if (html) editor.innerHTML = html;
    else editor.innerText = value.text;
    setHasListBlock(Boolean(editor.querySelector("ul, ol")));
    lastInput.current = value;
  }, [value]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!autoFocus || !editor) return;
    editor.focus({ preventScroll: true });
    window.getSelection()?.collapse(editor, editor.childNodes.length);
  }, [autoFocus]);

  useLayoutEffect(() => {
    if (menu?.focusFirst) menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);

  const readInput = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    setHasListBlock(Boolean(editor.querySelector("ul, ol")));
    const text = editor.innerText;
    const formattedHtml = text.trim() ? sanitizeWallPostHtml(editor.innerHTML) : null;
    if (lastInput.current?.text === text && lastInput.current.formattedHtml === formattedHtml) return;
    const next = { text, formattedHtml };
    lastInput.current = next;
    onChange(next);
  }, [onChange]);

  const emitFormatState = useCallback(() => {
    if (!onFormatStateChange) return;
    const editor = editorRef.current;
    const selection = window.getSelection();
    const inside = Boolean(
      editor &&
      selection?.rangeCount &&
      editor.contains(selection.getRangeAt(0).commonAncestorContainer)
    );
    const next = inside ? readFormatState() : EMPTY_WALL_FORMAT_STATE;
    if (!formatStateEquals(lastFormatState.current, next)) {
      lastFormatState.current = next;
      onFormatStateChange(next);
    }
  }, [onFormatStateChange]);

  const saveCurrentRange = useCallback(() => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
      savedRange.current = range.cloneRange();
    }
  }, []);

  useEffect(() => {
    if (!onFormatStateChange && !ref) return;
    const onSelectionChange = () => {
      saveCurrentRange();
      emitFormatState();
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [onFormatStateChange, ref, saveCurrentRange, emitFormatState]);

  const restoreRange = useCallback((rangeRef: { current: Range | null }) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus({ preventScroll: true });
    const selection = window.getSelection();
    if (!selection) return;
    const activeRange = selection.rangeCount ? selection.getRangeAt(0) : null;
    if (activeRange && editor.contains(activeRange.commonAncestorContainer)) {
      return;
    }
    const stored = rangeRef.current;
    if (stored && editor.contains(stored.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(stored);
    } else {
      selection.collapse(editor, editor.childNodes.length);
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focusEnd: () => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.focus({ preventScroll: true });
        const selection = window.getSelection();
        if (selection) {
          selection.collapse(editor, editor.childNodes.length);
          saveCurrentRange();
        }
        emitFormatState();
      },
      execFormat: (command: string) => {
        restoreRange(savedRange);
        document.execCommand(command);
        saveCurrentRange();
        readInput();
        emitFormatState();
      },
      insertText: (text: string) => {
        restoreRange(savedRange);
        document.execCommand("insertText", false, text);
        saveCurrentRange();
        readInput();
        emitFormatState();
      },
    }),
    [restoreRange, saveCurrentRange, readInput, emitFormatState]
  );

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    const onScroll = (event: Event) => {
      if (event.target !== menuRef.current) close();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const restoreSelection = () => {
    const editor = editorRef.current;
    editor?.focus({ preventScroll: true });
    const selection = window.getSelection();
    const range = menuRange.current;
    if (!editor || !selection || !range || !editor.contains(range.commonAncestorContainer)) return;
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const openMenu = (editor: HTMLDivElement, point?: { clientX: number; clientY: number }) => {
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (range && editor.contains(range.commonAncestorContainer)) {
      menuRange.current = range.cloneRange();
    } else {
      menuRange.current = document.createRange();
      menuRange.current.selectNodeContents(editor);
      menuRange.current.collapse(false);
    }

    const anchor = (range && editor.contains(range.commonAncestorContainer)
      ? range.getClientRects()[0]
      : null) ?? editor.getBoundingClientRect();
    setMenu({
      ...getFixedPoint(point ?? { clientX: anchor.left, clientY: anchor.bottom }),
      focusFirst: !point,
    });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && menu) {
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      restoreSelection();
    } else if (menu && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const buttons = Array.from(menuRef.current?.querySelectorAll("button") ?? []);
      const current = buttons.findIndex((button) => button === document.activeElement);
      const next = event.key === "ArrowDown"
        ? (current + 1) % buttons.length
        : (current <= 0 ? buttons.length - 1 : current - 1);
      buttons[next]?.focus();
    } else if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      setMenu(null);
      onSubmit();
    }
  };

  return (
    <>
      <div
        ref={editorRef}
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder}
        aria-placeholder={placeholder}
        data-placeholder={value.text.trim() || hasListBlock ? undefined : placeholder}
        className={`relative cursor-text select-text focus:outline-none before:pointer-events-none before:absolute before:text-(color:--text-muted) before:content-[attr(data-placeholder)] ${WALL_POST_TEXT_LAYOUT} ${className}`}
        onInput={() => {
          setMenu(null);
          saveCurrentRange();
          readInput();
          emitFormatState();
        }}
        onKeyUp={() => {
          saveCurrentRange();
          emitFormatState();
        }}
        onMouseUp={() => {
          saveCurrentRange();
          emitFormatState();
        }}
        onKeyDown={(event) => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault();
            openMenu(event.currentTarget);
            return;
          }
          handleKeyDown(event);
        }}
        onDrop={(event) => event.preventDefault()}
        onPaste={(event) => {
          onPaste?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
          saveCurrentRange();
          readInput();
          emitFormatState();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu(event.currentTarget, event.clientX || event.clientY ? event : undefined);
        }}
      />
      {menu && createPortal(
        <FixedMenu
          ref={menuRef}
          point={menu}
          role="group"
          aria-label={t("playersWallFormatText")}
          className="z-[70]"
          onMouseDown={(event) => event.preventDefault()}
          onKeyDown={handleKeyDown}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null);
          }}
        >
          {(allowAlign ? formatGroups : [formatGroups[0], formatGroups[2]]).map((group) => (
            <div key={group[0][0]} className="not-first:mt-1">
              {group.map(([command, label, Icon]) => (
                <button
                  key={command}
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => {
                    restoreSelection();
                    // The native editing command keeps the change in the editor's undo history.
                    document.execCommand(command);
                    saveCurrentRange();
                    readInput();
                    emitFormatState();
                    setMenu(null);
                  }}
                >
                  <span className="text-(color:--text-muted)"><Icon /></span>
                  {t(label)}
                </button>
              ))}
            </div>
          ))}
        </FixedMenu>,
        document.body
      )}
    </>
  );
}
