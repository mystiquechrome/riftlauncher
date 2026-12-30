export type ViewMotion =
  | "none"
  | "fade"
  | "up"
  | "down"
  | "forward"
  | "backward"
  | "drill-in"
  | "drill-out"
  | "overlay";

export type NavSectionKey =
  | "instances"
  | "skins"
  | "screenshots"
  | "players"
  | "feed"
  | "settings";

export type SidebarKind = "instances" | "skins" | "screenshots" | "players";

export interface PendingNavMotion {
  dir: "forward" | "backward";
  seq: number;
}

const SECTION_RANK: Record<NavSectionKey, number> = {
  instances: 0,
  skins: 1,
  screenshots: 2,
  players: 3,
  feed: 4,
  settings: 5,
};

let pendingNavSeq = 0;
let pendingNavMotion: PendingNavMotion = { dir: "forward", seq: 0 };

/**
 * Records a one-shot horizontal direction for explicit history navigation
 * (back / forward buttons in the titlebar). StrictMode-safe because consumers
 * compare `seq` against their committed snapshot in a layout effect.
 */
export function setPendingNavMotion(dir: "forward" | "backward"): void {
  pendingNavSeq += 1;
  pendingNavMotion = { dir, seq: pendingNavSeq };
}

export function getPendingNavMotion(): PendingNavMotion {
  return pendingNavMotion;
}

export function getNavSection(mode: string): NavSectionKey {
  switch (mode) {
    case "skins":
      return "skins";
    case "screenshots":
      return "screenshots";
    case "players":
      return "players";
    case "feed":
      return "feed";
    case "profile_settings":
    case "game_settings":
    case "add_account":
      return "settings";
    default:
      return "instances";
  }
}

export function getSidebarKind(mode: string): SidebarKind {
  switch (mode) {
    case "skins":
      return "skins";
    case "screenshots":
      return "screenshots";
    case "players":
      return "players";
    default:
      return "instances";
  }
}

export function getModeDepth(mode: string): number {
  switch (mode) {
    case "overview":
    case "modpack_import":
    case "skins":
    case "screenshots":
    case "players":
    case "feed":
      return 0;
    case "profile_settings":
    case "add_mods":
    case "instance_settings":
    case "create_instance":
    case "console":
      return 1;
    case "game_settings":
    case "add_account":
      return 2;
    default:
      return 0;
  }
}

export interface NavSnapshot {
  viewKey: string;
  section: NavSectionKey;
  depth: number;
  instanceId: string | null;
  navSeq: number;
}

export interface ComputedNavMotion {
  panelMotion: ViewMotion;
  instanceMotion: ViewMotion;
}

/** Computes directional enter motions between the previously committed nav state and the next one. */
export function computeNavMotion(
  prev: NavSnapshot | null,
  next: NavSnapshot,
  sortedInstanceIds: string[],
  pending: PendingNavMotion
): ComputedNavMotion {
  if (!prev || prev.viewKey === "loading-accounts") {
    return { panelMotion: "fade", instanceMotion: "none" };
  }

  const viewChanged = prev.viewKey !== next.viewKey;
  const instanceChanged = prev.instanceId !== next.instanceId;
  const hasExplicitHistory = pending.seq !== prev.navSeq;

  let panelMotion: ViewMotion = "none";
  let instanceMotion: ViewMotion = "none";

  if (viewChanged) {
    if (hasExplicitHistory) {
      panelMotion = pending.dir;
    } else if (prev.section !== next.section) {
      if (next.section === "settings") {
        panelMotion = "overlay";
      } else if (prev.section === "settings") {
        panelMotion = "fade";
      } else {
        panelMotion =
          SECTION_RANK[next.section] > SECTION_RANK[prev.section] ? "down" : "up";
      }
    } else if (next.depth > prev.depth) {
      panelMotion = "drill-in";
    } else if (next.depth < prev.depth) {
      panelMotion = "drill-out";
    } else {
      panelMotion = "fade";
    }
  } else if (instanceChanged) {
    if (hasExplicitHistory) {
      instanceMotion = pending.dir;
    } else {
      const prevIdx = prev.instanceId ? sortedInstanceIds.indexOf(prev.instanceId) : -1;
      const nextIdx = next.instanceId ? sortedInstanceIds.indexOf(next.instanceId) : -1;
      if (prevIdx >= 0 && nextIdx >= 0 && prevIdx !== nextIdx) {
        instanceMotion = nextIdx > prevIdx ? "down" : "up";
      } else {
        instanceMotion = "fade";
      }
    }
  }

  return { panelMotion, instanceMotion };
}
