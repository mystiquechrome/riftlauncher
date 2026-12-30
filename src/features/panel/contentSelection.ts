import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

interface ContentSelection {
  files: Set<string>;
  anchor: string | null;
  action: "select" | "deselect";
}

const emptySelection: ContentSelection = {
  files: new Set(),
  anchor: null,
  action: "select",
};

export function toggleContentSelection(
  selection: ContentSelection,
  visible: readonly { fileName: string }[],
  fileName: string,
  shiftKey: boolean
): ContentSelection {
  let range = [fileName];
  if (shiftKey && selection.anchor) {
    const start = visible.findIndex((entry) => entry.fileName === selection.anchor);
    const end = visible.findIndex((entry) => entry.fileName === fileName);
    if (start >= 0 && end >= 0) {
      range = visible.slice(Math.min(start, end), Math.max(start, end) + 1)
        .map((entry) => entry.fileName);
    }
  }

  const files = new Set(selection.files);
  const deselect = range.every((name) => files.has(name)) ||
    (selection.action === "deselect" && range.some((name) => files.has(name)));

  for (const name of range) {
    if (deselect) files.delete(name);
    else files.add(name);
  }
  return { files, anchor: fileName, action: deselect ? "deselect" : "select" };
}

export function usePackSelection(
  visible: readonly { fileName: string }[],
  onSelectionChange?: () => void
) {
  const [selection, setSelection] = useState(emptySelection);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  const didDrag = useRef(false);

  useEffect(() => () => dragCleanup.current?.(), [visible]);
  const clear = useCallback(() => setSelection(emptySelection), []);

  const toggle = (fileName: string, shiftKey: boolean) => {
    onSelectionChange?.();
    setSelection((current) => toggleContentSelection(current, visible, fileName, shiftKey));
  };

  const toggleAllVisible = () => {
    onSelectionChange?.();
    setSelection((current) => {
      const files = new Set(current.files);
      const allSelected = visible.every(({ fileName }) => files.has(fileName));
      for (const { fileName } of visible) {
        if (allSelected) files.delete(fileName);
        else files.add(fileName);
      }
      return { ...current, files, action: allSelected ? "deselect" : "select" };
    });
  };

  const applyFileChanges = (changes: ReadonlyMap<string, string | null>) => {
    setSelection((current) => {
      const files = new Set<string>();
      for (const name of current.files) {
        const updated = changes.has(name) ? changes.get(name) : name;
        if (updated != null) files.add(updated);
      }
      const { anchor } = current;
      return {
        ...current,
        files,
        anchor: anchor && changes.has(anchor) ? changes.get(anchor) ?? null : anchor,
      };
    });
  };

  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    dragCleanup.current?.();
    didDrag.current = false;

    const target = event.target as Element;
    const button = target.closest("button");
    const card = target.closest<HTMLElement>("[data-pack-card]");
    if (!card || (button && !button.hasAttribute("data-pack-details"))) return;

    const cards = Array.from(event.currentTarget.children);
    const start = cards.indexOf(card);
    if (start < 0) return;

    const initialFiles = selection.files;
    const startItem = visible[start];
    const dragAction: "select" | "deselect" =
      startItem && initialFiles.has(startItem.fileName) ? "deselect" : "select";
    const startX = event.clientX;
    const startY = event.clientY;
    let x = startX;
    let y = startY;
    let end = -1;
    let frame = 0;

    const updateRange = () => {
      const viewport = viewportRef.current?.getBoundingClientRect();
      if (!viewport) return;
      const pointerY = Math.max(viewport.top, Math.min(viewport.bottom, y));
      let closest = start;
      let distance = Infinity;
      cards.forEach((element, index) => {
        const rect = element.getBoundingClientRect();
        const dx = Math.max(rect.left - x, x - rect.right, 0);
        const dy = Math.max(rect.top - pointerY, pointerY - rect.bottom, 0);
        const score = dx * dx + dy * dy;
        if (score < distance) {
          closest = index;
          distance = score;
        }
      });
      if (closest === end) return;
      end = closest;

      const files = new Set(initialFiles);
      for (const { fileName } of visible.slice(Math.min(start, end), Math.max(start, end) + 1)) {
        if (dragAction === "deselect") files.delete(fileName);
        else files.add(fileName);
      }
      setSelection({ files, anchor: visible[end].fileName, action: dragAction });
    };

    const scroll = () => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const { top, bottom } = viewport.getBoundingClientRect();
      const delta = Math.max(0, y - (bottom - 24)) - Math.max(0, (top + 24) - y);
      if (delta) {
        const previous = viewport.scrollTop;
        viewport.scrollTop += Math.sign(delta) * Math.max(3, Math.min(14, Math.abs(delta) / 4));
        if (viewport.scrollTop !== previous) updateRange();
      }
      frame = window.requestAnimationFrame(scroll);
    };

    const move = (mouse: MouseEvent) => {
      if (!(mouse.buttons & 1)) {
        cleanup();
        return;
      }
      x = mouse.clientX;
      y = mouse.clientY;
      if (!didDrag.current) {
        if (Math.hypot(x - startX, y - startY) < 5) return;
        didDrag.current = true;
        onSelectionChange?.();
        frame = window.requestAnimationFrame(scroll);
      }
      updateRange();
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", cleanup);
      window.removeEventListener("blur", cleanup);
      window.cancelAnimationFrame(frame);
      dragCleanup.current = null;
    };

    dragCleanup.current = cleanup;
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", cleanup);
    window.addEventListener("blur", cleanup);
  };

  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.detail > 0 && didDrag.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const target = event.target as Element;
    const fileName = target.closest<HTMLElement>("[data-pack-card]")?.dataset.packCard;
    const button = target.closest("button");
    if (!fileName) return;
    if (button && !(event.shiftKey && button.hasAttribute("data-pack-details"))) return;
    event.stopPropagation();
    toggle(fileName, event.shiftKey);
  };

  return {
    files: selection.files,
    viewportRef,
    toggle,
    toggleAllVisible,
    clear,
    applyFileChanges,
    handleMouseDown,
    handleClickCapture,
  };
}
