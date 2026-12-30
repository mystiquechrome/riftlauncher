import { Channel, invoke } from "@tauri-apps/api/core";
import {
  DEFAULT_THEME,
  DEFAULT_WINDOW_TRANSPARENCY,
  normalizeAppTheme,
  readInitialTheme,
  readInitialWindowTransparency,
  writeStoredTheme,
  writeStoredWindowTransparency,
} from "@/shared/theme";
import {
  clampUiScale,
  DEFAULT_UI_SCALE,
  readInitialUiScale,
} from "@/shared/zoom";
import type {
  Account,
  AppSettings,
  ApplyPresetSummary,
  BatchModUpdateResult,
  CompanionBatchUpdateResult,
  CompanionInstallResult,
  CompanionInstanceStatus,
  CompanionOverviewSummary,
  ContentInstallResult,
  ContentPackKind,
  CrashDiagnosis,
  CreateInstanceInput,
  DataDirChangeResult,
  DataDirInfo,
  ExportMrpackInput,
  ExportMrpackResult,
  GlobalMcOptionsPreset,
  ImportMrpackInput,
  InstallModrinthModpackInput,
  InstalledMod,
  InstalledResourcePack,
  InstalledShaderPack,
  Instance,
  InstanceLogContent,
  InstanceLogFile,
  InstanceMcOptionsState,
  JavaInstallProgress,
  JavaInstallation,
  LoaderVersionSummary,
  ManagedJavaRuntime,
  McOptionsMode,
  MicrosoftAuthPollResult,
  MicrosoftClientIdStatus,
  MicrosoftDeviceCode,
  MinecraftVersionSummary,
  ModInstallProgress,
  ModLoader,
  ModUpdateInfo,
  ModUpdateTarget,
  ModpackImportProgressEvent,
  ModpackUpdateInfo,
  ModrinthInstallResult,
  ModrinthProjectDetails,
  ModrinthSearchParams,
  ModrinthSearchResult,
  ModrinthVersion,
  MrpackInspectInfo,
  NativeDragOutcome,
  PlatformInfo,
  PreparedDragExport,
  RepairInstanceResult,
  RepairProgress,
  SaveGlobalMcOptionsInput,
  ScreenshotItem,
  SkinEntry,
  SkinProfileState,
  SkinVariant,
  StorageStats,
  UpdateCheckResult,
  UpdateInstanceInput,
  UpdateInstanceMcOptionsInput,
  UpdateSettingsInput,
  UpdateSkinInput,
  UploadSkinInput,
  WorldBackupResult,
  WorldSummary,
} from "@/shared/types";
import { DEMO_SCREENSHOTS } from "@/features/players/demoArt";

export const isTauriRuntime = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const fallbackVersions: MinecraftVersionSummary[] = [
  {
    id: "1.21.4",
    releaseType: "release",
    releaseTime: "2024-12-03T10:12:57+00:00",
    isLatestRelease: true,
    changelog:
      "Minecraft 1.21.4 — The Garden Awakens\n\n• New Pale Garden biome and Creaking mob.\n• Resin blocks and pale oak.",
  },
  {
    id: "1.21.1",
    releaseType: "release",
    releaseTime: "2024-08-08T12:24:45+00:00",
    isLatestRelease: false,
    changelog:
      "Minecraft 1.21.1 — Tricky Trials\n\n• Trial Chambers, Breeze, Mace, and Crafter.",
  },
  {
    id: "1.20.4",
    releaseType: "release",
    releaseTime: "2023-12-07T12:56:20+00:00",
    isLatestRelease: false,
    changelog: null,
  },
  {
    id: "1.20.1",
    releaseType: "release",
    releaseTime: "2023-06-12T13:25:51+00:00",
    isLatestRelease: false,
    changelog:
      "Minecraft 1.20.1 — Trails & Tales\n\n• Archaeology, cherry grove, and camels.",
  },
  {
    id: "1.19.2",
    releaseType: "release",
    releaseTime: "2022-08-05T11:57:05+00:00",
    isLatestRelease: false,
    changelog: null,
  },
  {
    id: "25w10a",
    releaseType: "snapshot",
    releaseTime: "2025-03-05T14:20:00+00:00",
    isLatestRelease: false,
    changelog: null,
  },
  {
    id: "b1.7.3",
    releaseType: "old_beta",
    releaseTime: "2011-07-08T00:00:00+00:00",
    isLatestRelease: false,
    changelog: null,
  },
  {
    id: "a1.2.6",
    releaseType: "old_alpha",
    releaseTime: "2010-12-03T00:00:00+00:00",
    isLatestRelease: false,
    changelog: null,
  },
];

let mockInstances: Instance[] = [];
let mockAccounts: Account[] = [];
let mockMods: Record<string, InstalledMod[]> = {};
let mockResourcepacks: Record<string, InstalledResourcePack[]> = {};
let mockShaderpacks: Record<string, InstalledShaderPack[]> = {};
let mockWorlds: Record<string, WorldSummary[]> = {};
let mockScreenshotFavorites = new Set<string>();
let mockDeletedScreenshots = new Set<string>();
let mockSkins: Record<string, SkinEntry[]> = {};
const previewModpackImports = new Map<string, AbortController>();
let mockSettings: AppSettings = {
  defaultMemoryMb: 4096,
  maxConcurrentDownloads: 8,
  closeOnLaunch: false,
  customJavaPath: null,
  language: "en",
  uiScale: DEFAULT_UI_SCALE,
  theme: DEFAULT_THEME,
  windowTransparency: DEFAULT_WINDOW_TRANSPARENCY,
  dataDir: "~/Library/Application Support/app.rift.launcher",
};
const PREVIEW_GLOBAL_MC_OPTIONS_KEY = "rift_global_mc_options_v1";

