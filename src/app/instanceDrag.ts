import { create } from "zustand";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { translate } from "@/shared/i18n";
import { useLauncherStore } from "@/app/store";
import { isInstancesSectionMode } from "@/app/NavRail";
import { useSocialStore } from "@/features/players/socialStore";
import { getFixedAnchorRect, getFixedPoint, getFixedViewportSize } from "@/shared/zoom";
import type { Instance, PreparedDragExport } from "@/shared/types";

export type InstanceDropTarget =
  | { kind: "none" }
  | { kind: "reorder"; index: number }
  | { kind: "nav_players" }
  | { kind: "nav_instances" }
  | { kind: "friend_row"; friendId: string; username: string }
  | { kind: "chat_panel"; peerId: string; username: string }
  | { kind: "friend_profile"; friendId: string; username: string }
  | { kind: "outside_export" };

export interface PendingChatAttach {
  peerId: string;
  instance: Instance;
  seq: number;
}

interface InstanceDragState {
  draggingInstance: Instance | null;
  dragCardWidth: number;
  reorderFromIndex: number | null;
  reorderTargetIndex: number | null;
  hoverTarget: InstanceDropTarget;
  preparingExport: boolean;
  nativeDragActive: boolean;
  pendingChatAttach: PendingChatAttach | null;
  pendingShareModalInstance: Instance | null;

  clearPendingChatAttach: (seq: number) => void;
  closePendingShareModal: () => void;
}

export const useInstanceDragStore = create<InstanceDragState>((set) => ({
  draggingInstance: null,
  dragCardWidth: 196,
  reorderFromIndex: null,
  reorderTargetIndex: null,
  hoverTarget: { kind: "none" },
  preparingExport: false,
  nativeDragActive: false,
  pendingChatAttach: null,
  pendingShareModalInstance: null,

  clearPendingChatAttach: (seq) =>
    set((state) =>
      state.pendingChatAttach?.seq === seq
        ? { pendingChatAttach: null }
        : state
    ),

  closePendingShareModal: () => set({ pendingShareModalInstance: null }),
}));

export interface StartInstanceDragOptions {
  instance: Instance;
  event: React.PointerEvent<HTMLElement>;
  canReorder: boolean;
  orderedIds: string[];
  fromIndex: number;
  viewportEl: HTMLDivElement | null;
  rowHeight?: number;
  rowGap?: number;
  onCommitReorder: (nextOrderedIds: string[]) => void;
}

interface ActiveDragSession {
  pointerId: number;
  instance: Instance;
  startClientX: number;
  startClientY: number;
  offsetX: number;
  offsetY: number;
  cardWidth: number;
  rowHeight: number;
  rowStride: number;
  canReorder: boolean;
  orderedIds: string[];
  fromIndex: number;
  viewportEl: HTMLDivElement | null;
  listContentTop: number;
  sidebarRect: { left: number; right: number; top: number; bottom: number } | null;
  onCommitReorder: (nextOrderedIds: string[]) => void;

  started: boolean;
  lastClientX: number;
  lastClientY: number;
  pointerDown: boolean;

  // Background drag-out export preparation
  preparedExport: PreparedDragExport | null;
  exportError: string | null;
  exportInFlight: boolean;
  pendingNativeHandoff: boolean;
  handoffStarted: boolean;
  iconPngBase64: string | null;

  // Spring-load dwell timers
  dwellKey: string | null;
  dwellTimer: number | null;
  autoScrollRaf: number | null;
}

const DRAG_THRESHOLD_PX = 5;
const NAV_SPRING_DELAY_MS = 300;
const FRIEND_CHAT_SPRING_DELAY_MS = 450;
const EDGE_EXPORT_MARGIN_PX = 1;

let activeSession: ActiveDragSession | null = null;
let ghostElement: HTMLDivElement | null = null;
let lastDragEndedAt = 0;
let suppressClickTimer: number | null = null;

export function registerInstanceDragGhost(el: HTMLDivElement | null): void {
  ghostElement = el;
  if (el && activeSession?.started) {
    positionGhostElement(activeSession.lastClientX, activeSession.lastClientY);
  }
}

export function wasInstanceRecentlyDragged(): boolean {
  return performance.now() - lastDragEndedAt < 250;
}

