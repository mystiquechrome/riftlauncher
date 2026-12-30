import { create } from "zustand";
import { riftApi } from "@/shared/api/rift";
import { LOADER_VISUALS } from "@/shared/ui/LoaderIcon";
import {
  formatErrorMessage,
  translate,
  type TranslationKey,
} from "@/shared/i18n";
import type {
  AppTheme,
  CatalogSource,
  JavaInstallProgress,
  Language,
  ModInstallProgress,
  ModLoader,
  ModpackImportProgressEvent,
  ModrinthSearchHit,
  ModrinthSort,
  MrpackInspectInfo,
  ResolvedTheme,
} from "@/shared/types";
import {
  applyThemeToDocument,
  applyWindowTransparencyToDocument,
  readInitialTheme,
  readInitialWindowTransparency,
  resolveTheme,
  writeStoredTheme,
  writeStoredWindowTransparency,
} from "@/shared/theme";
import type { ModrinthDetailTab } from "@/features/panel/ModrinthProjectDetail";
import {
  applyUiScaleToRuntime,
  clampUiScale,
  DEFAULT_UI_SCALE,
  isZoomTransitionActive,
  readInitialUiScale,
  stepUiScale,
  subscribeZoomSettled,
  syncCssZoomVar,
  writeStoredUiScale,
} from "@/shared/zoom";

export type RightPanelMode =
  | "overview"
  | "add_mods"
  | "instance_settings"
  | "game_settings"
  | "create_instance"
  | "modpack_import"
  | "skins"
  | "screenshots"
  | "players"
  | "feed"
  | "profile_settings"
  | "add_account"
  | "console";

export type InstanceOverviewTab =
  | "mods"
  | "resourcepacks"
  | "shaderpacks"
  | "worlds"
  | "companion";

export type ModrinthContentKind = "mod" | "resourcepack" | "shader";
export type CatalogContentKind = ModrinthContentKind | "world";

export type InstanceSettingsTab = "general" | "minecraft";

export interface ActiveModpackImport {
  importId: string;
  title: string;
  subtitle: string | null;
  iconSrc: string | null;
  iconAccent: string | null;
  loader: ModLoader | null;
  progress: ModpackImportProgressEvent;
  cancelling: boolean;
  startedAt: number;
}

interface ActiveModInstall {
  title: string;
  versionId: string | null;
  progress: ModInstallProgress;
}

export type CreateWizardStep =
  | "source"
  | "custom"
  | "modrinth"
  | "curseforge"
  | "import_mrpack";

export interface CreateInstanceDraft {
  step: CreateWizardStep;
  // Custom instance fields
  name: string;
  description: string;
  iconData: string | null;
  iconAccent: string;
  selectedVersion: string;
  versionTouched: boolean;
  loader: ModLoader;
  loaderVersion: string;
  // Modrinth modpack catalog fields
  modpackQuery: string;
  modpackSort: ModrinthSort;
  modpackSortTouched: boolean;
  modpackCategory: string | null;
  modpackLoader: ModLoader | null;
  modpackMcVersion: string | null;
  modpackSelectedHit: ModrinthSearchHit | null;
  modpackDetailTab: ModrinthDetailTab;
  modpackDetailUseFilters: boolean;
  // Local .mrpack import fields
  mrpackInspectInfo: MrpackInspectInfo | null;
  mrpackName: string;
  mrpackDescription: string;
  mrpackIconData: string | null;
  mrpackIconAccent: string;
}

export function createInitialInstanceDraft(): CreateInstanceDraft {
  return {
    step: "source",
    name: "",
    description: "",
    iconData: null,
    iconAccent: LOADER_VISUALS.fabric.accent,
    selectedVersion: "",
    versionTouched: false,
    loader: "fabric",
    loaderVersion: "",
    modpackQuery: "",
    modpackSort: "downloads",
    modpackSortTouched: false,
    modpackCategory: null,
    modpackLoader: null,
    modpackMcVersion: null,
    modpackSelectedHit: null,
    modpackDetailTab: "overview",
    modpackDetailUseFilters: true,
    mrpackInspectInfo: null,
    mrpackName: "",
    mrpackDescription: "",
    mrpackIconData: null,
    mrpackIconAccent: LOADER_VISUALS.fabric.accent,
  };
}

