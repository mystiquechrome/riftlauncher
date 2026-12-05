import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/app/store";
import { MENU_DIVIDER, MENU_ITEM, POPOVER_SURFACE } from "@/shared/ui/ui";
import { getFixedMenuCoords } from "@/shared/zoom";
import { sanitizeWallPostHtml, WALL_POST_TEXT_LAYOUT, type WallPostText } from "./wallPostText";

const formatGroups = [
  [
    ["bold", "playersWallFormatBold"],
    ["italic", "playersWallFormatItalic"],
    ["underline", "playersWallFormatUnderline"],
    ["strikeThrough", "playersWallFormatStrike"],
  ],
  [
    ["justifyLeft", "playersWallFormatLeft"],
    ["justifyCenter", "playersWallFormatCenter"],
    ["justifyRight", "playersWallFormatRight"],
    ["justifyFull", "playersWallFormatJustify"],
  ],
  [
    ["insertUnorderedList", "playersWallFormatBullets"],
    ["insertOrderedList", "playersWallFormatNumbered"],
    ["removeFormat", "playersWallFormatClear"],
  ],
] as const;

interface WallPostEditorProps {
  value: WallPostText;
  onChange: (value: WallPostText) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  onPaste?: (event: ClipboardEvent<HTMLDivElement>) => void;
  placeholder: string;
  className: string;
  autoFocus?: boolean;
}

export function WallPostEditor({
  value,
  onChange,
  onSubmit,
  onCancel,
  onPaste,
  placeholder,
  className,
  autoFocus,
}: WallPostEditorProps) {
  const { t } = useT();
  const editorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const lastInput = useRef<WallPostText | null>(null);
  const menuRange = useRef<Range | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; focusFirst: boolean } | null>(null);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || value === lastInput.current) return;
    const html = sanitizeWallPostHtml(value.formattedHtml);
    if (html) editor.innerHTML = html;
    else editor.innerText = value.text;
    lastInput.current = value;
  }, [value]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!autoFocus || !editor) return;
    editor.focus();
    window.getSelection()?.collapse(editor, editor.childNodes.length);
  }, [autoFocus]);

  useLayoutEffect(() => {
    if (menu?.focusFirst) menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);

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

  const readInput = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const text = editor.innerText;
    const formattedHtml = text.trim() ? sanitizeWallPostHtml(editor.innerHTML) : null;
    if (lastInput.current?.text === text && lastInput.current.formattedHtml === formattedHtml) return;
    const next = { text, formattedHtml };
    lastInput.current = next;
    onChange(next);
  };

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
      ...getFixedMenuCoords(point ?? { clientX: anchor.left, clientY: anchor.bottom }, 216, 336),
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
        data-placeholder={value.text.trim() ? undefined : placeholder}
        className={`relative cursor-text select-text focus:outline-none before:pointer-events-none before:absolute before:text-(color:--text-muted) before:content-[attr(data-placeholder)] ${WALL_POST_TEXT_LAYOUT} ${className}`}
        onInput={() => {
          setMenu(null);
          readInput();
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
          readInput();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu(event.currentTarget, event.clientX || event.clientY ? event : undefined);
        }}
      />
      {menu && createPortal(
        <div
          ref={menuRef}
          role="group"
          aria-label={t("playersWallFormatText")}
          className={`fixed z-100 w-[216px] max-h-[calc(100vh-20px)] overflow-y-auto ${POPOVER_SURFACE}`}
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(event) => event.preventDefault()}
          onKeyDown={handleKeyDown}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null);
          }}
        >
          {formatGroups.map((group, index) => (
            <div key={group[0][0]}>
              {index > 0 && <div className={MENU_DIVIDER} />}
              {group.map(([command, label]) => (
                <button
                  key={command}
                  type="button"
                  className={`${MENU_ITEM} min-h-7`}
                  onClick={() => {
                    restoreSelection();
                    // The native editing command keeps the change in the editor's undo history.
                    document.execCommand(command);
                    readInput();
                    setMenu(null);
                  }}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
