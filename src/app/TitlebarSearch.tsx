import { prefersReducedMotion } from "@/shared/motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MagnifierIcon } from "@solar-icons/react/linear/magnifier";
import { useSocialStore } from "@/features/players/socialStore";
import { parseRiftPostLink } from "@/features/players/socialText";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { MC_KEYBINDS_CATALOG, MC_OPTIONS_CATALOG } from "@/shared/mcOptionsCatalog";
import type { Account, InstalledMod, Instance } from "@/shared/types";
import { Box, Camera, Feed, FolderOpen, MessageCircle, Minus, Play, Plus, Settings, Shirt, SlidersHorizontal, User, Users } from "@/shared/ui/icons";
import { InstanceAvatar } from "@/shared/ui/InstanceAvatar";
import {
  clampUiScale,
  DEFAULT_UI_SCALE,
  formatUiScalePercent,
  getNativeWebviewZoom,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  setUiScaleDragActive,
  setUiScaleWarmHint,
  UI_SCALE_STEP,
} from "@/shared/zoom";
import { launchInstanceSession } from "./launch";
import { useLauncherStore, useT } from "./store";

const HOVER_OPEN_MS = 40;
const HOVER_CLOSE_MS = 85;
const ZOOM_TICKS = (() => {
  const stops: number[] = [];
  const count = Math.round((MAX_UI_SCALE - MIN_UI_SCALE) / UI_SCALE_STEP);
  // Skip 0% and 100% endpoint dots so nothing protrudes past the rounded track caps.
  for (let i = 1; i < count; i++) {
    stops.push(clampUiScale(MIN_UI_SCALE + i * UI_SCALE_STEP));
  }
  return stops;
})();