export interface CatalogTarget {
  instanceId: string;
  source?: CatalogSource;
  projectId: string | null;
  modId: string | null;
  displayName: string;
  description: string | null;
  iconUrl: string | null;
  iconData: string | null;
  tab?: "versions" | "overview";
}

export interface RunningSession {
  instanceId: string;
  instanceName: string;
  mcVersion: string;
  status: "preparing" | "running";
  stage: string;
  progress: number;
  currentFile?: string;
  completedFiles?: number;
  totalFiles?: number;
  speedBytesPerSec?: number;
  startedAt: number;
  logs: string[];
}

export interface LastRunRecord {
  instanceId: string;
  instanceName: string;
  mcVersion: string;
  logs: string[];
  exitCode: number;
  finishedAt: number;
  crashDismissed?: boolean;
}

export type NotificationKind =
  | "system"
  | "error"
  | "message"
  | "friend_request";

export interface ToastItem {
  id: string;
  kind: NotificationKind;
  title?: string;
  message: string;
  detail?: string;
  tone: "neutral" | "error";
  playerId?: string;
  avatarUrl?: string | null;
}

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  title?: string;
  message: string;
  detail?: string;
  createdAt: number;
  unread: boolean;
  count: number;
  playerId?: string;
  avatarUrl?: string | null;
}

export interface PushPlayerNotificationInput {
  kind: "message" | "friend_request";
  playerId: string;
  title: string;
  message: string;
  avatarUrl?: string | null;
}

const LANG_STORAGE_KEY = "rift_language";

const INITIAL_UI_SCALE = readInitialUiScale();
syncCssZoomVar(INITIAL_UI_SCALE);

const INITIAL_THEME = readInitialTheme();
const INITIAL_RESOLVED_THEME = resolveTheme(INITIAL_THEME);
applyThemeToDocument(INITIAL_RESOLVED_THEME);

const INITIAL_WINDOW_TRANSPARENCY = readInitialWindowTransparency();
applyWindowTransparencyToDocument(INITIAL_WINDOW_TRANSPARENCY);

let scalePersistInFlight = false;
let pendingScaleToPersist: number | null = null;
let queuedScaleToPersist: number | null = null;
let scalePersistFallbackTimer: number | null = null;

function persistUiScaleSerialized(scale: number) {
  pendingScaleToPersist = scale;
  if (scalePersistInFlight) return;
  scalePersistInFlight = true;

  const flush = async () => {
    while (pendingScaleToPersist !== null) {
      const next = pendingScaleToPersist;
      pendingScaleToPersist = null;
      try {
        await riftApi.setUiScale(next);
      } catch {
        // localStorage already preserves the scale if backend write fails
      }
    }
    scalePersistInFlight = false;
  };

  void flush();
}

function flushQueuedUiScalePersist() {
  if (scalePersistFallbackTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(scalePersistFallbackTimer);
    scalePersistFallbackTimer = null;
  }
  if (queuedScaleToPersist === null) return;
  const next = queuedScaleToPersist;
  queuedScaleToPersist = null;
  persistUiScaleSerialized(next);
}

function scheduleUiScalePersist(scale: number) {
  queuedScaleToPersist = scale;
  if (scalePersistFallbackTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(scalePersistFallbackTimer);
  }
  if (typeof window !== "undefined") {
    scalePersistFallbackTimer = window.setTimeout(() => {
      scalePersistFallbackTimer = null;
      if (!isZoomTransitionActive()) {
        flushQueuedUiScalePersist();
      }
    }, 450);
  } else {
    flushQueuedUiScalePersist();
  }
}

subscribeZoomSettled(() => {
  flushQueuedUiScalePersist();
});

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushQueuedUiScalePersist);
  window.addEventListener("beforeunload", flushQueuedUiScalePersist);
}

function readInitialLanguage(): Language {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "ru" || saved === "en") return saved;
    if (
      typeof navigator !== "undefined" &&
      navigator.language?.startsWith("ru")
    ) {
      return "ru";
    }
  } catch {
    // ignore storage errors
  }
  return "en";
}