function positionGhostElement(clientX: number, clientY: number): void {
  if (!ghostElement || !activeSession) return;
  const pt = getFixedPoint({ clientX, clientY });
  const x = pt.x - activeSession.offsetX;
  const y = pt.y - activeSession.offsetY;
  ghostElement.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function clearDwellTimer(session: ActiveDragSession): void {
  if (session.dwellTimer !== null) {
    window.clearTimeout(session.dwellTimer);
    session.dwellTimer = null;
  }
  session.dwellKey = null;
}

function stopAutoScroll(session: ActiveDragSession): void {
  if (session.autoScrollRaf !== null) {
    window.cancelAnimationFrame(session.autoScrollRaf);
    session.autoScrollRaf = null;
  }
}

function renderInstanceDragIconPng(instance: Instance): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const size = 64;
      const radius = 15;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(null);
        return;
      }

      const drawRoundedRect = (
        x: number,
        y: number,
        w: number,
        h: number,
        r: number
      ) => {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      };

      const finishFallback = () => {
        ctx.clearRect(0, 0, size, size);
        ctx.save();
        drawRoundedRect(2, 2, size - 4, size - 4, radius);
        ctx.clip();

        const grad = ctx.createLinearGradient(0, 0, size, size);
        grad.addColorStop(0, instance.iconAccent || "#4ade80");
        grad.addColorStop(1, "#1e2024");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);

        ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
        ctx.font = "700 28px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const initial = (instance.name.trim()[0] || "R").toUpperCase();
        ctx.fillText(initial, size / 2, size / 2 + 1);
        ctx.restore();

        drawRoundedRect(2.5, 2.5, size - 5, size - 5, radius);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        resolve(canvas.toDataURL("image/png"));
      };

      if (instance.iconData) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            ctx.clearRect(0, 0, size, size);
            ctx.save();
            drawRoundedRect(2, 2, size - 4, size - 4, radius);
            ctx.clip();
            ctx.drawImage(img, 2, 2, size - 4, size - 4);
            ctx.restore();

            drawRoundedRect(2.5, 2.5, size - 5, size - 5, radius);
            ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
            ctx.lineWidth = 1.5;
            ctx.stroke();
            resolve(canvas.toDataURL("image/png"));
          } catch {
            finishFallback();
          }
        };
        img.onerror = () => finishFallback();
        img.src = instance.iconData;
        return;
      }

      finishFallback();
    } catch {
      resolve(null);
    }
  });
}

function scheduleClickSuppression(): void {
  lastDragEndedAt = performance.now();
  const blockClick = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
  };
  window.addEventListener("click", blockClick, true);
  if (suppressClickTimer !== null) {
    window.clearTimeout(suppressClickTimer);
  }
  suppressClickTimer = window.setTimeout(() => {
    window.removeEventListener("click", blockClick, true);
    suppressClickTimer = null;
  }, 180);
}

function cleanupSession(suppressClick: boolean): void {
  const session = activeSession;
  if (!session) return;
  activeSession = null;

  clearDwellTimer(session);
  stopAutoScroll(session);

  window.removeEventListener("pointermove", handleWindowPointerMove, true);
  window.removeEventListener("pointerup", handleWindowPointerUp, true);
  window.removeEventListener("pointercancel", handleWindowPointerCancel, true);
  window.removeEventListener("keydown", handleWindowKeyDown, true);
  document.documentElement.removeEventListener(
    "pointerleave",
    handleDocumentPointerLeave
  );
  document.documentElement.classList.remove("rift-instance-dragging");

  if (suppressClick && session.started) {
    scheduleClickSuppression();
  }

  useInstanceDragStore.setState({
    draggingInstance: null,
    reorderFromIndex: null,
    reorderTargetIndex: null,
    hoverTarget: { kind: "none" },
    preparingExport: false,
  });
}

function handoffToNativeFileDrag(session: ActiveDragSession): void {
  if (session.handoffStarted || !session.preparedExport) return;
  session.handoffStarted = true;
  session.pendingNativeHandoff = false;

  const exportInfo = session.preparedExport;
  const iconPng = session.iconPngBase64;

  // Tear down DOM drag ghost immediately so the OS native drag preview takes over cleanly
  cleanupSession(true);
  useInstanceDragStore.setState({ nativeDragActive: true });

  void riftApi
    .startFileDrag(exportInfo.filePath, iconPng)
    .then((outcome) => {
      if (outcome === "dropped") {
        const lang = useLauncherStore.getState().language;
        useLauncherStore
          .getState()
          .pushToast(
            `${translate(lang, "exportMrpackSuccess")} ${exportInfo.fileName}`
          );
      }
    })
    .catch((err) => {
      useLauncherStore.getState().pushToast(err, "error");
    })
    .finally(() => {
      useInstanceDragStore.setState({ nativeDragActive: false });
    });
}

