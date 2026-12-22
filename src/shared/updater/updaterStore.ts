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

export const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const UPDATE_STARTUP_DELAY_MS = 2_500;
const UPDATE_RETRY_DELAYS_MS = [15_000, 30_000, 60_000, 120_000];
const NATIVE_DOWNLOAD_RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

let pendingNativeUpdate: Update | null = null;
let stagedMode: StagedMode = null;
let cachedOs: string | null = null;
let checkInFlight = false;
let lastCheckAttemptAt = 0;
let retryAttempt = 0;
let retryTimer: number | null = null;
let autoLoopActive = false;

function clearRetryTimer(): void {
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function resetRetryState(): void {
  clearRetryTimer();
  retryAttempt = 0;
}

function scheduleRetry(): void {
  if (!autoLoopActive) return;
  clearRetryTimer();
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    // Wait for the browser "online" event (5-minute interval remains as a safety net).
    return;
  }
  if (retryAttempt >= UPDATE_RETRY_DELAYS_MS.length) {
    // Backoff exhausted; the regular 5-minute interval continues retrying.
    return;
  }
  const delay = UPDATE_RETRY_DELAYS_MS[retryAttempt];
  retryAttempt += 1;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    void useUpdaterStore
      .getState()
      .checkForUpdate({ silent: true, autoDownload: true });
  }, delay);
}