interface LauncherUiState {
  selectedInstanceId: string | null;
  selectedImportId: string | null;
  selectedSkinId: string | null;
  skinAddTrigger: number;
  screenshotsFilter: string;
  feedScrollTopTick: number;
  feedPostId: string | null;
  panelMode: RightPanelMode;
  instanceOverviewTab: InstanceOverviewTab;
  catalogKind: CatalogContentKind;
  catalogSource: CatalogSource;
  instanceSettingsTab: InstanceSettingsTab;
  previousModeBeforeConsole: RightPanelMode;
  previousModeBeforeProfile: RightPanelMode;
  previousModeBeforeGameSettings: RightPanelMode;
  previousImportIdBeforeProfile: string | null;
  catalogTarget: CatalogTarget | null;
  searchTarget: { view: "mods" | "catalog" | "minecraft" | "settings"; value: string } | null;
  javaInstallProgress: JavaInstallProgress | null;
  modInstalls: Partial<Record<string, Partial<Record<string, ActiveModInstall>>>>;
  createInstanceDraft: CreateInstanceDraft;
  modpackImports: Record<string, ActiveModpackImport>;
  sessions: Record<string, RunningSession>;
  lastRuns: Record<string, LastRunRecord>;
  offlineFallbackOffers: Record<string, { reason: string; offeredAt: number }>;
  toasts: ToastItem[];
  notifications: NotificationItem[];
  notificationCenterOpen: boolean;
  language: Language;
  theme: AppTheme;
  resolvedTheme: ResolvedTheme;
  windowTransparency: boolean;
  uiScale: number;
  zoomHudTick: number;
  zoomHudOpen: boolean;
  zoomBoundHit: { dir: -1 | 1; tick: number } | null;
  hasUserChangedUiScale: boolean;

  setLanguage: (lang: Language) => void;
  setTheme: (theme: AppTheme) => void;
  setResolvedTheme: (resolved: ResolvedTheme) => void;
  setWindowTransparency: (enabled: boolean) => void;
  setZoomHudOpen: (open: boolean) => void;
  hydrateUiScale: (scale: number) => void;
  setUiScale: (scale: number, options?: { showHud?: boolean; tight?: boolean }) => void;
  zoomIn: (options?: { showHud?: boolean }) => void;
  zoomOut: (options?: { showHud?: boolean }) => void;
  resetUiScale: (options?: { showHud?: boolean }) => void;

  selectInstance: (id: string) => void;
  reconcileInstanceSelection: (instanceIds: string[]) => void;
  selectModpackImport: (importId: string) => void;
  selectSkin: (id: string | null) => void;
  triggerSkinUpload: () => void;
  setScreenshotsFilter: (filter: string) => void;
  bumpFeedScrollTop: () => void;
  setFeedPostId: (postId: string | null) => void;
  setPanelMode: (mode: RightPanelMode) => void;
  setInstanceOverviewTab: (tab: InstanceOverviewTab) => void;
  openContentCatalog: (kind: CatalogContentKind, source?: CatalogSource) => void;
  setCatalogSource: (source: CatalogSource) => void;
  setInstanceSettingsTab: (tab: InstanceSettingsTab) => void;
  openInstanceSettings: (instanceId: string, tab?: InstanceSettingsTab) => void;
  openGameSettings: () => void;
  closeGameSettings: () => void;
  openProjectInCatalog: (kind: ModrinthContentKind, target: CatalogTarget) => void;
  clearCatalogTarget: () => void;
  setModInstall: (
    instanceId: string,
    projectId: string,
    install: ActiveModInstall | null
  ) => void;
  toggleProfileSettings: () => void;
  closeProfileOverlay: () => void;
  updateCreateInstanceDraft: (
    patch:
      | Partial<CreateInstanceDraft>
      | ((prev: CreateInstanceDraft) => Partial<CreateInstanceDraft>)
  ) => void;
  resetCreateInstanceDraft: () => void;
  openConsole: (instanceId?: string) => void;
  closeConsole: () => void;
  startModpackImport: (job: ActiveModpackImport, focusPanel?: boolean) => void;
  updateModpackImportProgress: (event: ModpackImportProgressEvent) => void;
  markModpackImportCancelling: (importId: string, cancelling: boolean) => void;
  finishModpackImport: (
    importId: string,
    createdInstanceId?: string | null
  ) => void;
  startSession: (session: RunningSession, focusPanel?: boolean) => void;
  updateSession: (instanceId: string, patch: Partial<RunningSession>) => void;
  appendLog: (instanceId: string, line: string) => void;
  stopSession: (instanceId: string, exitCode?: number) => void;
  dismissCrashBanner: (instanceId: string) => void;
  setOfflineFallbackOffer: (instanceId: string, reason: string) => void;
  clearOfflineFallbackOffer: (instanceId: string) => void;
  pushToast: (message: unknown, tone?: ToastItem["tone"]) => void;
  pushPlayerNotification: (input: PushPlayerNotificationInput) => void;
  dismissToast: (id: string) => void;
  setNotificationCenterOpen: (open: boolean) => void;
  toggleNotificationCenter: () => void;
  markAllNotificationsRead: () => void;
  markPlayerNotificationsRead: (playerId: string) => void;
  removeNotification: (id: string) => void;
  clearNotifications: () => void;
}

