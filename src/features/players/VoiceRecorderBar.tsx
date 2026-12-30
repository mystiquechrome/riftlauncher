import { useEffect, useRef, useState } from "react";
import { Plane2Icon } from "@solar-icons/react/linear/plane-2";
import { useLauncherStore, useT } from "@/app/store";
import { formatFileSize } from "@/shared/i18n";
import { isTauriRuntime, riftApi } from "@/shared/api/rift";
import {
  Download,
  Loader2,
  Mic,
  Pencil,
  Soundwave,
  Trash2,
} from "@/shared/ui/icons";
import { POPOVER_SURFACE } from "@/shared/ui/ui";
import { useAsrStore, type AsrLanguageChoice } from "./asrStore";
import {
  formatAudioDuration,
  VoiceRecorder,
  type RecordedAudioResult,
} from "./audioUtils";

const LANG_OPTIONS: Array<{
  id: AsrLanguageChoice;
  labelRu: string;
  labelEn: string;
}> = [
  { id: "auto", labelRu: "авто", labelEn: "auto" },
  { id: "ru", labelRu: "ru", labelEn: "ru" },
  { id: "en", labelRu: "en", labelEn: "en" },
  { id: "uk", labelRu: "uk", labelEn: "uk" },
];

interface VoiceRecorderBarProps {
  contextTexts?: string[];
  onCancel: () => void;
  onSendText: (text: string) => void;
  onInsertText: (text: string) => void;
  onSendVoice: (
    recorded: RecordedAudioResult,
    transcript: string | null,
    transcriptLang: string | null
  ) => Promise<void>;
}

