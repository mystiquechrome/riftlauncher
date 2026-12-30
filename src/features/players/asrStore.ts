import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { create } from "zustand";
import {
  isTauriRuntime,
  riftApi,
  type AsrDownloadProgress,
  type AsrStatus,
} from "@/shared/api/rift";

export type AsrLanguageChoice = "auto" | "ru" | "en" | "uk";

const LANG_KEY = "rift_asr_lang_v1";
const TRANSCRIPT_CACHE_KEY = "rift_voice_transcripts_v1";

function loadPreferredLang(): AsrLanguageChoice {
  try {
    const raw = window.localStorage.getItem(LANG_KEY);
    if (raw === "auto" || raw === "ru" || raw === "en" || raw === "uk") {
      return raw;
    }
  } catch {
    // ignore
  }
  return "auto";
}

function loadTranscriptCache(): Record<
  string,
  { text: string; lang: string }
> {
  try {
    const raw = window.localStorage.getItem(TRANSCRIPT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<
      string,
      { text: string; lang: string }
    >;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveTranscriptCache(
  cache: Record<string, { text: string; lang: string }>
) {
  try {
    const keys = Object.keys(cache);
    const trimmed: Record<string, { text: string; lang: string }> = {};
    for (const k of keys.slice(-300)) {
      trimmed[k] = cache[k];
    }
    window.localStorage.setItem(TRANSCRIPT_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}

interface AsrState {
  status: AsrStatus | null;
  statusLoading: boolean;
  progress: AsrDownloadProgress | null;
  error: string | null;
  preferredLang: AsrLanguageChoice;
  transcriptCache: Record<string, { text: string; lang: string }>;

  refreshStatus: () => Promise<AsrStatus>;
  downloadModels: () => Promise<boolean>;
  deleteModels: () => Promise<void>;
  setPreferredLang: (lang: AsrLanguageChoice) => void;
  cacheTranscript: (key: string, text: string, lang: string) => void;
}

let progressUnlisten: UnlistenFn | null = null;
let downloadPromise: Promise<boolean> | null = null;

async function ensureProgressListener(
  onProgress: (p: AsrDownloadProgress) => void
) {
  if (!isTauriRuntime() || progressUnlisten) return;
  progressUnlisten = await listen<AsrDownloadProgress>(
    "asr-download-progress",
    (event) => {
      onProgress(event.payload);
    }
  );
}

export const useAsrStore = create<AsrState>((set, get) => ({
  status: null,
  statusLoading: false,
  progress: null,
  error: null,
  preferredLang: loadPreferredLang(),
  transcriptCache: loadTranscriptCache(),

  refreshStatus: async () => {
    set({ statusLoading: true });
    try {
      const status = await riftApi.asrGetStatus();
      set({ status, statusLoading: false });
      return status;
    } catch {
      const fallback: AsrStatus = {
        installed: false,
        downloading: false,
        downloadSizeBytes: 39_215_792,
        installedSizeBytes: 0,
        languages: ["ru", "en", "uk"],
        modelDir: "",
      };
      set({ status: fallback, statusLoading: false });
      return fallback;
    }
  },

  downloadModels: async () => {
    if (downloadPromise) return downloadPromise;
    set({
      error: null,
      progress: {
        phase: "downloading",
        fileName: "en-ru-uk.tzf.gz",
        downloadedBytes: 0,
        totalBytes: get().status?.downloadSizeBytes ?? 39_215_792,
        percent: 0,
      },
      status: get().status
        ? { ...get().status!, downloading: true }
        : null,
    });

    await ensureProgressListener((p) => {
      set({ progress: p });
    });

    downloadPromise = (async () => {
      try {
        const nextStatus = await riftApi.asrDownloadModels();
        set({
          status: nextStatus,
          progress: null,
          error: null,
        });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({
          error: msg,
          progress: null,
          status: get().status
            ? { ...get().status!, downloading: false }
            : null,
        });
        return false;
      } finally {
        downloadPromise = null;
      }
    })();

    return downloadPromise;
  },

  deleteModels: async () => {
    try {
      const nextStatus = await riftApi.asrDeleteModels();
      set({ status: nextStatus, progress: null, error: null });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  setPreferredLang: (lang) => {
    try {
      window.localStorage.setItem(LANG_KEY, lang);
    } catch {
      // ignore
    }
    set({ preferredLang: lang });
  },

  cacheTranscript: (key, text, lang) => {
    if (!key || !text.trim()) return;
    const next = {
      ...get().transcriptCache,
      [key]: { text: text.trim(), lang },
    };
    saveTranscriptCache(next);
    set({ transcriptCache: next });
  },
}));
