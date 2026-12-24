export type ModLoader = "vanilla" | "fabric" | "neoforge" | "forge" | "quilt";

export type CatalogSource = "modrinth" | "curseforge";

export interface CurseForgeApiKeyStatus {
  configured: boolean;
  source: "saved" | "env" | "builtin" | "none" | string;
  hasSavedKey: boolean;
}

export type McOptionsMode = "sync" | "once" | "off";

export type AccountKind = "offline" | "microsoft";

export type Language = "en" | "ru";

export type AppTheme = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export interface PlatformInfo {
  os: string;
  arch: string;
  target: string;
  appVersion: string;
  totalMemoryMb: number;
}

export interface MinecraftVersionSummary {
  id: string;
  /** "release" | "snapshot" | "old_beta" | "old_alpha" */
  releaseType: string;
  releaseTime: string;
  isLatestRelease: boolean;
  changelog: string | null;
}

export interface LoaderVersionSummary {
  version: string;
  stable: boolean;
}

export interface Instance {
  id: string;
  name: string;
  mcVersion: string;
  loader: ModLoader;
  loaderVersion: string | null;
  memoryMb: number | null;
  jvmArgs: string | null;
  javaPath: string | null;
  windowWidth: number | null;
  windowHeight: number | null;
  fullscreen: boolean;
  preLaunchHook: string | null;
  postExitHook: string | null;
  envVars: string | null;
  quickPlayServer: string | null;
  closeOnLaunch: boolean | null;
  iconAccent: string;
  iconData: string | null;
  bannerPreset: string | null;
  bannerData: string | null;
  description: string | null;
  descriptionHtml: string | null;
  isFavorite: boolean;
  sortOrder?: number | null;
  companionEnabled: boolean;
  mcOptionsMode: McOptionsMode;
  mcOptionsApplied: boolean;
  modpackSource: CatalogSource | string | null;
  modpackProjectId: string | null;
  modpackVersionId: string | null;
  modpackVersionName: string | null;
  playtimeSeconds: number;
  lastPlayedAt: string | null;
  createdAt: string;
  updatedAt: string;
  path: string;
}

export interface CreateInstanceInput {
  name: string;
  mcVersion: string;
  loader: ModLoader;
  loaderVersion?: string | null;
  memoryMb?: number | null;
  iconAccent?: string | null;
  iconData?: string | null;
  description?: string | null;
  companionEnabled?: boolean;
  mcOptionsMode?: McOptionsMode | null;
}

export interface UpdateInstanceInput {
  id: string;
  name: string;
  mcVersion: string;
  loader: ModLoader;
  loaderVersion?: string | null;
  memoryMb: number | null;
  jvmArgs: string | null;
  javaPath?: string | null;
  windowWidth?: number | null;
  windowHeight?: number | null;
  fullscreen?: boolean;
  preLaunchHook?: string | null;
  postExitHook?: string | null;
  envVars?: string | null;
  quickPlayServer?: string | null;
  closeOnLaunch?: boolean | null;
  iconAccent: string;
  iconData: string | null;
  bannerPreset?: string | null;
  bannerData?: string | null;
  description: string | null;
  descriptionHtml?: string | null;
}

export interface InstalledMod {
  fileName: string;
  displayName: string;
  modId: string | null;
  version: string | null;
  description: string | null;
  iconData: string | null;
  iconUrl: string | null;
  source: string | null;
  projectId: string | null;
  versionId: string | null;
  enabled: boolean;
  sizeBytes: number;
}

export type ModrinthSort =
  | "relevance"
  | "downloads"
  | "follows"
  | "newest"
  | "updated";

export interface ModrinthSearchParams {
  query: string;
  mcVersion?: string | null;
  loader?: ModLoader | null;
  categories?: string[];
  sort?: ModrinthSort;
  offset?: number;
  limit?: number;
}

export interface ModrinthSearchHit {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  color: number | null;
  featuredGallery: string | null;
  gallery: string[];
  downloads: number;
  follows: number;
  categories: string[];
  displayCategories: string[];
  clientSide: string;
  serverSide: string;
  versions: string[];
  dateModified: string;
  latestVersion: string | null;
}

export interface ModrinthSearchResult {
  hits: ModrinthSearchHit[];
  offset: number;
  limit: number;
  totalHits: number;
}