function isPointerOutsideWindow(clientX: number, clientY: number): boolean {
  return (
    clientX <= EDGE_EXPORT_MARGIN_PX ||
    clientY <= EDGE_EXPORT_MARGIN_PX ||
    clientX >= window.innerWidth - EDGE_EXPORT_MARGIN_PX ||
    clientY >= window.innerHeight - EDGE_EXPORT_MARGIN_PX
  );
}

function detectDomDropTarget(
  clientX: number,
  clientY: number
): InstanceDropTarget {
  const elements = document.elementsFromPoint(clientX, clientY);
  for (const el of elements) {
    const targetEl = (el as HTMLElement).closest?.("[data-drop-target]") as
      | HTMLElement
      | null;
    if (!targetEl) continue;

    const kind = targetEl.getAttribute("data-drop-target");
    if (kind === "nav-players") {
      return { kind: "nav_players" };
    }
    if (kind === "nav-instances") {
      return { kind: "nav_instances" };
    }
    if (kind === "friend-row") {
      const friendId = targetEl.getAttribute("data-friend-id");
      const username = targetEl.getAttribute("data-friend-username") ?? "";
      if (friendId) {
        return { kind: "friend_row", friendId, username };
      }
    }
    if (kind === "chat-panel") {
      const peerId = targetEl.getAttribute("data-peer-id");
      const username = targetEl.getAttribute("data-peer-username") ?? "";
      if (peerId) {
        return { kind: "chat_panel", peerId, username };
      }
    }
    if (kind === "friend-profile") {
      const friendId = targetEl.getAttribute("data-friend-id");
      const username = targetEl.getAttribute("data-friend-username") ?? "";
      if (friendId) {
        return { kind: "friend_profile", friendId, username };
      }
    }
  }
  return { kind: "none" };
}

function computeReorderTargetIndex(
  session: ActiveDragSession,
  clientX: number,
  clientY: number
): number | null {
  if (!session.canReorder || !session.viewportEl || !session.viewportEl.isConnected) {
    return null;
  }
  const panelMode = useLauncherStore.getState().panelMode;
  if (!isInstancesSectionMode(panelMode)) {
    return null;
  }

  const vpRect = getFixedAnchorRect(session.viewportEl);
  const pt = getFixedPoint({ clientX, clientY });
  const viewportSize = getFixedViewportSize();

  if (
    pt.x < vpRect.left - 8 ||
    pt.x > vpRect.right + 28 ||
    pt.y < 0 ||
    pt.y > viewportSize.height
  ) {
    return null;
  }

  const cardCenterY =
    pt.y -
    session.offsetY +
    session.rowHeight / 2 -
    vpRect.top +
    session.viewportEl.scrollTop -
    session.listContentTop;

  const rawIdx = Math.floor(cardCenterY / session.rowStride);
  return Math.max(0, Math.min(session.orderedIds.length - 1, rawIdx));
}

function updateAutoScroll(session: ActiveDragSession): void {
  const vp = session.viewportEl;
  const panelMode = useLauncherStore.getState().panelMode;
  if (!vp || !vp.isConnected || !isInstancesSectionMode(panelMode)) {
    stopAutoScroll(session);
    return;
  }

  const vpRect = getFixedAnchorRect(vp);
  const pt = getFixedPoint({
    clientX: session.lastClientX,
    clientY: session.lastClientY,
  });

  const inSidebarX = pt.x >= vpRect.left - 8 && pt.x <= vpRect.right + 28;
  const edgeZone = 34;
  let delta = 0;

  if (inSidebarX) {
    if (pt.y < vpRect.top + edgeZone && pt.y >= vpRect.top - 24) {
      const ratio = Math.min(1, (vpRect.top + edgeZone - pt.y) / edgeZone);
      delta = -Math.max(2, Math.round(ratio * 10));
    } else if (pt.y > vpRect.bottom - edgeZone && pt.y <= vpRect.bottom + 24) {
      const ratio = Math.min(1, (pt.y - (vpRect.bottom - edgeZone)) / edgeZone);
      delta = Math.max(2, Math.round(ratio * 10));
    }
  }

  if (delta === 0) {
    stopAutoScroll(session);
    return;
  }

  if (session.autoScrollRaf === null) {
    const step = () => {
      if (activeSession !== session || !session.started || !session.viewportEl?.isConnected) {
        session.autoScrollRaf = null;
        return;
      }
      const prev = session.viewportEl.scrollTop;
      session.viewportEl.scrollTop += delta;
      if (session.viewportEl.scrollTop !== prev) {
        const nextIdx = computeReorderTargetIndex(
          session,
          session.lastClientX,
          session.lastClientY
        );
        if (nextIdx !== null) {
          const cur = useInstanceDragStore.getState().reorderTargetIndex;
          if (cur !== nextIdx) {
            useInstanceDragStore.setState({
              reorderTargetIndex: nextIdx,
              hoverTarget: { kind: "reorder", index: nextIdx },
            });
          }
        }
      }
      session.autoScrollRaf = window.requestAnimationFrame(step);
    };
    session.autoScrollRaf = window.requestAnimationFrame(step);
  }
}