function ScaleOdometer({ value, label }: { value: number; label: string }) {
  const prevScaleRef = useRef(value);
  const outRef = useRef<HTMLSpanElement>(null);
  const inRef = useRef<HTMLSpanElement>(null);
  const [roll, setRoll] = useState<{ prev: string; dir: 1 | -1; seq: number } | null>(null);

  useLayoutEffect(() => {
    const prev = prevScaleRef.current;
    if (prev === value) return;
    prevScaleRef.current = value;
    if (prefersReducedMotion()) {
      setRoll(null);
      return;
    }
    const dir: 1 | -1 = value > prev ? 1 : -1;
    setRoll((r) => ({ prev: formatUiScalePercent(prev), dir, seq: (r?.seq ?? 0) + 1 }));
  }, [value]);

  useLayoutEffect(() => {
    if (!roll) return;
    const outEl = outRef.current;
    const inEl = inRef.current;
    const enterFrom = roll.dir > 0 ? 8 : -8;
    const exitTo = roll.dir > 0 ? -8 : 8;
    const outAnim = outEl?.animate(
      [
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
        { transform: `translate3d(0, ${exitTo}px, 0)`, opacity: 0 },
      ],
      { duration: 120, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" }
    );
    const inAnim = inEl?.animate(
      [
        { transform: `translate3d(0, ${enterFrom}px, 0)`, opacity: 0 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      { duration: 155, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
    if (inAnim) {
      const seq = roll.seq;
      inAnim.onfinish = () => {
        setRoll((curr) => (curr && curr.seq === seq ? null : curr));
      };
    }
    return () => {
      outAnim?.cancel();
      inAnim?.cancel();
    };
  }, [roll]);

  return (
    <span className="titlebar-zoom-odo">
      {roll && (
        <span key={`out-${roll.seq}`} ref={outRef} className="titlebar-zoom-odo-val" aria-hidden="true">
          {roll.prev}
        </span>
      )}
      <span key={`in-${roll?.seq ?? 0}`} ref={inRef} className="titlebar-zoom-odo-val">
        {label}
      </span>
    </span>
  );
}

const settings = [
  "defaultMemory", "concurrentDownloads", "hideOnLaunch", "languageLabel",
  "themeLabel", "windowTransparencyLabel", "uiScaleLabel", "javaManagerTitle",
  "javaPathGlobal", "storageTitle",
] as const;
const gameSettings = [...MC_OPTIONS_CATALOG, ...MC_KEYBINDS_CATALOG];
const loaders = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt", vanilla: "Vanilla" };

// Reading mod metadata opens JARs. Reuse the instance query cache and limit concurrent scans.
function useModIndex(instances: Instance[], enabled: boolean) {
  const client = useQueryClient();
  const [index, setIndex] = useState(new Map<string, InstalledMod[]>());
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    setIndex(new Map());
    setFailed(false);
    setPending(enabled);
    if (!enabled) return;
    let cancelled = false;
    const queue = instances.filter((item) => item.loader !== "vanilla");
    async function worker() {
      while (!cancelled && queue.length) {
        const { id } = queue.shift()!;
        try {
          const mods = await client.fetchQuery({
            queryKey: ["instance-mods", id],
            queryFn: () => riftApi.listInstanceMods(id),
            staleTime: 30_000,
          });
          if (!cancelled) setIndex((prev) => new Map(prev).set(id, mods));
        } catch {
          if (!cancelled) setFailed(true);
        }
      }
    }
    const timer = window.setTimeout(() => {
      void Promise.all([worker(), worker()]).then(() => {
        if (!cancelled) setPending(false);
      });
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [enabled, instances, client]);
  return { index, failed, pending };
}

interface Result {
  id: string;
  group: string;
  title: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
  play?: () => void;
}

function useZoomHudVisibility(toastVisible: boolean, searchOpen: boolean) {
  const zoomHudTick = useLauncherStore((s) => s.zoomHudTick);
  const setZoomHudOpen = useLauncherStore((s) => s.setZoomHudOpen);
  const [visible, setVisible] = useState(false);
  const [rendered, setRendered] = useState(false);
  const hoveredRef = useRef(false);
  const draggingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const lastTickRef = useRef(zoomHudTick);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearTimer();
    if (hoveredRef.current || draggingRef.current) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (!hoveredRef.current && !draggingRef.current) {
        setVisible(false);
      }
    }, 1500);
  }, [clearTimer]);

  const onHoverChange = useCallback(
    (hovered: boolean) => {
      hoveredRef.current = hovered;
      if (hovered) {
        clearTimer();
      } else if (!draggingRef.current) {
        scheduleHide();
      }
    },
    [clearTimer, scheduleHide]
  );

  const onDragChange = useCallback(
    (dragging: boolean) => {
      draggingRef.current = dragging;
      if (dragging) {
        clearTimer();
      } else if (!hoveredRef.current) {
        scheduleHide();
      }
    },
    [clearTimer, scheduleHide]
  );

  useLayoutEffect(() => {
    if (zoomHudTick === 0 || zoomHudTick === lastTickRef.current) return;
    lastTickRef.current = zoomHudTick;
    setRendered(true);
    setVisible(true);
    scheduleHide();
  }, [zoomHudTick, scheduleHide]);

  useEffect(() => {
    if (toastVisible) {
      hoveredRef.current = false;
      draggingRef.current = false;
      clearTimer();
      setVisible(false);
    }
  }, [toastVisible, clearTimer]);

  useEffect(() => {
    if (visible) return;
    hoveredRef.current = false;
    draggingRef.current = false;
    const timer = window.setTimeout(() => setRendered(false), 160);
    return () => window.clearTimeout(timer);
  }, [visible]);

  const shown = visible && !toastVisible && !searchOpen;

  useEffect(() => {
    const active = shown || rendered;
    setZoomHudOpen(active);
    setUiScaleWarmHint(active);
  }, [shown, rendered, setZoomHudOpen]);

  useEffect(() => {
    return () => {
      clearTimer();
      setZoomHudOpen(false);
      setUiScaleWarmHint(false);
    };
  }, [clearTimer, setZoomHudOpen]);

  return { shown, rendered, onHoverChange, onDragChange };
}

export function AuthZoomHud({
  toastVisible,
  searchOpen,
  modKeyPrefix,
}: {
  toastVisible: boolean;
  searchOpen: boolean;
  modKeyPrefix: string;
}) {
  const { t } = useT();
  const uiScale = useLauncherStore((s) => s.uiScale);
  const zoomIn = useLauncherStore((s) => s.zoomIn);
  const zoomOut = useLauncherStore((s) => s.zoomOut);
  const resetUiScale = useLauncherStore((s) => s.resetUiScale);
  const { shown, rendered, onHoverChange } = useZoomHudVisibility(toastVisible, searchOpen);

  if (!rendered || toastVisible || searchOpen) return null;

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-40 flex items-center justify-center transition-opacity duration-150 ${
        shown ? "opacity-100" : "opacity-0"
      }`}
    >
      <div
        onMouseEnter={() => onHoverChange(true)}
        onMouseLeave={() => onHoverChange(false)}
        className={`toast-enter h-7 px-1.5 rounded-full text-(color:--text-primary) text-[12px] font-medium flex items-center gap-0.5 hover:bg-ink/[0.05] transition-colors ${
          shown ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        <button
          type="button"
          onClick={() => zoomOut()}
          disabled={uiScale <= MIN_UI_SCALE}
          title={`${t("zoomOut")} (${modKeyPrefix}−)`}
          aria-label={t("zoomOut")}
          className="w-5 h-5 rounded-full flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <Minus className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => resetUiScale()}
          disabled={uiScale === DEFAULT_UI_SCALE}
          title={
            uiScale === DEFAULT_UI_SCALE
              ? formatUiScalePercent(DEFAULT_UI_SCALE)
              : `${t("zoomReset")} (${modKeyPrefix}0)`
          }
          aria-label={t("zoomReset")}
          className={`h-5 px-1.5 rounded-full tabular-nums text-[12px] leading-none transition-colors ${
            uiScale === DEFAULT_UI_SCALE
              ? "text-(color:--text-secondary) cursor-default"
              : "text-(color:--text-primary) hover:bg-ink/[0.08] cursor-pointer"
          }`}
        >
          {formatUiScalePercent(uiScale)}
        </button>
        <button
          type="button"
          onClick={() => zoomIn()}
          disabled={uiScale >= MAX_UI_SCALE}
          title={`${t("zoomIn")} (${modKeyPrefix}+)`}
          aria-label={t("zoomIn")}
          className="w-5 h-5 rounded-full flex items-center justify-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.08] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}

export function TitlebarSearch({
  instances,
  selected,
  account,
  mac,
  open,
  hidden,
  toastVisible,
  modKeyPrefix,
  onOpen,
  onClose,
}: {
  instances: Instance[];
  selected: Instance | null;
  account: Account;
  mac: boolean;
  open: boolean;
  hidden: boolean;
  toastVisible: boolean;
  modKeyPrefix: string;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { t, lang } = useT();
  const uiScale = useLauncherStore((s) => s.uiScale);
  const zoomBoundHit = useLauncherStore((s) => s.zoomBoundHit);
  const onZoomIn = useLauncherStore((s) => s.zoomIn);
  const onZoomOut = useLauncherStore((s) => s.zoomOut);
  const onZoomReset = useLauncherStore((s) => s.resetUiScale);
  const setUiScale = useLauncherStore((s) => s.setUiScale);
  const onZoomSet = useCallback(
    (scale: number) => {
      setUiScale(scale, { showHud: false, tight: true });
    },
    [setUiScale]
  );
  const {
    shown: zoomActive,
    onHoverChange: onZoomHoverChange,
    onDragChange: onZoomDragChange,
  } = useZoomHudVisibility(toastVisible, open);

  const [value, setValue] = useState("");
  const [activeId, setActiveId] = useState("");
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLSpanElement>(null);
  const leftGlintRef = useRef<HTMLSpanElement>(null);
  const rightGlintRef = useRef<HTMLSpanElement>(null);
  const prevScaleRef = useRef(uiScale);
  const lastBoundTickRef = useRef(zoomBoundHit?.tick ?? 0);
  const hoverTimer = useRef<number | null>(null);
  const dragRef = useRef<{
    startScreenX: number;
    startRatio: number;
    screenWidth: number;
    cssWidth: number;
    lastScale: number;
  } | null>(null);
  const client = useQueryClient();
  const store = useLauncherStore.getState();
  const players = useSocialStore((s) => s.players);
  const query = value.trim().toLowerCase();
  const { index, failed, pending } = useModIndex(instances, open && !!query);
  const matches = (...words: string[]) => words.some((word) => word.toLowerCase().includes(query));
  const showZoom = zoomActive && !open && !hidden;
  const expanded = open || (hovered && !showZoom);
  const zoomRatio = (clampUiScale(uiScale) - MIN_UI_SCALE) / (MAX_UI_SCALE - MIN_UI_SCALE);
  const zoomPos = `${(zoomRatio * 100).toFixed(2)}%`;
  const zoomFill = showZoom ? zoomPos : "100%";
  const zoomFillScale = showZoom ? zoomRatio.toFixed(4) : "1";
  const isDefaultScale = uiScale === DEFAULT_UI_SCALE;

  function clearHoverTimer() {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  }

  useEffect(() => {
    const onBlur = () => {
      clearHoverTimer();
      setHovered(false);
      onZoomHoverChange(false);
      if (dragRef.current) {
        dragRef.current = null;
        clearCapGlints();
        setDragging(false);
        setUiScaleDragActive(false);
        onZoomDragChange(false);
      }
    };
    window.addEventListener("blur", onBlur);
    return () => {
      clearHoverTimer();
      window.removeEventListener("blur", onBlur);
      if (dragRef.current) {
        dragRef.current = null;
        setUiScaleDragActive(false);
      }
    };
  }, [onZoomHoverChange, onZoomDragChange]);

  useEffect(() => {
    const prev = prevScaleRef.current;
    prevScaleRef.current = uiScale;
    if (!showZoom || prev === uiScale || uiScale !== DEFAULT_UI_SCALE || prefersReducedMotion()) return;
    knobRef.current?.animate(
      [
        { transform: "translate(-50%, -50%) scale(1)" },
        { transform: "translate(-50%, -50%) scale(1.12)", offset: 0.35 },
        { transform: "translate(-50%, -50%) scale(1)" },
      ],
      { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
  }, [uiScale, showZoom]);

  useEffect(() => {
    if (!zoomBoundHit || zoomBoundHit.tick === lastBoundTickRef.current) return;
    lastBoundTickRef.current = zoomBoundHit.tick;
    if (!showZoom || prefersReducedMotion()) return;
    const glintEl = zoomBoundHit.dir < 0 ? leftGlintRef.current : rightGlintRef.current;
    glintEl?.animate(
      [
        { opacity: 0, transform: "scale(0.55)" },
        { opacity: 0.85, transform: "scale(1.05)", offset: 0.25 },
        { opacity: 0, transform: "scale(1.22)" },
      ],
      { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
  }, [zoomBoundHit, showZoom]);

  useEffect(() => {
    if (hidden || showZoom) {
      clearHoverTimer();
      setHovered(false);
    }
    if (!showZoom && dragRef.current) {
      dragRef.current = null;
      clearCapGlints();
      setDragging(false);
      setUiScaleDragActive(false);
      onZoomDragChange(false);
    }
  }, [hidden, showZoom, onZoomDragChange]);

  useLayoutEffect(() => {
    clearHoverTimer();
    if (open) {
      input.current?.focus({ preventScroll: true });
    } else {
      input.current?.blur();
      setHovered(false);
      setValue("");
      setActiveId("");
    }
  }, [open]);

  const results: Result[] = [];
  if (open) {
    const visible = query ? instances : [...instances].sort((a, b) =>
      (b.lastPlayedAt ?? "").localeCompare(a.lastPlayedAt ?? "") ||
      b.createdAt.localeCompare(a.createdAt)
    ).slice(0, 3);
    for (const item of visible) {
      if (!matches(item.name, item.mcVersion, item.loader)) continue;
      results.push({
        id: "instance/" + item.id,
        group: t(query ? "instancesHeading" : "recentInstances"),
        title: item.name, hint: loaders[item.loader] + " · " + item.mcVersion,
        icon: <InstanceAvatar instance={item} />,
        run: () => store.selectInstance(item.id),
        play: store.sessions[item.id] ? undefined : () => launchInstanceSession(item, account,
          client.getQueryData<InstalledMod[]>(["instance-mods", item.id])),
      });
    }

    const action = (id: string, title: string, icon: ReactNode, run: () => void, hint?: string) => {
      if (matches(title)) results.push({ id, group: t("quickActions"), title, icon, run, hint });
    };
    action("new", t("newInstance"), <Plus />, () => store.setPanelMode("create_instance"));
    if (selected) {
      action("folder", t("openInstanceFolder"), <FolderOpen />, () => {
        void riftApi.openFolder(selected.path).catch((err) => store.pushToast(err, "error"));
      }, selected.name);
    }
    action("game", t("mcSettingsTitle"), <SlidersHorizontal />, store.openGameSettings);
    if (query) {
      const deepPostId = parseRiftPostLink(value);
      if (deepPostId) {
        results.push({
          id: "deeplink/post/" + deepPostId,
          group: t("navFeed"),
          icon: <Feed />,
          title: t("feedTitle"),
          hint: deepPostId,
          run: () => {
            store.setPanelMode("feed");
            store.setFeedPostId(deepPostId);
          },
        });
      }
      action("settings", t("settings"), <Settings />, () => store.setPanelMode("profile_settings"));
      action("skins", t("navSkins"), <Shirt />, () => store.setPanelMode("skins"));
      action("screenshots", t("navScreenshots"), <Camera />, () => store.setPanelMode("screenshots"));
      action("players", t("navPlayers"), <Users />, () => store.setPanelMode("players"));
      action("feed", t("navFeed"), <Feed />, () => store.setPanelMode("feed"));
      for (const player of players) {
        if (!matches(player.username)) continue;
        const show = (chat: boolean) => {
          store.setPanelMode("players");
          const social = useSocialStore.getState();
          if (chat) social.openPlayerChat(player.id);
          else social.openPlayerProfile(player.id);
        };
        results.push({ id: "profile/" + player.id, group: t("navPlayers"), icon: <User />,
          title: player.username, hint: t("playersTabProfile"), run: () => show(false) });
        if (player.relation === "friend") {
          results.push({ id: "chat/" + player.id, group: t("navPlayers"), icon: <MessageCircle />,
            title: player.username, hint: t("playersTabChat"), run: () => show(true) });
        }
      }
      for (const key of settings) {
        if (!matches(t(key), key)) continue;
        results.push({ id: key, group: t("settings"), title: t(key), icon: <Settings />,
          run: () => {
            store.setPanelMode("profile_settings");
            useLauncherStore.setState({ searchTarget: { view: "settings", value: key } });
          },
        });
      }
      for (const def of gameSettings) {
        if (!matches(def.label.ru, def.label.en, def.key)) continue;
        results.push({ id: "mc/" + def.key, group: t("mcSettingsTitle"),
          title: def.label[lang], icon: <SlidersHorizontal />,
          run: () => {
            store.openGameSettings();
            useLauncherStore.setState({ searchTarget: { view: "minecraft", value: def.label[lang] } });
          },
        });
      }
      let modCount = 0;
      modResults: for (const item of instances) {
        for (const mod of index.get(item.id) ?? []) {
          if (!matches(mod.displayName, mod.fileName, mod.modId ?? "")) continue;
          if (++modCount > 40) break modResults;
          results.push({
            id: "mod/" + item.id + "/" + mod.fileName, group: t("mods"),
            title: mod.displayName, hint: item.name, icon: <Box />,
            run: () => {
              store.selectInstance(item.id);
              useLauncherStore.setState({ instanceOverviewTab: "mods", searchTarget: { view: "mods", value: mod.displayName } });
            },
          });
        }
      }
      if (selected && selected.loader !== "vanilla") {
        results.push({
          id: "catalog", group: t("mods"), title: t("searchCatalogFor") + " «" + value.trim() + "»",
          hint: selected.name, icon: <MagnifierIcon />,
          run: () => {
            store.openContentCatalog("mod");
            useLauncherStore.setState({ searchTarget: { view: "catalog", value: value.trim() } });
          },
        });
      }
    }
  }
  const active = Math.max(0, results.findIndex((r) => r.id === activeId));
  const current = results[active];
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list.current || !row) return;
    if (active === 0) list.current.scrollTop = 0;
    else row.scrollIntoView({ block: "nearest" });
  }, [active, current?.id]);

  function execute(run: () => void) {
    onClose();
    run();
  }
  function ratioToScale(ratio: number): number {
    const clamped = Math.max(0, Math.min(1, ratio));
    const raw = MIN_UI_SCALE + clamped * (MAX_UI_SCALE - MIN_UI_SCALE);
    return clampUiScale(Math.round(raw / UI_SCALE_STEP) * UI_SCALE_STEP);
  }

  function handlePointerEnter() {
    if (showZoom) {
      onZoomHoverChange(true);
      return;
    }
    if (open || hidden) return;
    clearHoverTimer();
    if (hovered) return;
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      setHovered(true);
    }, HOVER_OPEN_MS);
  }

  function handlePointerLeave() {
    if (showZoom) {
      onZoomHoverChange(false);
      return;
    }
    clearHoverTimer();
    if (open || !hovered) return;
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      setHovered(false);
    }, HOVER_CLOSE_MS);
  }

  function setCapGlint(el: HTMLSpanElement | null, strength: number) {
    if (!el) return;
    if (strength <= 0) {
      el.style.setProperty("--glint-op", "0");
      el.style.setProperty("--glint-scale", "0.65");
      return;
    }
    el.style.setProperty("--glint-op", (strength * 0.85).toFixed(3));
    el.style.setProperty("--glint-scale", (0.65 + strength * 0.45).toFixed(3));
  }

  function clearCapGlints() {
    setCapGlint(leftGlintRef.current, 0);
    setCapGlint(rightGlintRef.current, 0);
  }

  function handleTrackPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!showZoom || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cssWidth = Math.max(1, rect.width);
    const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / cssWidth));
    // Measure drag in OS screen points (invariant to WKWebView pageZoom) so zooming never oscillates e.clientX.
    // getBoundingClientRect() already includes any active CSS preview transform on document.body,
    // so multiplying by native webview zoom yields exact OS screen points.
    const screenScale = isTauriRuntime() ? getNativeWebviewZoom() : 1;
    const screenWidth = Math.max(1, cssWidth * screenScale);
    const next = ratioToScale(clickRatio);
    dragRef.current = {
      startScreenX: e.screenX,
      startRatio: clickRatio,
      screenWidth,
      cssWidth,
      lastScale: next,
    };
    clearCapGlints();
    setDragging(true);
    setUiScaleDragActive(true);
    onZoomDragChange(true);
    el.setPointerCapture(e.pointerId);
    if (next !== uiScale) onZoomSet(next);
  }

  function handleTrackPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const rawRatio = drag.startRatio + (e.screenX - drag.startScreenX) / drag.screenWidth;
    const next = ratioToScale(rawRatio);
    if (next !== drag.lastScale) {
      drag.lastScale = next;
      onZoomSet(next);
    }
    if (prefersReducedMotion()) {
      clearCapGlints();
      return;
    }
    const leftStrength = rawRatio < 0 ? Math.tanh((-rawRatio * drag.cssWidth) / 48) : 0;
    const rightStrength = rawRatio > 1 ? Math.tanh(((rawRatio - 1) * drag.cssWidth) / 48) : 0;
    setCapGlint(leftGlintRef.current, leftStrength);
    setCapGlint(rightGlintRef.current, rightStrength);
  }

  function endTrackDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    dragRef.current = null;
    clearCapGlints();
    setDragging(false);
    setUiScaleDragActive(false);
    const el = trackRef.current;
    if (el?.hasPointerCapture?.(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    onZoomDragChange(false);
  }

  return (
    <div
      ref={root}
      className="titlebar-search"
      data-titlebar-tool="search"
      data-open={open}
      data-expanded={expanded}
      data-zoom={showZoom}
      data-dragging={dragging}
      data-hidden={hidden}
      style={{
        "--zoom-fill": zoomFill,
        "--zoom-fill-scale": zoomFillScale,
        "--zoom-pos": zoomPos,
      } as CSSProperties}
    >
      <div
        className="titlebar-hit"
        title={open || showZoom ? undefined : t("searchRift")}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onPointerDown={(e) => {
          if (e.button !== 0 || open || showZoom) return;
          e.preventDefault();
          clearHoverTimer();
          onOpen();
        }}
      >
        <div className="titlebar-zoom-side-l" aria-hidden={!showZoom}>
          <button
            type="button"
            tabIndex={showZoom ? 0 : -1}
            disabled={uiScale <= MIN_UI_SCALE}
            onClick={(e) => {
              e.stopPropagation();
              onZoomOut();
            }}
            title={`${t("zoomOut")} (${modKeyPrefix}−)`}
            aria-label={t("zoomOut")}
            className="titlebar-zoom-btn"
          >
            <Minus className="w-3 h-3" />
          </button>
        </div>

        <div
          ref={trackRef}
          className="titlebar-track-wrap"
          role={showZoom ? "slider" : undefined}
          tabIndex={showZoom ? 0 : -1}
          aria-label={showZoom ? t("uiScaleLabel") : undefined}
          aria-valuemin={showZoom ? Math.round(MIN_UI_SCALE * 100) : undefined}
          aria-valuemax={showZoom ? Math.round(MAX_UI_SCALE * 100) : undefined}
          aria-valuenow={showZoom ? Math.round(uiScale * 100) : undefined}
          aria-valuetext={showZoom ? formatUiScalePercent(uiScale) : undefined}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={endTrackDrag}
          onPointerCancel={endTrackDrag}
          onKeyDown={(e) => {
            if (!showZoom) return;
            if (e.key === "ArrowRight" || e.key === "ArrowUp") {
              e.preventDefault();
              onZoomIn();
            } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
              e.preventDefault();
              onZoomOut();
            } else if (e.key === "0") {
              e.preventDefault();
              onZoomReset();
            }
          }}
        >
          <span className="titlebar-glow" aria-hidden="true" />
          <div className="titlebar-shell">
            <span className="titlebar-zoom-rail" aria-hidden="true" />
            <span className="titlebar-rainbow" aria-hidden="true" />
            <span className="titlebar-surface" aria-hidden="true" />
            <label className="titlebar-field">
              <span className="titlebar-field-icon"><MagnifierIcon size={15} /></span>
              <input
                ref={input}
                value={value}
                readOnly={!open}
                tabIndex={open ? 0 : -1}
                role="combobox"
                aria-expanded={open}
                aria-label={t("searchRift")}
                aria-autocomplete="list"
                aria-controls={open ? "rift-results" : undefined}
                aria-activedescendant={current ? "rift-result-" + active : undefined}
                placeholder={t(mac ? "searchRift" : "search")}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  if (!open) return;
                  setValue(e.target.value);
                  setActiveId("");
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || !current) return;
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const step = e.key === "ArrowDown" ? 1 : -1;
                    setActiveId(results[(active + step + results.length) % results.length].id);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    execute((e.ctrlKey || e.metaKey) && current.play ? current.play : current.run);
                  }
                }}
              />
              <kbd>{open ? "Esc" : mac ? "⌘ K" : "Ctrl K"}</kbd>
            </label>
          </div>
          <div className="titlebar-zoom-ticks" aria-hidden="true">
            {ZOOM_TICKS.map((stop) => {
              const pct = ((stop - MIN_UI_SCALE) / (MAX_UI_SCALE - MIN_UI_SCALE)) * 100;
              return (
                <span
                  key={stop}
                  className="titlebar-zoom-tick"
                  data-default={stop === DEFAULT_UI_SCALE ? "true" : undefined}
                  style={{ left: `${pct}%` }}
                />
              );
            })}
          </div>
          <span ref={knobRef} className="titlebar-zoom-knob" aria-hidden="true" />
          <span ref={leftGlintRef} className="titlebar-zoom-cap-glint" data-side="left" aria-hidden="true" />
          <span ref={rightGlintRef} className="titlebar-zoom-cap-glint" data-side="right" aria-hidden="true" />
        </div>

        <div className="titlebar-zoom-side-r" aria-hidden={!showZoom}>
          <button
            type="button"
            tabIndex={showZoom ? 0 : -1}
            disabled={isDefaultScale}
            onClick={(e) => {
              e.stopPropagation();
              onZoomReset();
            }}
            title={
              isDefaultScale
                ? formatUiScalePercent(DEFAULT_UI_SCALE)
                : `${t("zoomReset")} (${modKeyPrefix}0)`
            }
            aria-label={t("zoomReset")}
            className="titlebar-zoom-readout"
          >
            <ScaleOdometer value={uiScale} label={formatUiScalePercent(uiScale)} />
          </button>
          <button
            type="button"
            tabIndex={showZoom ? 0 : -1}
            disabled={uiScale >= MAX_UI_SCALE}
            onClick={(e) => {
              e.stopPropagation();
              onZoomIn();
            }}
            title={`${t("zoomIn")} (${modKeyPrefix}+)`}
            aria-label={t("zoomIn")}
            className="titlebar-zoom-btn"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>
      {open && (
        <div className="titlebar-popover popover-enter absolute left-0 w-full p-1.5">
          <div ref={list} id="rift-results" role="listbox" aria-label={t("searchRift")}
            className="max-h-[min(calc(48vh/var(--app-preview-ratio,1)),380px)] overflow-y-auto rift-scroll-viewport">
            {results.map((item, i) => (
              <div key={item.id}>
                {results[i - 1]?.group !== item.group && <h3 className="titlebar-group">{item.group}</h3>}
                <div id={"rift-result-" + i} role="option" aria-selected={i === active}
                  className="titlebar-result" onMouseDown={(e) => e.preventDefault()}
                  onClick={() => execute(item.run)}>
                  <span className="titlebar-glyph">{item.icon}</span>
                  <span className="truncate">{item.title}</span>
                  <span className="ml-auto truncate max-w-[42%] text-[11px] text-(color:--text-muted)">{item.hint}</span>
                  {item.play && <button type="button" className="titlebar-button" tabIndex={-1}
                    title={t("play") + (mac ? " (⌘↵)" : " (Ctrl+↵)")} aria-label={t("play") + " " + item.title}
                    onClick={(e) => { e.stopPropagation(); if (item.play) execute(item.play); }}>
                    <Play size={14} className="text-play-icon" />
                  </button>}
                </div>
              </div>
            ))}
            {(pending || failed || !results.length) && <p className="py-3 text-center text-(color:--text-muted)">
              {t(pending ? "searchModsPending" : failed ? "searchModsFailed" : "nothingFound")}
            </p>}
          </div>
          <div className="flex items-center gap-1.5 border-t border-(--border-subtle) px-2 pt-2 pb-1 mt-1 text-[11px] text-(color:--text-muted)">
            <kbd>↑</kbd><kbd>↓</kbd>{t("searchSelect")}
            {current?.play && <><kbd className="ml-auto">{mac ? "⌘ ↵" : "Ctrl ↵"}</kbd>{t("play")}</>}
            <kbd className="ml-auto">↵</kbd>{t("open")}
          </div>
        </div>
      )}
    </div>
  );
}
