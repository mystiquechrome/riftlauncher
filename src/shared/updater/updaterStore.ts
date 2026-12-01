import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { useLauncherStore } from "@/app/store";

export type AppUpdateStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error";

interface DirectUpdateInfo {
  version: string;
  notes: string;
  url: string;
  signature: string;
}

interface DirectUpdateProgressEvent {
  downloadedBytes: number;
  totalBytes: number | null;
}

interface AppUpdaterState {
  status: AppUpdateStatus;
  availableVersion: string | null;
  releaseNotes: string | null;
  fallbackDownloadUrl: string | null;
  canAutoInstall: boolean;
  waitingForGameExit: boolean;
  downloadedBytes: number;
  totalBytes: number | null;
  errorMessage: string | null;
  dismissedBanner: boolean;
  checkForUpdate: (options?: {
    silent?: boolean;
    autoDownload?: boolean;
  }) => Promise<void>;
  installUpdate: () => Promise<void>;
  applyReadyUpdate: (options?: { force?: boolean }) => Promise<void>;
  dismissBanner: () => void;
}

type StagedMode = "windows-direct" | "tauri-native" | null;

let pendingNativeUpdate: Update | null = null;
let stagedMode: StagedMode = null;
let cachedOs: string | null = null;

function isLauncherBusy(): boolean {
  const { sessions, modpackImports } = useLauncherStore.getState();
  return (
    Object.keys(sessions).length > 0 || Object.keys(modpackImports).length > 0
  );
}