function scheduleDwellAction(
  session: ActiveDragSession,
  target: InstanceDropTarget
): void {
  const key =
    target.kind === "nav_players"
      ? "nav_players"
      : target.kind === "nav_instances"
        ? "nav_instances"
        : target.kind === "friend_row"
          ? `friend_row:${target.friendId}`
          : null;

  if (!key) {
    clearDwellTimer(session);
    return;
  }

  if (session.dwellKey === key) return;
  clearDwellTimer(session);
  session.dwellKey = key;

  if (target.kind === "nav_players") {
    const mode = useLauncherStore.getState().panelMode;
    if (mode === "players") return;
    session.dwellTimer = window.setTimeout(() => {
      if (activeSession !== session || !session.started) return;
      session.dwellTimer = null;
      useLauncherStore.getState().setPanelMode("players");
    }, NAV_SPRING_DELAY_MS);
  } else if (target.kind === "nav_instances") {
    const mode = useLauncherStore.getState().panelMode;
    if (isInstancesSectionMode(mode)) return;
    session.dwellTimer = window.setTimeout(() => {
      if (activeSession !== session || !session.started) return;
      session.dwellTimer = null;
      useLauncherStore.getState().setPanelMode("overview");
    }, NAV_SPRING_DELAY_MS);
  } else if (target.kind === "friend_row") {
    const social = useSocialStore.getState();
    if (social.selectedPlayerId === target.friendId && social.subView === "chat") {
      return;
    }
    const friendId = target.friendId;
    session.dwellTimer = window.setTimeout(() => {
      if (activeSession !== session || !session.started) return;
      session.dwellTimer = null;
      useSocialStore.getState().openPlayerChat(friendId);
    }, FRIEND_CHAT_SPRING_DELAY_MS);
  }
}

function triggerOutsideExport(session: ActiveDragSession): void {
  if (!isTauriRuntime() || session.handoffStarted) return;

  clearDwellTimer(session);
  stopAutoScroll(session);

  if (session.preparedExport) {
    handoffToNativeFileDrag(session);
    return;
  }

  session.pendingNativeHandoff = true;
  useInstanceDragStore.setState({
    reorderTargetIndex: null,
    hoverTarget: { kind: "outside_export" },
    preparingExport: session.exportInFlight,
  });

  if (!session.exportInFlight && session.exportError) {
    useLauncherStore.getState().pushToast(session.exportError, "error");
    cleanupSession(true);
  }
}