export const useLauncherStore = create<LauncherUiState>((set, get) => ({
  selectedInstanceId: null,
  selectedImportId: null,
  selectedSkinId: null,
  skinAddTrigger: 0,
  screenshotsFilter: "all",
  feedScrollTopTick: 0,
  feedPostId: null,
  panelMode: "overview",
  instanceOverviewTab: "mods",
  catalogKind: "mod",
  catalogSource: "modrinth",
  instanceSettingsTab: "general",
  previousModeBeforeConsole: "overview",
  previousModeBeforeProfile: "overview",
  previousModeBeforeGameSettings: "overview",
  previousImportIdBeforeProfile: null,
  catalogTarget: null,
  searchTarget: null,
  javaInstallProgress: null,
  modInstalls: {},
  createInstanceDraft: createInitialInstanceDraft(),
  modpackImports: {},
  sessions: {},
  lastRuns: {},
  offlineFallbackOffers: {},
  toasts: [],
  notifications: [],
  notificationCenterOpen: false,
  language: readInitialLanguage(),
  theme: INITIAL_THEME,
  resolvedTheme: INITIAL_RESOLVED_THEME,
  windowTransparency: INITIAL_WINDOW_TRANSPARENCY,
  uiScale: INITIAL_UI_SCALE,
  zoomHudTick: 0,
  zoomHudOpen: false,
  zoomBoundHit: null,
  hasUserChangedUiScale: false,

  setLanguage: (language) => {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, language);
    } catch {
      // ignore
    }
    set({ language });
  },

  setTheme: (theme) => {
    writeStoredTheme(theme);
    const resolvedTheme = resolveTheme(theme);
    applyThemeToDocument(resolvedTheme);
    set({ theme, resolvedTheme });
  },

  setResolvedTheme: (resolvedTheme) => {
    applyThemeToDocument(resolvedTheme);
    set({ resolvedTheme });
  },

  setWindowTransparency: (windowTransparency) => {
    writeStoredWindowTransparency(windowTransparency);
    applyWindowTransparencyToDocument(windowTransparency);
    set({ windowTransparency });
  },

  setZoomHudOpen: (open) => {
    if (get().zoomHudOpen !== open) {
      set({ zoomHudOpen: open });
    }
  },

  hydrateUiScale: (rawScale) => {
    if (get().hasUserChangedUiScale) return;
    const scale = clampUiScale(rawScale);
    writeStoredUiScale(scale);
    void applyUiScaleToRuntime(scale, { animate: false });
    if (get().uiScale !== scale) {
      set({ uiScale: scale });
    }
  },

  setUiScale: (rawScale, options) => {
    const showHud = options?.showHud ?? true;
    const tight = options?.tight ?? false;
    const next = clampUiScale(rawScale);
    const prev = get().uiScale;
    writeStoredUiScale(next);
    void applyUiScaleToRuntime(next, { animate: true, tight });
    if (next !== prev) {
      scheduleUiScalePersist(next);
    }
    set((state) => ({
      uiScale: next,
      hasUserChangedUiScale: true,
      zoomHudTick: showHud ? state.zoomHudTick + 1 : state.zoomHudTick,
    }));
  },

  zoomIn: (options) => {
    const current = get().uiScale;
    const next = stepUiScale(current, "in");
    if (next === current) {
      set((state) => ({
        zoomBoundHit: { dir: 1, tick: (state.zoomBoundHit?.tick ?? 0) + 1 },
      }));
    }
    get().setUiScale(next, options);
  },

  zoomOut: (options) => {
    const current = get().uiScale;
    const next = stepUiScale(current, "out");
    if (next === current) {
      set((state) => ({
        zoomBoundHit: { dir: -1, tick: (state.zoomBoundHit?.tick ?? 0) + 1 },
      }));
    }
    get().setUiScale(next, options);
  },

  resetUiScale: (options) => {
    get().setUiScale(DEFAULT_UI_SCALE, options);
  },

  selectInstance: (id) => {
    set({
      selectedInstanceId: id,
      selectedImportId: null,
      panelMode: "overview",
      catalogTarget: null,
    });
  },

  reconcileInstanceSelection: (instanceIds) =>
    set((state) => {
      const currentId = state.selectedInstanceId;
      if (currentId && instanceIds.includes(currentId)) return state;
      const selectedInstanceId = instanceIds[0] ?? null;
      if (selectedInstanceId === currentId) return state;
      if (
        state.panelMode === "instance_settings" ||
        state.panelMode === "add_mods" ||
        state.panelMode === "console"
      ) {
        return {
          selectedInstanceId,
          panelMode: "overview",
          catalogTarget: null,
        };
      }
      return { selectedInstanceId };
    }),

  selectModpackImport: (importId) => {
    if (!get().modpackImports[importId]) return;
    set({
      selectedImportId: importId,
      panelMode: "modpack_import",
      catalogTarget: null,
    });
  },

  selectSkin: (id) => set({ selectedSkinId: id }),

  triggerSkinUpload: () =>
    set((state) => ({ skinAddTrigger: state.skinAddTrigger + 1 })),

  setScreenshotsFilter: (screenshotsFilter) => set({ screenshotsFilter }),

  bumpFeedScrollTop: () =>
    set((state) => ({
      feedScrollTopTick: state.feedScrollTopTick + 1,
      feedPostId: null,
    })),

  setFeedPostId: (feedPostId) => set({ feedPostId }),

  setInstanceOverviewTab: (instanceOverviewTab) => set({ instanceOverviewTab }),

  openContentCatalog: (catalogKind, source) =>
    set((state) => ({
      catalogKind,
      catalogSource: source ?? state.catalogSource,
      catalogTarget: null,
      panelMode: "add_mods",
      ...(catalogKind === "world" ? { instanceOverviewTab: "worlds" } : {}),
    })),

  setCatalogSource: (catalogSource) => set({ catalogSource }),

  setPanelMode: (panelMode) => {
    const state = get();
    if (panelMode === state.panelMode) return;
    const enteringProfileOverlay =
      panelMode === "profile_settings" || panelMode === "add_account";
    const currentlyInProfileOverlay =
      state.panelMode === "profile_settings" ||
      state.panelMode === "add_account" ||
      (state.panelMode === "game_settings" &&
        state.previousModeBeforeGameSettings === "profile_settings");
    set({
      panelMode,
      ...(enteringProfileOverlay && !currentlyInProfileOverlay
        ? {
            previousModeBeforeProfile: state.panelMode,
            previousImportIdBeforeProfile:
              state.panelMode === "modpack_import"
                ? state.selectedImportId
                : null,
          }
        : {}),
      ...(panelMode !== "add_mods" ? { catalogTarget: null } : {}),
      ...(panelMode !== "modpack_import" ? { selectedImportId: null } : {}),
    });
  },

  setInstanceSettingsTab: (instanceSettingsTab) => set({ instanceSettingsTab }),

  openInstanceSettings: (instanceId, tab = "general") => {
    set({
      selectedInstanceId: instanceId,
      selectedImportId: null,
      panelMode: "instance_settings",
      instanceSettingsTab: tab,
      catalogTarget: null,
    });
  },

  openGameSettings: () => {
    const state = get();
    if (state.panelMode === "game_settings") return;
    set({
      previousModeBeforeGameSettings: state.panelMode,
      panelMode: "game_settings",
      catalogTarget: null,
      selectedImportId: null,
    });
  },

  closeGameSettings: () => {
    const state = get();
    const prev = state.previousModeBeforeGameSettings;
    const targetMode: RightPanelMode =
      prev === "game_settings" || prev === "modpack_import"
        ? state.selectedInstanceId
          ? "overview"
          : "create_instance"
        : prev;
    set({
      panelMode: targetMode,
      selectedImportId: null,
    });
  },

  startModpackImport: (job, focusPanel = true) =>
    set((state) => ({
      modpackImports: {
        ...state.modpackImports,
        [job.importId]: job,
      },
      ...(focusPanel
        ? {
            selectedImportId: job.importId,
            panelMode: "modpack_import" as RightPanelMode,
            catalogTarget: null,
          }
        : {}),
    })),

  updateModpackImportProgress: (event) =>
    set((state) => {
      const existing = state.modpackImports[event.importId];
      if (!existing) return state;
      return {
        modpackImports: {
          ...state.modpackImports,
          [event.importId]: {
            ...existing,
            progress: event,
          },
        },
      };
    }),

  markModpackImportCancelling: (importId, cancelling) =>
    set((state) => {
      const existing = state.modpackImports[importId];
      if (!existing || existing.cancelling === cancelling) return state;
      return {
        modpackImports: {
          ...state.modpackImports,
          [importId]: {
            ...existing,
            cancelling,
          },
        },
      };
    }),

  finishModpackImport: (importId, createdInstanceId = null) =>
    set((state) => {
      if (!state.modpackImports[importId]) return state;
      const { [importId]: _removed, ...remaining } = state.modpackImports;
      const wasViewingThis =
        state.panelMode === "modpack_import" &&
        state.selectedImportId === importId;

      if (!wasViewingThis) {
        return { modpackImports: remaining };
      }

      if (createdInstanceId) {
        return {
          modpackImports: remaining,
          selectedImportId: null,
          selectedInstanceId: createdInstanceId,
          panelMode: "overview" as RightPanelMode,
        };
      }

      const nextImport = Object.values(remaining).sort(
        (a, b) => b.startedAt - a.startedAt
      )[0];
      if (nextImport) {
        return {
          modpackImports: remaining,
          selectedImportId: nextImport.importId,
          panelMode: "modpack_import" as RightPanelMode,
        };
      }

      return {
        modpackImports: remaining,
        selectedImportId: null,
        panelMode: state.selectedInstanceId
          ? ("overview" as RightPanelMode)
          : ("create_instance" as RightPanelMode),
      };
    }),

  openProjectInCatalog: (catalogKind, target) => {
    set((state) => ({
      catalogKind,
      catalogSource: target.source ?? state.catalogSource,
      catalogTarget: target,
      panelMode: "add_mods",
    }));
  },

  clearCatalogTarget: () => {
    if (get().catalogTarget === null) return;
    set({ catalogTarget: null });
  },

  setModInstall: (instanceId, projectId, install) =>
    set((state) => {
      const installs = { ...state.modInstalls[instanceId] };
      if (install) installs[projectId] = install;
      else delete installs[projectId];

      const modInstalls = { ...state.modInstalls };
      if (Object.keys(installs).length > 0) modInstalls[instanceId] = installs;
      else delete modInstalls[instanceId];
      return { modInstalls };
    }),

  toggleProfileSettings: () => {
    const state = get();
    if (
      state.panelMode === "profile_settings" ||
      state.panelMode === "add_account"
    ) {
      state.closeProfileOverlay();
    } else {
      state.setPanelMode("profile_settings");
    }
  },

  closeProfileOverlay: () => {
    const state = get();
    const prev = state.previousModeBeforeProfile;
    if (
      prev === "modpack_import" &&
      state.previousImportIdBeforeProfile &&
      state.modpackImports[state.previousImportIdBeforeProfile]
    ) {
      set({
        panelMode: "modpack_import",
        selectedImportId: state.previousImportIdBeforeProfile,
      });
      return;
    }
    const targetMode: RightPanelMode =
      prev === "profile_settings" ||
      prev === "add_account" ||
      prev === "modpack_import"
        ? "overview"
        : prev;
    set({
      panelMode: targetMode,
      selectedImportId: null,
    });
  },

  updateCreateInstanceDraft: (patch) =>
    set((state) => ({
      createInstanceDraft: {
        ...state.createInstanceDraft,
        ...(typeof patch === "function"
          ? patch(state.createInstanceDraft)
          : patch),
      },
    })),

  resetCreateInstanceDraft: () =>
    set({ createInstanceDraft: createInitialInstanceDraft() }),

  openConsole: (instanceId) => {
    const { panelMode, selectedInstanceId } = get();
    const targetId = instanceId ?? selectedInstanceId;
    set({
      selectedInstanceId: targetId ?? selectedInstanceId,
      previousModeBeforeConsole:
        panelMode === "console" ? "overview" : panelMode,
      panelMode: "console",
    });
  },

  closeConsole: () => {
    const { previousModeBeforeConsole } = get();
    set({
      panelMode:
        previousModeBeforeConsole === "console"
          ? "overview"
          : previousModeBeforeConsole,
    });
  },

  startSession: (session, focusPanel = true) =>
    set((state) => ({
      sessions: {
        ...state.sessions,
        [session.instanceId]: session,
      },
      ...(focusPanel
        ? {
            selectedInstanceId: session.instanceId,
            panelMode: "overview" as RightPanelMode,
          }
        : {}),
    })),

  updateSession: (instanceId, patch) =>
    set((state) => {
      const existing = state.sessions[instanceId];
      if (!existing) return state;
      return {
        sessions: {
          ...state.sessions,
          [instanceId]: { ...existing, ...patch },
        },
      };
    }),

  appendLog: (instanceId, line) =>
    set((state) => {
      const existing = state.sessions[instanceId];
      if (!existing) return state;
      const nextLogs =
        existing.logs.length >= 5000
          ? [...existing.logs.slice(existing.logs.length - 4999), line]
          : [...existing.logs, line];
      return {
        sessions: {
          ...state.sessions,
          [instanceId]: {
            ...existing,
            logs: nextLogs,
          },
        },
      };
    }),

  stopSession: (instanceId, exitCode = 0) =>
    set((state) => {
      const target = state.sessions[instanceId];
      if (!target) return state;

      const { [instanceId]: _removed, ...remaining } = state.sessions;
      const nowStr = new Date().toLocaleTimeString("en-US", { hour12: false });
      const finalLogs =
        exitCode !== 0
          ? [
              ...target.logs,
              `[${nowStr}] [rift] process exited with code ${exitCode}`,
            ]
          : [...target.logs, `[${nowStr}] [rift] session stopped (exit code 0)`];

      const lastRecord: LastRunRecord = {
        instanceId,
        instanceName: target.instanceName,
        mcVersion: target.mcVersion,
        logs: finalLogs,
        exitCode,
        finishedAt: Date.now(),
        crashDismissed: false,
      };

      return {
        sessions: remaining,
        lastRuns: {
          ...state.lastRuns,
          [instanceId]: lastRecord,
        },
      };
    }),

  dismissCrashBanner: (instanceId) =>
    set((state) => {
      const prev = state.lastRuns[instanceId];
      if (!prev) return state;
      return {
        lastRuns: {
          ...state.lastRuns,
          [instanceId]: { ...prev, crashDismissed: true },
        },
      };
    }),

  setOfflineFallbackOffer: (instanceId, reason) =>
    set((state) => ({
      offlineFallbackOffers: {
        ...state.offlineFallbackOffers,
        [instanceId]: { reason, offeredAt: Date.now() },
      },
    })),

  clearOfflineFallbackOffer: (instanceId) =>
    set((state) => {
      if (!state.offlineFallbackOffers[instanceId]) return state;
      const { [instanceId]: _removed, ...rest } = state.offlineFallbackOffers;
      return { offlineFallbackOffers: rest };
    }),

  pushToast: (rawMessage, tone = "neutral") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const fullRaw =
      rawMessage instanceof Error
        ? rawMessage.stack || rawMessage.message
        : String(rawMessage);
    const message =
      tone === "error" ? formatErrorMessage(rawMessage) : String(rawMessage);
    const detail =
      tone === "error" && fullRaw !== message ? fullRaw : undefined;
    const kind: NotificationKind = tone === "error" ? "error" : "system";
    const now = Date.now();
    const isCenterOpen = get().notificationCenterOpen;

    set((state) => {
      const head = state.notifications[0];
      let nextNotifications: NotificationItem[];
      if (
        head &&
        head.kind === kind &&
        head.message === message &&
        head.detail === detail &&
        !head.title
      ) {
        nextNotifications = [
          {
            ...head,
            id,
            createdAt: now,
            count: head.count + 1,
            unread: !state.notificationCenterOpen,
          },
          ...state.notifications.slice(1),
        ];
      } else {
        nextNotifications = [
          {
            id,
            kind,
            message,
            detail,
            createdAt: now,
            unread: !state.notificationCenterOpen,
            count: 1,
          },
          ...state.notifications,
        ].slice(0, 40);
      }

      const nextToasts = state.notificationCenterOpen
        ? state.toasts
        : [
            ...state.toasts.slice(-4),
            { id, kind, message, detail, tone },
          ];

      return {
        toasts: nextToasts,
        notifications: nextNotifications,
      };
    });

    if (tone === "neutral" && !isCenterOpen) {
      window.setTimeout(() => {
        set((state) => ({
          toasts: state.toasts.filter((t) => t.id !== id),
        }));
      }, 3000);
    }
  },

  pushPlayerNotification: (input) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const isCenterOpen = get().notificationCenterOpen;

    set((state) => {
      const head = state.notifications[0];
      let nextNotifications: NotificationItem[];
      if (
        head &&
        head.kind === input.kind &&
        head.playerId === input.playerId &&
        head.message === input.message
      ) {
        nextNotifications = [
          {
            ...head,
            id,
            createdAt: now,
            count: head.count + 1,
            unread: !state.notificationCenterOpen,
            avatarUrl: input.avatarUrl ?? head.avatarUrl,
          },
          ...state.notifications.slice(1),
        ];
      } else {
        nextNotifications = [
          {
            id,
            kind: input.kind,
            title: input.title,
            message: input.message,
            createdAt: now,
            unread: !state.notificationCenterOpen,
            count: 1,
            playerId: input.playerId,
            avatarUrl: input.avatarUrl ?? null,
          },
          ...state.notifications,
        ].slice(0, 40);
      }

      const nextToasts = state.notificationCenterOpen
        ? state.toasts
        : [
            ...state.toasts.slice(-4),
            {
              id,
              kind: input.kind,
              title: input.title,
              message: input.message,
              tone: "neutral" as const,
              playerId: input.playerId,
              avatarUrl: input.avatarUrl ?? null,
            },
          ];

      return {
        toasts: nextToasts,
        notifications: nextNotifications,
      };
    });

    if (!isCenterOpen) {
      window.setTimeout(() => {
        set((state) => ({
          toasts: state.toasts.filter((t) => t.id !== id),
        }));
      }, 4200);
    }
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),

  setNotificationCenterOpen: (open) =>
    set((state) => ({
      notificationCenterOpen: open,
      ...(open
        ? {
            toasts: [],
            notifications: state.notifications.map((n) =>
              n.unread ? { ...n, unread: false } : n
            ),
          }
        : {}),
    })),

  toggleNotificationCenter: () => {
    const next = !get().notificationCenterOpen;
    get().setNotificationCenterOpen(next);
  },

  markAllNotificationsRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) =>
        n.unread ? { ...n, unread: false } : n
      ),
    })),

  markPlayerNotificationsRead: (playerId) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.playerId !== playerId),
      notifications: state.notifications.map((n) =>
        n.playerId === playerId && n.unread ? { ...n, unread: false } : n
      ),
    })),

  removeNotification: (id) =>
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    })),

  clearNotifications: () =>
    set({
      notifications: [],
      toasts: [],
    }),
}));

export function useT() {
  const lang = useLauncherStore((s) => s.language);
  const t = (key: TranslationKey) => translate(lang, key);
  return { t, lang };
}