function loadMockGlobalPreset(): GlobalMcOptionsPreset {
  try {
    const raw = window.localStorage.getItem(PREVIEW_GLOBAL_MC_OPTIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as GlobalMcOptionsPreset;
      if (parsed && typeof parsed === "object") {
        return {
          defaultMode:
            parsed.defaultMode === "sync" ||
            parsed.defaultMode === "once" ||
            parsed.defaultMode === "off"
              ? parsed.defaultMode
              : "once",
          options:
            parsed.options && typeof parsed.options === "object"
              ? { ...parsed.options }
              : {},
          updatedAt: parsed.updatedAt ?? null,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { defaultMode: "once", options: {}, updatedAt: null };
}

let mockGlobalMcOptions: GlobalMcOptionsPreset = loadMockGlobalPreset();
const mockInstanceMcOptions: Record<
  string,
  { fileExists: boolean; options: Record<string, string> }
> = {};

function saveMockGlobalPreset(next: GlobalMcOptionsPreset) {
  mockGlobalMcOptions = {
    defaultMode: next.defaultMode,
    options: { ...next.options },
    updatedAt: next.updatedAt,
  };
  try {
    window.localStorage.setItem(
      PREVIEW_GLOBAL_MC_OPTIONS_KEY,
      JSON.stringify(mockGlobalMcOptions)
    );
  } catch {
    // ignore storage errors
  }
}

async function simulateModpackImport(
  importId: string,
  stages: ReadonlyArray<readonly [string, number, number, number]>,
  downloadFile: string,
  onProgress?: (event: ModpackImportProgressEvent) => void
) {
  const controller = new AbortController();
  previewModpackImports.set(importId, controller);
  try {
    for (const [stage, progress, completedFiles, totalFiles] of stages) {
      onProgress?.({
        importId,
        stage,
        progress,
        completedFiles,
        totalFiles,
        currentFile: stage === "downloading_files" ? downloadFile : null,
      });
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      if (controller.signal.aborted) throw new Error("import cancelled");
    }
  } finally {
    previewModpackImports.delete(importId);
  }
}

export const riftApi = {
  async getPlatformInfo(): Promise<PlatformInfo> {
    if (!isTauriRuntime()) {
      return {
        os: "macos",
        arch: "aarch64",
        target: "macos-arm64",
        appVersion: "0.1.0",
        totalMemoryMb: 16384,
      };
    }
    return invoke<PlatformInfo>("get_platform_info");
  },

  async getMinecraftVersions(
    forceRefresh = false
  ): Promise<MinecraftVersionSummary[]> {
    if (!isTauriRuntime()) {
      return fallbackVersions;
    }
    return invoke<MinecraftVersionSummary[]>("get_minecraft_versions", {
      forceRefresh,
    });
  },

  async getLoaderVersions(
    loader: ModLoader,
    mcVersion: string
  ): Promise<LoaderVersionSummary[]> {
    if (loader === "vanilla") return [];
    if (!isTauriRuntime()) {
      if (loader === "fabric") {
        return [
          { version: "0.16.10", stable: true },
          { version: "0.16.9", stable: true },
          { version: "0.16.7", stable: true },
        ];
      }
      if (loader === "quilt") {
        return [
          { version: "0.28.1", stable: true },
          { version: "0.27.1", stable: true },
        ];
      }
      if (loader === "neoforge") {
        return [
          { version: "21.4.115", stable: true },
          { version: "21.4.100-beta", stable: false },
        ];
      }
      return [{ version: "54.1.0", stable: true }];
    }
    return invoke<LoaderVersionSummary[]>("get_loader_versions", {
      loader,
      mcVersion,
    });
  },

  async listInstances(): Promise<Instance[]> {
    if (!isTauriRuntime()) {
      return [...mockInstances].sort((a, b) => {
        const aHas = a.sortOrder !== null && a.sortOrder !== undefined;
        const bHas = b.sortOrder !== null && b.sortOrder !== undefined;
        if (aHas && bHas) return a.sortOrder! - b.sortOrder!;
        if (aHas !== bHas) return aHas ? -1 : 1;
        return Number(b.isFavorite) - Number(a.isFavorite);
      });
    }
    return invoke<Instance[]>("list_instances");
  },

  async createInstance(input: CreateInstanceInput): Promise<Instance> {
    if (!isTauriRuntime()) {
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const resolvedMode: McOptionsMode =
        input.mcOptionsMode ?? mockGlobalMcOptions.defaultMode ?? "once";
      const hasPresetKeys = Object.keys(mockGlobalMcOptions.options).length > 0;
      const applied = resolvedMode !== "off" && hasPresetKeys;
      if (applied) {
        mockInstanceMcOptions[id] = {
          fileExists: true,
          options: { ...mockGlobalMcOptions.options },
        };
      }
      const created: Instance = {
        id,
        name: input.name.trim(),
        mcVersion: input.mcVersion,
        loader: input.loader,
        loaderVersion: input.loaderVersion ?? null,
        memoryMb: input.memoryMb ?? null,
        jvmArgs: null,
        javaPath: null,
        windowWidth: null,
        windowHeight: null,
        fullscreen: false,
        preLaunchHook: null,
        postExitHook: null,
        envVars: null,
        quickPlayServer: null,
        closeOnLaunch: null,
        iconAccent: input.iconAccent ?? "#4ade80",
        iconData: input.iconData ?? null,
        bannerPreset: null,
        bannerData: null,
        description: input.description ?? null,
        descriptionHtml: null,
        isFavorite: false,
        companionEnabled: Boolean(input.companionEnabled),
        mcOptionsMode: resolvedMode,
        mcOptionsApplied: applied,
        modpackSource: null,
        modpackProjectId: null,
        modpackVersionId: null,
        modpackVersionName: null,
        playtimeSeconds: 0,
        lastPlayedAt: null,
        createdAt: now,
        updatedAt: now,
        path: `${mockSettings.dataDir}/instances/${id}`,
      };
      mockInstances = [created, ...mockInstances];
      return created;
    }
    return invoke<Instance>("create_instance", { input });
  },

  async updateInstance(input: UpdateInstanceInput): Promise<Instance> {
    if (!isTauriRuntime()) {
      mockInstances = mockInstances.map((inst) =>
        inst.id === input.id
          ? {
              ...inst,
              name: input.name,
              mcVersion: input.mcVersion,
              loader: input.loader,
              loaderVersion:
                input.loaderVersion !== undefined
                  ? input.loaderVersion
                  : inst.loaderVersion,
              memoryMb: input.memoryMb,
              jvmArgs: input.jvmArgs,
              javaPath:
                input.javaPath !== undefined ? input.javaPath : inst.javaPath,
              windowWidth:
                input.windowWidth !== undefined
                  ? input.windowWidth
                  : inst.windowWidth,
              windowHeight:
                input.windowHeight !== undefined
                  ? input.windowHeight
                  : inst.windowHeight,
              fullscreen:
                input.fullscreen !== undefined
                  ? input.fullscreen
                  : inst.fullscreen,
              preLaunchHook:
                input.preLaunchHook !== undefined
                  ? input.preLaunchHook
                  : inst.preLaunchHook,
              postExitHook:
                input.postExitHook !== undefined
                  ? input.postExitHook
                  : inst.postExitHook,
              envVars:
                input.envVars !== undefined ? input.envVars : inst.envVars,
              quickPlayServer:
                input.quickPlayServer !== undefined
                  ? input.quickPlayServer
                  : inst.quickPlayServer,
              closeOnLaunch:
                input.closeOnLaunch !== undefined
                  ? input.closeOnLaunch
                  : inst.closeOnLaunch,
              iconAccent: input.iconAccent,
              iconData: input.iconData,
              bannerPreset:
                input.bannerPreset !== undefined
                  ? input.bannerPreset
                  : inst.bannerPreset,
              bannerData:
                input.bannerData !== undefined
                  ? input.bannerData
                  : inst.bannerData,
              description: input.description,
              descriptionHtml:
                input.descriptionHtml !== undefined
                  ? input.descriptionHtml
                  : inst.descriptionHtml,
              updatedAt: new Date().toISOString(),
            }
          : inst
      );
      const found = mockInstances.find((i) => i.id === input.id);
      if (!found) throw new Error("Instance not found");
      return found;
    }
    return invoke<Instance>("update_instance", { input });
  },

  async duplicateInstance(id: string): Promise<Instance> {
    if (!isTauriRuntime()) {
      const orig = mockInstances.find((i) => i.id === id);
      if (!orig) throw new Error("Instance not found");
      const now = new Date().toISOString();
      const newId = crypto.randomUUID();
      const copy: Instance = {
        ...orig,
        id: newId,
        name: `${orig.name} (copy)`,
        isFavorite: false,
        playtimeSeconds: 0,
        lastPlayedAt: null,
        createdAt: now,
        updatedAt: now,
        path: `${mockSettings.dataDir}/instances/${newId}`,
      };
      mockInstances = [...mockInstances, copy];
      if (mockMods[id]) {
        mockMods[newId] = mockMods[id].map((m) => ({ ...m }));
      }
      if (mockInstanceMcOptions[id]) {
        mockInstanceMcOptions[newId] = {
          fileExists: mockInstanceMcOptions[id].fileExists,
          options: { ...mockInstanceMcOptions[id].options },
        };
      }
      return copy;
    }
    return invoke<Instance>("duplicate_instance", { id });
  },

  async toggleFavorite(id: string): Promise<Instance> {
    if (!isTauriRuntime()) {
      mockInstances = mockInstances.map((inst) =>
        inst.id === id ? { ...inst, isFavorite: !inst.isFavorite } : inst
      );
      const found = mockInstances.find((i) => i.id === id);
      if (!found) throw new Error("Instance not found");
      return found;
    }
    return invoke<Instance>("toggle_favorite", { id });
  },

  async reorderInstances(orderedIds: string[]): Promise<Instance[]> {
    if (!isTauriRuntime()) {
      const rank = new Map(orderedIds.map((id, idx) => [id, idx]));
      let tail = orderedIds.length;
      mockInstances = mockInstances.map((inst) => {
        const idx = rank.get(inst.id);
        return {
          ...inst,
          sortOrder: idx !== undefined ? idx : tail++,
        };
      });
      return this.listInstances();
    }
    return invoke<Instance[]>("reorder_instances", { orderedIds });
  },

  async prepareInstanceDragExport(
    instanceId: string
  ): Promise<PreparedDragExport> {
    if (!isTauriRuntime()) {
      const inst = mockInstances.find((i) => i.id === instanceId);
      const safeName = `${(inst?.name || "modpack").replace(/[^\w.-]+/g, "-")}.mrpack`;
      return {
        filePath: `/tmp/${safeName}`,
        fileName: safeName,
        totalSizeBytes: 12_400,
        cached: false,
      };
    }
    return invoke<PreparedDragExport>("prepare_instance_drag_export", {
      instanceId,
    });
  },

  async startFileDrag(
    filePath: string,
    iconPngBase64?: string | null
  ): Promise<NativeDragOutcome> {
    if (!isTauriRuntime()) {
      return "cancelled";
    }
    return invoke<NativeDragOutcome>("start_file_drag", {
      filePath,
      iconPngBase64: iconPngBase64 ?? null,
    });
  },

  async deleteInstance(id: string): Promise<void> {
    if (!isTauriRuntime()) {
      mockInstances = mockInstances.filter((item) => item.id !== id);
      return;
    }
    return invoke<void>("delete_instance", { id });
  },

  async listInstanceMods(instanceId: string): Promise<InstalledMod[]> {
    if (!isTauriRuntime()) {
      return mockMods[instanceId] ?? [];
    }
    return invoke<InstalledMod[]>("list_instance_mods", { instanceId });
  },

  async toggleInstanceMod(
    instanceId: string,
    fileName: string
  ): Promise<InstalledMod[]> {
    if (!isTauriRuntime()) {
      const list = mockMods[instanceId] ?? [];
      mockMods[instanceId] = list.map((m) => {
        if (m.fileName !== fileName) return m;
        const nextEnabled = !m.enabled;
        const nextFileName = nextEnabled
          ? m.fileName.replace(/\.disabled$/, "")
          : `${m.fileName}.disabled`;
        return { ...m, enabled: nextEnabled, fileName: nextFileName };
      });
      return mockMods[instanceId];
    }
    return invoke<InstalledMod[]>("toggle_instance_mod", {
      instanceId,
      fileName,
    });
  },

  async setInstanceModsEnabled(
    instanceId: string,
    fileNames: string[],
    enabled: boolean
  ): Promise<InstalledMod[]> {
    if (!isTauriRuntime()) {
      const targetSet = new Set(fileNames);
      const list = mockMods[instanceId] ?? [];
      mockMods[instanceId] = list.map((m) => {
        if (!targetSet.has(m.fileName) || m.enabled === enabled) return m;
        const nextFileName = enabled
          ? m.fileName.replace(/\.disabled$/, "")
          : `${m.fileName}.disabled`;
        return { ...m, enabled, fileName: nextFileName };
      });
      return mockMods[instanceId];
    }
    return invoke<InstalledMod[]>("set_instance_mods_enabled", {
      instanceId,
      fileNames,
      enabled,
    });
  },

  async installInstanceMods(
    instanceId: string,
    filePaths: string[]
  ): Promise<InstalledMod[]> {
    if (!isTauriRuntime()) {
      const existing = mockMods[instanceId] ?? [];
      const added: InstalledMod[] = filePaths
        .filter((p) => p.toLowerCase().endsWith(".jar"))
        .map((p) => {
          const name = p.split(/[\\/]/).pop() ?? p;
          return {
            fileName: name,
            displayName: name.replace(/\.jar$/, "").replace(/[_-]/g, " "),
            modId: null,
            version: null,
            description: null,
            iconData: null,
            iconUrl: null,
            source: null,
            projectId: null,
            versionId: null,
            enabled: true,
            sizeBytes: 128_000,
          };
        });
      mockMods[instanceId] = [...existing, ...added];
      return mockMods[instanceId];
    }
    return invoke<InstalledMod[]>("install_instance_mods", {
      instanceId,
      filePaths,
    });
  },

  async deleteInstanceMod(
    instanceId: string,
    fileName: string
  ): Promise<InstalledMod[]> {
    if (!isTauriRuntime()) {
      mockMods[instanceId] = (mockMods[instanceId] ?? []).filter(
        (m) => m.fileName !== fileName
      );
      return mockMods[instanceId];
    }
    return invoke<InstalledMod[]>("delete_instance_mod", {
      instanceId,
      fileName,
    });
  },

  async deleteInstanceMods(
    instanceId: string,
    fileNames: string[]
  ): Promise<InstalledMod[]> {
    if (!isTauriRuntime()) {
      const removeSet = new Set(fileNames);
      mockMods[instanceId] = (mockMods[instanceId] ?? []).filter(
        (m) => !removeSet.has(m.fileName)
      );
      return mockMods[instanceId];
    }
    return invoke<InstalledMod[]>("delete_instance_mods", {
      instanceId,
      fileNames,
    });
  },

  async searchModrinthMods(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      const facets: string[][] = [["project_type:mod"]];
      if (params.mcVersion) facets.push([`versions:${params.mcVersion}`]);
      if (params.loader && params.loader !== "vanilla") {
        facets.push(
          params.loader === "quilt"
            ? ["categories:quilt", "categories:fabric"]
            : [`categories:${params.loader}`]
        );
      }
      for (const cat of params.categories ?? []) {
        if (cat.trim()) facets.push([`categories:${cat.trim()}`]);
      }
      const query = params.query.trim();
      const index = params.sort ?? (query ? "relevance" : "downloads");
      const url = new URL("https://api.modrinth.com/v2/search");
      url.searchParams.set("query", query);
      url.searchParams.set("facets", JSON.stringify(facets));
      url.searchParams.set("index", index);
      url.searchParams.set("offset", String(params.offset ?? 0));
      url.searchParams.set("limit", String(params.limit ?? 20));
      const resp = await fetch(url.toString());
      if (!resp.ok) throw new Error(`Modrinth search failed (${resp.status})`);
      const raw = (await resp.json()) as {
        hits: Array<{
          project_id: string;
          slug: string;
          title: string;
          description: string;
          author: string;
          icon_url?: string | null;
          color?: number | null;
          featured_gallery?: string | null;
          gallery?: string[];
          downloads: number;
          follows: number;
          categories: string[];
          display_categories?: string[];
          client_side: string;
          server_side: string;
          versions: string[];
          date_modified: string;
          latest_version?: string | null;
        }>;
        offset: number;
        limit: number;
        total_hits: number;
      };
      return {
        hits: raw.hits.map((h) => ({
          projectId: h.project_id,
          slug: h.slug,
          title: h.title,
          description: h.description,
          author: h.author,
          iconUrl: h.icon_url || null,
          color: typeof h.color === "number" ? h.color : null,
          featuredGallery: h.featured_gallery || null,
          gallery: (h.gallery ?? []).filter(Boolean),
          downloads: h.downloads,
          follows: h.follows,
          categories: h.categories ?? [],
          displayCategories: h.display_categories ?? [],
          clientSide: h.client_side,
          serverSide: h.server_side,
          versions: h.versions ?? [],
          dateModified: h.date_modified,
          latestVersion: h.latest_version ?? null,
        })),
        offset: raw.offset,
        limit: raw.limit,
        totalHits: raw.total_hits,
      };
    }

    return invoke<ModrinthSearchResult>("modrinth_search_mods", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: params.loader ?? null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async searchModrinthModpacks(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      const facets: string[][] = [["project_type:modpack"]];
      if (params.mcVersion) facets.push([`versions:${params.mcVersion}`]);
      if (params.loader && params.loader !== "vanilla") {
        facets.push([`categories:${params.loader}`]);
      }
      for (const cat of params.categories ?? []) {
        if (cat.trim()) facets.push([`categories:${cat.trim()}`]);
      }
      const query = params.query.trim();
      const index = params.sort ?? (query ? "relevance" : "downloads");
      const url = new URL("https://api.modrinth.com/v2/search");
      url.searchParams.set("query", query);
      url.searchParams.set("facets", JSON.stringify(facets));
      url.searchParams.set("index", index);
      url.searchParams.set("offset", String(params.offset ?? 0));
      url.searchParams.set("limit", String(params.limit ?? 20));
      const resp = await fetch(url.toString());
      if (!resp.ok) throw new Error(`Modrinth search failed (${resp.status})`);
      const raw = (await resp.json()) as {
        hits: Array<{
          project_id: string;
          slug: string;
          title: string;
          description: string;
          author: string;
          icon_url?: string | null;
          color?: number | null;
          featured_gallery?: string | null;
          gallery?: string[];
          downloads: number;
          follows: number;
          categories: string[];
          display_categories?: string[];
          client_side: string;
          server_side: string;
          versions: string[];
          date_modified: string;
          latest_version?: string | null;
        }>;
        offset: number;
        limit: number;
        total_hits: number;
      };
      return {
        hits: raw.hits.map((h) => ({
          projectId: h.project_id,
          slug: h.slug,
          title: h.title,
          description: h.description,
          author: h.author,
          iconUrl: h.icon_url || null,
          color: typeof h.color === "number" ? h.color : null,
          featuredGallery: h.featured_gallery || null,
          gallery: (h.gallery ?? []).filter(Boolean),
          downloads: h.downloads,
          follows: h.follows,
          categories: h.categories ?? [],
          displayCategories: h.display_categories ?? [],
          clientSide: h.client_side,
          serverSide: h.server_side,
          versions: h.versions ?? [],
          dateModified: h.date_modified,
          latestVersion: h.latest_version ?? null,
        })),
        offset: raw.offset,
        limit: raw.limit,
        totalHits: raw.total_hits,
      };
    }

    return invoke<ModrinthSearchResult>("modrinth_search_modpacks", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: params.loader ?? null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async getModrinthProject(projectId: string): Promise<ModrinthProjectDetails> {
    if (!isTauriRuntime()) {
      const resp = await fetch(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}`
      );
      if (!resp.ok) throw new Error(`Modrinth project error (${resp.status})`);
      const raw = (await resp.json()) as {
        id: string;
        slug: string;
        title: string;
        description: string;
        body: string;
        categories: string[];
        additional_categories?: string[];
        loaders?: string[];
        game_versions?: string[];
        downloads: number;
        followers: number;
        icon_url?: string | null;
        color?: number | null;
        gallery?: Array<{
          url: string;
          raw_url?: string | null;
          featured?: boolean;
          title?: string | null;
          description?: string | null;
          created?: string;
          ordering?: number;
        }>;
        source_url?: string | null;
        issues_url?: string | null;
        wiki_url?: string | null;
        discord_url?: string | null;
        client_side: string;
        server_side: string;
        license?: { id?: string; name?: string } | null;
        published?: string;
        updated: string;
      };
      const mergedCategories = Array.from(
        new Set([...(raw.categories ?? []), ...(raw.additional_categories ?? [])])
      );
      const gallery = (raw.gallery ?? [])
        .filter((g) => Boolean(g.url?.trim()))
        .map((g) => ({
          url: g.url.trim(),
          rawUrl: g.raw_url?.trim() || null,
          featured: Boolean(g.featured),
          title: g.title?.trim() || null,
          description: g.description?.trim() || null,
          created: g.created ?? "",
          ordering: typeof g.ordering === "number" ? g.ordering : 0,
        }))
        .sort((a, b) => a.ordering - b.ordering);
      return {
        id: raw.id,
        slug: raw.slug,
        title: raw.title,
        description: raw.description,
        body: raw.body,
        categories: mergedCategories,
        loaders: raw.loaders ?? [],
        gameVersions: raw.game_versions ?? [],
        downloads: raw.downloads,
        followers: raw.followers,
        iconUrl: raw.icon_url || null,
        color: typeof raw.color === "number" ? raw.color : null,
        gallery,
        sourceUrl: raw.source_url || null,
        issuesUrl: raw.issues_url || null,
        wikiUrl: raw.wiki_url || null,
        discordUrl: raw.discord_url || null,
        clientSide: raw.client_side,
        serverSide: raw.server_side,
        licenseId: raw.license?.id || raw.license?.name || null,
        published: raw.published ?? "",
        updated: raw.updated,
      };
    }
    return invoke<ModrinthProjectDetails>("modrinth_get_project", {
      projectId,
    });
  },

  async getModrinthProjectVersions(
    projectId: string,
    mcVersion?: string | null,
    loader?: ModLoader | null
  ): Promise<ModrinthVersion[]> {
    if (!isTauriRuntime()) {
      const url = new URL(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version`
      );
      if (loader && loader !== "vanilla") {
        url.searchParams.set(
          "loaders",
          JSON.stringify(loader === "quilt" ? ["quilt", "fabric"] : [loader])
        );
      }
      if (mcVersion) {
        url.searchParams.set("game_versions", JSON.stringify([mcVersion]));
      }
      const resp = await fetch(url.toString());
      if (!resp.ok) throw new Error(`Modrinth versions error (${resp.status})`);
      const raw = (await resp.json()) as Array<{
        id: string;
        project_id: string;
        name: string;
        version_number: string;
        version_type: string;
        changelog?: string | null;
        date_published: string;
        downloads: number;
        loaders: string[];
        game_versions: string[];
        files: Array<{
          url: string;
          filename: string;
          primary: boolean;
          size: number;
          hashes?: { sha1?: string; sha512?: string };
        }>;
        dependencies: Array<{
          version_id?: string | null;
          project_id?: string | null;
          file_name?: string | null;
          dependency_type: string;
        }>;
      }>;
      return raw.map((v) => ({
        id: v.id,
        projectId: v.project_id,
        name: v.name,
        versionNumber: v.version_number,
        versionType: v.version_type,
        changelog: v.changelog ?? null,
        datePublished: v.date_published,
        downloads: v.downloads,
        loaders: v.loaders ?? [],
        gameVersions: v.game_versions ?? [],
        files: (v.files ?? []).map((f) => ({
          url: f.url,
          filename: f.filename,
          primary: f.primary,
          size: f.size,
          sha1: f.hashes?.sha1 ?? null,
          sha512: f.hashes?.sha512 ?? null,
        })),
        dependencies: (v.dependencies ?? []).map((d) => ({
          versionId: d.version_id ?? null,
          projectId: d.project_id ?? null,
          fileName: d.file_name ?? null,
          dependencyType: d.dependency_type,
        })),
      }));
    }
    return invoke<ModrinthVersion[]>("modrinth_get_project_versions", {
      projectId,
      mcVersion: mcVersion ?? null,
      loader: loader ?? null,
    });
  },

  async getModrinthModpackVersions(
    projectId: string,
    mcVersion?: string | null,
    loader?: ModLoader | null
  ): Promise<ModrinthVersion[]> {
    if (!isTauriRuntime()) {
      const url = new URL(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version`
      );
      if (loader && loader !== "vanilla") {
        url.searchParams.set("loaders", JSON.stringify([loader]));
      }
      if (mcVersion) {
        url.searchParams.set("game_versions", JSON.stringify([mcVersion]));
      }
      const resp = await fetch(url.toString());
      if (!resp.ok) throw new Error(`Modrinth versions error (${resp.status})`);
      const raw = (await resp.json()) as Array<{
        id: string;
        project_id: string;
        name: string;
        version_number: string;
        version_type: string;
        changelog?: string | null;
        date_published: string;
        downloads: number;
        loaders: string[];
        game_versions: string[];
        files: Array<{
          url: string;
          filename: string;
          primary: boolean;
          size: number;
          hashes?: { sha1?: string; sha512?: string };
        }>;
        dependencies: Array<{
          version_id?: string | null;
          project_id?: string | null;
          file_name?: string | null;
          dependency_type: string;
        }>;
      }>;
      return raw.map((v) => ({
        id: v.id,
        projectId: v.project_id,
        name: v.name,
        versionNumber: v.version_number,
        versionType: v.version_type,
        changelog: v.changelog ?? null,
        datePublished: v.date_published,
        downloads: v.downloads,
        loaders: v.loaders ?? [],
        gameVersions: v.game_versions ?? [],
        files: (v.files ?? []).map((f) => ({
          url: f.url,
          filename: f.filename,
          primary: f.primary,
          size: f.size,
          sha1: f.hashes?.sha1 ?? null,
          sha512: f.hashes?.sha512 ?? null,
        })),
        dependencies: (v.dependencies ?? []).map((d) => ({
          versionId: d.version_id ?? null,
          projectId: d.project_id ?? null,
          fileName: d.file_name ?? null,
          dependencyType: d.dependency_type,
        })),
      }));
    }
    return invoke<ModrinthVersion[]>("modrinth_get_modpack_versions", {
      projectId,
      mcVersion: mcVersion ?? null,
      loader: loader ?? null,
    });
  },

  async inspectMrpack(filePath: string): Promise<MrpackInspectInfo> {
    if (!isTauriRuntime()) {
      const isZip = filePath.toLowerCase().endsWith(".zip");
      const base =
        filePath
          .split(/[\\/]/)
          .pop()
          ?.replace(/\.(mrpack|zip)$/i, "") || "Imported Modpack";
      return {
        format: isZip ? "curseforge" : "mrpack",
        filePath,
        name: base,
        versionId: "1.0.0",
        summary: isZip ? "Preview CurseForge modpack" : "Preview .mrpack archive",
        mcVersion: "1.21.4",
        loader: isZip ? "neoforge" : "fabric",
        loaderVersion: isZip ? "21.4.115" : "0.16.10",
        fileCount: 24,
        totalDownloadBytes: isZip ? 0 : 18 * 1024 * 1024,
        overridesCount: 6,
        iconData: null,
      };
    }
    return invoke<MrpackInspectInfo>("inspect_mrpack", { filePath });
  },

  async importMrpack(
    input: ImportMrpackInput & {
      onPreviewProgress?: (ev: ModpackImportProgressEvent) => void;
    }
  ): Promise<Instance> {
    if (!isTauriRuntime()) {
      const stages: Array<[string, number, number, number]> = [
        ["extracting", 15, 0, 24],
        ["downloading_files", 55, 12, 24],
        ["downloading_files", 88, 24, 24],
        ["finalizing", 97, 24, 24],
        ["done", 100, 24, 24],
      ];
      await simulateModpackImport(
        input.importId,
        stages,
        "sodium-fabric.jar",
        input.onPreviewProgress
      );
      return this.createInstance({
        name: input.name?.trim() || "Imported Modpack",
        mcVersion: "1.21.4",
        loader: "fabric",
        loaderVersion: "0.16.10",
        iconAccent: input.iconAccent ?? null,
        iconData: input.iconData ?? null,
        description: input.description ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      });
    }
    return invoke<Instance>("import_mrpack", {
      input: {
        importId: input.importId,
        filePath: input.filePath,
        name: input.name ?? null,
        description: input.description ?? null,
        iconAccent: input.iconAccent ?? null,
        iconData: input.iconData ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      },
    });
  },

  async installModrinthModpack(
    input: InstallModrinthModpackInput & {
      onPreviewProgress?: (ev: ModpackImportProgressEvent) => void;
    }
  ): Promise<Instance> {
    if (!isTauriRuntime()) {
      const stages: Array<[string, number, number, number]> = [
        ["resolving", 5, 0, 0],
        ["downloading_pack", 16, 0, 0],
        ["extracting", 22, 0, 32],
        ["downloading_files", 60, 16, 32],
        ["downloading_files", 90, 32, 32],
        ["finalizing", 97, 32, 32],
        ["done", 100, 32, 32],
      ];
      await simulateModpackImport(
        input.importId,
        stages,
        "fabric-api.jar",
        input.onPreviewProgress
      );
      return this.createInstance({
        name: input.name?.trim() || input.projectId,
        mcVersion: input.mcVersion || "1.21.4",
        loader: input.loader || "fabric",
        loaderVersion: "0.16.10",
        iconAccent: input.iconAccent ?? null,
        iconData: null,
        description: input.description ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      });
    }
    return invoke<Instance>("modrinth_install_modpack", {
      input: {
        importId: input.importId,
        projectId: input.projectId,
        versionId: input.versionId ?? null,
        mcVersion: input.mcVersion ?? null,
        loader: input.loader ?? null,
        name: input.name ?? null,
        description: input.description ?? null,
        iconUrl: input.iconUrl ?? null,
        iconAccent: input.iconAccent ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      },
    });
  },

  async cancelModpackImport(importId: string): Promise<boolean> {
    if (!isTauriRuntime()) {
      const controller = previewModpackImports.get(importId);
      controller?.abort();
      return controller !== undefined;
    }
    return invoke<boolean>("cancel_modpack_import", { importId });
  },

  async installModrinthMod(input: {
    instanceId: string;
    projectId: string;
    versionId?: string | null;
    slug?: string | null;
    title?: string | null;
    iconUrl?: string | null;
    onProgress: (progress: ModInstallProgress) => void;
  }): Promise<ModrinthInstallResult> {
    if (!isTauriRuntime()) {
      const steps = [[12, 120], [44, 160], [78, 160], [100, 100]];
      for (const [progress, delay] of steps) {
        input.onProgress({ progress, dependency: null });
        await new Promise((r) => window.setTimeout(r, delay));
      }
      const existing = mockMods[input.instanceId] ?? [];
      const filename = `${input.slug ?? input.projectId}.jar`;
      const mod: InstalledMod = {
        fileName: filename,
        displayName: input.title ?? input.slug ?? input.projectId,
        modId: input.slug ?? null,
        version: input.versionId ?? "latest",
        description: null,
        iconData: null,
        iconUrl: input.iconUrl ?? null,
        source: "modrinth",
        projectId: input.projectId,
        versionId: input.versionId ?? "mock-ver",
        enabled: true,
        sizeBytes: 512_000,
      };
      mockMods[input.instanceId] = [
        ...existing.filter((m) => m.projectId !== input.projectId),
        mod,
      ];
      return {
        installedFile: filename,
        projectId: input.projectId,
        versionId: input.versionId ?? "mock-ver",
        installedDependencies: [],
        mods: mockMods[input.instanceId],
      };
    }
    const onProgress = new Channel(input.onProgress);
    return invoke<ModrinthInstallResult>("modrinth_install_mod", {
      instanceId: input.instanceId,
      projectId: input.projectId,
      versionId: input.versionId ?? null,
      slug: input.slug ?? null,
      title: input.title ?? null,
      iconUrl: input.iconUrl ?? null,
      onProgress,
    });
  },

  async listAccounts(): Promise<Account[]> {
    if (!isTauriRuntime()) {
      return [...mockAccounts];
    }
    return invoke<Account[]>("list_accounts");
  },

  async createOfflineAccount(username: string): Promise<Account> {
    if (!isTauriRuntime()) {
      const trimmed = username.trim();
      if (trimmed.length < 3 || trimmed.length > 16) {
        throw new Error("username must be between 3 and 16 characters");
      }
      if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) {
        throw new Error("only Latin letters, digits, and _ are allowed");
      }
      const now = new Date().toISOString();
      const created: Account = {
        id: crypto.randomUUID(),
        username: trimmed,
        uuid: crypto.randomUUID(),
        kind: "offline",
        isActive: true,
        skinUrl: null,
        tokenExpiresAt: null,
        createdAt: now,
        lastUsedAt: now,
      };
      mockAccounts = [
        ...mockAccounts.map((acc) => ({ ...acc, isActive: false })),
        created,
      ];
      return created;
    }
    return invoke<Account>("create_offline_account", { username });
  },

  async hasMicrosoftClientId(): Promise<boolean> {
    if (!isTauriRuntime()) {
      return false;
    }
    return invoke<boolean>("has_microsoft_client_id");
  },

  async getMicrosoftClientIdStatus(): Promise<MicrosoftClientIdStatus> {
    if (!isTauriRuntime()) {
      return { configured: false, source: "none", savedClientId: null };
    }
    return invoke<MicrosoftClientIdStatus>("get_microsoft_client_id_status");
  },

  async saveMicrosoftClientId(
    clientId: string | null
  ): Promise<MicrosoftClientIdStatus> {
    if (!isTauriRuntime()) {
      return {
        configured: Boolean(clientId?.trim()),
        source: clientId?.trim() ? "saved" : "none",
        savedClientId: clientId?.trim() || null,
      };
    }
    return invoke<MicrosoftClientIdStatus>("save_microsoft_client_id", {
      clientId: clientId?.trim() || null,
    });
  },

  async startMicrosoftAuth(clientId?: string | null): Promise<MicrosoftDeviceCode> {
    if (!isTauriRuntime()) {
      throw new Error(
        "Microsoft OAuth requires running inside the Rift desktop app with an Azure Client ID"
      );
    }
    return invoke<MicrosoftDeviceCode>("start_microsoft_auth", {
      clientId: clientId?.trim() || null,
    });
  },

  async pollMicrosoftAuth(
    deviceCode: string,
    clientId?: string | null
  ): Promise<MicrosoftAuthPollResult> {
    if (!isTauriRuntime()) {
      return { status: "expired" };
    }
    return invoke<MicrosoftAuthPollResult>("poll_microsoft_auth", {
      deviceCode,
      clientId: clientId?.trim() || null,
    });
  },

  async authenticateMicrosoftBrowser(
    clientId?: string | null
  ): Promise<Account> {
    if (!isTauriRuntime()) {
      throw new Error(
        "Microsoft browser sign-in requires running inside the Rift desktop app"
      );
    }
    return invoke<Account>("authenticate_microsoft_browser", {
      clientId: clientId?.trim() || null,
    });
  },

  async cancelMicrosoftBrowserAuth(): Promise<void> {
    if (!isTauriRuntime()) return;
    return invoke<void>("cancel_microsoft_browser_auth");
  },

  async refreshMicrosoftAccount(accountId: string): Promise<Account> {
    if (!isTauriRuntime()) {
      const found = mockAccounts.find((a) => a.id === accountId);
      if (!found) throw new Error("Account not found");
      return found;
    }
    return invoke<Account>("refresh_microsoft_account", { accountId });
  },

  async setActiveAccount(id: string): Promise<Account[]> {
    if (!isTauriRuntime()) {
      mockAccounts = mockAccounts.map((acc) => ({
        ...acc,
        isActive: acc.id === id,
      }));
      return [...mockAccounts];
    }
    return invoke<Account[]>("set_active_account", { id });
  },

  async deleteAccount(id: string): Promise<Account[]> {
    if (!isTauriRuntime()) {
      mockAccounts = mockAccounts.filter((acc) => acc.id !== id);
      if (mockAccounts.length > 0 && !mockAccounts.some((acc) => acc.isActive)) {
        mockAccounts[0] = { ...mockAccounts[0], isActive: true };
      }
      return [...mockAccounts];
    }
    return invoke<Account[]>("delete_account", { id });
  },

  async getSettings(): Promise<AppSettings> {
    if (!isTauriRuntime()) {
      try {
        mockSettings.theme = readInitialTheme();
        mockSettings.windowTransparency = readInitialWindowTransparency();
        mockSettings.uiScale = readInitialUiScale();
      } catch {
        // The preview falls back to in-memory settings when storage is unavailable.
      }
      return { ...mockSettings };
    }
    return invoke<AppSettings>("get_settings");
  },

  async updateSettings(input: UpdateSettingsInput): Promise<AppSettings> {
    if (!isTauriRuntime()) {
      const { theme, windowTransparency, ...settings } = input;
      mockSettings = { ...mockSettings, ...settings };
      const normalizedTheme = normalizeAppTheme(theme);
      if (normalizedTheme) {
        mockSettings.theme = normalizedTheme;
        writeStoredTheme(normalizedTheme);
      }
      if (typeof windowTransparency === "boolean") {
        mockSettings.windowTransparency = windowTransparency;
        writeStoredWindowTransparency(windowTransparency);
      }
      return { ...mockSettings };
    }
    return invoke<AppSettings>("update_settings", { input });
  },

  async setUiScale(scale: number): Promise<number> {
    if (!isTauriRuntime()) {
      const clamped = clampUiScale(scale);
      mockSettings = { ...mockSettings, uiScale: clamped };
      return clamped;
    }
    return invoke<number>("set_ui_scale", { scale });
  },

  async detectJavaInstallations(): Promise<JavaInstallation[]> {
    if (!isTauriRuntime()) {
      return [
        {
          path: "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java",
          version: "21.0.5",
          vendor: "Eclipse Temurin",
          major: 21,
        },
        {
          path: "/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home/bin/java",
          version: "17.0.12",
          vendor: "Eclipse Temurin",
          major: 17,
        },
      ];
    }
    return invoke<JavaInstallation[]>("detect_java_installations");
  },

  async pickJavaBinary(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    return invoke<string | null>("pick_java_binary");
  },

  async pickModFiles(): Promise<string[]> {
    if (!isTauriRuntime()) return [];
    return invoke<string[]>("pick_mod_files");
  },

  async pickModpackFile(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    return invoke<string | null>("pick_modpack_file");
  },

  async pickSkinFile(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    return invoke<string | null>("pick_skin_file");
  },

  async listSkinHistory(accountId: string): Promise<SkinEntry[]> {
    if (!isTauriRuntime()) {
      return [...(mockSkins[accountId] ?? [])].sort(
        (a, b) =>
          Number(b.isActive) - Number(a.isActive) ||
          Number(b.isFavorite) - Number(a.isFavorite) ||
          b.lastUsedAt.localeCompare(a.lastUsedAt)
      );
    }
    return invoke<SkinEntry[]>("list_skin_history", { accountId });
  },

  async syncAccountSkins(accountId: string): Promise<SkinProfileState> {
    if (!isTauriRuntime()) {
      const account =
        mockAccounts.find((a) => a.id === accountId) ?? mockAccounts[0];
      if (!account) throw new Error("Account not found");
      return {
        account,
        skins: await riftApi.listSkinHistory(accountId),
        capes: [],
        syncedFromMojang: account.kind === "microsoft",
      };
    }
    return invoke<SkinProfileState>("sync_account_skins", { accountId });
  },

  async uploadSkin(input: UploadSkinInput): Promise<SkinProfileState> {
    if (!isTauriRuntime()) {
      const now = new Date().toISOString();
      const account =
        mockAccounts.find((a) => a.id === input.accountId) ?? mockAccounts[0];
      if (!account) throw new Error("Account not found");
      const list = mockSkins[input.accountId] ?? [];
      const tex = input.pngBase64 ?? "";
      const hash = `${tex.length}-${tex.slice(-24)}`;
      const existing = list.find((s) => s.sha256 === hash);
      let nextList: SkinEntry[];
      if (existing) {
        nextList = list.map((s) => ({
          ...s,
          isActive: input.applyNow ? s.id === existing.id : s.isActive,
          name: s.id === existing.id ? (input.name?.trim() || s.name) : s.name,
          variant: s.id === existing.id ? input.variant : s.variant,
          usedCount: s.id === existing.id ? s.usedCount + 1 : s.usedCount,
          lastUsedAt: s.id === existing.id ? now : s.lastUsedAt,
        }));
      } else {
        const entry: SkinEntry = {
          id: crypto.randomUUID(),
          accountId: input.accountId,
          name: input.name?.trim() || "custom skin",
          variant: input.variant,
          sha256: hash,
          source: "upload",
          remoteUrl: null,
          textureData: tex,
          isActive: input.applyNow,
          isFavorite: false,
          usedCount: 1,
          createdAt: now,
          lastUsedAt: now,
        };
        nextList = [
          entry,
          ...list.map((s) => ({
            ...s,
            isActive: input.applyNow ? false : s.isActive,
          })),
        ];
      }
      mockSkins[input.accountId] = nextList;
      if (input.applyNow && tex) {
        account.skinUrl = tex;
      }
      return {
        account: { ...account },
        skins: await riftApi.listSkinHistory(input.accountId),
        capes: [],
        syncedFromMojang: false,
      };
    }
    return invoke<SkinProfileState>("upload_skin", { input });
  },

  async importSkinByUsername(
    accountId: string,
    username: string,
    applyNow: boolean
  ): Promise<SkinProfileState> {
    if (!isTauriRuntime()) {
      throw new Error("Mojang username import requires desktop app runtime");
    }
    return invoke<SkinProfileState>("import_skin_by_username", {
      accountId,
      username,
      applyNow,
    });
  },

  async applySkin(
    accountId: string,
    skinId: string,
    variant?: SkinVariant | null
  ): Promise<SkinProfileState> {
    if (!isTauriRuntime()) {
      const now = new Date().toISOString();
      const account =
        mockAccounts.find((a) => a.id === accountId) ?? mockAccounts[0];
      if (!account) throw new Error("Account not found");
      const list = mockSkins[accountId] ?? [];
      const target = list.find((s) => s.id === skinId);
      if (!target) throw new Error("Skin not found");
      mockSkins[accountId] = list.map((s) =>
        s.id === skinId
          ? {
              ...s,
              isActive: true,
              variant: variant ?? s.variant,
              usedCount: s.usedCount + 1,
              lastUsedAt: now,
            }
          : { ...s, isActive: false }
      );
      account.skinUrl = target.textureData;
      return {
        account: { ...account },
        skins: await riftApi.listSkinHistory(accountId),
        capes: [],
        syncedFromMojang: false,
      };
    }
    return invoke<SkinProfileState>("apply_skin", {
      accountId,
      skinId,
      variant: variant ?? null,
    });
  },

  async updateSkin(input: UpdateSkinInput): Promise<SkinEntry[]> {
    if (!isTauriRuntime()) {
      for (const accId of Object.keys(mockSkins)) {
        const list = mockSkins[accId];
        if (list.some((s) => s.id === input.skinId)) {
          mockSkins[accId] = list.map((s) =>
            s.id === input.skinId
              ? {
                  ...s,
                  name: input.name?.trim() || s.name,
                  variant: input.variant ?? s.variant,
                  isFavorite:
                    typeof input.isFavorite === "boolean"
                      ? input.isFavorite
                      : s.isFavorite,
                }
              : s
          );
          return riftApi.listSkinHistory(accId);
        }
      }
      return [];
    }
    return invoke<SkinEntry[]>("update_skin", { input });
  },

  async deleteSkin(accountId: string, skinId: string): Promise<SkinEntry[]> {
    if (!isTauriRuntime()) {
      mockSkins[accountId] = (mockSkins[accountId] ?? []).filter(
        (s) => s.id !== skinId
      );
      return riftApi.listSkinHistory(accountId);
    }
    return invoke<SkinEntry[]>("delete_skin", { accountId, skinId });
  },

  async resetActiveSkin(accountId: string): Promise<SkinProfileState> {
    if (!isTauriRuntime()) {
      const account =
        mockAccounts.find((a) => a.id === accountId) ?? mockAccounts[0];
      if (!account) throw new Error("Account not found");
      mockSkins[accountId] = (mockSkins[accountId] ?? []).map((s) => ({
        ...s,
        isActive: false,
      }));
      account.skinUrl = null;
      return {
        account: { ...account },
        skins: await riftApi.listSkinHistory(accountId),
        capes: [],
        syncedFromMojang: false,
      };
    }
    return invoke<SkinProfileState>("reset_active_skin", { accountId });
  },

  async setActiveCape(
    accountId: string,
    capeId: string | null
  ): Promise<SkinProfileState> {
    if (!isTauriRuntime()) {
      throw new Error("Capes require desktop app runtime");
    }
    return invoke<SkinProfileState>("set_active_cape", {
      accountId,
      capeId,
    });
  },

  async getStorageStats(): Promise<StorageStats> {
    if (!isTauriRuntime()) {
      return {
        totalBytes: 245 * 1024 * 1024,
        instancesBytes: 180 * 1024 * 1024,
        assetsBytes: 42 * 1024 * 1024,
        librariesBytes: 18 * 1024 * 1024,
        cacheBytes: 5 * 1024 * 1024,
        javaBytes: 0,
      };
    }
    return invoke<StorageStats>("get_storage_stats");
  },

  async clearCache(): Promise<StorageStats> {
    if (!isTauriRuntime()) {
      return {
        totalBytes: 240 * 1024 * 1024,
        instancesBytes: 180 * 1024 * 1024,
        assetsBytes: 42 * 1024 * 1024,
        librariesBytes: 18 * 1024 * 1024,
        cacheBytes: 0,
        javaBytes: 0,
      };
    }
    return invoke<StorageStats>("clear_cache");
  },

  async checkForUpdates(): Promise<UpdateCheckResult> {
    if (!isTauriRuntime()) {
      return {
        currentVersion: "0.1.0",
        latestVersion: "0.1.0",
        updateAvailable: false,
        status: "unconfigured",
        releaseUrl: null,
        assetUrl: null,
        releaseNotes: null,
      };
    }
    return invoke<UpdateCheckResult>("check_for_updates");
  },

  async uploadLogToMclogs(content: string): Promise<string> {
    if (!isTauriRuntime()) {
      const resp = await fetch("https://api.mclo.gs/1/log", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ content }),
      });
      const json = (await resp.json()) as {
        success: boolean;
        url?: string;
        error?: string;
      };
      if (json.success && json.url) return json.url;
      throw new Error(json.error ?? "failed to upload log");
    }
    return invoke<string>("upload_log_to_mclogs", { content });
  },

  async launchInstance(
    instanceId: string,
    options?: {
      quickPlaySingleplayer?: string | null;
      quickPlayMultiplayer?: string | null;
      allowOfflineFallback?: boolean;
    }
  ): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    return invoke<void>("launch_instance", {
      instanceId,
      quickPlaySingleplayer: options?.quickPlaySingleplayer ?? null,
      quickPlayMultiplayer: options?.quickPlayMultiplayer ?? null,
      allowOfflineFallback: options?.allowOfflineFallback ?? false,
    });
  },

  async stopInstance(instanceId: string): Promise<boolean> {
    if (!isTauriRuntime()) {
      return false;
    }
    return invoke<boolean>("stop_instance", { instanceId });
  },

  async openFolder(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    return invoke<void>("open_folder", { path });
  },

  async openUrl(url: string): Promise<void> {
    if (!isTauriRuntime()) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    return invoke<void>("open_url", { url });
  },

  async getGlobalMcOptions(): Promise<GlobalMcOptionsPreset> {
    if (!isTauriRuntime()) {
      return {
        defaultMode: mockGlobalMcOptions.defaultMode,
        options: { ...mockGlobalMcOptions.options },
        updatedAt: mockGlobalMcOptions.updatedAt,
      };
    }
    return invoke<GlobalMcOptionsPreset>("get_global_mc_options");
  },

  async saveGlobalMcOptions(
    input: SaveGlobalMcOptionsInput
  ): Promise<GlobalMcOptionsPreset> {
    if (!isTauriRuntime()) {
      const next: GlobalMcOptionsPreset = {
        defaultMode: input.defaultMode,
        options: { ...input.options },
        updatedAt: new Date().toISOString(),
      };
      saveMockGlobalPreset(next);
      return next;
    }
    return invoke<GlobalMcOptionsPreset>("save_global_mc_options", { input });
  },

  async getInstanceMcOptions(
    instanceId: string
  ): Promise<InstanceMcOptionsState> {
    if (!isTauriRuntime()) {
      const inst = mockInstances.find((i) => i.id === instanceId);
      const entry = mockInstanceMcOptions[instanceId] ?? {
        fileExists: false,
        options: {},
      };
      return {
        instanceId,
        mode: inst?.mcOptionsMode ?? "off",
        appliedOnce: inst?.mcOptionsApplied ?? false,
        fileExists: entry.fileExists,
        options: { ...entry.options },
      };
    }
    return invoke<InstanceMcOptionsState>("get_instance_mc_options", {
      instanceId,
    });
  },

  async setInstanceMcOptionsMode(
    instanceId: string,
    mode: McOptionsMode,
    applyNow = true
  ): Promise<InstanceMcOptionsState> {
    if (!isTauriRuntime()) {
      const hasPreset = Object.keys(mockGlobalMcOptions.options).length > 0;
      const shouldApply =
        hasPreset && (mode === "sync" || (mode === "once" && applyNow));
      if (shouldApply) {
        const prev = mockInstanceMcOptions[instanceId]?.options ?? {};
        mockInstanceMcOptions[instanceId] = {
          fileExists: true,
          options: { ...prev, ...mockGlobalMcOptions.options },
        };
      }
      mockInstances = mockInstances.map((i) =>
        i.id === instanceId
          ? {
              ...i,
              mcOptionsMode: mode,
              mcOptionsApplied: shouldApply ? true : i.mcOptionsApplied,
            }
          : i
      );
      return this.getInstanceMcOptions(instanceId);
    }
    return invoke<InstanceMcOptionsState>("set_instance_mc_options_mode", {
      instanceId,
      mode,
      applyNow,
    });
  },

  async updateInstanceMcOptions(
    input: UpdateInstanceMcOptionsInput
  ): Promise<InstanceMcOptionsState> {
    if (!isTauriRuntime()) {
      const prev = mockInstanceMcOptions[input.instanceId]?.options ?? {};
      const next: Record<string, string> = { ...prev };
      for (const k of input.removals ?? []) {
        delete next[k];
      }
      for (const [k, v] of Object.entries(input.updates ?? {})) {
        next[k] = v;
      }
      mockInstanceMcOptions[input.instanceId] = {
        fileExists: true,
        options: next,
      };
      if (input.switchMode) {
        mockInstances = mockInstances.map((i) =>
          i.id === input.instanceId
            ? {
                ...i,
                mcOptionsMode: input.switchMode!,
                mcOptionsApplied:
                  input.switchMode === "once" ? true : i.mcOptionsApplied,
              }
            : i
        );
      }
      return this.getInstanceMcOptions(input.instanceId);
    }
    return invoke<InstanceMcOptionsState>("update_instance_mc_options", {
      input: {
        instanceId: input.instanceId,
        updates: input.updates ?? {},
        removals: input.removals ?? [],
        switchMode: input.switchMode ?? null,
      },
    });
  },

  async applyGlobalMcOptionsToInstance(
    instanceId: string
  ): Promise<InstanceMcOptionsState> {
    if (!isTauriRuntime()) {
      if (Object.keys(mockGlobalMcOptions.options).length > 0) {
        const prev = mockInstanceMcOptions[instanceId]?.options ?? {};
        mockInstanceMcOptions[instanceId] = {
          fileExists: true,
          options: { ...prev, ...mockGlobalMcOptions.options },
        };
        mockInstances = mockInstances.map((i) =>
          i.id === instanceId ? { ...i, mcOptionsApplied: true } : i
        );
      }
      return this.getInstanceMcOptions(instanceId);
    }
    return invoke<InstanceMcOptionsState>(
      "apply_global_mc_options_to_instance",
      { instanceId }
    );
  },

  async applyGlobalMcOptionsToInstances(
    instanceIds?: string[] | null
  ): Promise<ApplyPresetSummary> {
    if (!isTauriRuntime()) {
      const keys = Object.keys(mockGlobalMcOptions.options);
      if (keys.length === 0) {
        return { affectedInstances: 0, keysWritten: 0 };
      }
      const targets = instanceIds
        ? mockInstances.filter((i) => instanceIds.includes(i.id))
        : mockInstances.filter((i) => i.mcOptionsMode === "sync");
      for (const inst of targets) {
        const prev = mockInstanceMcOptions[inst.id]?.options ?? {};
        mockInstanceMcOptions[inst.id] = {
          fileExists: true,
          options: { ...prev, ...mockGlobalMcOptions.options },
        };
      }
      const targetIds = new Set(targets.map((t) => t.id));
      mockInstances = mockInstances.map((i) =>
        targetIds.has(i.id) ? { ...i, mcOptionsApplied: true } : i
      );
      return {
        affectedInstances: targets.length,
        keysWritten: targets.length * keys.length,
      };
    }
    return invoke<ApplyPresetSummary>("apply_global_mc_options_to_instances", {
      instanceIds: instanceIds ?? null,
    });
  },

  async importMcOptionsFromInstance(
    instanceId: string,
    includeModKeys = true
  ): Promise<GlobalMcOptionsPreset> {
    if (!isTauriRuntime()) {
      const src = mockInstanceMcOptions[instanceId]?.options;
      if (!src || Object.keys(src).length === 0) {
        throw new Error("Instance does not have an options.txt file yet");
      }
      const next: GlobalMcOptionsPreset = {
        defaultMode: mockGlobalMcOptions.defaultMode,
        options: { ...mockGlobalMcOptions.options, ...src },
        updatedAt: new Date().toISOString(),
      };
      saveMockGlobalPreset(next);
      return next;
    }
    return invoke<GlobalMcOptionsPreset>("import_mc_options_from_instance", {
      instanceId,
      includeModKeys,
    });
  },

  async importMcOptionsFromFile(
    filePath: string,
    includeModKeys = true
  ): Promise<GlobalMcOptionsPreset> {
    if (!isTauriRuntime()) {
      throw new Error("File import requires desktop runtime");
    }
    return invoke<GlobalMcOptionsPreset>("import_mc_options_from_file", {
      filePath,
      includeModKeys,
    });
  },

  async pickOptionsTxtFile(): Promise<string | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    return invoke<string | null>("pick_options_txt_file");
  },

  async searchModrinthResourcepacks(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      const facets: string[][] = [["project_type:resourcepack"]];
      if (params.mcVersion) facets.push([`versions:${params.mcVersion}`]);
      for (const cat of params.categories ?? []) {
        if (cat.trim()) facets.push([`categories:${cat.trim()}`]);
      }
      const query = params.query.trim();
      const index = params.sort ?? (query ? "relevance" : "downloads");
      const url = new URL("https://api.modrinth.com/v2/search");
      url.searchParams.set("query", query);
      url.searchParams.set("facets", JSON.stringify(facets));
      url.searchParams.set("index", index);
      url.searchParams.set("offset", String(params.offset ?? 0));
      url.searchParams.set("limit", String(params.limit ?? 20));
      const resp = await fetch(url.toString());
      if (!resp.ok) throw new Error(`Modrinth search failed (${resp.status})`);
      const raw = (await resp.json()) as {
        hits: Array<{
          project_id: string;
          slug: string;
          title: string;
          description: string;
          author: string;
          icon_url?: string | null;
          color?: number | null;
          featured_gallery?: string | null;
          gallery?: string[];
          downloads: number;
          follows: number;
          categories: string[];
          display_categories?: string[];
          client_side: string;
          server_side: string;
          versions: string[];
          date_modified: string;
          latest_version?: string | null;
        }>;
        offset: number;
        limit: number;
        total_hits: number;
      };
      return {
        hits: raw.hits.map((h) => ({
          projectId: h.project_id,
          slug: h.slug,
          title: h.title,
          description: h.description,
          author: h.author,
          iconUrl: h.icon_url || null,
          color: typeof h.color === "number" ? h.color : null,
          featuredGallery: h.featured_gallery || null,
          gallery: (h.gallery ?? []).filter(Boolean),
          downloads: h.downloads,
          follows: h.follows,
          categories: h.categories ?? [],
          displayCategories: h.display_categories ?? [],
          clientSide: h.client_side,
          serverSide: h.server_side,
          versions: h.versions ?? [],
          dateModified: h.date_modified,
          latestVersion: h.latest_version ?? null,
        })),
        offset: raw.offset,
        limit: raw.limit,
        totalHits: raw.total_hits,
      };
    }

    return invoke<ModrinthSearchResult>("modrinth_search_resourcepacks", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async searchModrinthShaders(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      const facets: string[][] = [["project_type:shader"]];
      if (params.mcVersion) facets.push([`versions:${params.mcVersion}`]);
      for (const cat of params.categories ?? []) {
        if (cat.trim()) facets.push([`categories:${cat.trim()}`]);
      }
      const query = params.query.trim();
      const index = params.sort ?? (query ? "relevance" : "downloads");
      const url = new URL("https://api.modrinth.com/v2/search");
      url.searchParams.set("query", query);
      url.searchParams.set("facets", JSON.stringify(facets));
      url.searchParams.set("index", index);
      url.searchParams.set("offset", String(params.offset ?? 0));
      url.searchParams.set("limit", String(params.limit ?? 20));
      const resp = await fetch(url.toString());
      if (!resp.ok) throw new Error(`Modrinth search failed (${resp.status})`);
      const raw = (await resp.json()) as {
        hits: Array<{
          project_id: string;
          slug: string;
          title: string;
          description: string;
          author: string;
          icon_url?: string | null;
          color?: number | null;
          featured_gallery?: string | null;
          gallery?: string[];
          downloads: number;
          follows: number;
          categories: string[];
          display_categories?: string[];
          client_side: string;
          server_side: string;
          versions: string[];
          date_modified: string;
          latest_version?: string | null;
        }>;
        offset: number;
        limit: number;
        total_hits: number;
      };
      return {
        hits: raw.hits.map((h) => ({
          projectId: h.project_id,
          slug: h.slug,
          title: h.title,
          description: h.description,
          author: h.author,
          iconUrl: h.icon_url || null,
          color: typeof h.color === "number" ? h.color : null,
          featuredGallery: h.featured_gallery || null,
          gallery: (h.gallery ?? []).filter(Boolean),
          downloads: h.downloads,
          follows: h.follows,
          categories: h.categories ?? [],
          displayCategories: h.display_categories ?? [],
          clientSide: h.client_side,
          serverSide: h.server_side,
          versions: h.versions ?? [],
          dateModified: h.date_modified,
          latestVersion: h.latest_version ?? null,
        })),
        offset: raw.offset,
        limit: raw.limit,
        totalHits: raw.total_hits,
      };
    }

    return invoke<ModrinthSearchResult>("modrinth_search_shaders", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async getModrinthContentVersions(
    projectId: string,
    mcVersion?: string | null
  ): Promise<ModrinthVersion[]> {
    if (!isTauriRuntime()) {
      const url = new URL(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version`
      );
      if (mcVersion) url.searchParams.set("game_versions", JSON.stringify([mcVersion]));
      const resp = await fetch(url.toString());
      if (!resp.ok) throw new Error(`Modrinth versions error (${resp.status})`);
      const raw = (await resp.json()) as Array<{
        id: string;
        project_id: string;
        name: string;
        version_number: string;
        version_type: string;
        changelog?: string | null;
        date_published: string;
        downloads: number;
        loaders: string[];
        game_versions: string[];
        files: Array<{
          url: string;
          filename: string;
          primary: boolean;
          size: number;
          hashes?: { sha1?: string; sha512?: string };
        }>;
        dependencies?: Array<{
          version_id?: string | null;
          project_id?: string | null;
          file_name?: string | null;
          dependency_type: string;
        }>;
      }>;
      return raw.map((v) => ({
        id: v.id,
        projectId: v.project_id,
        name: v.name,
        versionNumber: v.version_number,
        versionType: v.version_type,
        changelog: v.changelog ?? null,
        datePublished: v.date_published,
        downloads: v.downloads,
        loaders: v.loaders ?? [],
        gameVersions: v.game_versions ?? [],
        files: (v.files ?? []).map((f) => ({
          url: f.url,
          filename: f.filename,
          primary: f.primary,
          size: f.size,
          sha1: f.hashes?.sha1 ?? null,
          sha512: f.hashes?.sha512 ?? null,
        })),
        dependencies: (v.dependencies ?? []).map((d) => ({
          versionId: d.version_id ?? null,
          projectId: d.project_id ?? null,
          fileName: d.file_name ?? null,
          dependencyType: d.dependency_type,
        })),
      }));
    }

    return invoke<ModrinthVersion[]>("modrinth_get_content_versions", {
      projectId,
      mcVersion: mcVersion ?? null,
    });
  },

  async installModrinthContentPack(
    params: {
      instanceId: string;
      kind: ContentPackKind;
      projectId: string;
      versionId?: string | null;
      slug?: string | null;
      title?: string | null;
      iconUrl?: string | null;
    },
    onProgress?: (progress: ModInstallProgress) => void
  ): Promise<ContentInstallResult> {
    if (!isTauriRuntime()) {
      onProgress?.({ progress: 35, dependency: null });
      await new Promise((r) => window.setTimeout(r, 220));
      const filename = `${params.slug || params.projectId}.zip`;
      if (params.kind === "resourcepack") {
        const list = mockResourcepacks[params.instanceId] ?? [];
        mockResourcepacks[params.instanceId] = [
          {
            fileName: filename,
            displayName: params.title || filename.replace(/\.zip$/, ""),
            description: "Modrinth resource pack",
            packFormat: 46,
            iconData: null,
            iconUrl: params.iconUrl ?? null,
            source: "modrinth",
            projectId: params.projectId,
            versionId: params.versionId ?? "preview-ver",
            enabled: true,
            isDirectory: false,
            sizeBytes: 3_400_000,
          },
          ...list.filter((p) => p.projectId !== params.projectId),
        ];
      } else {
        const list = mockShaderpacks[params.instanceId] ?? [];
        mockShaderpacks[params.instanceId] = [
          {
            fileName: filename,
            displayName: params.title || filename.replace(/\.zip$/, ""),
            iconUrl: params.iconUrl ?? null,
            source: "modrinth",
            projectId: params.projectId,
            versionId: params.versionId ?? "preview-ver",
            enabled: true,
            isDirectory: false,
            hasConfig: false,
            sizeBytes: 620_000,
          },
          ...list.filter((p) => p.projectId !== params.projectId),
        ];
      }
      onProgress?.({ progress: 100, dependency: null });
      return {
        installedFile: filename,
        projectId: params.projectId,
        versionId: params.versionId ?? "preview-ver",
      };
    }

    const channel = new Channel<ModInstallProgress>();
    if (onProgress) {
      channel.onmessage = onProgress;
    }
    return invoke<ContentInstallResult>("modrinth_install_content_pack", {
      instanceId: params.instanceId,
      kind: params.kind,
      projectId: params.projectId,
      versionId: params.versionId ?? null,
      slug: params.slug ?? null,
      title: params.title ?? null,
      iconUrl: params.iconUrl ?? null,
      onProgress: channel,
    });
  },

  async searchCurseForgeMods(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      return { hits: [], offset: params.offset ?? 0, limit: params.limit ?? 20, totalHits: 0 };
    }
    return invoke<ModrinthSearchResult>("curseforge_search_mods", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: params.loader ?? null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async searchCurseForgeModpacks(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      return { hits: [], offset: params.offset ?? 0, limit: params.limit ?? 20, totalHits: 0 };
    }
    return invoke<ModrinthSearchResult>("curseforge_search_modpacks", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: params.loader ?? null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async searchCurseForgeResourcepacks(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      return { hits: [], offset: params.offset ?? 0, limit: params.limit ?? 20, totalHits: 0 };
    }
    return invoke<ModrinthSearchResult>("curseforge_search_resourcepacks", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async searchCurseForgeShaders(
    params: ModrinthSearchParams
  ): Promise<ModrinthSearchResult> {
    if (!isTauriRuntime()) {
      return { hits: [], offset: params.offset ?? 0, limit: params.limit ?? 20, totalHits: 0 };
    }
    return invoke<ModrinthSearchResult>("curseforge_search_shaders", {
      params: {
        query: params.query,
        mcVersion: params.mcVersion ?? null,
        loader: null,
        categories: params.categories ?? [],
        sort: params.sort ?? null,
        offset: params.offset ?? 0,
        limit: params.limit ?? 20,
      },
    });
  },

  async getCurseForgeProject(projectId: string): Promise<ModrinthProjectDetails> {
    if (!isTauriRuntime()) {
      throw new Error("CurseForge API requires desktop runtime");
    }
    return invoke<ModrinthProjectDetails>("curseforge_get_project", {
      projectId,
    });
  },

  async getCurseForgeProjectVersions(
    projectId: string,
    mcVersion?: string | null,
    loader?: ModLoader | null
  ): Promise<ModrinthVersion[]> {
    if (!isTauriRuntime()) return [];
    return invoke<ModrinthVersion[]>("curseforge_get_project_versions", {
      projectId,
      mcVersion: mcVersion ?? null,
      loader: loader ?? null,
    });
  },

  async getCurseForgeModpackVersions(
    projectId: string,
    mcVersion?: string | null,
    loader?: ModLoader | null
  ): Promise<ModrinthVersion[]> {
    if (!isTauriRuntime()) return [];
    return invoke<ModrinthVersion[]>("curseforge_get_modpack_versions", {
      projectId,
      mcVersion: mcVersion ?? null,
      loader: loader ?? null,
    });
  },

  async getCurseForgeContentVersions(
    projectId: string,
    mcVersion?: string | null
  ): Promise<ModrinthVersion[]> {
    if (!isTauriRuntime()) return [];
    return invoke<ModrinthVersion[]>("curseforge_get_content_versions", {
      projectId,
      mcVersion: mcVersion ?? null,
    });
  },

  async installCurseForgeMod(input: {
    instanceId: string;
    projectId: string;
    versionId?: string | null;
    slug?: string | null;
    title?: string | null;
    iconUrl?: string | null;
    onProgress: (progress: ModInstallProgress) => void;
  }): Promise<ModrinthInstallResult> {
    if (!isTauriRuntime()) {
      throw new Error("CurseForge install requires desktop runtime");
    }
    const channel = new Channel<ModInstallProgress>();
    channel.onmessage = input.onProgress;
    return invoke<ModrinthInstallResult>("curseforge_install_mod", {
      instanceId: input.instanceId,
      projectId: input.projectId,
      versionId: input.versionId ?? null,
      slug: input.slug ?? null,
      title: input.title ?? null,
      iconUrl: input.iconUrl ?? null,
      onProgress: channel,
    });
  },

  async installCurseForgeContentPack(
    params: {
      instanceId: string;
      kind: ContentPackKind;
      projectId: string;
      versionId?: string | null;
      slug?: string | null;
      title?: string | null;
      iconUrl?: string | null;
    },
    onProgress?: (progress: ModInstallProgress) => void
  ): Promise<ContentInstallResult> {
    if (!isTauriRuntime()) {
      throw new Error("CurseForge install requires desktop runtime");
    }
    const channel = new Channel<ModInstallProgress>();
    if (onProgress) {
      channel.onmessage = onProgress;
    }
    return invoke<ContentInstallResult>("curseforge_install_content_pack", {
      instanceId: params.instanceId,
      kind: params.kind,
      projectId: params.projectId,
      versionId: params.versionId ?? null,
      slug: params.slug ?? null,
      title: params.title ?? null,
      iconUrl: params.iconUrl ?? null,
      onProgress: channel,
    });
  },

  async installCurseForgeModpack(
    input: InstallModrinthModpackInput & {
      onPreviewProgress?: (ev: ModpackImportProgressEvent) => void;
    }
  ): Promise<Instance> {
    if (!isTauriRuntime()) {
      const stages: Array<[string, number, number, number]> = [
        ["resolving", 5, 0, 0],
        ["downloading_pack", 16, 0, 0],
        ["extracting", 22, 0, 32],
        ["downloading_files", 60, 16, 32],
        ["downloading_files", 90, 32, 32],
        ["finalizing", 97, 32, 32],
        ["done", 100, 32, 32],
      ];
      await simulateModpackImport(
        input.importId,
        stages,
        "jei-neoforge.jar",
        input.onPreviewProgress
      );
      return this.createInstance({
        name: input.name?.trim() || input.projectId,
        mcVersion: input.mcVersion || "1.21.1",
        loader: input.loader || "neoforge",
        loaderVersion: "21.1.72",
        iconAccent: input.iconAccent ?? null,
        iconData: null,
        description: input.description ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      });
    }
    return invoke<Instance>("curseforge_install_modpack", {
      input: {
        importId: input.importId,
        projectId: input.projectId,
        versionId: input.versionId ?? null,
        mcVersion: input.mcVersion ?? null,
        loader: input.loader ?? null,
        name: input.name ?? null,
        description: input.description ?? null,
        iconUrl: input.iconUrl ?? null,
        iconAccent: input.iconAccent ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      },
    });
  },

  async importCurseForgeZip(
    input: ImportMrpackInput & {
      onPreviewProgress?: (ev: ModpackImportProgressEvent) => void;
    }
  ): Promise<Instance> {
    if (!isTauriRuntime()) {
      const stages: Array<[string, number, number, number]> = [
        ["extracting", 15, 0, 24],
        ["downloading_files", 55, 12, 24],
        ["downloading_files", 88, 24, 24],
        ["finalizing", 97, 24, 24],
        ["done", 100, 24, 24],
      ];
      await simulateModpackImport(
        input.importId,
        stages,
        "jei.jar",
        input.onPreviewProgress
      );
      return this.createInstance({
        name: input.name?.trim() || "Imported CurseForge Modpack",
        mcVersion: "1.21.1",
        loader: "neoforge",
        loaderVersion: "21.1.72",
        iconAccent: input.iconAccent ?? null,
        iconData: input.iconData ?? null,
        description: input.description ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      });
    }
    return invoke<Instance>("import_curseforge_zip", {
      input: {
        importId: input.importId,
        filePath: input.filePath,
        name: input.name ?? null,
        description: input.description ?? null,
        iconAccent: input.iconAccent ?? null,
        iconData: input.iconData ?? null,
        mcOptionsMode: input.mcOptionsMode ?? null,
      },
    });
  },

  async checkInstanceModUpdates(instanceId: string): Promise<ModUpdateInfo[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invoke<ModUpdateInfo[]>("check_instance_mod_updates", { instanceId });
  },

  async updateInstanceMods(
    instanceId: string,
    targets: ModUpdateTarget[]
  ): Promise<BatchModUpdateResult> {
    if (!isTauriRuntime()) {
      return {
        updatedCount: targets.length,
        failed: [],
        mods: mockMods[instanceId] ?? [],
      };
    }
    return invoke<BatchModUpdateResult>("update_instance_mods", {
      instanceId,
      targets,
    });
  },

  async checkModpackUpdate(
    instanceId: string
  ): Promise<ModpackUpdateInfo | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    return invoke<ModpackUpdateInfo | null>("check_modpack_update", {
      instanceId,
    });
  },

  async exportInstanceMrpack(
    input: ExportMrpackInput
  ): Promise<ExportMrpackResult> {
    if (!isTauriRuntime()) {
      await new Promise((r) => window.setTimeout(r, 350));
      return {
        outputPath: input.outputPath,
        modrinthFilesCount: (mockMods[input.instanceId] ?? []).length,
        overrideFilesCount: 4,
        totalSizeBytes: 1_240_000,
      };
    }
    return invoke<ExportMrpackResult>("export_instance_mrpack", { input });
  },

  async pickSaveMrpackPath(defaultName: string): Promise<string | null> {
    if (!isTauriRuntime()) {
      return `~/Downloads/${defaultName.replace(/\s+/g, "-")}.mrpack`;
    }
    return invoke<string | null>("pick_save_mrpack_path", { defaultName });
  },

  async pickZipFiles(promptTitle?: string): Promise<string[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invoke<string[]>("pick_zip_files", {
      promptTitle: promptTitle ?? null,
    });
  },

  async revealInFileManager(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    return invoke<void>("reveal_in_file_manager", { path });
  },

  async listInstanceResourcepacks(
    instanceId: string
  ): Promise<InstalledResourcePack[]> {
    if (!isTauriRuntime()) {
      return mockResourcepacks[instanceId] ?? [];
    }
    return invoke<InstalledResourcePack[]>("list_instance_resourcepacks", {
      instanceId,
    });
  },

  async toggleInstanceResourcepack(
    instanceId: string,
    fileName: string
  ): Promise<InstalledResourcePack[]> {
    if (!isTauriRuntime()) {
      mockResourcepacks[instanceId] = (mockResourcepacks[instanceId] ?? []).map(
        (p) => {
          if (p.fileName !== fileName) return p;
          const nextEnabled = !p.enabled;
          return {
            ...p,
            enabled: nextEnabled,
            fileName: nextEnabled
              ? p.fileName.replace(/\.disabled$/, "")
              : `${p.fileName}.disabled`,
          };
        }
      );
      return mockResourcepacks[instanceId];
    }
    return invoke<InstalledResourcePack[]>("toggle_instance_resourcepack", {
      instanceId,
      fileName,
    });
  },

  async installLocalResourcepacks(
    instanceId: string,
    filePaths: string[]
  ): Promise<InstalledResourcePack[]> {
    if (!isTauriRuntime()) {
      const existing = mockResourcepacks[instanceId] ?? [];
      const added: InstalledResourcePack[] = filePaths.map((p) => {
        const fname = p.split(/[\\/]/).pop() ?? p;
        return {
          fileName: fname,
          displayName: fname.replace(/\.zip(\.disabled)?$/i, "").replace(/[_-]/g, " "),
          description: null,
          packFormat: 46,
          iconData: null,
          iconUrl: null,
          source: null,
          projectId: null,
          versionId: null,
          enabled: !fname.endsWith(".disabled"),
          isDirectory: false,
          sizeBytes: 2_100_000,
        };
      });
      mockResourcepacks[instanceId] = [...existing, ...added];
      return mockResourcepacks[instanceId];
    }
    return invoke<InstalledResourcePack[]>("install_local_resourcepacks", {
      instanceId,
      filePaths,
    });
  },

  async deleteInstanceResourcepack(
    instanceId: string,
    fileName: string
  ): Promise<InstalledResourcePack[]> {
    if (!isTauriRuntime()) {
      mockResourcepacks[instanceId] = (mockResourcepacks[instanceId] ?? []).filter(
        (p) => p.fileName !== fileName
      );
      return mockResourcepacks[instanceId];
    }
    return invoke<InstalledResourcePack[]>("delete_instance_resourcepack", {
      instanceId,
      fileName,
    });
  },

  async listInstanceShaderpacks(
    instanceId: string
  ): Promise<InstalledShaderPack[]> {
    if (!isTauriRuntime()) {
      return mockShaderpacks[instanceId] ?? [];
    }
    return invoke<InstalledShaderPack[]>("list_instance_shaderpacks", {
      instanceId,
    });
  },

  async toggleInstanceShaderpack(
    instanceId: string,
    fileName: string
  ): Promise<InstalledShaderPack[]> {
    if (!isTauriRuntime()) {
      mockShaderpacks[instanceId] = (mockShaderpacks[instanceId] ?? []).map(
        (p) => {
          if (p.fileName !== fileName) return p;
          const nextEnabled = !p.enabled;
          return {
            ...p,
            enabled: nextEnabled,
            fileName: nextEnabled
              ? p.fileName.replace(/\.disabled$/, "")
              : `${p.fileName}.disabled`,
          };
        }
      );
      return mockShaderpacks[instanceId];
    }
    return invoke<InstalledShaderPack[]>("toggle_instance_shaderpack", {
      instanceId,
      fileName,
    });
  },

  async installLocalShaderpacks(
    instanceId: string,
    filePaths: string[]
  ): Promise<InstalledShaderPack[]> {
    if (!isTauriRuntime()) {
      const existing = mockShaderpacks[instanceId] ?? [];
      const added: InstalledShaderPack[] = filePaths.map((p) => {
        const fname = p.split(/[\\/]/).pop() ?? p;
        return {
          fileName: fname,
          displayName: fname.replace(/\.zip(\.disabled)?$/i, "").replace(/[_-]/g, " "),
          iconUrl: null,
          source: null,
          projectId: null,
          versionId: null,
          enabled: !fname.endsWith(".disabled"),
          isDirectory: false,
          hasConfig: false,
          sizeBytes: 540_000,
        };
      });
      mockShaderpacks[instanceId] = [...existing, ...added];
      return mockShaderpacks[instanceId];
    }
    return invoke<InstalledShaderPack[]>("install_local_shaderpacks", {
      instanceId,
      filePaths,
    });
  },

  async deleteInstanceShaderpack(
    instanceId: string,
    fileName: string
  ): Promise<InstalledShaderPack[]> {
    if (!isTauriRuntime()) {
      mockShaderpacks[instanceId] = (mockShaderpacks[instanceId] ?? []).filter(
        (p) => p.fileName !== fileName
      );
      return mockShaderpacks[instanceId];
    }
    return invoke<InstalledShaderPack[]>("delete_instance_shaderpack", {
      instanceId,
      fileName,
    });
  },

  async listInstanceWorlds(instanceId: string): Promise<WorldSummary[]> {
    if (!isTauriRuntime()) {
      return mockWorlds[instanceId] ?? [];
    }
    return invoke<WorldSummary[]>("list_instance_worlds", { instanceId });
  },

  async downloadInstanceWorld(instanceId: string, mapId: string): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error("Downloading maps requires the Rift desktop app");
    }
    return invoke<void>("download_instance_world", { instanceId, mapId });
  },

  async backupInstanceWorld(
    instanceId: string,
    folderName: string
  ): Promise<WorldBackupResult> {
    if (!isTauriRuntime()) {
      await new Promise((r) => window.setTimeout(r, 300));
      const fname = `${folderName}-backup.zip`;
      return {
        backupPath: `${mockSettings.dataDir}/instances/${instanceId}/backups/${fname}`,
        fileName: fname,
        sizeBytes: 24_500_000,
      };
    }
    return invoke<WorldBackupResult>("backup_instance_world", {
      instanceId,
      folderName,
    });
  },

  async deleteInstanceWorld(
    instanceId: string,
    folderName: string
  ): Promise<WorldSummary[]> {
    if (!isTauriRuntime()) {
      mockWorlds[instanceId] = (mockWorlds[instanceId] ?? []).filter(
        (w) => w.folderName !== folderName
      );
      return mockWorlds[instanceId];
    }
    return invoke<WorldSummary[]>("delete_instance_world", {
      instanceId,
      folderName,
    });
  },

  async listAllScreenshots(): Promise<ScreenshotItem[]> {
    if (!isTauriRuntime()) {
      const firstInst = mockInstances[0];
      const baseId = firstInst?.id ?? "preview-inst";
      const baseName = firstInst?.name ?? "Pine Valley";
      const baseAccent = firstInst?.iconAccent ?? "#e6e6e6";
      const baseLoader = firstInst?.loader ?? "fabric";
      const baseMc = firstInst?.mcVersion ?? "1.21.4";
      const samples: Array<{ file: string; minsAgo: number }> = [
        { file: "2026-11-29_21.14.08.png", minsAgo: 45 },
        { file: "2026-11-29_19.02.31.png", minsAgo: 180 },
        { file: "2026-11-28_23.40.12.png", minsAgo: 1600 },
        { file: "2026-11-26_16.18.55.png", minsAgo: 4300 },
      ];
      return samples
        .filter((s) => !mockDeletedScreenshots.has(`${baseId}::${s.file}`))
        .map((s) => {
          const id = `${baseId}::${s.file}`;
          return {
            id,
            instanceId: baseId,
            instanceName: baseName,
            instanceAccent: baseAccent,
            instanceLoader: baseLoader,
            mcVersion: baseMc,
            fileName: s.file,
            fullPath: `${mockSettings.dataDir}/instances/${baseId}/screenshots/${s.file}`,
            takenAt: new Date(Date.now() - s.minsAgo * 60_000).toISOString(),
            sizeBytes: 1_850_000,
            width: 1920,
            height: 1080,
            isFavorite: mockScreenshotFavorites.has(id),
          };
        });
    }
    return invoke<ScreenshotItem[]>("list_all_screenshots");
  },

  async readScreenshotImage(
    instanceId: string,
    fileName: string
  ): Promise<string> {
    if (!isTauriRuntime()) {
      const pool = [
        DEMO_SCREENSHOTS.pineCabin,
        DEMO_SCREENSHOTS.cherryGarden,
        DEMO_SCREENSHOTS.skyIsland,
        DEMO_SCREENSHOTS.brassFactory,
      ];
      let hash = 0;
      for (let i = 0; i < fileName.length; i++) {
        hash = (hash * 31 + fileName.charCodeAt(i)) | 0;
      }
      return pool[Math.abs(hash) % pool.length];
    }
    return invoke<string>("read_screenshot_image", { instanceId, fileName });
  },

  async toggleScreenshotFavorite(
    instanceId: string,
    fileName: string
  ): Promise<boolean> {
    if (!isTauriRuntime()) {
      const id = `${instanceId}::${fileName}`;
      if (mockScreenshotFavorites.has(id)) {
        mockScreenshotFavorites.delete(id);
        return false;
      }
      mockScreenshotFavorites.add(id);
      return true;
    }
    return invoke<boolean>("toggle_screenshot_favorite", {
      instanceId,
      fileName,
    });
  },

  async deleteScreenshot(instanceId: string, fileName: string): Promise<void> {
    if (!isTauriRuntime()) {
      mockDeletedScreenshots.add(`${instanceId}::${fileName}`);
      return;
    }
    return invoke<void>("delete_screenshot", { instanceId, fileName });
  },

  async listInstanceLogFiles(instanceId: string): Promise<InstanceLogFile[]> {
    if (!isTauriRuntime()) {
      return [
        {
          fileName: "latest.log",
          relativePath: "logs/latest.log",
          kind: "latest",
          sizeBytes: 18_420,
          modifiedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
        },
        {
          fileName: "crash-2026-11-29_22.14.08-client.txt",
          relativePath: "crash-reports/crash-2026-11-29_22.14.08-client.txt",
          kind: "crash",
          sizeBytes: 9_640,
          modifiedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
        },
      ];
    }
    return invoke<InstanceLogFile[]>("list_instance_log_files", { instanceId });
  },

  async readInstanceLogFile(
    instanceId: string,
    relativePath: string,
    maxLines?: number
  ): Promise<InstanceLogContent> {
    if (!isTauriRuntime()) {
      const isCrash = relativePath.startsWith("crash-reports/");
      const lines = isCrash
        ? [
            "---- Minecraft Crash Report ----",
            "// Preview crash report",
            "java.lang.OutOfMemoryError: Java heap space",
            "\tat net.minecraft.client.Minecraft.runTick(Minecraft.java:1024)",
          ]
        : [
            "[22:10:01] [main/INFO]: Loading Minecraft 1.21.4 with Fabric Loader",
            "[22:10:04] [Render thread/INFO]: Sound engine started",
            "[22:10:05] [Render thread/INFO]: Created: 1024x512x4 minecraft:textures/atlas/blocks.png-atlas",
          ];
      return {
        relativePath,
        fileName: relativePath.split("/").pop() ?? relativePath,
        kind: isCrash ? "crash" : "latest",
        lines,
        totalLines: lines.length,
        truncated: false,
        sizeBytes: 4096,
        modifiedAt: new Date().toISOString(),
        diagnostics: isCrash
          ? [
              {
                code: "out_of_memory",
                severity: "error",
                suspects: [],
                detail: "java.lang.OutOfMemoryError: Java heap space",
                suggestedAction: "increase_ram",
              },
            ]
          : [],
      };
    }
    return invoke<InstanceLogContent>("read_instance_log_file", {
      instanceId,
      relativePath,
      maxLines: maxLines ?? null,
    });
  },

  async analyzeLogText(content: string): Promise<CrashDiagnosis[]> {
    if (!isTauriRuntime()) {
      const lower = content.toLowerCase();
      const diags: CrashDiagnosis[] = [];
      if (lower.includes("outofmemoryerror")) {
        diags.push({
          code: "out_of_memory",
          severity: "error",
          suspects: [],
          detail: "java.lang.OutOfMemoryError",
          suggestedAction: "increase_ram",
        });
      }
      return diags;
    }
    return invoke<CrashDiagnosis[]>("analyze_log_text", { content });
  },

  async repairInstance(
    instanceId: string,
    onProgress?: (progress: RepairProgress) => void
  ): Promise<RepairInstanceResult> {
    if (!isTauriRuntime()) {
      onProgress?.({
        stage: "clearing cached metadata...",
        progress: 12,
        currentFile: null,
        completedFiles: null,
        totalFiles: null,
      });
      await new Promise((r) => window.setTimeout(r, 250));
      onProgress?.({
        stage: "verifying SHA-1 hashes...",
        progress: 68,
        currentFile: "minecraft-1.21.4.jar",
        completedFiles: 210,
        totalFiles: 320,
      });
      await new Promise((r) => window.setTimeout(r, 280));
      onProgress?.({
        stage: "verification complete",
        progress: 100,
        currentFile: null,
        completedFiles: 320,
        totalFiles: 320,
      });
      return {
        instanceId,
        clearedCacheFiles: 3,
        verifiedFiles: 318,
        repairedFiles: 2,
        removedCorruptedFiles: 1,
      };
    }
    const channel = new Channel<RepairProgress>();
    if (onProgress) {
      channel.onmessage = onProgress;
    }
    return invoke<RepairInstanceResult>("repair_instance", {
      instanceId,
      onProgress: channel,
    });
  },

  async listManagedJavas(): Promise<ManagedJavaRuntime[]> {
    if (!isTauriRuntime()) {
      return [
        {
          major: 8,
          installed: false,
          version: null,
          vendor: null,
          path: null,
          sizeBytes: 0,
          recommendedFor: "MC ≤ 1.16.5",
        },
        {
          major: 17,
          installed: true,
          version: "17.0.14",
          vendor: "Eclipse Temurin",
          path: `${mockSettings.dataDir}/runtime/java/temurin-17/bin/java`,
          sizeBytes: 138_000_000,
          recommendedFor: "MC 1.17 – 1.20.4",
        },
        {
          major: 21,
          installed: true,
          version: "21.0.6",
          vendor: "Eclipse Temurin",
          path: `${mockSettings.dataDir}/runtime/java/temurin-21/bin/java`,
          sizeBytes: 152_000_000,
          recommendedFor: "MC 1.20.5 – 1.21.x",
        },
        {
          major: 25,
          installed: false,
          version: null,
          vendor: null,
          path: null,
          sizeBytes: 0,
          recommendedFor: "MC 26+",
        },
      ];
    }
    return invoke<ManagedJavaRuntime[]>("list_managed_javas");
  },

  async installManagedJava(
    major: number,
    onProgress?: (progress: JavaInstallProgress) => void
  ): Promise<ManagedJavaRuntime> {
    if (!isTauriRuntime()) {
      onProgress?.({
        major,
        stage: `downloading Java ${major}...`,
        progress: 45,
        speedBytesPerSec: 12_000_000,
      });
      await new Promise((r) => window.setTimeout(r, 350));
      onProgress?.({
        major,
        stage: "done",
        progress: 100,
        speedBytesPerSec: null,
      });
      return {
        major,
        installed: true,
        version: `${major}.0.1`,
        vendor: "Eclipse Temurin",
        path: `${mockSettings.dataDir}/runtime/java/temurin-${major}/bin/java`,
        sizeBytes: 145_000_000,
        recommendedFor: major === 8 ? "MC ≤ 1.16.5" : major === 17 ? "MC 1.17 – 1.20.4" : major === 21 ? "MC 1.20.5 – 1.21.x" : "MC 26+",
      };
    }
    const channel = new Channel<JavaInstallProgress>();
    if (onProgress) {
      channel.onmessage = onProgress;
    }
    return invoke<ManagedJavaRuntime>("install_managed_java", {
      major,
      onProgress: channel,
    });
  },

  async removeManagedJava(major: number): Promise<ManagedJavaRuntime[]> {
    if (!isTauriRuntime()) {
      const list = await riftApi.listManagedJavas();
      return list.map((item) =>
        item.major === major
          ? { ...item, installed: false, version: null, vendor: null, path: null, sizeBytes: 0 }
          : item
      );
    }
    return invoke<ManagedJavaRuntime[]>("remove_managed_java", { major });
  },

  async pickFolder(promptTitle?: string): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    return invoke<string | null>("pick_folder", {
      promptTitle: promptTitle ?? null,
    });
  },

  async getDataDirInfo(): Promise<DataDirInfo> {
    if (!isTauriRuntime()) {
      return {
        activeDir: mockSettings.dataDir,
        defaultDir: "~/Library/Application Support/app.rift.launcher",
        configuredDir: mockSettings.dataDir,
        isCustom: false,
        restartRequired: false,
      };
    }
    return invoke<DataDirInfo>("get_data_dir_info");
  },

  async setCustomDataDir(
    targetDir: string | null,
    migrateData: boolean
  ): Promise<DataDirChangeResult> {
    if (!isTauriRuntime()) {
      const configured =
        targetDir?.trim() || "~/Library/Application Support/app.rift.launcher";
      return {
        info: {
          activeDir: mockSettings.dataDir,
          defaultDir: "~/Library/Application Support/app.rift.launcher",
          configuredDir: configured,
          isCustom: Boolean(targetDir?.trim()),
          restartRequired: configured !== mockSettings.dataDir,
        },
        migratedFiles: migrateData ? 142 : 0,
        restartRequired: configured !== mockSettings.dataDir,
      };
    }
    return invoke<DataDirChangeResult>("set_custom_data_dir", {
      targetDir,
      migrateData,
    });
  },

  async restartApp(): Promise<void> {
    if (!isTauriRuntime()) {
      window.location.reload();
      return;
    }
    return invoke<void>("restart_app");
  },

  async getCompanionOverview(): Promise<CompanionOverviewSummary> {
    if (!isTauriRuntime()) {
      const statuses: Record<string, CompanionInstanceStatus> = {};
      const eligibleNotInstalledIds: string[] = [];
      for (const inst of mockInstances) {
        const supported = inst.loader === "fabric" && inst.mcVersion === "26.3";
        const installed = (mockMods[inst.id] ?? []).some(
          (m) => m.modId === "riftcompanion"
        );
        if (supported && !installed) eligibleNotInstalledIds.push(inst.id);
        statuses[inst.id] = {
          instanceId: inst.id,
          supported,
          unsupportedReason: supported
            ? null
            : inst.mcVersion === "26.3"
              ? "requires_fabric"
              : "unsupported_mc_version",
          supportedMcVersions: ["26.3"],
          bundledVersion: supported ? "0.1.0" : null,
          bundledSha256: supported ? "mock-sha256" : null,
          bundledFileName: supported ? "rift-companion-mc26.3-0.1.0.jar" : null,
          bundledMtimeMs: supported ? Date.now() : null,
          installed,
          installedEnabled: installed,
          installedVersion: installed ? "0.1.0" : null,
          installedSha256: installed ? "mock-sha256" : null,
          installedFileName: installed ? "rift-companion-mc26.3-0.1.0.jar" : null,
          updateAvailable: false,
          hasFabricApi: true,
        };
      }
      return {
        bundledVersion: "0.1.0",
        bundledSha256: "mock-sha256",
        bundledMtimeMs: Date.now(),
        supportedMcVersions: ["26.3"],
        instances: statuses,
        outdatedInstanceIds: [],
        eligibleNotInstalledIds,
      };
    }
    return invoke<CompanionOverviewSummary>("get_companion_overview");
  },

  async getInstanceCompanionStatus(
    instanceId: string
  ): Promise<CompanionInstanceStatus> {
    if (!isTauriRuntime()) {
      const overview = await this.getCompanionOverview();
      return (
        overview.instances[instanceId] ?? {
          instanceId,
          supported: false,
          unsupportedReason: "unsupported_mc_version",
          supportedMcVersions: ["26.3"],
          bundledVersion: null,
          bundledSha256: null,
          bundledFileName: null,
          bundledMtimeMs: null,
          installed: false,
          installedEnabled: false,
          installedVersion: null,
          installedSha256: null,
          installedFileName: null,
          updateAvailable: false,
          hasFabricApi: false,
        }
      );
    }
    return invoke<CompanionInstanceStatus>("get_instance_companion_status", {
      instanceId,
    });
  },

  async installOrUpdateCompanion(
    instanceId: string
  ): Promise<CompanionInstallResult> {
    if (!isTauriRuntime()) {
      const existing = mockMods[instanceId] ?? [];
      const had = existing.some((m) => m.modId === "riftcompanion");
      const mod: InstalledMod = {
        fileName: "rift-companion-mc26.3-0.1.0.jar",
        displayName: "Rift Companion",
        modId: "riftcompanion",
        version: "0.1.0",
        description:
          "In-game profiles, friends, direct messages, skins, and modpack sync for Rift Launcher.",
        iconData: null,
        iconUrl: null,
        source: null,
        projectId: null,
        versionId: null,
        enabled: true,
        sizeBytes: 252_000,
      };
      mockMods[instanceId] = [
        ...existing.filter((m) => m.modId !== "riftcompanion"),
        mod,
      ];
      const status = await this.getInstanceCompanionStatus(instanceId);
      return {
        status,
        installedFileName: mod.fileName,
        wasUpdate: had,
        fabricApiInstalled: false,
        fabricApiError: null,
      };
    }
    return invoke<CompanionInstallResult>("install_or_update_companion", {
      instanceId,
    });
  },

  async updateAllOutdatedCompanions(): Promise<CompanionBatchUpdateResult> {
    if (!isTauriRuntime()) {
      return { updated: [], failed: [] };
    }
    return invoke<CompanionBatchUpdateResult>("update_all_outdated_companions");
  },

  async removeCompanion(instanceId: string): Promise<CompanionInstanceStatus> {
    if (!isTauriRuntime()) {
      mockMods[instanceId] = (mockMods[instanceId] ?? []).filter(
        (m) => m.modId !== "riftcompanion"
      );
      return this.getInstanceCompanionStatus(instanceId);
    }
    return invoke<CompanionInstanceStatus>("remove_companion", { instanceId });
  },

  async readClipboardImages(): Promise<
    Array<{ dataUrl: string; fileName: string; mimeType: string }>
  > {
    if (!isTauriRuntime()) {
      return [];
    }
    return invoke<
      Array<{ dataUrl: string; fileName: string; mimeType: string }>
    >("read_clipboard_images");
  },

  async asrGetStatus(): Promise<AsrStatus> {
    if (!isTauriRuntime()) {
      return {
        installed: false,
        downloading: false,
        downloadSizeBytes: 39_215_792,
        installedSizeBytes: 0,
        languages: ["ru", "en", "uk"],
        modelDir: "",
      };
    }
    return invoke<AsrStatus>("asr_get_status");
  },

  async asrDownloadModels(): Promise<AsrStatus> {
    if (!isTauriRuntime()) {
      throw new Error("TinyASR доступен только в приложении Rift");
    }
    return invoke<AsrStatus>("asr_download_models");
  },

  async asrDeleteModels(): Promise<AsrStatus> {
    if (!isTauriRuntime()) {
      return this.asrGetStatus();
    }
    return invoke<AsrStatus>("asr_delete_models");
  },

  async asrTranscribePcm(
    samples: Float32Array,
    lang?: string | null,
    fallbackLang?: string | null
  ): Promise<AsrTranscriptionResult> {
    if (!isTauriRuntime()) {
      throw new Error("TinyASR доступен только в приложении Rift");
    }
    const bytes = new Uint8Array(
      samples.buffer,
      samples.byteOffset,
      samples.byteLength
    );
    const headers: Record<string, string> = {};
    if (lang) headers["x-asr-lang"] = lang;
    if (fallbackLang) headers["x-asr-fallback-lang"] = fallbackLang;
    return invoke<AsrTranscriptionResult>("asr_transcribe_pcm_raw", bytes, {
      headers,
    });
  },

  async asrStreamStart(
    lang?: string | null,
    fallbackLang?: string | null,
    contextTexts?: string[]
  ): Promise<string> {
    if (!isTauriRuntime()) {
      throw new Error("TinyASR доступен только в приложении Rift");
    }
    return invoke<string>("asr_stream_start", {
      lang: lang ?? null,
      fallbackLang: fallbackLang ?? null,
      contextTexts: contextTexts && contextTexts.length > 0 ? contextTexts : null,
    });
  },

  async asrStreamPush(samples: Float32Array): Promise<AsrStreamUpdate> {
    const bytes = new Uint8Array(
      samples.buffer,
      samples.byteOffset,
      samples.byteLength
    );
    return invoke<AsrStreamUpdate>("asr_stream_push_raw", bytes);
  },

  async asrStreamFinish(): Promise<AsrTranscriptionResult> {
    return invoke<AsrTranscriptionResult>("asr_stream_finish");
  },

  async asrStreamCancel(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke<void>("asr_stream_cancel").catch(() => {});
  },
};

export interface AsrStatus {
  installed: boolean;
  downloading: boolean;
  downloadSizeBytes: number;
  installedSizeBytes: number;
  languages: string[];
  modelDir: string;
}

export interface AsrDownloadProgress {
  phase: "downloading" | "extracting" | "done" | "error";
  fileName: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface AsrTranscriptionResult {
  text: string;
  language: string;
  durationSec: number;
}

export interface AsrStreamUpdate {
  committed: string;
  partial: string;
  text: string;
  language: string;
}