function updateHoverState(
  session: ActiveDragSession,
  clientX: number,
  clientY: number
): void {
  positionGhostElement(clientX, clientY);

  // 1. Exiting the app window -> hand off to native OS file drag (.mrpack export)
  if (isTauriRuntime() && isPointerOutsideWindow(clientX, clientY)) {
    triggerOutsideExport(session);
    return;
  }

  // Pointer returned inside window while export was still preparing
  if (session.pendingNativeHandoff) {
    session.pendingNativeHandoff = false;
  }

  // 2. Explicit drop targets (NavRail Friends/Instances, friend rows, chat panel, friend profile)
  const domTarget = detectDomDropTarget(clientX, clientY);
  if (domTarget.kind !== "none") {
    stopAutoScroll(session);
    scheduleDwellAction(session, domTarget);
    const prev = useInstanceDragStore.getState();
    const targetChanged =
      prev.hoverTarget.kind !== domTarget.kind ||
      ("friendId" in prev.hoverTarget &&
        "friendId" in domTarget &&
        prev.hoverTarget.friendId !== domTarget.friendId) ||
      ("peerId" in prev.hoverTarget &&
        "peerId" in domTarget &&
        prev.hoverTarget.peerId !== domTarget.peerId);
    if (targetChanged || prev.reorderTargetIndex !== null || prev.preparingExport) {
      useInstanceDragStore.setState({
        reorderTargetIndex: null,
        hoverTarget: domTarget,
        preparingExport: false,
      });
    }
    return;
  }

  clearDwellTimer(session);

  // 3. Reorder inside VersionSidebar
  const reorderIdx = computeReorderTargetIndex(session, clientX, clientY);
  if (reorderIdx !== null) {
    updateAutoScroll(session);
    const prev = useInstanceDragStore.getState();
    if (
      prev.reorderTargetIndex !== reorderIdx ||
      prev.hoverTarget.kind !== "reorder" ||
      prev.preparingExport
    ) {
      useInstanceDragStore.setState({
        reorderTargetIndex: reorderIdx,
        hoverTarget: { kind: "reorder", index: reorderIdx },
        preparingExport: false,
      });
    }
    return;
  }

  stopAutoScroll(session);

  const prev = useInstanceDragStore.getState();
  if (prev.hoverTarget.kind !== "none" || prev.reorderTargetIndex !== null || prev.preparingExport) {
    useInstanceDragStore.setState({
      reorderTargetIndex: null,
      hoverTarget: { kind: "none" },
      preparingExport: false,
    });
  }
}

function activateDrag(session: ActiveDragSession): void {
  session.started = true;
  document.documentElement.classList.add("rift-instance-dragging");

  // Compute exact list content top offset for smooth reordering
  if (session.viewportEl) {
    const vpRect = getFixedAnchorRect(session.viewportEl);
    session.sidebarRect = {
      left: vpRect.left,
      right: vpRect.right,
      top: vpRect.top,
      bottom: vpRect.bottom,
    };
    const firstRow = session.viewportEl.querySelector<HTMLElement>(
      "[data-instance-row-id]"
    );
    if (firstRow) {
      const firstRect = getFixedAnchorRect(firstRow);
      session.listContentTop =
        firstRect.top - vpRect.top + session.viewportEl.scrollTop;
    } else {
      session.listContentTop = 0;
    }
  }

  useInstanceDragStore.setState({
    draggingInstance: session.instance,
    dragCardWidth: session.cardWidth,
    reorderFromIndex: session.canReorder ? session.fromIndex : null,
    reorderTargetIndex: session.canReorder ? session.fromIndex : null,
    hoverTarget: session.canReorder
      ? { kind: "reorder", index: session.fromIndex }
      : { kind: "none" },
    preparingExport: false,
  });

  // Pre-warm `.mrpack` export and PNG drag icon in the background so dragging outside is instant
  if (isTauriRuntime()) {
    session.exportInFlight = true;
    void renderInstanceDragIconPng(session.instance).then((png) => {
      if (activeSession === session) {
        session.iconPngBase64 = png;
      }
    });

    void riftApi
      .prepareInstanceDragExport(session.instance.id)
      .then((res) => {
        session.exportInFlight = false;
        session.preparedExport = res;
        if (session.pendingNativeHandoff) {
          if (activeSession === session && session.pointerDown) {
            handoffToNativeFileDrag(session);
          } else if (!session.pointerDown) {
            session.pendingNativeHandoff = false;
            const lang = useLauncherStore.getState().language;
            useLauncherStore
              .getState()
              .pushToast(translate(lang, "dragExportReadyRetry"));
          }
        }
      })
      .catch((err) => {
        session.exportInFlight = false;
        session.exportError = err instanceof Error ? err.message : String(err);
        if (session.pendingNativeHandoff) {
          session.pendingNativeHandoff = false;
          useLauncherStore.getState().pushToast(session.exportError, "error");
          if (activeSession === session) {
            cleanupSession(true);
          }
        }
      });
  }
}

function handleWindowPointerMove(e: PointerEvent): void {
  const session = activeSession;
  if (!session || e.pointerId !== session.pointerId) return;

  session.lastClientX = e.clientX;
  session.lastClientY = e.clientY;

  if (!session.started) {
    const dx = e.clientX - session.startClientX;
    const dy = e.clientY - session.startClientY;
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
      return;
    }
    activateDrag(session);
  }

  e.preventDefault();
  updateHoverState(session, e.clientX, e.clientY);
}

function handleDocumentPointerLeave(e: PointerEvent): void {
  const session = activeSession;
  if (!session || !session.started || e.pointerId !== session.pointerId) return;
  // Only trigger outside export when primary mouse button is still held down
  if ((e.buttons & 1) === 1 && isTauriRuntime()) {
    triggerOutsideExport(session);
  }
}