export function VoiceRecorderBar({
  contextTexts,
  onCancel,
  onSendText,
  onInsertText,
  onSendVoice,
}: VoiceRecorderBarProps) {
  const { lang } = useT();
  const pushToast = useLauncherStore((s) => s.pushToast);

  const asrStatus = useAsrStore((s) => s.status);
  const asrProgress = useAsrStore((s) => s.progress);
  const preferredLang = useAsrStore((s) => s.preferredLang);
  const refreshStatus = useAsrStore((s) => s.refreshStatus);
  const downloadModels = useAsrStore((s) => s.downloadModels);
  const deleteModels = useAsrStore((s) => s.deleteModels);
  const setPreferredLang = useAsrStore((s) => s.setPreferredLang);

  const recorderRef = useRef<VoiceRecorder | null>(null);
  const streamActiveRef = useRef(false);
  const streamReadyRef = useRef(false);
  const earlyChunksRef = useRef<Float32Array[]>([]);
  const streamQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);
  const startTimeRef = useRef(Date.now());
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [levels, setLevels] = useState<number[]>(() =>
    Array.from({ length: 18 }, () => 0.18)
  );
  const [committedText, setCommittedText] = useState("");
  const [partialText, setPartialText] = useState("");
  const [detectedLang, setDetectedLang] = useState<string>(
    preferredLang === "auto" ? lang : preferredLang
  );
  const [busyMode, setBusyMode] = useState<
    null | "send_text" | "insert_text" | "send_voice"
  >(null);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [heldRecording, setHeldRecording] =
    useState<RecordedAudioResult | null>(null);
  const [modelInstalled, setModelInstalled] = useState<boolean>(
    Boolean(asrStatus?.installed)
  );

  const liveText = [committedText, partialText].filter(Boolean).join(" ").trim();

  useEffect(() => {
    setModelInstalled(Boolean(asrStatus?.installed));
  }, [asrStatus?.installed]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        handleCancel();
      } else if (ev.key === "Enter" && !ev.shiftKey && !langMenuOpen) {
        ev.preventDefault();
        void handleSendAsText();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!langMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (!langMenuRef.current?.contains(ev.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [langMenuOpen]);

  const enqueueChunk = (chunk: Float32Array) => {
    if (!streamReadyRef.current) {
      earlyChunksRef.current.push(chunk);
      return;
    }
    if (!streamActiveRef.current) return;
    streamQueueRef.current = streamQueueRef.current.then(async () => {
      if (!streamActiveRef.current || !mountedRef.current) return;
      try {
        const upd = await riftApi.asrStreamPush(chunk);
        if (mountedRef.current) {
          setCommittedText(upd.committed);
          setPartialText(upd.partial);
          setDetectedLang(upd.language);
        }
      } catch {
        // Keep recording even if a live preview chunk fails.
      }
    });
  };

  useEffect(() => {
    mountedRef.current = true;
    const timer = window.setInterval(() => {
      if (!heldRecording) {
        setElapsedSec((Date.now() - startTimeRef.current) / 1000);
      }
    }, 200);

    // Start mic capture immediately and warm up TinyASR stream in parallel so
    // the first syllable is never clipped.
    const startMicAndAsr = async () => {
      const recorder = new VoiceRecorder();
      recorderRef.current = recorder;
      startTimeRef.current = Date.now();

      const asrInit = (async () => {
        if (!isTauriRuntime()) {
          streamReadyRef.current = true;
          return;
        }
        const status = await refreshStatus();
        if (!mountedRef.current) return;
        setModelInstalled(status.installed);
        if (status.installed) {
          try {
            const activeLang = await riftApi.asrStreamStart(
              preferredLang,
              lang,
              contextTexts
            );
            if (!mountedRef.current) {
              void riftApi.asrStreamCancel();
              return;
            }
            streamActiveRef.current = true;
            setDetectedLang(activeLang);
          } catch {
            streamActiveRef.current = false;
          }
        }
        streamReadyRef.current = true;
        // Flush any PCM chunks recorded while the model warmed up.
        if (streamActiveRef.current && earlyChunksRef.current.length > 0) {
          const queued = earlyChunksRef.current;
          earlyChunksRef.current = [];
          for (const c of queued) {
            enqueueChunk(c);
          }
        } else {
          earlyChunksRef.current = [];
        }
      })();

      try {
        await recorder.start({
          onLevel: (lvl) => {
            if (!mountedRef.current) return;
            setLevels((prev) => [...prev.slice(1), Math.max(0.16, lvl)]);
          },
          onChunk16k: (chunk) => {
            enqueueChunk(chunk);
          },
        });
      } catch (err) {
        streamReadyRef.current = true;
        if (streamActiveRef.current) {
          streamActiveRef.current = false;
          void riftApi.asrStreamCancel();
        }
        pushToast(
          lang === "ru"
            ? `не удалось включить микрофон: ${err instanceof Error ? err.message : String(err)}`
            : `could not access microphone: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
        if (mountedRef.current) onCancel();
        return;
      }

      await asrInit;
    };

    void startMicAndAsr();

    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      if (streamActiveRef.current) {
        streamActiveRef.current = false;
        void riftApi.asrStreamCancel();
      }
    };
    // Intentionally start once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopAndFinalize = async (): Promise<{
    recorded: RecordedAudioResult;
    text: string;
    language: string;
  } | null> => {
    let recorded = heldRecording;
    if (!recorded) {
      const rec = recorderRef.current;
      if (!rec) return null;
      const tail = rec.flushPendingChunk();
      if (tail) enqueueChunk(tail);
      recorded = await rec.stop();
      recorderRef.current = null;
      setHeldRecording(recorded);
    }

    let finalText = liveText;
    let finalLang = detectedLang || lang;

    if (streamActiveRef.current) {
      streamActiveRef.current = false;
      await streamQueueRef.current;
      try {
        const res = await riftApi.asrStreamFinish();
        finalText = res.text.trim();
        finalLang = res.language;
      } catch {
        // Fallback to offline pass below.
      }
    }

    if (!finalText && isTauriRuntime() && useAsrStore.getState().status?.installed) {
      try {
        const res = await riftApi.asrTranscribePcm(
          recorded.pcm16k,
          preferredLang,
          lang
        );
        finalText = res.text.trim();
        finalLang = res.language;
      } catch {
        // ignore
      }
    }

    setCommittedText(finalText);
    setPartialText("");
    setDetectedLang(finalLang);
    return { recorded, text: finalText, language: finalLang };
  };

  const handleCancel = () => {
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    if (streamActiveRef.current) {
      streamActiveRef.current = false;
      void riftApi.asrStreamCancel();
    }
    onCancel();
  };

  const handleSendAsText = async () => {
    if (busyMode) return;
    if (!isTauriRuntime()) {
      pushToast(
        lang === "ru"
          ? "распознавание доступно только в приложении Rift"
          : "transcription is only available in the Rift app",
        "error"
      );
      return;
    }

    const status = asrStatus ?? (await refreshStatus());
    if (!status.installed) {
      if (!heldRecording && recorderRef.current) {
        const rec = await recorderRef.current.stop();
        recorderRef.current = null;
        setHeldRecording(rec);
      }
      setBusyMode("send_text");
      const ok = await downloadModels();
      setBusyMode(null);
      if (!ok) {
        pushToast(
          lang === "ru"
            ? "не удалось скачать модель TinyASR"
            : "failed to download TinyASR model",
          "error"
        );
        return;
      }
      setModelInstalled(true);
    }

    setBusyMode("send_text");
    try {
      const result = await stopAndFinalize();
      if (!result) return;
      if (!result.text) {
        pushToast(
          lang === "ru"
            ? "речь не распознана — можно отправить голосовым"
            : "no speech detected — you can send as voice",
          "neutral"
        );
        return;
      }
      onSendText(result.text);
    } finally {
      if (mountedRef.current) setBusyMode(null);
    }
  };

  const handleInsertIntoInput = async () => {
    if (busyMode) return;
    setBusyMode("insert_text");
    try {
      const result = await stopAndFinalize();
      if (!result) return;
      if (!result.text) {
        pushToast(
          lang === "ru" ? "речь не распознана" : "no speech detected",
          "neutral"
        );
        return;
      }
      onInsertText(result.text);
    } finally {
      if (mountedRef.current) setBusyMode(null);
    }
  };

  const handleSendAsVoice = async () => {
    if (busyMode) return;
    setBusyMode("send_voice");
    try {
      const result = await stopAndFinalize();
      if (!result) return;
      await onSendVoice(
        result.recorded,
        result.text || null,
        result.text ? result.language : null
      );
    } finally {
      if (mountedRef.current) setBusyMode(null);
    }
  };

  const handleSwitchLanguage = async (next: AsrLanguageChoice) => {
    setPreferredLang(next);
    setLangMenuOpen(false);
    if (!modelInstalled || heldRecording || !recorderRef.current) return;
    if (streamActiveRef.current) {
      streamActiveRef.current = false;
      await streamQueueRef.current;
      await riftApi.asrStreamCancel();
    }
    try {
      const activeLang = await riftApi.asrStreamStart(next, lang, contextTexts);
      streamActiveRef.current = true;
      setDetectedLang(activeLang);
    } catch {
      streamActiveRef.current = false;
    }
  };

  const isDownloading = Boolean(asrStatus?.downloading || asrProgress);
  const downloadSizeLabel = formatFileSize(
    asrStatus?.downloadSizeBytes ?? 39_215_792
  );
  const currentLangLabel =
    preferredLang === "auto"
      ? lang === "ru"
        ? "авто"
        : "auto"
      : preferredLang;

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      {/* Live recognized text flows directly in composer typography (no clunky box) */}
      {(committedText || partialText) && (
        <div className="px-2 pt-2 pb-1 text-[14px] leading-5 max-h-24 overflow-y-auto rift-scroll-viewport select-text">
          {committedText && (
            <span className="text-(color:--text-primary)">{committedText}</span>
          )}
          {partialText && (
            <span className="text-(color:--text-muted)">
              {committedText ? " " : ""}
              {partialText}
            </span>
          )}
        </div>
      )}

      {/* Compact inline download state when TinyASR isn't installed yet */}
      {!liveText && isDownloading && (
        <div className="px-2 pt-2 pb-0.5 flex items-center gap-2 text-[11.5px] text-(color:--text-secondary)">
          <Loader2 className="size-3 animate-spin text-accent-text shrink-0" />
          <span className="shrink-0">
            {asrProgress?.phase === "extracting"
              ? lang === "ru"
                ? "распаковка..."
                : "extracting..."
              : `TinyASR · ${asrProgress?.percent ?? 0}%`}
          </span>
          <div className="flex-1 h-1 rounded-full bg-ink/[0.08] overflow-hidden min-w-[48px]">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-150"
              style={{ width: `${Math.max(4, asrProgress?.percent ?? 0)}%` }}
            />
          </div>
        </div>
      )}

      {/* Single minimal control bar */}
      <div className="flex items-center gap-1.5 h-9 px-0.5">
        <button
          type="button"
          onClick={handleCancel}
          disabled={Boolean(busyMode)}
          title={lang === "ru" ? "отменить" : "cancel"}
          aria-label={lang === "ru" ? "отменить" : "cancel"}
          className="size-8 rounded-[10px] grid place-items-center text-(color:--text-muted) hover:text-tone-danger hover:bg-tone-danger/10 transition-colors cursor-pointer shrink-0"
        >
          <Trash2 className="size-[17px]" />
        </button>

        {/* Subtle dot + timer */}
        <div className="flex items-center gap-1.5 shrink-0 tabular-nums text-[12.5px] font-medium text-(color:--text-secondary)">
          <span
            className={`size-1.5 rounded-full ${
              heldRecording ? "bg-tone-warn" : "bg-tone-danger animate-pulse"
            }`}
          />
          <span>
            {formatAudioDuration(
              heldRecording ? heldRecording.durationSec : elapsedSec
            )}
          </span>
        </div>

        {/* Minimalist live waveform (or download prompt) */}
        {!modelInstalled && !isDownloading && isTauriRuntime() ? (
          <button
            type="button"
            onClick={async () => {
              const ok = await downloadModels();
              if (ok && mountedRef.current) {
                setModelInstalled(true);
                if (!heldRecording && recorderRef.current && !streamActiveRef.current) {
                  try {
                    const activeLang = await riftApi.asrStreamStart(
              preferredLang,
              lang,
              contextTexts
            );
                    streamActiveRef.current = true;
                    setDetectedLang(activeLang);
                  } catch {
                    // ignore
                  }
                }
              }
            }}
            className="flex-1 min-w-0 h-7 px-2 rounded-lg hover:bg-ink/[0.06] inline-flex items-center justify-center gap-1.5 text-[11.5px] text-(color:--text-muted) hover:text-(color:--text-primary) truncate cursor-pointer transition-colors"
          >
            <Download className="size-3 shrink-0 text-accent-text" />
            <span className="truncate">
              {lang === "ru"
                ? `скачать TinyASR (${downloadSizeLabel})`
                : `download TinyASR (${downloadSizeLabel})`}
            </span>
          </button>
        ) : (
          <div className="flex-1 min-w-0 h-5 px-2 flex items-center gap-[3px] overflow-hidden">
            {levels.map((lvl, idx) => (
              <span
                key={idx}
                style={{ height: `${Math.round(Math.max(20, lvl * 100))}%` }}
                className={`flex-1 min-w-[2px] max-w-[3px] rounded-full transition-[height,background-color] duration-75 ${
                  lvl > 0.24 ? "bg-accent/75" : "bg-ink/[0.2]"
                }`}
              />
            ))}
          </div>
        )}

        {/* Tiny language chip */}
        {isTauriRuntime() && modelInstalled && (
          <div ref={langMenuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setLangMenuOpen((v) => !v)}
              title={lang === "ru" ? "язык распознавания" : "recognition language"}
              className="h-7 px-1.5 rounded-[8px] hover:bg-ink/[0.06] text-[11px] font-medium text-(color:--text-muted) hover:text-(color:--text-primary) cursor-pointer transition-colors"
            >
              {currentLangLabel}
            </button>

            {langMenuOpen && (
              <div
                className={`absolute bottom-full right-0 mb-2 z-50 w-36 p-1 flex flex-col gap-0.5 ${POPOVER_SURFACE}`}
              >
                {LANG_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void handleSwitchLanguage(opt.id)}
                    className={`w-full px-2.5 py-1.5 rounded-[8px] text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors ${
                      preferredLang === opt.id
                        ? "bg-accent/15 text-accent-text font-semibold"
                        : "text-(color:--text-primary) hover:bg-ink/[0.06]"
                    }`}
                  >
                    <span>{lang === "ru" ? opt.labelRu : opt.labelEn}</span>
                    {opt.id !== "auto" && (
                      <span className="text-[10px] font-mono opacity-60 uppercase">
                        {opt.id}
                      </span>
                    )}
                  </button>
                ))}
                <div className="my-1 border-t border-(--border-subtle)" />
                <button
                  type="button"
                  onClick={async () => {
                    setLangMenuOpen(false);
                    await deleteModels();
                    setModelInstalled(false);
                    pushToast(
                      lang === "ru"
                        ? "модель TinyASR удалена"
                        : "TinyASR model removed"
                    );
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[8px] text-left text-[11.5px] text-tone-danger hover:bg-tone-danger/10 cursor-pointer transition-colors"
                >
                  {lang === "ru" ? "удалить модель" : "remove model"}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Insert into input for editing */}
        {modelInstalled && liveText && (
          <button
            type="button"
            disabled={Boolean(busyMode)}
            onClick={() => void handleInsertIntoInput()}
            title={
              lang === "ru" ? "редактировать текст" : "edit text"
            }
            aria-label={
              lang === "ru" ? "редактировать текст" : "edit text"
            }
            className="size-8 rounded-[10px] grid place-items-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] disabled:opacity-50 cursor-pointer transition-colors shrink-0"
          >
            {busyMode === "insert_text" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Pencil className="size-[15px]" />
            )}
          </button>
        )}

        {/* Secondary: send as voice message */}
        <button
          type="button"
          disabled={Boolean(busyMode)}
          onClick={() => void handleSendAsVoice()}
          title={
            lang === "ru" ? "отправить голосовым" : "send as voice message"
          }
          aria-label={
            lang === "ru" ? "отправить голосовым" : "send as voice message"
          }
          className="size-8 rounded-[10px] grid place-items-center text-(color:--text-muted) hover:text-(color:--text-primary) hover:bg-ink/[0.06] disabled:opacity-50 cursor-pointer transition-colors shrink-0"
        >
          {busyMode === "send_voice" ? (
            <Loader2 className="size-[17px] animate-spin" />
          ) : (
            <Soundwave className="size-[18px]" />
          )}
        </button>

        {/* PRIMARY: send as text (clean accent send plane matching the composer) */}
        <button
          type="button"
          disabled={Boolean(busyMode)}
          onClick={() => void handleSendAsText()}
          title={lang === "ru" ? "отправить текстом" : "send as text"}
          aria-label={lang === "ru" ? "отправить текстом" : "send as text"}
          className="size-8 rounded-[10px] bg-accent hover:bg-accent-hover text-on-accent btn-bevel grid place-items-center disabled:opacity-60 cursor-pointer transition-colors shrink-0"
        >
          {busyMode === "send_text" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Plane2Icon className="size-[17px] rotate-45" strokeWidth={2} />
          )}
        </button>
      </div>
    </div>
  );
}

export function VoiceMicButton({
  onClick,
  title,
}: {
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="size-8 mb-0.5 shrink-0 rounded-[10px] grid place-items-center text-(color:--text-muted) hover:text-accent-text hover:bg-accent/10 cursor-pointer transition-colors"
    >
      <Mic className="size-[18px]" />
    </button>
  );
}