async function resolveRuntimeOs(): Promise<string> {
  if (cachedOs) return cachedOs;
  try {
    const info = await riftApi.getPlatformInfo();
    cachedOs = info.os;
    return info.os;
  } catch {
    return "unknown";
  }
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim()) return err.trim();
  try {
    return JSON.stringify(err);
  } catch {
    return "Failed to check for updates";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export const useUpdaterStore = create<AppUpdaterState>((set, get) => ({
  status: "idle",
  availableVersion: null,
  releaseNotes: null,
  fallbackDownloadUrl: null,
  canAutoInstall: false,
  waitingForGameExit: false,
  downloadedBytes: 0,
  totalBytes: null,
  errorMessage: null,
  dismissedBanner: false,

  dismissBanner: () => set({ dismissedBanner: true }),

  applyReadyUpdate: async (options) => {
    const force = options?.force ?? false;
    const state = get();
    if (state.status !== "ready" || !stagedMode) return;

    if (!force && isLauncherBusy()) {
      set({ waitingForGameExit: true });
      return;
    }

    const mode = stagedMode;
    set({
      status: "installing",
      waitingForGameExit: false,
      errorMessage: null,
      dismissedBanner: false,
    });

    try {
      // Brief pause so the user clearly sees the pill transition to "restarting"
      await sleep(900);

      if (mode === "windows-direct") {
        await invoke("apply_direct_windows_update");
        return;
      }

      if (mode === "tauri-native" && pendingNativeUpdate) {
        const update = pendingNativeUpdate;
        pendingNativeUpdate = null;
        stagedMode = null;
        await update.install();
        await relaunch();
      }
    } catch (err) {
      set({
        status: "error",
        errorMessage: formatError(err),
        fallbackDownloadUrl:
          state.fallbackDownloadUrl ??
          "https://rift-site-production.up.railway.app",
      });
    }
  },

  checkForUpdate: async (options) => {
    const silent = options?.silent ?? false;
    const autoDownload = options?.autoDownload ?? true;
    const currentStatus = get().status;
    if (
      currentStatus === "checking" ||
      currentStatus === "downloading" ||
      currentStatus === "ready" ||
      currentStatus === "installing"
    ) {
      return;
    }

    if (!silent) {
      set({ status: "checking", errorMessage: null });
    }

    if (isTauriRuntime()) {
      const os = await resolveRuntimeOs();

      // 1. Windows: silent atomic in-place binary updater (no setup.exe ever run)
      if (os === "windows") {
        try {
          const direct = await invoke<DirectUpdateInfo | null>(
            "check_direct_windows_update"
          );
          if (direct) {
            set({
              status: "downloading",
              availableVersion: direct.version.replace(/^v/i, ""),
              releaseNotes: direct.notes?.trim() || null,
              fallbackDownloadUrl: "https://rift-site-production.up.railway.app",
              canAutoInstall: true,
              waitingForGameExit: false,
              downloadedBytes: 0,
              totalBytes: null,
              errorMessage: null,
              dismissedBanner: false,
            });

            let unlisten: (() => void) | null = null;
            try {
              unlisten = await listen<DirectUpdateProgressEvent>(
                "rift://direct-update-progress",
                (event) => {
                  set({
                    downloadedBytes: event.payload.downloadedBytes,
                    totalBytes: event.payload.totalBytes,
                  });
                }
              );

              await invoke("download_direct_windows_update", { info: direct });
            } finally {
              unlisten?.();
            }

            stagedMode = "windows-direct";
            pendingNativeUpdate = null;
            const busy = isLauncherBusy();
            set({
              status: "ready",
              waitingForGameExit: busy,
              dismissedBanner: false,
            });

            if (!busy) {
              void get().applyReadyUpdate();
            }
            return;
          }

          if (!silent) {
            set({
              status: "up_to_date",
              availableVersion: null,
              releaseNotes: null,
              canAutoInstall: false,
              waitingForGameExit: false,
              errorMessage: null,
            });
          }
          return;
        } catch (winErr) {
          if (!silent) {
            set({
              status: "error",
              errorMessage: formatError(winErr),
              fallbackDownloadUrl: "https://rift-site-production.up.railway.app",
            });
          }
          return;
        }
      }

      // 2. macOS / Linux: native Tauri plugin updater (silently swaps Rift.app)
      try {
        const update = await check();
        if (update) {
          pendingNativeUpdate = update;
          const version = update.version.replace(/^v/i, "");
          const notes = update.body?.trim() || null;

          if (!autoDownload) {
            set({
              status: "available",
              availableVersion: version,
              releaseNotes: notes,
              fallbackDownloadUrl: "https://rift-site-production.up.railway.app",
              canAutoInstall: true,
              waitingForGameExit: false,
              downloadedBytes: 0,
              totalBytes: null,
              errorMessage: null,
              dismissedBanner: false,
            });
            return;
          }

          set({
            status: "downloading",
            availableVersion: version,
            releaseNotes: notes,
            fallbackDownloadUrl: "https://rift-site-production.up.railway.app",
            canAutoInstall: true,
            waitingForGameExit: false,
            downloadedBytes: 0,
            totalBytes: null,
            errorMessage: null,
            dismissedBanner: false,
          });

          let downloaded = 0;
          await update.download((event) => {
            if (event.event === "Started") {
              set({
                status: "downloading",
                downloadedBytes: 0,
                totalBytes: event.data.contentLength ?? null,
              });
            } else if (event.event === "Progress") {
              downloaded += event.data.chunkLength;
              set({ downloadedBytes: downloaded });
            }
          });

          stagedMode = "tauri-native";
          const busy = isLauncherBusy();
          set({
            status: "ready",
            waitingForGameExit: busy,
            dismissedBanner: false,
          });

          if (!busy) {
            void get().applyReadyUpdate();
          }
          return;
        }

        pendingNativeUpdate = null;
        stagedMode = null;
        if (!silent) {
          set({
            status: "up_to_date",
            availableVersion: null,
            releaseNotes: null,
            canAutoInstall: false,
            waitingForGameExit: false,
            errorMessage: null,
          });
        }
        return;
      } catch (nativeErr) {
        // Fallback to REST metadata check (e.g. dev build or unsupported arch)
        try {
          const fallback = await riftApi.checkForUpdates();
          if (fallback.updateAvailable) {
            pendingNativeUpdate = null;
            stagedMode = null;
            set({
              status: "available",
              availableVersion: fallback.latestVersion.replace(/^v/i, ""),
              releaseNotes: fallback.releaseNotes,
              fallbackDownloadUrl:
                fallback.assetUrl ??
                fallback.releaseUrl ??
                "https://rift-site-production.up.railway.app",
              canAutoInstall: false,
              waitingForGameExit: false,
              errorMessage: null,
              dismissedBanner: false,
            });
            return;
          }
          if (fallback.status === "up_to_date") {
            if (!silent) {
              set({
                status: "up_to_date",
                availableVersion: null,
                canAutoInstall: false,
                waitingForGameExit: false,
                errorMessage: null,
              });
            }
            return;
          }
        } catch {
          // ignore fallback error and report nativeErr if not silent
        }

        if (!silent) {
          set({
            status: "error",
            errorMessage: formatError(nativeErr),
            fallbackDownloadUrl: "https://rift-site-production.up.railway.app",
          });
        }
        return;
      }
    }

    // Browser preview mode
    try {
      const res = await riftApi.checkForUpdates();
      if (res.updateAvailable) {
        set({
          status: "available",
          availableVersion: res.latestVersion.replace(/^v/i, ""),
          releaseNotes: res.releaseNotes,
          fallbackDownloadUrl:
            res.assetUrl ??
            res.releaseUrl ??
            "https://rift-site-production.up.railway.app",
          canAutoInstall: false,
          waitingForGameExit: false,
          errorMessage: null,
          dismissedBanner: false,
        });
      } else if (!silent) {
        set({
          status: res.status === "error" ? "error" : "up_to_date",
          availableVersion: null,
          canAutoInstall: false,
          waitingForGameExit: false,
          errorMessage: res.status === "error" ? "Update check failed" : null,
        });
      }
    } catch (err) {
      if (!silent) {
        set({ status: "error", errorMessage: formatError(err) });
      }
    }
  },

  installUpdate: async () => {
    const state = get();
    if (state.status === "downloading" || state.status === "installing") {
      return;
    }

    if (state.status === "ready") {
      await get().applyReadyUpdate({ force: true });
      return;
    }

    if (!pendingNativeUpdate) {
      if (state.fallbackDownloadUrl) {
        await riftApi.openUrl(state.fallbackDownloadUrl);
      }
      return;
    }

    const update = pendingNativeUpdate;
    set({
      status: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      errorMessage: null,
    });

    try {
      let downloaded = 0;
      await update.download((event) => {
        if (event.event === "Started") {
          set({
            status: "downloading",
            downloadedBytes: 0,
            totalBytes: event.data.contentLength ?? null,
          });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          set({ downloadedBytes: downloaded });
        }
      });

      stagedMode = "tauri-native";
      set({ status: "ready", waitingForGameExit: false });
      await get().applyReadyUpdate({ force: true });
    } catch (err) {
      set({
        status: "error",
        errorMessage: formatError(err),
        fallbackDownloadUrl:
          state.fallbackDownloadUrl ??
          "https://rift-site-production.up.railway.app",
      });
    }
  },
}));