function handleWindowPointerUp(e: PointerEvent): void {
  const session = activeSession;
  if (!session || e.pointerId !== session.pointerId) return;

  session.pointerDown = false;

  if (!session.started) {
    cleanupSession(false);
    return;
  }

  const state = useInstanceDragStore.getState();
  const target = state.hoverTarget;
  const instance = session.instance;

  if (target.kind === "reorder") {
    const from = session.fromIndex;
    const to = target.index;
    if (from !== to && from >= 0 && to >= 0 && to < session.orderedIds.length) {
      const next = [...session.orderedIds];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      session.onCommitReorder(next);
    }
    cleanupSession(true);
    return;
  }

  if (target.kind === "friend_row" || target.kind === "friend_profile") {
    useLauncherStore.getState().setPanelMode("players");
    useSocialStore.getState().openPlayerChat(target.friendId);
    useInstanceDragStore.setState({
      pendingChatAttach: {
        peerId: target.friendId,
        instance,
        seq: Date.now(),
      },
    });
    cleanupSession(true);
    return;
  }

  if (target.kind === "chat_panel") {
    useInstanceDragStore.setState({
      pendingChatAttach: {
        peerId: target.peerId,
        instance,
        seq: Date.now(),
      },
    });
    cleanupSession(true);
    return;
  }

  if (target.kind === "nav_players") {
    useLauncherStore.getState().setPanelMode("players");
    useInstanceDragStore.setState({
      pendingShareModalInstance: instance,
    });
    cleanupSession(true);
    return;
  }

  if (target.kind === "outside_export") {
    // If exportInFlight is true, pendingNativeHandoff stays true so the `.then()`
    // callback notifies the user as soon as the cached `.mrpack` finishes writing.
    cleanupSession(true);
    return;
  }

  cleanupSession(true);
}

function handleWindowPointerCancel(e: PointerEvent): void {
  const session = activeSession;
  if (!session || e.pointerId !== session.pointerId) return;
  session.pointerDown = false;
  cleanupSession(session.started);
}

function handleWindowKeyDown(e: KeyboardEvent): void {
  if (e.key === "Escape" && activeSession) {
    e.preventDefault();
    e.stopImmediatePropagation();
    cleanupSession(true);
  }
}

export function beginInstancePointerDrag(opts: StartInstanceDragOptions): void {
  const { event } = opts;
  if (event.button !== 0) return;

  // Don't hijack clicks on nested buttons (like the hover Quick Play button)
  const target = event.target as HTMLElement | null;
  if (target?.closest("button")) return;

  if (activeSession) {
    cleanupSession(false);
  }

  const rowRect = getFixedAnchorRect(event.currentTarget);
  const pt = getFixedPoint(event);
  const rowHeight = opts.rowHeight ?? 54;
  const rowGap = opts.rowGap ?? 6;

  activeSession = {
    pointerId: event.pointerId,
    instance: opts.instance,
    startClientX: event.clientX,
    startClientY: event.clientY,
    offsetX: Math.max(12, Math.min(rowRect.width - 12, pt.x - rowRect.left)),
    offsetY: Math.max(10, Math.min(rowRect.height - 10, pt.y - rowRect.top)),
    cardWidth: Math.round(rowRect.width) || 196,
    rowHeight,
    rowStride: rowHeight + rowGap,
    canReorder: opts.canReorder,
    orderedIds: opts.orderedIds,
    fromIndex: opts.fromIndex,
    viewportEl: opts.viewportEl,
    listContentTop: 0,
    sidebarRect: null,
    onCommitReorder: opts.onCommitReorder,
    started: false,
    lastClientX: event.clientX,
    lastClientY: event.clientY,
    pointerDown: true,
    preparedExport: null,
    exportError: null,
    exportInFlight: false,
    pendingNativeHandoff: false,
    handoffStarted: false,
    iconPngBase64: null,
    dwellKey: null,
    dwellTimer: null,
    autoScrollRaf: null,
  };

  window.addEventListener("pointermove", handleWindowPointerMove, true);
  window.addEventListener("pointerup", handleWindowPointerUp, true);
  window.addEventListener("pointercancel", handleWindowPointerCancel, true);
  window.addEventListener("keydown", handleWindowKeyDown, true);
  document.documentElement.addEventListener(
    "pointerleave",
    handleDocumentPointerLeave
  );
}