export interface ModrinthGalleryImage {
  url: string;
  rawUrl: string | null;
  featured: boolean;
  title: string | null;
  description: string | null;
  created: string;
  ordering: number;
}

export interface ModrinthProjectDetails {
  id: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  categories: string[];
  loaders: string[];
  gameVersions: string[];
  downloads: number;
  followers: number;
  iconUrl: string | null;
  color: number | null;
  gallery: ModrinthGalleryImage[];
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  discordUrl: string | null;
  websiteUrl?: string | null;
  clientSide: string;
  serverSide: string;
  licenseId: string | null;
  published: string;
  updated: string;
}

export interface ModrinthVersionFile {
  url: string;
  filename: string;
  primary: boolean;
  size: number;
  sha1: string | null;
  sha512: string | null;
}

export interface ModrinthDependency {
  versionId: string | null;
  projectId: string | null;
  fileName: string | null;
  dependencyType: string;
}

export interface ModrinthVersion {
  id: string;
  projectId: string;
  name: string;
  versionNumber: string;
  versionType: string;
  changelog: string | null;
  datePublished: string;
  downloads: number;
  loaders: string[];
  gameVersions: string[];
  files: ModrinthVersionFile[];
  dependencies: ModrinthDependency[];
}

export interface ModrinthInstallResult {
  installedFile: string;
  projectId: string;
  versionId: string;
  installedDependencies: string[];
  mods: InstalledMod[];
}

export interface ModInstallProgress {
  progress: number;
  dependency: string | null;
}

export interface MrpackInspectInfo {
  format?: "mrpack" | "curseforge" | string;
  filePath: string;
  name: string;
  versionId: string;
  summary: string | null;
  mcVersion: string;
  loader: ModLoader;
  loaderVersion: string | null;
  fileCount: number;
  totalDownloadBytes: number;
  overridesCount: number;
  iconData: string | null;
}

export interface ModpackImportProgressEvent {
  importId: string;
  stage: string;
  progress: number;
  completedFiles: number;
  totalFiles: number;
  currentFile: string | null;
}

export interface ImportMrpackInput {
  importId: string;
  filePath: string;
  name?: string | null;
  description?: string | null;
  iconAccent?: string | null;
  iconData?: string | null;
  mcOptionsMode?: McOptionsMode | null;
}

export interface InstallModrinthModpackInput {
  importId: string;
  projectId: string;
  versionId?: string | null;
  mcVersion?: string | null;
  loader?: ModLoader | null;
  name?: string | null;
  description?: string | null;
  iconUrl?: string | null;
  iconAccent?: string | null;
  mcOptionsMode?: McOptionsMode | null;
}

