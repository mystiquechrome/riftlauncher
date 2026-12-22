import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import { useLauncherStore } from "@/app/store";
import type { Account, Instance, InstalledMod } from "@/shared/types";

const previewLaunchTimers = new Map<string, number[]>();

export type LaunchEventPayload =
  | {
      kind: "progress";
      instanceId: string;
      stage: string;
      progress: number;
      currentFile?: string | null;
      completedFiles?: number | null;
      totalFiles?: number | null;
      speedBytesPerSec?: number | null;
    }
  | {
      kind: "log";
      instanceId: string;
      line: string;
    }
  | {
      kind: "started";
      instanceId: string;
      pid: number;
    }
  | {
      kind: "exited";
      instanceId: string;
      exitCode: number;
      playtimeDeltaSeconds: number;
    }
  | {
      kind: "error";
      instanceId: string;
      message: string;
    }
  | {
      kind: "offline_fallback_available";
      instanceId: string;
      reason: string;
    };

export interface LaunchSessionOptions {
  quickPlaySingleplayer?: string | null;
  quickPlayMultiplayer?: string | null;
  allowOfflineFallback?: boolean;
}

const lastLaunchOptionsByInstance = new Map<string, LaunchSessionOptions>();

export function getLastLaunchOptions(
  instanceId: string
): LaunchSessionOptions | undefined {
  return lastLaunchOptionsByInstance.get(instanceId);
}

export function launchInstanceSession(
  instance: Instance,
  account: Account | null | undefined,
  mods: InstalledMod[] = [],
  focusPanel = true,
  options?: LaunchSessionOptions
) {
  const store = useLauncherStore.getState();

  // If already preparing/running this instance, focus it instead of restarting
  if (store.sessions[instance.id]) {
    if (focusPanel) {
      store.selectInstance(instance.id);
    }
    return;
  }

  store.clearOfflineFallbackOffer(instance.id);
  if (options) {
    lastLaunchOptionsByInstance.set(instance.id, options);
  } else {
    lastLaunchOptionsByInstance.delete(instance.id);
  }

  const now = new Date().toLocaleTimeString("en-US", { hour12: false });
  const activeModsCount = mods.filter((m) => m.enabled).length;

  store.startSession(
    {
      instanceId: instance.id,
      instanceName: instance.name,
      mcVersion: instance.mcVersion,
      status: "preparing",
      stage: "preparing...",
      progress: 2,
      startedAt: Date.now(),
      logs: [
        `[${now}] [rift] directory: ${instance.path}`,
        `[${now}] [rift] mods found: ${activeModsCount} active / ${mods.length} total`,
        ...(options?.quickPlaySingleplayer
          ? [`[${now}] [rift] quick play world: ${options.quickPlaySingleplayer}`]
          : options?.quickPlayMultiplayer || instance.quickPlayServer
            ? [
                `[${now}] [rift] quick play server: ${
                  options?.quickPlayMultiplayer || instance.quickPlayServer
                }`,
              ]
            : []),
        ...(options?.allowOfflineFallback
          ? [`[${now}] [rift] offline fallback enabled`]
          : []),
      ],
    },
    focusPanel
  );

  if (isTauriRuntime()) {
    void riftApi
      .launchInstance(instance.id, options)
      .catch((err) => {
      const current = useLauncherStore.getState();
      const msg = err instanceof Error ? err.message : String(err);
      const t = new Date().toLocaleTimeString("en-US", { hour12: false });
      current.appendLog(instance.id, `[${t}] [rift] ERROR: ${msg}`);
      current.pushToast(err, "error");
      current.stopSession(instance.id, 1);
    });
    return;
  }

  // Lightweight browser preview simulation when running outside Tauri
  const previewAccount = account
    ? `${account.username} (${account.kind})`
    : "browser preview";
  store.appendLog(instance.id, `[${now}] [rift] profile: ${previewAccount}`);

  const downloadingTimer = window.setTimeout(() => {
    const current = useLauncherStore.getState().sessions[instance.id];
    if (!current) return;
    useLauncherStore.getState().updateSession(instance.id, {
      stage: "downloading game files...",
      progress: 64,
      currentFile: "lwjgl-glfw-3.3.3.jar",
      completedFiles: 218,
      totalFiles: 340,
      speedBytesPerSec: 11.4 * 1024 * 1024,
    });
  }, 550);

  const runningTimer = window.setTimeout(() => {
    previewLaunchTimers.delete(instance.id);
    const current = useLauncherStore.getState().sessions[instance.id];
    if (!current) return;
    const t = new Date().toLocaleTimeString("en-US", { hour12: false });
    useLauncherStore.getState().updateSession(instance.id, {
      status: "running",
      stage: "running",
      progress: 100,
      currentFile: undefined,
      completedFiles: 340,
      totalFiles: 340,
      speedBytesPerSec: undefined,
    });
    useLauncherStore
      .getState()
      .appendLog(
        instance.id,
        `[${t}] [rift] preview mode active (launch inside Rift desktop app to run Minecraft).`
      );
  }, 1150);
  previewLaunchTimers.set(instance.id, [downloadingTimer, runningTimer]);
}

export function stopInstanceSession(instanceId: string) {
  const store = useLauncherStore.getState();

  if (!isTauriRuntime()) {
    for (const timer of previewLaunchTimers.get(instanceId) ?? []) {
      window.clearTimeout(timer);
    }
    previewLaunchTimers.delete(instanceId);
    store.stopSession(instanceId, 0);
    return;
  }

  const session = store.sessions[instanceId];
  if (!session || session.stage === "stopping...") return;

  store.updateSession(instanceId, {
    stage: "stopping...",
  });

  void riftApi
    .stopInstance(instanceId)
    .then((wasActive) => {
      if (!wasActive) {
        useLauncherStore.getState().stopSession(instanceId, 0);
      }
    })
    .catch((error) => {
      const current = useLauncherStore.getState();
      const active = current.sessions[instanceId];
      if (
        active?.startedAt === session.startedAt &&
        active.stage === "stopping..."
      ) {
        current.updateSession(instanceId, { stage: session.stage });
      }
      current.pushToast(error, "error");
    });
}
