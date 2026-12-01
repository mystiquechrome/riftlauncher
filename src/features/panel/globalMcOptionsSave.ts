import type { GlobalMcOptionsPreset, McOptionsMode } from "@/shared/types";

export interface GlobalMcOptionsPayload {
  defaultMode: McOptionsMode;
  options: Record<string, string>;
}

export interface PendingGlobalMcOptionsSave {
  payload: GlobalMcOptionsPayload;
  json: string;
  promise: Promise<GlobalMcOptionsPreset>;
}

export const pendingGlobalMcOptionsSave: {
  current: PendingGlobalMcOptionsSave | null;
} = { current: null };

export function serializeGlobalMcOptions(
  preset: GlobalMcOptionsPayload
): string {
  const options = Object.fromEntries(
    Object.entries(preset.options).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
  );
  return JSON.stringify({ defaultMode: preset.defaultMode, options });
}

export function shouldSaveGlobalMcOptions(
  json: string,
  confirmedJson: string,
  pending: PendingGlobalMcOptionsSave | null
): boolean {
  return pending ? pending.json !== json : confirmedJson !== json;
}

export function getGlobalMcOptionsDraft(
  confirmed: GlobalMcOptionsPreset,
  pending: PendingGlobalMcOptionsSave | null
): GlobalMcOptionsPayload {
  return pending?.payload ?? confirmed;
}

export function enqueueGlobalMcOptionsSave(
  payload: GlobalMcOptionsPayload,
  json: string,
  save: (payload: GlobalMcOptionsPayload) => Promise<GlobalMcOptionsPreset>,
  onConfirmed: (saved: GlobalMcOptionsPreset) => void | Promise<void>
): Promise<GlobalMcOptionsPreset> {
  const existing = pendingGlobalMcOptionsSave.current;
  if (existing?.json === json) return existing.promise;

  let pending: PendingGlobalMcOptionsSave;
  const promise = save(payload).then(
    async (saved) => {
      await onConfirmed(saved);
      if (pendingGlobalMcOptionsSave.current === pending) {
        pendingGlobalMcOptionsSave.current = null;
      }
      return saved;
    },
    (error: unknown) => {
      if (pendingGlobalMcOptionsSave.current === pending) {
        pendingGlobalMcOptionsSave.current = null;
      }
      throw error;
    }
  );
  pending = { payload, json, promise };
  pendingGlobalMcOptionsSave.current = pending;
  return promise;
}

export async function flushGlobalMcOptionsSave(
  json: string,
  confirmedJson: string,
  persist: () => Promise<void>
): Promise<void> {
  const pending = pendingGlobalMcOptionsSave.current;
  if (shouldSaveGlobalMcOptions(json, confirmedJson, pending)) {
    await persist();
  } else if (pending) {
    await pending.promise;
  }
}
