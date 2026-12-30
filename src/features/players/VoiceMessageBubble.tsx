import { useEffect, useMemo, useRef, useState } from "react";
import { useLauncherStore, useT } from "@/app/store";
import { formatFileSize } from "@/shared/i18n";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  Copy,
  Download,
  Loader2,
  Pause,
  Play,
  Soundwave,
} from "@/shared/ui/icons";
import { useAsrStore } from "./asrStore";
import {
  decodeAudioTo16kMono,
  formatAudioDuration,
} from "./audioUtils";
import { resolveRiftMediaUrl } from "./backendApi";
import { useSocialStore } from "./socialStore";
import type { DirectMessage } from "./types";

interface VoiceMessageBubbleProps {
  msg: DirectMessage;
  isOwn: boolean;
}

const DEFAULT_BARS = [
  0.22, 0.38, 0.62, 0.45, 0.82, 0.56, 0.34, 0.72, 0.91, 0.48, 0.66, 0.38,
  0.54, 0.78, 0.44, 0.28, 0.64, 0.88, 0.52, 0.36, 0.74, 0.6, 0.42, 0.84,
  0.48, 0.32, 0.58, 0.7, 0.4, 0.26, 0.46, 0.34,
];

const SPEEDS = [1, 1.5, 2] as const;