export interface Account {
  id: string;
  username: string;
  uuid: string;
  kind: AccountKind;
  isActive: boolean;
  skinUrl: string | null;
  tokenExpiresAt: number | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface MicrosoftClientIdStatus {
  configured: boolean;
  source: "saved" | "env" | "builtin" | "none" | string;
  savedClientId: string | null;
}

export interface MicrosoftDeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export type MicrosoftAuthPollResult =
  | { status: "pending" }
  | { status: "slow_down" }
  | { status: "expired" }
  | { status: "declined" }
  | { status: "authorized"; account: Account };

export interface AppSettings {
  defaultMemoryMb: number;
  maxConcurrentDownloads: number;
  closeOnLaunch: boolean;
  customJavaPath: string | null;
  language: Language;
  uiScale: number;
  theme: AppTheme;
  windowTransparency: boolean;
  dataDir: string;
}

export interface UpdateSettingsInput {
  defaultMemoryMb: number;
  maxConcurrentDownloads: number;
  closeOnLaunch: boolean;
  customJavaPath: string | null;
  language?: Language;
  uiScale?: number;
  theme?: AppTheme;
  windowTransparency?: boolean;
}

export interface JavaInstallation {
  path: string;
  version: string;
  vendor: string;
  major: number | null;
}

export interface StorageStats {
  totalBytes: number;
  instancesBytes: number;
  assetsBytes: number;
  librariesBytes: number;
  cacheBytes: number;
  javaBytes: number;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  status: string;
  releaseUrl: string | null;
  assetUrl: string | null;
  releaseNotes: string | null;
}

export type SkinVariant = "classic" | "slim";

export interface SkinEntry {
  id: string;
  accountId: string;
  name: string;
  variant: SkinVariant;
  sha256: string;
  source: "upload" | "mojang" | "username" | string;
  remoteUrl: string | null;
  textureData: string;
  isActive: boolean;
  isFavorite: boolean;
  usedCount: number;
  createdAt: string;
  lastUsedAt: string;
}

export interface MinecraftCape {
  id: string;
  alias: string;
  url: string;
  isActive: boolean;
  textureData: string | null;
}

export interface SkinProfileState {
  account: Account;
  skins: SkinEntry[];
  capes: MinecraftCape[];
  syncedFromMojang: boolean;
}

export interface UploadSkinInput {
  accountId: string;
  name?: string | null;
  variant: SkinVariant;
  filePath?: string | null;
  pngBase64?: string | null;
  applyNow: boolean;
}

export interface UpdateSkinInput {
  skinId: string;
  name?: string | null;
  variant?: SkinVariant | null;
  isFavorite?: boolean | null;
}

export interface GlobalMcOptionsPreset {
  defaultMode: McOptionsMode;
  options: Record<string, string>;
  updatedAt: string | null;
}

export interface SaveGlobalMcOptionsInput {
  defaultMode: McOptionsMode;
  options: Record<string, string>;
}

export interface InstanceMcOptionsState {
  instanceId: string;
  mode: McOptionsMode;
  appliedOnce: boolean;
  fileExists: boolean;
  options: Record<string, string>;
}

export interface UpdateInstanceMcOptionsInput {
  instanceId: string;
  updates?: Record<string, string>;
  removals?: string[];
  switchMode?: McOptionsMode | null;
}

export interface ApplyPresetSummary {
  affectedInstances: number;
  keysWritten: number;
}

export type ContentPackKind = "resourcepack" | "shader";

export interface ContentInstallResult {
  installedFile: string;
  projectId: string;
  versionId: string;
}

export interface ModUpdateInfo {
  source?: CatalogSource | string;
  fileName: string;
  displayName: string;
  projectId: string;
  currentVersionId: string | null;
  latestVersionId: string;
  latestVersionNumber: string;
  latestVersionName: string;
  datePublished: string;
  fileSize: number;
  enabled: boolean;
}

export interface ModUpdateTarget {
  source?: CatalogSource | string;
  fileName: string;
  projectId: string;
  versionId: string;
  enabled: boolean;
}

export interface BatchModUpdateResult {
  updatedCount: number;
  failed: string[];
  mods: InstalledMod[];
}

export interface ModpackUpdateInfo {
  source?: CatalogSource | string;
  projectId: string;
  currentVersionId: string | null;
  currentVersionName: string | null;
  latestVersionId: string;
  latestVersionNumber: string;
  latestVersionName: string;
  datePublished: string;
  changelog: string | null;
  websiteUrl?: string | null;
}

export interface ExportMrpackInput {
  instanceId: string;
  outputPath: string;
  name?: string | null;
  versionId?: string | null;
  summary?: string | null;
  includeConfig: boolean;
  includeResourcepacks: boolean;
  includeShaderpacks: boolean;
  includeOptionsTxt: boolean;
  includeServersDat: boolean;
  includeSaves: boolean;
}

export interface ExportMrpackResult {
  outputPath: string;
  modrinthFilesCount: number;
  overrideFilesCount: number;
  totalSizeBytes: number;
}

export interface PreparedDragExport {
  filePath: string;
  fileName: string;
  totalSizeBytes: number;
  cached: boolean;
}

export type NativeDragOutcome = "dropped" | "cancelled";

export interface InstalledResourcePack {
  fileName: string;
  displayName: string;
  description: string | null;
  packFormat: number | null;
  iconData: string | null;
  iconUrl: string | null;
  source: string | null;
  projectId: string | null;
  versionId: string | null;
  enabled: boolean;
  isDirectory: boolean;
  sizeBytes: number;
}

export interface InstalledShaderPack {
  fileName: string;
  displayName: string;
  iconUrl: string | null;
  source: string | null;
  projectId: string | null;
  versionId: string | null;
  enabled: boolean;
  isDirectory: boolean;
  hasConfig: boolean;
  sizeBytes: number;
}

export interface WorldSummary {
  folderName: string;
  catalogId?: string | null;
  displayName: string;
  iconData: string | null;
  gameType: "survival" | "creative" | "adventure" | "spectator" | "hardcore" | string;
  hardcore: boolean;
  cheatsEnabled: boolean;
  difficulty: string | null;
  versionName: string | null;
  seed: string | null;
  lastPlayedMs: number | null;
  sizeBytes: number;
  datapackCount: number;
}

export interface WorldBackupResult {
  backupPath: string;
  fileName: string;
  sizeBytes: number;
}

export interface ScreenshotItem {
  id: string;
  instanceId: string;
  instanceName: string;
  instanceAccent: string;
  instanceLoader: ModLoader;
  mcVersion: string;
  fileName: string;
  fullPath: string;
  takenAt: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  isFavorite: boolean;
}

export type LogFileKind = "latest" | "crash" | "log" | "archived";

export interface InstanceLogFile {
  fileName: string;
  relativePath: string;
  kind: LogFileKind;
  sizeBytes: number;
  modifiedAt: string | null;
}

export type DiagnosisSeverity = "error" | "warning";

export type DiagnosisAction =
  | "increase_ram"
  | "repair_instance"
  | "open_mods"
  | "open_settings"
  | "check_java";

export interface CrashDiagnosis {
  code: string;
  severity: DiagnosisSeverity;
  suspects: string[];
  detail: string | null;
  suggestedAction: DiagnosisAction | null;
}

export interface InstanceLogContent {
  relativePath: string;
  fileName: string;
  kind: LogFileKind;
  lines: string[];
  totalLines: number;
  truncated: boolean;
  sizeBytes: number;
  modifiedAt: string | null;
  diagnostics: CrashDiagnosis[];
}

export interface RepairProgress {
  stage: string;
  progress: number;
  currentFile: string | null;
  completedFiles: number | null;
  totalFiles: number | null;
}

export interface RepairInstanceResult {
  instanceId: string;
  clearedCacheFiles: number;
  verifiedFiles: number;
  repairedFiles: number;
  removedCorruptedFiles: number;
}

export interface ManagedJavaRuntime {
  major: number;
  installed: boolean;
  version: string | null;
  vendor: string | null;
  path: string | null;
  sizeBytes: number;
  recommendedFor: string;
}

export interface JavaInstallProgress {
  major: number;
  stage: string;
  progress: number;
  speedBytesPerSec: number | null;
}

export interface DataDirInfo {
  activeDir: string;
  defaultDir: string;
  configuredDir: string;
  isCustom: boolean;
  restartRequired: boolean;
}

export interface DataDirChangeResult {
  info: DataDirInfo;
  migratedFiles: number;
  restartRequired: boolean;
}

export type CompanionUnsupportedReason =
  | "unsupported_mc_version"
  | "requires_fabric"
  | "not_bundled";

export interface CompanionInstanceStatus {
  instanceId: string;
  supported: boolean;
  unsupportedReason: CompanionUnsupportedReason | null;
  supportedMcVersions: string[];
  bundledVersion: string | null;
  bundledSha256: string | null;
  bundledFileName: string | null;
  bundledMtimeMs: number | null;
  installed: boolean;
  installedEnabled: boolean;
  installedVersion: string | null;
  installedSha256: string | null;
  installedFileName: string | null;
  updateAvailable: boolean;
  hasFabricApi: boolean;
}

export interface CompanionOverviewSummary {
  bundledVersion: string | null;
  bundledSha256: string | null;
  bundledMtimeMs: number | null;
  supportedMcVersions: string[];
  instances: Record<string, CompanionInstanceStatus>;
  outdatedInstanceIds: string[];
  eligibleNotInstalledIds: string[];
}

export interface CompanionInstallResult {
  status: CompanionInstanceStatus;
  installedFileName: string;
  wasUpdate: boolean;
  fabricApiInstalled: boolean;
  fabricApiError: string | null;
}

export interface CompanionBatchError {
  instanceId: string;
  error: string;
}

export interface CompanionBatchUpdateResult {
  updated: CompanionInstallResult[];
  failed: CompanionBatchError[];
}