async function downloadNativeUpdateWithRetry(
  update: Update,
  onProgress: (downloadedBytes: number, totalBytes: number | null) => void
): Promise<void> {
  const maxAttempts = 1 + NATIVE_DOWNLOAD_RETRY_DELAYS_MS.length;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let downloaded = 0;
    let total: number | null = null;
    onProgress(0, null);

    try {
      await update.download((event) => {
        if (event.event === "Started") {
          downloaded = 0;
          total = event.data.contentLength ?? null;
          onProgress(0, total);
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          onProgress(downloaded, total);
        }
      });
      return;
    } catch (err) {
      lastError = err;
      if (attempt + 1 < maxAttempts) {
        await sleep(NATIVE_DOWNLOAD_RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  throw lastError ?? new Error("Failed to download update");
}

export function startAutoUpdateLoop(): () => void {
  if (!isTauriRuntime()) {
    return () => {};
  }

  autoLoopActive = true;
  const triggerSilentCheck = () => {
    void useUpdaterStore
      .getState()
      .checkForUpdate({ silent: true, autoDownload: true });
  };

  const startupTimer = window.setTimeout(
    triggerSilentCheck,
    UPDATE_STARTUP_DELAY_MS
  );
  const intervalTimer = window.setInterval(
    triggerSilentCheck,
    UPDATE_CHECK_INTERVAL_MS
  );

  const onOnline = () => {
    resetRetryState();
    triggerSilentCheck();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState !== "visible") return;
    if (
      retryTimer !== null ||
      Date.now() - lastCheckAttemptAt >= UPDATE_CHECK_INTERVAL_MS
    ) {
      triggerSilentCheck();
    }
  };

  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    autoLoopActive = false;
    window.clearTimeout(startupTimer);
    window.clearInterval(intervalTimer);
    clearRetryTimer();
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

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
      checkInFlight ||
      currentStatus === "checking" ||
      currentStatus === "downloading" ||
      currentStatus === "ready" ||
      currentStatus === "installing"
    ) {
      return;
    }

    if (silent && currentStatus === "available" && get().canAutoInstall) {
      return;
    }

    checkInFlight = true;
    lastCheckAttemptAt = Date.now();
    clearRetryTimer();

    if (!silent) {
      set({ status: "checking", errorMessage: null });
    }

    try {
      if (isTauriRuntime()) {
        const os = await resolveRuntimeOs();

        // 1. Windows: silent atomic in-place binary updater (no setup.exe ever run)
        if (os === "windows") {
          try {
            const direct = await invoke<DirectUpdateInfo | null>(
              "check_direct_windows_update"
            );
            if (direct) {
              const version = direct.version.replace(/^v/i, "");
              const prev = get();
              set({
                status: "downloading",
                availableVersion: version,
                releaseNotes: direct.notes?.trim() || null,
                fallbackDownloadUrl:
                  "https://rift-site-production.up.railway.app",
                canAutoInstall: true,
                waitingForGameExit: false,
                downloadedBytes: 0,
                totalBytes: null,
                errorMessage: null,
                dismissedBanner:
                  silent && prev.availableVersion === version
                    ? prev.dismissedBanner
                    : false,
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

                await invoke("download_direct_windows_update", {
                  info: direct,
                });
              } finally {
                unlisten?.();
              }

              resetRetryState();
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

            resetRetryState();
            if (!silent || currentStatus === "error") {
              set({
                status: "up_to_date",
                availableVersion: null,
                releaseNotes: null,
                canAutoInstall: false,
                waitingForGameExit: false,
                downloadedBytes: 0,
                totalBytes: null,
                errorMessage: null,
              });
            }
            return;
          } catch (winErr) {
            if (!silent) {
              set({
                status: "error",
                errorMessage: formatError(winErr),
                downloadedBytes: 0,
                totalBytes: null,
                fallbackDownloadUrl:
                  "https://rift-site-production.up.railway.app",
              });
            } else {
              // Never leave status stuck in "downloading" when a silent download fails.
              set({
                status: currentStatus === "error" ? "error" : "idle",
                downloadedBytes: 0,
                totalBytes: null,
              });
              scheduleRetry();
            }
            return;
          }
        }

        // 2. macOS / Linux: native Tauri plugin updater (silently swaps Rift.app)
        let update: Update | null = null;
        try {
          update = await check();
        } catch (nativeErr) {
          // Fallback to REST metadata check (e.g. dev build or unsupported arch)
          try {
            const fallback = await riftApi.checkForUpdates();
            if (fallback.updateAvailable) {
              resetRetryState();
              const version = fallback.latestVersion.replace(/^v/i, "");
              const prev = get();
              pendingNativeUpdate = null;
              stagedMode = null;
              set({
                status: "available",
                availableVersion: version,
                releaseNotes: fallback.releaseNotes,
                fallbackDownloadUrl:
                  fallback.assetUrl ??
                  fallback.releaseUrl ??
                  "https://rift-site-production.up.railway.app",
                canAutoInstall: false,
                waitingForGameExit: false,
                errorMessage: null,
                dismissedBanner:
                  silent && prev.availableVersion === version
                    ? prev.dismissedBanner
                    : false,
              });
              return;
            }
            if (fallback.status === "up_to_date") {
              resetRetryState();
              if (!silent || currentStatus === "error") {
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
            // ignore fallback error and handle nativeErr below
          }

          if (!silent) {
            set({
              status: "error",
              errorMessage: formatError(nativeErr),
              fallbackDownloadUrl:
                "https://rift-site-production.up.railway.app",
            });
          } else {
            scheduleRetry();
          }
          return;
        }

        if (!update) {
          resetRetryState();
          pendingNativeUpdate = null;
          stagedMode = null;
          if (!silent || currentStatus === "error") {
            set({
              status: "up_to_date",
              availableVersion: null,
              releaseNotes: null,
              canAutoInstall: false,
              waitingForGameExit: false,
              downloadedBytes: 0,
              totalBytes: null,
              errorMessage: null,
            });
          }
          return;
        }

        pendingNativeUpdate = update;
        const version = update.version.replace(/^v/i, "");
        const notes = update.body?.trim() || null;
        const prev = get();

        if (!autoDownload) {
          resetRetryState();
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
            dismissedBanner:
              silent && prev.availableVersion === version
                ? prev.dismissedBanner
                : false,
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
          dismissedBanner:
            silent && prev.availableVersion === version
              ? prev.dismissedBanner
              : false,
        });

        try {
          await downloadNativeUpdateWithRetry(
            update,
            (downloadedBytes, totalBytes) => {
              set({
                status: "downloading",
                downloadedBytes,
                totalBytes,
              });
            }
          );

          resetRetryState();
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
        } catch (downloadErr) {
          if (!silent) {
            set({
              status: "error",
              errorMessage: formatError(downloadErr),
              downloadedBytes: 0,
              totalBytes: null,
              fallbackDownloadUrl:
                "https://rift-site-production.up.railway.app",
            });
          } else {
            // Clear pendingNativeUpdate so the next retry fetches a fresh presigned URL.
            pendingNativeUpdate = null;
            stagedMode = null;
            set({
              status: currentStatus === "error" ? "error" : "idle",
              downloadedBytes: 0,
              totalBytes: null,
            });
            scheduleRetry();
          }
          return;
        }
      }

      // Browser preview mode
      try {
        const res = await riftApi.checkForUpdates();
        if (res.updateAvailable) {
          resetRetryState();
          const version = res.latestVersion.replace(/^v/i, "");
          const prev = get();
          set({
            status: "available",
            availableVersion: version,
            releaseNotes: res.releaseNotes,
            fallbackDownloadUrl:
              res.assetUrl ??
              res.releaseUrl ??
              "https://rift-site-production.up.railway.app",
            canAutoInstall: false,
            waitingForGameExit: false,
            errorMessage: null,
            dismissedBanner:
              silent && prev.availableVersion === version
                ? prev.dismissedBanner
                : false,
          });
        } else if (res.status === "error") {
          if (!silent) {
            set({
              status: "error",
              availableVersion: null,
              canAutoInstall: false,
              waitingForGameExit: false,
              errorMessage: "Update check failed",
            });
          } else {
            scheduleRetry();
          }
        } else {
          resetRetryState();
          if (!silent || currentStatus === "error") {
            set({
              status: "up_to_date",
              availableVersion: null,
              canAutoInstall: false,
              waitingForGameExit: false,
              errorMessage: null,
            });
          }
        }
      } catch (err) {
        if (!silent) {
          set({ status: "error", errorMessage: formatError(err) });
        } else {
          scheduleRetry();
        }
      }
    } finally {
      checkInFlight = false;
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
    clearRetryTimer();
    set({
      status: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      errorMessage: null,
    });

    try {
      await downloadNativeUpdateWithRetry(
        update,
        (downloadedBytes, totalBytes) => {
          set({
            status: "downloading",
            downloadedBytes,
            totalBytes,
          });
        }
      );

      resetRetryState();
      stagedMode = "tauri-native";
      set({ status: "ready", waitingForGameExit: false });
      await get().applyReadyUpdate({ force: true });
    } catch (err) {
      set({
        status: "error",
        errorMessage: formatError(err),
        downloadedBytes: 0,
        totalBytes: null,
        fallbackDownloadUrl:
          state.fallbackDownloadUrl ??
          "https://rift-site-production.up.railway.app",
      });
    }
  },
}));
