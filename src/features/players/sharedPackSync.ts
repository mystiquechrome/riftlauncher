import { riftApi } from "@/shared/api/rift";
import type { SharedModItem, SharedModpack } from "@/features/players/types";

export interface SharedPackInstallProgress {
  done: number;
  total: number;
  currentName: string;
}

export interface SharedPackInstallResult {
  installed: number;
  skipped: number;
  failed: string[];
}

export interface LocalPackContentSnapshot {
  mods: SharedModItem[];
  resourcepacks: SharedModItem[];
  shaderpacks: SharedModItem[];
}

function normalizeName(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Reads all installed mods, resource packs, and shaders from a local Rift instance
 * so publishing or updating a shared pack captures the complete pack content.
 */
export async function collectLocalPackContent(
  instanceId: string
): Promise<LocalPackContentSnapshot> {
  const [mods, resourcepacks, shaderpacks] = await Promise.all([
    riftApi.listInstanceMods(instanceId).catch(() => []),
    riftApi.listInstanceResourcepacks(instanceId).catch(() => []),
    riftApi.listInstanceShaderpacks(instanceId).catch(() => []),
  ]);

  return {
    mods: mods.map((m) => ({
      name: m.displayName,
      version: m.version ?? "1.0",
      slug: m.source === "modrinth" ? (m.projectId ?? undefined) : undefined,
      iconUrl: m.iconUrl ?? null,
    })),
    resourcepacks: resourcepacks.map((r) => ({
      name: r.displayName,
      version: r.packFormat ? `format ${r.packFormat}` : "zip",
      slug: r.source === "modrinth" ? (r.projectId ?? undefined) : undefined,
      iconUrl: r.iconUrl ?? null,
    })),
    shaderpacks: shaderpacks.map((s) => ({
      name: s.displayName,
      version: s.hasConfig ? "configured" : "zip",
      slug: s.source === "modrinth" ? (s.projectId ?? undefined) : undefined,
      iconUrl: s.iconUrl ?? null,
    })),
  };
}

/**
 * Installs missing mods, resource packs, and shaders from a shared modpack
 * into the target local Rift instance using Modrinth project slugs/IDs.
 */
export async function installSharedPackContent(
  instanceId: string,
  pack: SharedModpack,
  onProgress?: (progress: SharedPackInstallProgress) => void
): Promise<SharedPackInstallResult> {
  const [existingMods, existingRps, existingShaders] = await Promise.all([
    riftApi.listInstanceMods(instanceId).catch(() => []),
    riftApi.listInstanceResourcepacks(instanceId).catch(() => []),
    riftApi.listInstanceShaderpacks(instanceId).catch(() => []),
  ]);

  const installedModKeys = new Set<string>();
  for (const m of existingMods) {
    if (m.projectId) installedModKeys.add(m.projectId.toLowerCase());
    if (m.modId) installedModKeys.add(m.modId.toLowerCase());
    if (m.displayName) installedModKeys.add(normalizeName(m.displayName));
  }

  const installedRpKeys = new Set<string>();
  for (const r of existingRps) {
    if (r.projectId) installedRpKeys.add(r.projectId.toLowerCase());
    if (r.displayName) installedRpKeys.add(normalizeName(r.displayName));
  }

  const installedShaderKeys = new Set<string>();
  for (const s of existingShaders) {
    if (s.projectId) installedShaderKeys.add(s.projectId.toLowerCase());
    if (s.displayName) installedShaderKeys.add(normalizeName(s.displayName));
  }

  const isAlreadyInstalled = (item: SharedModItem, set: Set<string>) => {
    if (item.slug && set.has(item.slug.toLowerCase())) return true;
    if (item.name && set.has(normalizeName(item.name))) return true;
    return false;
  };

  type QueueItem = {
    kind: "mod" | "resourcepack" | "shader";
    item: SharedModItem;
  };

  const queue: QueueItem[] = [];
  let skipped = 0;

  for (const item of pack.mods) {
    if (item.status === "removed") continue;
    if (isAlreadyInstalled(item, installedModKeys)) {
      skipped += 1;
      continue;
    }
    queue.push({ kind: "mod", item });
  }

  for (const item of pack.resourcepacks ?? []) {
    if (item.status === "removed") continue;
    if (isAlreadyInstalled(item, installedRpKeys)) {
      skipped += 1;
      continue;
    }
    queue.push({ kind: "resourcepack", item });
  }

  for (const item of pack.shaderpacks ?? []) {
    if (item.status === "removed") continue;
    if (isAlreadyInstalled(item, installedShaderKeys)) {
      skipped += 1;
      continue;
    }
    queue.push({ kind: "shader", item });
  }

  const total = queue.length;
  let installed = 0;
  let done = 0;
  const failed: string[] = [];

  for (const entry of queue) {
    const { kind, item } = entry;
    onProgress?.({ done, total, currentName: item.name });

    const projectId = item.slug?.trim();
    if (!projectId) {
      failed.push(item.name);
      done += 1;
      continue;
    }

    try {
      if (kind === "mod") {
        await riftApi.installModrinthMod({
          instanceId,
          projectId,
          slug: projectId,
          title: item.name,
          iconUrl: item.iconUrl ?? null,
          onProgress: () => {},
        });
        installedModKeys.add(projectId.toLowerCase());
        installedModKeys.add(normalizeName(item.name));
      } else {
        await riftApi.installModrinthContentPack({
          instanceId,
          kind,
          projectId,
          slug: projectId,
          title: item.name,
          iconUrl: item.iconUrl ?? null,
        });
      }
      installed += 1;
    } catch {
      failed.push(item.name);
    } finally {
      done += 1;
      onProgress?.({ done, total, currentName: item.name });
    }
  }

  return { installed, skipped, failed };
}

function countMissingInList(
  expected: SharedModItem[],
  keys: Set<string>
): number {
  let missing = 0;
  for (const item of expected) {
    if (item.status === "removed") continue;
    const found =
      (item.slug && keys.has(item.slug.toLowerCase())) ||
      keys.has(normalizeName(item.name));
    if (!found) missing += 1;
  }
  return missing;
}

/** Counts how many mods, resource packs, and shaders from the shared pack are missing locally. */
export function countMissingSharedItems(
  pack: SharedModpack,
  localMods: ReadonlyArray<{
    projectId: string | null;
    modId: string | null;
    displayName: string;
  }>,
  localRps: ReadonlyArray<{
    projectId: string | null;
    displayName: string;
  }> = [],
  localShaders: ReadonlyArray<{
    projectId: string | null;
    displayName: string;
  }> = []
): number {
  const modKeys = new Set<string>();
  for (const m of localMods) {
    if (m.projectId) modKeys.add(m.projectId.toLowerCase());
    if (m.modId) modKeys.add(m.modId.toLowerCase());
    if (m.displayName) modKeys.add(normalizeName(m.displayName));
  }
  const rpKeys = new Set<string>();
  for (const r of localRps) {
    if (r.projectId) rpKeys.add(r.projectId.toLowerCase());
    if (r.displayName) rpKeys.add(normalizeName(r.displayName));
  }
  const shaderKeys = new Set<string>();
  for (const s of localShaders) {
    if (s.projectId) shaderKeys.add(s.projectId.toLowerCase());
    if (s.displayName) shaderKeys.add(normalizeName(s.displayName));
  }

  return (
    countMissingInList(pack.mods, modKeys) +
    countMissingInList(pack.resourcepacks ?? [], rpKeys) +
    countMissingInList(pack.shaderpacks ?? [], shaderKeys)
  );
}
