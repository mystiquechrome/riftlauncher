import type { QueryClient } from "@tanstack/react-query";
import { riftApi } from "@/shared/api/rift";
import { translate } from "@/shared/i18n";
import type {
  Instance,
  McOptionsMode,
  ModLoader,
  ModpackImportProgressEvent,
} from "@/shared/types";
import { useLauncherStore } from "@/app/store";

export interface StartModrinthModpackOptions {
  projectId: string;
  versionId?: string | null;
  mcVersion?: string | null;
  loader?: ModLoader | null;
  title: string;
  subtitle?: string | null;
  description?: string | null;
  iconUrl?: string | null;
  iconAccent?: string | null;
  displayLoader?: ModLoader | null;
  mcOptionsMode?: McOptionsMode | null;
}

export interface StartLocalMrpackOptions {
  format?: "mrpack" | "curseforge" | string;
  filePath: string;
  title: string;
  subtitle?: string | null;
  description?: string | null;
  iconData?: string | null;
  iconAccent?: string | null;
  loader: ModLoader;
  totalFiles?: number;
  mcOptionsMode?: McOptionsMode | null;
}

function handleImportSuccess(
  queryClient: QueryClient,
  importId: string,
  created: Instance
) {
  queryClient.setQueryData<Instance[]>(["instances"], (old) =>
    old ? [created, ...old.filter((i) => i.id !== created.id)] : [created]
  );
  const store = useLauncherStore.getState();
  store.finishModpackImport(importId, created.id);
  void queryClient.invalidateQueries({ queryKey: ["instances"] });
  void queryClient.invalidateQueries({ queryKey: ["storage-stats"] });
  store.pushToast(
    `${translate(store.language, "modpackInstalledToast")} ${created.name}`
  );
}

function handleImportError(importId: string, err: unknown) {
  const store = useLauncherStore.getState();
  store.finishModpackImport(importId, null);
  const msg = String(err);
  if (msg.toLowerCase().includes("cancelled")) {
    store.pushToast(translate(store.language, "importCancelledToast"));
  } else {
    store.pushToast(err, "error");
  }
}

export function startModrinthModpackImport(
  queryClient: QueryClient,
  options: StartModrinthModpackOptions
): string {
  const importId = crypto.randomUUID();
  const initialProgress: ModpackImportProgressEvent = {
    importId,
    stage: "resolving",
    progress: 3,
    completedFiles: 0,
    totalFiles: 0,
    currentFile: null,
  };

  const store = useLauncherStore.getState();
  store.resetCreateInstanceDraft();
  store.startModpackImport(
    {
      importId,
      title: options.title,
      subtitle: options.subtitle ?? null,
      iconSrc: options.iconUrl ?? null,
      iconAccent: options.iconAccent ?? null,
      loader: options.displayLoader ?? options.loader ?? null,
      progress: initialProgress,
      cancelling: false,
      startedAt: Date.now(),
    },
    true
  );

  void riftApi
    .installModrinthModpack({
      importId,
      projectId: options.projectId,
      versionId: options.versionId ?? null,
      mcVersion: options.mcVersion ?? null,
      loader: options.loader ?? null,
      name: options.title,
      description: options.description ?? null,
      iconUrl: options.iconUrl ?? null,
      iconAccent: options.iconAccent ?? null,
      mcOptionsMode: options.mcOptionsMode ?? null,
      onPreviewProgress: (ev) => {
        useLauncherStore.getState().updateModpackImportProgress(ev);
      },
    })
    .then((created) => handleImportSuccess(queryClient, importId, created))
    .catch((err) => handleImportError(importId, err));

  return importId;
}

export function startCurseForgeModpackImport(
  queryClient: QueryClient,
  options: StartModrinthModpackOptions
): string {
  const importId = crypto.randomUUID();
  const initialProgress: ModpackImportProgressEvent = {
    importId,
    stage: "resolving",
    progress: 3,
    completedFiles: 0,
    totalFiles: 0,
    currentFile: null,
  };

  const store = useLauncherStore.getState();
  store.resetCreateInstanceDraft();
  store.startModpackImport(
    {
      importId,
      title: options.title,
      subtitle: options.subtitle ?? null,
      iconSrc: options.iconUrl ?? null,
      iconAccent: options.iconAccent ?? "#f16436",
      loader: options.displayLoader ?? options.loader ?? null,
      progress: initialProgress,
      cancelling: false,
      startedAt: Date.now(),
    },
    true
  );

  void riftApi
    .installCurseForgeModpack({
      importId,
      projectId: options.projectId,
      versionId: options.versionId ?? null,
      mcVersion: options.mcVersion ?? null,
      loader: options.loader ?? null,
      name: options.title,
      description: options.description ?? null,
      iconUrl: options.iconUrl ?? null,
      iconAccent: options.iconAccent ?? "#f16436",
      mcOptionsMode: options.mcOptionsMode ?? null,
      onPreviewProgress: (ev) => {
        useLauncherStore.getState().updateModpackImportProgress(ev);
      },
    })
    .then((created) => handleImportSuccess(queryClient, importId, created))
    .catch((err) => handleImportError(importId, err));

  return importId;
}

export function startLocalMrpackImport(
  queryClient: QueryClient,
  options: StartLocalMrpackOptions
): string {
  const importId = crypto.randomUUID();
  const initialProgress: ModpackImportProgressEvent = {
    importId,
    stage: "resolving",
    progress: 3,
    completedFiles: 0,
    totalFiles: options.totalFiles ?? 0,
    currentFile: null,
  };

  const store = useLauncherStore.getState();
  store.resetCreateInstanceDraft();
  store.startModpackImport(
    {
      importId,
      title: options.title,
      subtitle: options.subtitle ?? null,
      iconSrc: options.iconData ?? null,
      iconAccent: options.iconAccent ?? null,
      loader: options.loader,
      progress: initialProgress,
      cancelling: false,
      startedAt: Date.now(),
    },
    true
  );

  const importPromise =
    options.format === "curseforge"
      ? riftApi.importCurseForgeZip({
          importId,
          filePath: options.filePath,
          name: options.title,
          description: options.description ?? null,
          iconAccent: options.iconAccent ?? null,
          iconData: options.iconData ?? null,
          mcOptionsMode: options.mcOptionsMode ?? null,
          onPreviewProgress: (ev) => {
            useLauncherStore.getState().updateModpackImportProgress(ev);
          },
        })
      : riftApi.importMrpack({
          importId,
          filePath: options.filePath,
          name: options.title,
          description: options.description ?? null,
          iconAccent: options.iconAccent ?? null,
          iconData: options.iconData ?? null,
          mcOptionsMode: options.mcOptionsMode ?? null,
          onPreviewProgress: (ev) => {
            useLauncherStore.getState().updateModpackImportProgress(ev);
          },
        });

  void importPromise
    .then((created) => handleImportSuccess(queryClient, importId, created))
    .catch((err) => handleImportError(importId, err));

  return importId;
}

export function cancelActiveModpackImport(importId: string) {
  const store = useLauncherStore.getState();
  const job = store.modpackImports[importId];
  if (!job || job.cancelling) return;
  store.markModpackImportCancelling(importId, true);
  void riftApi
    .cancelModpackImport(importId)
    .then((accepted) => {
      if (!accepted) store.markModpackImportCancelling(importId, false);
    })
    .catch((error) => {
      store.markModpackImportCancelling(importId, false);
      store.pushToast(error, "error");
    });
}