export function VoiceMessageBubble({ msg, isOwn }: VoiceMessageBubbleProps) {
  const { lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);
  const updateVoiceTranscript = useSocialStore((s) => s.updateVoiceTranscript);

  const asrStatus = useAsrStore((s) => s.status);
  const asrProgress = useAsrStore((s) => s.progress);
  const preferredLang = useAsrStore((s) => s.preferredLang);
  const transcriptCache = useAsrStore((s) => s.transcriptCache);
  const refreshStatus = useAsrStore((s) => s.refreshStatus);
  const downloadModels = useAsrStore((s) => s.downloadModels);
  const cacheTranscript = useAsrStore((s) => s.cacheTranscript);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(msg.voiceMeta?.durationSec ?? 0);
  const [speedIdx, setSpeedIdx] = useState(0);

  const cached = transcriptCache[msg.id];
  const knownTranscript =
    msg.voiceMeta?.transcript?.trim() || cached?.text?.trim() || "";
  const knownLang =
    msg.voiceMeta?.transcriptLang || cached?.lang || "";

  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [needsDownload, setNeedsDownload] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const src = useMemo(
    () => (msg.voiceUrl ? resolveRiftMediaUrl(msg.voiceUrl) : ""),
    [msg.voiceUrl]
  );

  const bars = useMemo(() => {
    const wf = msg.voiceMeta?.waveform;
    if (wf && wf.length >= 12) return wf.slice(0, 36);
    return DEFAULT_BARS;
  }, [msg.voiceMeta?.waveform]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = SPEEDS[speedIdx];
  }, [speedIdx]);

  useEffect(() => {
    return () => {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
      }
    };
  }, []);

  const progress =
    duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (playing) {
      audio.pause();
    } else {
      void audio.play().catch((err) => {
        pushToast(
          lang === "ru"
            ? `не удалось воспроизвести аудио: ${err instanceof Error ? err.message : String(err)}`
            : `failed to play audio: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      });
    }
  };

  const handleSeek = (ratio: number) => {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    audio.currentTime = clamped * duration;
    setCurrentTime(audio.currentTime);
  };

  const runTranscribe = async () => {
    if (!src) return;
    setTranscribing(true);
    setLocalError(null);
    setNeedsDownload(false);
    setTranscriptOpen(true);

    try {
      const pcm = await decodeAudioTo16kMono(src);
      const result = await riftApi.asrTranscribePcm(
        pcm,
        preferredLang,
        lang
      );
      const text = result.text.trim();
      if (!text) {
        setLocalError(
          lang === "ru" ? "речь не распознана" : "no speech detected"
        );
        return;
      }
      cacheTranscript(msg.id, text, result.language);
      updateVoiceTranscript(msg.id, text, result.language);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setTranscribing(false);
    }
  };

  const handleTranscribeClick = async () => {
    if (knownTranscript) {
      setTranscriptOpen((v) => !v);
      return;
    }
    if (transcriptOpen && !needsDownload && !localError) {
      setTranscriptOpen(false);
      return;
    }
    if (!isTauriRuntime()) {
      setTranscriptOpen(true);
      setLocalError(
        lang === "ru"
          ? "распознавание доступно только в приложении Rift"
          : "transcription is only available in the Rift app"
      );
      return;
    }
    const status = asrStatus ?? (await refreshStatus());
    if (!status.installed) {
      setNeedsDownload(true);
      setTranscriptOpen(true);
      setLocalError(null);
      return;
    }
    await runTranscribe();
  };

  const handleDownloadAndTranscribe = async () => {
    const ok = await downloadModels();
    if (ok) {
      setNeedsDownload(false);
      await runTranscribe();
    } else {
      setLocalError(
        lang === "ru" ? "не удалось скачать модель" : "failed to download model"
      );
    }
  };

  const isDownloadingThis = Boolean(
    needsDownload && (asrStatus?.downloading || asrProgress)
  );
  const downloadSizeLabel = formatFileSize(
    asrStatus?.downloadSizeBytes ?? 39_215_792
  );

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`rounded-[15px] px-3 py-2.5 w-[278px] max-w-full flex flex-col gap-2 ${
        isOwn ? "bg-accent/12" : "bg-(--bg-elevated)"
      }`}
    >
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        />
      )}

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={
            playing
              ? lang === "ru"
                ? "пауза"
                : "pause"
              : lang === "ru"
                ? "воспроизвести"
                : "play"
          }
          className="size-9 rounded-full bg-accent hover:bg-accent-hover text-on-accent btn-bevel grid place-items-center shrink-0 cursor-pointer transition-colors"
        >
          {playing ? (
            <Pause className="size-4" />
          ) : (
            <Play className="size-4 translate-x-[1px]" />
          )}
        </button>

        <div className="flex-1 min-w-0 flex flex-col gap-1">
          {/* Interactive waveform */}
          <div
            role="slider"
            tabIndex={0}
            aria-label={lang === "ru" ? "перемотка голосового" : "seek voice message"}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration || 0)}
            aria-valuenow={Math.round(currentTime)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              handleSeek((e.clientX - rect.left) / Math.max(1, rect.width));
            }}
            className="h-7 flex items-center gap-[2px] cursor-pointer select-none"
          >
            {bars.map((amp, idx) => {
              const barRatio = idx / Math.max(1, bars.length - 1);
              const filled = barRatio <= progress && progress > 0;
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.round(Math.max(16, amp * 100))}%` }}
                  className={`flex-1 min-w-[2px] max-w-[4px] rounded-full transition-colors ${
                    filled
                      ? "bg-accent"
                      : "bg-ink/[0.18] hover:bg-ink/[0.28]"
                  }`}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 text-[10.5px] leading-none text-(color:--text-muted)">
            <div className="flex items-center gap-1.5 tabular-nums font-medium">
              <Soundwave className="size-3 opacity-70" />
              <span>
                {formatAudioDuration(playing || currentTime > 0 ? currentTime : duration)}
              </span>
              {playing && (
                <span className="opacity-65">
                  / {formatAudioDuration(duration)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                title={lang === "ru" ? "скорость воспроизведения" : "playback speed"}
                className="h-4 px-1.5 rounded-md bg-ink/[0.06] hover:bg-ink/[0.12] text-[10px] font-semibold tabular-nums text-(color:--text-secondary) cursor-pointer transition-colors"
              >
                {SPEEDS[speedIdx]}×
              </button>

              <button
                type="button"
                onClick={handleTranscribeClick}
                disabled={transcribing}
                title={
                  lang === "ru"
                    ? "расшифровать (TinyASR)"
                    : "transcribe (TinyASR)"
                }
                aria-expanded={transcriptOpen}
                className={`h-4 px-1.5 rounded-md text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  transcriptOpen
                    ? "bg-accent/18 text-accent-text"
                    : "bg-ink/[0.06] hover:bg-ink/[0.12] text-(color:--text-secondary)"
                }`}
              >
                {transcribing ? (
                  <Loader2 className="size-2.5 animate-spin" />
                ) : (
                  <span>{lang === "ru" ? "текст" : "text"}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Expandable transcript / inline download prompt */}
      {transcriptOpen && (
        <div className="pt-1.5 text-[13px] leading-[19px]">
          {knownTranscript ? (
            <div className="flex items-start justify-between gap-2">
              <p className="text-(color:--text-primary) whitespace-pre-wrap [overflow-wrap:anywhere] select-text">
                {knownTranscript}
              </p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(knownTranscript);
                  pushToast(lang === "ru" ? "текст скопирован" : "text copied");
                }}
                title={lang === "ru" ? "копировать текст" : "copy text"}
                className="size-6 rounded-md hover:bg-ink/[0.08] text-(color:--text-muted) hover:text-(color:--text-primary) grid place-items-center shrink-0 cursor-pointer transition-colors"
              >
                <Copy className="size-3" />
              </button>
            </div>
          ) : transcribing ? (
            <div className="flex items-center gap-1.5 text-[11.5px] text-(color:--text-muted)">
              <Loader2 className="size-3 animate-spin" />
              <span>
                {lang === "ru" ? "расшифровываю..." : "transcribing..."}
              </span>
            </div>
          ) : isDownloadingThis ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px] text-(color:--text-secondary)">
                <span>
                  {asrProgress?.phase === "extracting"
                    ? lang === "ru"
                      ? "распаковка модели..."
                      : "extracting model..."
                    : lang === "ru"
                      ? "загрузка TinyASR..."
                      : "downloading TinyASR..."}
                </span>
                <span className="tabular-nums font-medium">
                  {asrProgress?.percent ?? 0}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-ink/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-150"
                  style={{ width: `${Math.max(4, asrProgress?.percent ?? 0)}%` }}
                />
              </div>
            </div>
          ) : needsDownload ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-(color:--text-secondary) leading-tight">
                {lang === "ru"
                  ? `нужна модель TinyASR (${downloadSizeLabel})`
                  : `TinyASR model needed (${downloadSizeLabel})`}
              </span>
              <button
                type="button"
                onClick={handleDownloadAndTranscribe}
                className="h-6 px-2 rounded-md bg-accent hover:bg-accent-hover text-on-accent btn-bevel text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
              >
                <Download className="size-3" />
                <span>{lang === "ru" ? "скачать" : "download"}</span>
              </button>
            </div>
          ) : localError ? (
            <div className="text-[11px] text-(color:--text-muted)">
              {localError}
            </div>
          ) : null}

          {knownTranscript && knownLang && (
            <div className="mt-1 text-[10px] font-mono uppercase tracking-wider text-(color:--text-muted)">
              TinyASR · {knownLang}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
