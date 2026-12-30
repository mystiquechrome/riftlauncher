use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Instant;

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use tinyasr::{lid, DEFAULT_BEAM, Event, Models, Options, Session, Transcription, Word, SAMPLE_RATE};
use tokio::io::AsyncWriteExt;

use crate::error::{RiftError, RiftResult};

const HF_BASE_URL: &str = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";

struct ModelFileSpec {
    remote_name: &'static str,
    local_name: &'static str,
    approx_gz_bytes: u64,
}

const MODEL_FILES: &[ModelFileSpec] = &[
    ModelFileSpec {
        remote_name: "en-ru-uk.tzf.gz",
        local_name: "en-ru-uk.tzf",
        approx_gz_bytes: 33_400_935,
    },
    ModelFileSpec {
        remote_name: "silero_vad.onnx.gz",
        local_name: "silero_vad.onnx",
        approx_gz_bytes: 1_936_861,
    },
    ModelFileSpec {
        remote_name: "tinylid.bin.gz",
        local_name: "tinylid.bin",
        approx_gz_bytes: 3_877_996,
    },
];

pub const SUPPORTED_LANGUAGES: &[&str] = &["ru", "en", "uk"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrStatus {
    pub installed: bool,
    pub downloading: bool,
    pub download_size_bytes: u64,
    pub installed_size_bytes: u64,
    pub languages: Vec<String>,
    pub model_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrDownloadProgress {
    pub phase: String, // "downloading" | "extracting" | "done" | "error"
    pub file_name: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrTranscriptionResult {
    pub text: String,
    pub language: String,
    pub duration_sec: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrStreamUpdate {
    pub committed: String,
    pub partial: String,
    pub text: String,
    pub language: String,
}

enum StreamCmd {
    Push(Vec<f32>, mpsc::Sender<RiftResult<AsrStreamUpdate>>),
    Finish(mpsc::Sender<RiftResult<AsrTranscriptionResult>>),
    Cancel,
}

struct StreamHandle {
    tx: mpsc::Sender<StreamCmd>,
}

struct LoadedEngine {
    models: Arc<Models>,
    lid: Option<Mutex<lid::Model>>,
}

pub struct AsrManager {
    model_dir: PathBuf,
    downloading: AtomicBool,
    loaded: Mutex<Option<Arc<LoadedEngine>>>,
    stream: Mutex<Option<StreamHandle>>,
}

impl AsrManager {
    pub fn new(model_dir: PathBuf) -> Self {
        Self {
            model_dir,
            downloading: AtomicBool::new(false),
            loaded: Mutex::new(None),
            stream: Mutex::new(None),
        }
    }

    pub fn total_download_size() -> u64 {
        MODEL_FILES.iter().map(|f| f.approx_gz_bytes).sum()
    }

    fn file_path(&self, local_name: &str) -> PathBuf {
        self.model_dir.join(local_name)
    }

    pub fn is_installed(&self) -> bool {
        MODEL_FILES.iter().all(|f| {
            let p = self.file_path(f.local_name);
            p.metadata().map(|m| m.is_file() && m.len() > 0).unwrap_or(false)
        })
    }

    pub fn installed_size_bytes(&self) -> u64 {
        MODEL_FILES
            .iter()
            .filter_map(|f| self.file_path(f.local_name).metadata().ok())
            .map(|m| m.len())
            .sum()
    }

    pub fn status(&self) -> AsrStatus {
        AsrStatus {
            installed: self.is_installed(),
            downloading: self.downloading.load(Ordering::SeqCst),
            download_size_bytes: Self::total_download_size(),
            installed_size_bytes: self.installed_size_bytes(),
            languages: SUPPORTED_LANGUAGES.iter().map(|s| (*s).to_string()).collect(),
            model_dir: self.model_dir.to_string_lossy().to_string(),
        }
    }

    pub async fn download_models<F>(&self, on_progress: F) -> RiftResult<AsrStatus>
    where
        F: Fn(AsrDownloadProgress) + Send + Sync + 'static,
    {
        if self.is_installed() {
            let status = self.status();
            on_progress(AsrDownloadProgress {
                phase: "done".to_string(),
                file_name: String::new(),
                downloaded_bytes: status.download_size_bytes,
                total_bytes: status.download_size_bytes,
                percent: 100,
            });
            return Ok(status);
        }

        if self
            .downloading
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err(RiftError::Validation("загрузка модели уже идёт".to_string()));
        }

        let result = self.download_models_inner(&on_progress).await;
        self.downloading.store(false, Ordering::SeqCst);

        match result {
            Ok(()) => {
                // Invalidate any previously loaded engine so the new files are used.
                if let Ok(mut guard) = self.loaded.lock() {
                    *guard = None;
                }
                let status = self.status();
                on_progress(AsrDownloadProgress {
                    phase: "done".to_string(),
                    file_name: String::new(),
                    downloaded_bytes: status.download_size_bytes,
                    total_bytes: status.download_size_bytes,
                    percent: 100,
                });
                Ok(status)
            }
            Err(err) => {
                on_progress(AsrDownloadProgress {
                    phase: "error".to_string(),
                    file_name: String::new(),
                    downloaded_bytes: 0,
                    total_bytes: Self::total_download_size(),
                    percent: 0,
                });
                Err(err)
            }
        }
    }

    async fn download_models_inner<F>(&self, on_progress: &F) -> RiftResult<()>
    where
        F: Fn(AsrDownloadProgress) + Send + Sync,
    {
        fs::create_dir_all(&self.model_dir)?;

        let client = reqwest::Client::builder()
            .user_agent("Rift-Launcher/0.1")
            .build()?;

        let total_expected = Self::total_download_size();
        let mut completed_before: u64 = 0;

        for spec in MODEL_FILES {
            let final_path = self.file_path(spec.local_name);
            if final_path
                .metadata()
                .map(|m| m.is_file() && m.len() > 0)
                .unwrap_or(false)
            {
                completed_before += spec.approx_gz_bytes;
                continue;
            }

            let url = format!("{HF_BASE_URL}/{}", spec.remote_name);
            let gz_part_path = self.model_dir.join(format!("{}.part", spec.remote_name));
            let tmp_out_path = self.model_dir.join(format!("{}.tmp", spec.local_name));

            let _ = fs::remove_file(&gz_part_path);
            let _ = fs::remove_file(&tmp_out_path);

            let mut resp = client.get(&url).send().await?;

            if !resp.status().is_success() {
                return Err(RiftError::Io(io::Error::other(format!(
                    "ошибка загрузки {}: HTTP {}",
                    spec.remote_name,
                    resp.status()
                ))));
            }

            let mut file = tokio::fs::File::create(&gz_part_path).await?;
            let mut file_downloaded: u64 = 0;
            let mut last_emit = Instant::now();

            while let Some(chunk) = resp.chunk().await? {
                file.write_all(&chunk).await?;
                file_downloaded += chunk.len() as u64;

                if last_emit.elapsed().as_millis() >= 100 {
                    last_emit = Instant::now();
                    let overall = (completed_before + file_downloaded).min(total_expected);
                    let pct = if total_expected > 0 {
                        ((overall as f64 / total_expected as f64) * 96.0).round() as u8
                    } else {
                        0
                    };
                    on_progress(AsrDownloadProgress {
                        phase: "downloading".to_string(),
                        file_name: spec.remote_name.to_string(),
                        downloaded_bytes: overall,
                        total_bytes: total_expected,
                        percent: pct.min(96),
                    });
                }
            }

            file.flush().await?;
            drop(file);

            completed_before += spec.approx_gz_bytes;
            let pct = ((completed_before.min(total_expected) as f64 / total_expected.max(1) as f64)
                * 97.0)
                .round() as u8;
            on_progress(AsrDownloadProgress {
                phase: "extracting".to_string(),
                file_name: spec.local_name.to_string(),
                downloaded_bytes: completed_before.min(total_expected),
                total_bytes: total_expected,
                percent: pct.min(99),
            });

            let gz_clone = gz_part_path.clone();
            let tmp_clone = tmp_out_path.clone();
            let final_clone = final_path.clone();
            tokio::task::spawn_blocking(move || -> RiftResult<()> {
                let gz_file = File::open(&gz_clone)?;
                let mut decoder = GzDecoder::new(BufReader::new(gz_file));
                let out_file = File::create(&tmp_clone)?;
                let mut writer = BufWriter::new(out_file);
                io::copy(&mut decoder, &mut writer)?;
                drop(writer);
                fs::rename(&tmp_clone, &final_clone)?;
                let _ = fs::remove_file(&gz_clone);
                Ok(())
            })
            .await
            .map_err(|e| RiftError::Io(io::Error::other(format!("extract task failed: {e}"))))??;
        }

        Ok(())
    }

    pub fn delete_models(&self) -> RiftResult<AsrStatus> {
        self.stream_cancel();
        if let Ok(mut guard) = self.loaded.lock() {
            *guard = None;
        }
        for spec in MODEL_FILES {
            let _ = fs::remove_file(self.file_path(spec.local_name));
            let _ = fs::remove_file(self.model_dir.join(format!("{}.part", spec.remote_name)));
            let _ = fs::remove_file(self.model_dir.join(format!("{}.tmp", spec.local_name)));
        }
        Ok(self.status())
    }

    fn ensure_loaded(&self) -> RiftResult<Arc<LoadedEngine>> {
        {
            let guard = self.loaded.lock().map_err(|_| RiftError::LockPoisoned)?;
            if let Some(ref engine) = *guard {
                return Ok(Arc::clone(engine));
            }
        }

        if !self.is_installed() {
            return Err(RiftError::Validation(
                "модель распознавания речи не загружена".to_string(),
            ));
        }

        let asr_path = self.file_path("en-ru-uk.tzf");
        let vad_path = self.file_path("silero_vad.onnx");
        let lid_path = self.file_path("tinylid.bin");

        let mut models = Models::load_file(&asr_path, &vad_path).map_err(|e| {
            RiftError::Io(io::Error::other(format!(
                "ошибка загрузки модели TinyASR: {e}"
            )))
        })?;

        let threads = std::thread::available_parallelism()
            .map(|n| n.get().clamp(2, 4))
            .unwrap_or(2);
        models.set_threads(threads);

        let lid_model = if lid_path.is_file() {
            match lid::Model::from_file(&lid_path) {
                Ok(mut m) => {
                    if let Ok(vad_bytes) = fs::read(&vad_path) {
                        let _ = m.set_vad(&vad_bytes);
                    }
                    m.set_threads(threads.min(2));
                    Some(Mutex::new(m))
                }
                Err(_) => None,
            }
        } else {
            None
        };

        let engine = Arc::new(LoadedEngine {
            models: Arc::new(models),
            lid: lid_model,
        });

        let mut guard = self.loaded.lock().map_err(|_| RiftError::LockPoisoned)?;
        *guard = Some(Arc::clone(&engine));
        Ok(engine)
    }

    fn resolve_language(
        engine: &LoadedEngine,
        samples: &[f32],
        requested: Option<&str>,
        fallback: &str,
    ) -> String {
        let req = requested.unwrap_or("auto").trim().to_ascii_lowercase();
        if matches!(req.as_str(), "ru" | "en" | "uk") {
            return req;
        }
        if samples.len() >= (SAMPLE_RATE as usize) / 2 {
            if let Some(ref lid_mutex) = engine.lid {
                if let Ok(lid) = lid_mutex.lock() {
                    let candidates = engine.models.langs();
                    if let Some((lang, _prob)) = lid.detect(samples, &candidates) {
                        return lang;
                    }
                }
            }
        }
        if matches!(fallback, "ru" | "en" | "uk") {
            fallback.to_string()
        } else {
            "ru".to_string()
        }
    }

    pub fn transcribe_pcm(
        &self,
        samples: &[f32],
        lang: Option<&str>,
        fallback_lang: Option<&str>,
        context_texts: Option<&[String]>,
    ) -> RiftResult<AsrTranscriptionResult> {
        let engine = self.ensure_loaded()?;
        let fallback = fallback_lang.unwrap_or("ru");
        let chosen = Self::resolve_language(&engine, samples, lang, fallback);
        let duration_sec = samples.len() as f32 / SAMPLE_RATE as f32;

        if samples.is_empty() {
            return Ok(AsrTranscriptionResult {
                text: String::new(),
                language: chosen,
                duration_sec: 0.0,
            });
        }

        let text = run_offline_transcription(&engine.models, &chosen, samples, context_texts)?;
        Ok(AsrTranscriptionResult {
            text,
            language: chosen,
            duration_sec,
        })
    }

    pub fn stream_start(
        &self,
        lang: Option<&str>,
        fallback_lang: Option<&str>,
        context_texts: Option<Vec<String>>,
    ) -> RiftResult<String> {
        self.stream_cancel();

        let engine = self.ensure_loaded()?;
        let requested = lang.unwrap_or("auto").trim().to_ascii_lowercase();
        let auto_mode = requested.is_empty() || requested == "auto";
        let fallback = fallback_lang.unwrap_or("ru").trim().to_ascii_lowercase();
        let initial_lang = if matches!(requested.as_str(), "ru" | "en" | "uk") {
            requested
        } else if matches!(fallback.as_str(), "ru" | "en" | "uk") {
            fallback
        } else {
            "ru".to_string()
        };

        let (cmd_tx, cmd_rx) = mpsc::channel::<StreamCmd>();
        let (init_tx, init_rx) = mpsc::channel::<RiftResult<()>>();
        let thread_lang = initial_lang.clone();

        std::thread::Builder::new()
            .name("rift-tinyasr-stream".to_string())
            .spawn(move || {
                let start_instant = Instant::now();
                let options = Options {
                    clock: Some(Box::new(move || start_instant.elapsed().as_secs_f64())),
                    decode_rtf: 0.1,
                    beam: DEFAULT_BEAM,
                    low_cpu: false,
                };

                let mut session = match Session::new(&engine.models, &thread_lang, options) {
                    Ok(s) => s,
                    Err(e) => {
                        let _ = init_tx.send(Err(RiftError::Io(io::Error::other(e))));
                        return;
                    }
                };
                if let Some(ref ctx_list) = context_texts {
                    let sources: Vec<(&str, f32)> = ctx_list
                        .iter()
                        .filter(|s| !s.trim().is_empty())
                        .enumerate()
                        .map(|(i, s)| (s.as_str(), if i == 0 { 2.0 } else { 1.2 }))
                        .collect();
                    if !sources.is_empty() {
                        session.set_context(&sources, 0.0);
                    }
                }
                let _ = init_tx.send(Ok(()));

                let mut committed_words: Vec<Word> = Vec::new();
                let mut open_words: Vec<Word> = Vec::new();
                let mut tail_words: Vec<Word> = Vec::new();
                let mut all_samples: Vec<f32> = Vec::new();
                let mut active_lang = thread_lang.clone();
                let mut lid_step: usize = 0; // 0 -> check at 1.5s speech, 1 -> check at 3.5s speech

                while let Ok(cmd) = cmd_rx.recv() {
                    match cmd {
                        StreamCmd::Push(chunk, reply) => {
                            if !chunk.is_empty() {
                                all_samples.extend_from_slice(&chunk);
                                let events = session.push(&chunk);
                                for ev in events {
                                    apply_event(
                                        ev,
                                        &mut committed_words,
                                        &mut open_words,
                                        &mut tail_words,
                                    );
                                }

                                // Live auto-language switch (at ~1.5 s and ~3.5 s of speech),
                                // matching the official TinyASR demo behavior.
                                if auto_mode && lid_step < 2 {
                                    let min_speech_samples = if lid_step == 0 {
                                        (SAMPLE_RATE as usize * 3) / 2
                                    } else {
                                        (SAMPLE_RATE as usize * 7) / 2
                                    };
                                    if all_samples.len() >= min_speech_samples {
                                        if let Some(ref lid_mutex) = engine.lid {
                                            if let Ok(lid) = lid_mutex.lock() {
                                                let speech_len = lid
                                                    .speech(&all_samples)
                                                    .map(|s| s.len())
                                                    .unwrap_or(0);
                                                if speech_len >= min_speech_samples {
                                                    lid_step += 1;
                                                    let candidates = engine.models.langs();
                                                    if let Some((detected, prob)) =
                                                        lid.detect(&all_samples, &candidates)
                                                    {
                                                        if prob >= 0.72 && detected != active_lang {
                                                            let replay_start = Instant::now();
                                                            let replay_opts = Options {
                                                                clock: Some(Box::new(move || {
                                                                    replay_start
                                                                        .elapsed()
                                                                        .as_secs_f64()
                                                                })),
                                                                decode_rtf: 0.1,
                                                                beam: DEFAULT_BEAM,
                                                                low_cpu: false,
                                                            };
                                                            if let Ok(mut new_session) = Session::new(
                                                                &engine.models,
                                                                &detected,
                                                                replay_opts,
                                                            ) {
                                                                active_lang = detected;
                                                                committed_words.clear();
                                                                open_words.clear();
                                                                tail_words.clear();
                                                                for c in all_samples.chunks(1280) {
                                                                    for ev in new_session.push(c) {
                                                                        apply_event(
                                                                            ev,
                                                                            &mut committed_words,
                                                                            &mut open_words,
                                                                            &mut tail_words,
                                                                        );
                                                                    }
                                                                }
                                                                session = new_session;
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            let committed = join_word_slices(&[&committed_words, &open_words]);
                            let partial = join_words(&tail_words);
                            let text =
                                join_word_slices(&[&committed_words, &open_words, &tail_words]);
                            let _ = reply.send(Ok(AsrStreamUpdate {
                                committed,
                                partial,
                                text,
                                language: active_lang.clone(),
                            }));
                        }
                        StreamCmd::Finish(reply) => {
                            let duration_sec = all_samples.len() as f32 / SAMPLE_RATE as f32;
                            if all_samples.is_empty() {
                                let _ = reply.send(Ok(AsrTranscriptionResult {
                                    text: String::new(),
                                    language: active_lang,
                                    duration_sec: 0.0,
                                }));
                                return;
                            }

                            // If user chose auto language detection, only re-decode in another
                            // language when tinylid is genuinely confident (>= 0.72).
                            if auto_mode && all_samples.len() >= (SAMPLE_RATE as usize) {
                                if let Some(ref lid_mutex) = engine.lid {
                                    if let Ok(lid) = lid_mutex.lock() {
                                        let candidates = engine.models.langs();
                                        if let Some((detected, prob)) =
                                            lid.detect(&all_samples, &candidates)
                                        {
                                            if prob >= 0.72 && detected != active_lang {
                                                active_lang = detected;
                                                let res = run_offline_transcription(
                                                    &engine.models,
                                                    &active_lang,
                                                    &all_samples,
                                                    context_texts.as_deref(),
                                                )
                                                .map(|text| AsrTranscriptionResult {
                                                    text,
                                                    language: active_lang.clone(),
                                                    duration_sec,
                                                });
                                                let _ = reply.send(res);
                                                return;
                                            }
                                        }
                                    }
                                }
                            }

                            let events = session.finish();
                            for ev in events {
                                apply_event(
                                    ev,
                                    &mut committed_words,
                                    &mut open_words,
                                    &mut tail_words,
                                );
                            }
                            let text = join_words(&committed_words);
                            let _ = reply.send(Ok(AsrTranscriptionResult {
                                text,
                                language: active_lang,
                                duration_sec,
                            }));
                            return;
                        }
                        StreamCmd::Cancel => {
                            return;
                        }
                    }
                }
            })
            .map_err(|e| {
                RiftError::Io(io::Error::other(format!(
                    "не удалось запустить поток ASR: {e}"
                )))
            })?;

        init_rx.recv().map_err(|_| {
            RiftError::Io(io::Error::other("поток ASR завершился при старте"))
        })??;

        let mut guard = self.stream.lock().map_err(|_| RiftError::LockPoisoned)?;
        *guard = Some(StreamHandle { tx: cmd_tx });
        Ok(initial_lang)
    }

    pub fn stream_push(&self, samples: Vec<f32>) -> RiftResult<AsrStreamUpdate> {
        let tx = {
            let guard = self.stream.lock().map_err(|_| RiftError::LockPoisoned)?;
            guard
                .as_ref()
                .ok_or_else(|| {
                    RiftError::Validation("сессия распознавания не запущена".to_string())
                })?
                .tx
                .clone()
        };

        let (reply_tx, reply_rx) = mpsc::channel();
        tx.send(StreamCmd::Push(samples, reply_tx))
            .map_err(|_| RiftError::Io(io::Error::other("поток ASR недоступен")))?;
        reply_rx
            .recv()
            .map_err(|_| RiftError::Io(io::Error::other("нет ответа от потока ASR")))?
    }

    pub fn stream_finish(&self) -> RiftResult<AsrTranscriptionResult> {
        let handle = {
            let mut guard = self.stream.lock().map_err(|_| RiftError::LockPoisoned)?;
            guard.take()
        }
        .ok_or_else(|| {
            RiftError::Validation("сессия распознавания не запущена".to_string())
        })?;

        let (reply_tx, reply_rx) = mpsc::channel();
        handle
            .tx
            .send(StreamCmd::Finish(reply_tx))
            .map_err(|_| RiftError::Io(io::Error::other("поток ASR недоступен")))?;
        reply_rx
            .recv()
            .map_err(|_| RiftError::Io(io::Error::other("нет ответа от потока ASR")))?
    }

    pub fn stream_cancel(&self) {
        if let Ok(mut guard) = self.stream.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.tx.send(StreamCmd::Cancel);
            }
        }
    }
}

fn run_offline_transcription(
    models: &Models,
    lang: &str,
    samples: &[f32],
    context_texts: Option<&[String]>,
) -> RiftResult<String> {
    let mut tx = Transcription::new(models, lang, DEFAULT_BEAM).map_err(|e| {
        RiftError::Io(io::Error::other(format!(
            "ошибка запуска распознавания: {e}"
        )))
    })?;
    if let Some(ctx_list) = context_texts {
        let sources: Vec<(&str, f32)> = ctx_list
            .iter()
            .filter(|s| !s.trim().is_empty())
            .enumerate()
            .map(|(i, s)| (s.as_str(), if i == 0 { 2.0 } else { 1.2 }))
            .collect();
        if !sources.is_empty() {
            tx.set_context(&sources, 0.0);
        }
    }
    // Pad slight leading and trailing silence so VAD + EOU never clip short
    // recordings that start or end right at sample 0 / EOF.
    let pad_lead = (SAMPLE_RATE as usize) / 4; // 0.25 s
    let pad_tail = (SAMPLE_RATE as usize) / 2; // 0.50 s
    let mut padded = Vec::with_capacity(pad_lead + samples.len() + pad_tail);
    padded.resize(pad_lead, 0.0);
    padded.extend_from_slice(samples);
    padded.resize(padded.len() + pad_tail, 0.0);

    tx.push(&padded);
    tx.finish();

    let mut all_words: Vec<Word> = Vec::new();
    for piece in tx {
        all_words.extend(piece);
    }
    Ok(join_words(&all_words))
}

fn apply_event(
    ev: Event,
    committed: &mut Vec<Word>,
    open_out: &mut Vec<Word>,
    tail_out: &mut Vec<Word>,
) {
    match ev {
        Event::Commit(words) => {
            committed.extend(words);
            open_out.clear();
            tail_out.clear();
        }
        Event::Replace(words) => {
            *committed = words;
            open_out.clear();
            tail_out.clear();
        }
        Event::Partial { open, tail } => {
            *open_out = open;
            *tail_out = tail;
        }
        Event::Eou { .. } => {}
    }
}

fn join_words(words: &[Word]) -> String {
    join_word_slices(&[words])
}

fn join_word_slices(slices: &[&[Word]]) -> String {
    let mut out = String::new();
    for words in slices {
        for w in *words {
            if w.text.is_empty() {
                continue;
            }
            if !out.is_empty() && !w.join {
                out.push(' ');
            }
            out.push_str(&w.text);
        }
    }
    out.trim().to_string()
}
