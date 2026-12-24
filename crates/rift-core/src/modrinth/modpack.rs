use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use sha1::{Digest as Sha1Digest, Sha1};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use uuid::Uuid;
use zip::ZipArchive;

use crate::error::{RiftError, RiftResult};
use crate::instances::{self, CreateInstanceInput, Instance, ModLoader, ModSourceRecord};
use crate::mc_options::McOptionsMode;
use crate::modrinth::{
    api_client, compute_file_sha1_and_sha512, download_client, get_modpack_versions, get_project,
    get_projects_batch, get_version_by_id, lookup_version_files_by_sha1, pick_best_version,
    verify_hash_hex, ModrinthVersion, ModrinthVersionFile,
};
use crate::minecraft;
use crate::settings;
use crate::storage::{AppPaths, Database};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

const MAX_INDEX_JSON_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ICON_BYTES: usize = 512 * 1024;
const MAX_MRPACK_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Default)]
pub struct ModpackImportManager {
    active: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl ModpackImportManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, import_id: &str) -> RiftResult<Arc<AtomicBool>> {
        let mut map = self.active.lock().map_err(|_| RiftError::LockPoisoned)?;
        let flag = Arc::new(AtomicBool::new(false));
        map.insert(import_id.to_string(), Arc::clone(&flag));
        Ok(flag)
    }

    pub fn cancel(&self, import_id: &str) -> bool {
        let Ok(map) = self.active.lock() else {
            return false;
        };
        if let Some(flag) = map.get(import_id) {
            flag.store(true, Ordering::SeqCst);
            return true;
        }
        false
    }

    pub fn unregister(&self, import_id: &str) {
        if let Ok(mut map) = self.active.lock() {
            map.remove(import_id);
        }
    }
}

struct ImportCancelGuard {
    manager: Arc<ModpackImportManager>,
    import_id: String,
}

impl Drop for ImportCancelGuard {
    fn drop(&mut self) {
        self.manager.unregister(&self.import_id);
    }
}

struct CleanupDirGuard {
    path: PathBuf,
    armed: bool,
}

impl CleanupDirGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for CleanupDirGuard {
    fn drop(&mut self) {
        if self.armed && self.path.exists() {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}

struct CleanupFileGuard {
    path: PathBuf,
}

impl Drop for CleanupFileGuard {
    fn drop(&mut self) {
        if self.path.exists() {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackImportProgress {
    pub import_id: String,
    pub stage: String,
    pub progress: u8,
    pub completed_files: u32,
    pub total_files: u32,
    pub current_file: Option<String>,
}

pub type ModpackProgressSink = Arc<dyn Fn(ModpackImportProgress) + Send + Sync>;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MrpackIndex {
    pub format_version: u32,
    pub game: String,
    #[serde(default)]
    pub version_id: String,
    pub name: String,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default)]
    pub files: Vec<MrpackFile>,
    #[serde(default)]
    pub dependencies: HashMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MrpackFile {
    pub path: String,
    #[serde(default)]
    pub hashes: HashMap<String, String>,
    #[serde(default)]
    pub env: Option<MrpackFileEnv>,
    #[serde(default)]
    pub downloads: Vec<String>,
    #[serde(default)]
    pub file_size: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MrpackFileEnv {
    #[serde(default)]
    pub client: Option<String>,
    #[serde(default)]
    pub server: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MrpackInspectInfo {
    #[serde(default = "default_mrpack_format")]
    pub format: String,
    pub file_path: String,
    pub name: String,
    pub version_id: String,
    pub summary: Option<String>,
    pub mc_version: String,
    pub loader: ModLoader,
    pub loader_version: Option<String>,
    pub file_count: usize,
    pub total_download_bytes: u64,
    pub overrides_count: usize,
    pub icon_data: Option<String>,
}

fn default_mrpack_format() -> String {
    "mrpack".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportMrpackInput {
    pub import_id: String,
    pub file_path: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub icon_accent: Option<String>,
    #[serde(default)]
    pub icon_data: Option<String>,
    #[serde(default)]
    pub mc_options_mode: Option<McOptionsMode>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallModrinthModpackInput {
    pub import_id: String,
    pub project_id: String,
    #[serde(default)]
    pub version_id: Option<String>,
    #[serde(default)]
    pub mc_version: Option<String>,
    #[serde(default)]
    pub loader: Option<ModLoader>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub icon_accent: Option<String>,
    #[serde(default)]
    pub mc_options_mode: Option<McOptionsMode>,
}

fn emit_progress(
    sink: &Option<ModpackProgressSink>,
    import_id: &str,
    stage: &str,
    progress: u8,
    completed_files: u32,
    total_files: u32,
    current_file: Option<String>,
) {
    if let Some(cb) = sink {
        cb(ModpackImportProgress {
            import_id: import_id.to_string(),
            stage: stage.to_string(),
            progress: progress.min(100),
            completed_files,
            total_files,
            current_file,
        });
    }
}

pub fn sanitize_relative_path(raw: &str) -> RiftResult<PathBuf> {
    let normalized = raw.replace('\\', "/");
    let trimmed = normalized.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') {
        return Err(RiftError::Validation(format!(
            "invalid path in modpack: '{raw}'"
        )));
    }

    let mut out = PathBuf::new();
    let mut is_first = true;
    for part in trimmed.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains('\0') {
            return Err(RiftError::Validation(format!(
                "unsafe path traversal in modpack: '{raw}'"
            )));
        }
        if is_first && part.len() >= 2 && part.as_bytes()[1] == b':' {
            return Err(RiftError::Validation(format!(
                "unsafe drive prefix in modpack path: '{raw}'"
            )));
        }
        is_first = false;
        out.push(part);
    }

    if out.as_os_str().is_empty() {
        return Err(RiftError::Validation(format!(
            "empty path in modpack: '{raw}'"
        )));
    }

    Ok(out)
}

pub fn resolve_dependencies(
    deps: &HashMap<String, String>,
) -> RiftResult<(String, ModLoader, Option<String>)> {
    let mc_version = deps
        .get("minecraft")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            RiftError::Validation(
                "modpack manifest is missing required 'minecraft' dependency".to_string(),
            )
        })?;

    let (loader, loader_version) = if let Some(v) =
        deps.get("fabric-loader").map(|s| s.trim()).filter(|s| !s.is_empty())
    {
        (ModLoader::Fabric, Some(v.to_string()))
    } else if let Some(v) =
        deps.get("quilt-loader").map(|s| s.trim()).filter(|s| !s.is_empty())
    {
        (ModLoader::Quilt, Some(v.to_string()))
    } else if let Some(v) =
        deps.get("neoforge").map(|s| s.trim()).filter(|s| !s.is_empty())
    {
        (ModLoader::NeoForge, Some(v.to_string()))
    } else if let Some(v) = deps.get("forge").map(|s| s.trim()).filter(|s| !s.is_empty()) {
        (ModLoader::Forge, Some(v.to_string()))
    } else {
        (ModLoader::Vanilla, None)
    };

    Ok((mc_version, loader, loader_version))
}

fn is_client_file(file: &MrpackFile) -> bool {
    !matches!(
        file.env.as_ref().and_then(|e| e.client.as_deref()),
        Some(val) if val.eq_ignore_ascii_case("unsupported")
    )
}

fn detect_image_mime(bytes: &[u8], hint: Option<&str>) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some("image/jpeg");
    }
    if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return Some("image/gif");
    }
    if let Some(h) = hint {
        let lower = h.to_lowercase();
        if lower.contains("png") {
            return Some("image/png");
        }
        if lower.contains("webp") {
            return Some("image/webp");
        }
        if lower.contains("jpeg") || lower.contains("jpg") {
            return Some("image/jpeg");
        }
        if lower.contains("gif") {
            return Some("image/gif");
        }
    }
    None
}

pub(crate) fn encode_icon_bytes(bytes: &[u8], hint: Option<&str>) -> Option<String> {
    if bytes.is_empty() || bytes.len() > MAX_ICON_BYTES {
        return None;
    }
    let mime = detect_image_mime(bytes, hint)?;
    Some(format!("data:{mime};base64,{}", BASE64_STANDARD.encode(bytes)))
}

fn read_mrpack_index_and_icon(
    file_path: &Path,
) -> RiftResult<(MrpackIndex, usize, Option<String>)> {
    if !file_path.is_file() {
        return Err(RiftError::NotFound(format!(
            "modpack file not found: '{}'",
            file_path.display()
        )));
    }

    let file = File::open(file_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| RiftError::Validation(format!("invalid .mrpack archive: {e}")))?;

    let index: MrpackIndex = {
        let index_entry = archive.by_name("modrinth.index.json").map_err(|_| {
            RiftError::Validation(
                "not a valid Modrinth modpack: missing modrinth.index.json".to_string(),
            )
        })?;
        let mut raw = Vec::new();
        index_entry
            .take(MAX_INDEX_JSON_BYTES)
            .read_to_end(&mut raw)?;
        serde_json::from_slice(&raw).map_err(|e| {
            RiftError::Validation(format!("failed to parse modrinth.index.json: {e}"))
        })?
    };

    if index.format_version != 1 {
        return Err(RiftError::Validation(format!(
            "unsupported .mrpack formatVersion {} (expected 1)",
            index.format_version
        )));
    }
    if !index.game.eq_ignore_ascii_case("minecraft") {
        return Err(RiftError::Validation(format!(
            "unsupported modpack game '{}'",
            index.game
        )));
    }

    let mut overrides_count = 0usize;
    let mut icon_entry_index: Option<(usize, String)> = None;

    for i in 0..archive.len() {
        let Ok(entry) = archive.by_index(i) else {
            continue;
        };
        if entry.is_dir() {
            continue;
        }
        let norm = entry.name().replace('\\', "/");
        if (norm.starts_with("overrides/") || norm.starts_with("client-overrides/"))
            && !norm.ends_with('/')
        {
            overrides_count += 1;
        } else if icon_entry_index.is_none()
            && matches!(
                norm.to_lowercase().as_str(),
                "icon.png" | "icon.webp" | "icon.jpg" | "icon.jpeg"
            )
        {
            icon_entry_index = Some((i, norm));
        }
    }

    let icon_data = if let Some((idx, icon_name)) = icon_entry_index {
        archive.by_index(idx).ok().and_then(|entry| {
            if entry.size() > MAX_ICON_BYTES as u64 {
                return None;
            }
            let mut bytes = Vec::new();
            entry
                .take((MAX_ICON_BYTES + 1) as u64)
                .read_to_end(&mut bytes)
                .ok()?;
            encode_icon_bytes(&bytes, Some(&icon_name))
        })
    } else {
        None
    };

    Ok((index, overrides_count, icon_data))
}

pub fn inspect_mrpack(file_path: &Path) -> RiftResult<MrpackInspectInfo> {
    let (index, overrides_count, icon_data) = read_mrpack_index_and_icon(file_path)?;
    let (mc_version, loader, loader_version) = resolve_dependencies(&index.dependencies)?;

    let client_files: Vec<&MrpackFile> = index.files.iter().filter(|f| is_client_file(f)).collect();
    let total_download_bytes: u64 = client_files.iter().map(|f| f.file_size).sum();

    let name = {
        let trimmed = index.name.trim();
        if trimmed.is_empty() {
            file_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Modpack")
                .to_string()
        } else {
            trimmed.to_string()
        }
    };

    let summary = index
        .summary
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    Ok(MrpackInspectInfo {
        format: "mrpack".to_string(),
        file_path: file_path.to_string_lossy().to_string(),
        name,
        version_id: index.version_id,
        summary,
        mc_version,
        loader,
        loader_version,
        file_count: client_files.len(),
        total_download_bytes,
        overrides_count,
        icon_data,
    })
}

fn extract_override_prefix(
    archive: &mut ZipArchive<File>,
    prefix: &str,
    instance_dir: &Path,
    cancel: &Arc<AtomicBool>,
) -> RiftResult<usize> {
    let mut extracted = 0usize;
    for i in 0..archive.len() {
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }

        let mut entry = archive
            .by_index(i)
            .map_err(|e| RiftError::Validation(format!("failed to read .mrpack entry: {e}")))?;
        if entry.is_dir() {
            continue;
        }
        let norm = entry.name().replace('\\', "/");
        let Some(rel_raw) = norm.strip_prefix(prefix) else {
            continue;
        };
        if rel_raw.is_empty() || rel_raw.ends_with('/') {
            continue;
        }

        let rel_path = sanitize_relative_path(rel_raw)?;
        let dest = instance_dir.join(&rel_path);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }

        let mut out = File::create(&dest)?;
        std::io::copy(&mut entry, &mut out)?;
        extracted += 1;
    }
    Ok(extracted)
}

fn extract_mrpack_overrides(
    mrpack_path: &Path,
    instance_dir: &Path,
    cancel: &Arc<AtomicBool>,
) -> RiftResult<usize> {
    let file = File::open(mrpack_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| RiftError::Validation(format!("invalid .mrpack archive: {e}")))?;

    // Extract common overrides first, then client-overrides so client files take precedence.
    // server-overrides/ is intentionally never extracted on the client.
    let mut count = extract_override_prefix(&mut archive, "overrides/", instance_dir, cancel)?;
    count += extract_override_prefix(&mut archive, "client-overrides/", instance_dir, cancel)?;
    Ok(count)
}

/// Parses `https://cdn.modrinth.com/data/<project_id>/versions/<version_id>/...`.
pub fn parse_modrinth_cdn_url(url: &str) -> Option<(String, String)> {
    let rest = url
        .strip_prefix("https://cdn.modrinth.com/data/")
        .or_else(|| url.strip_prefix("http://cdn.modrinth.com/data/"))?;
    let mut parts = rest.split('/');
    let project_id = parts.next()?.trim();
    let versions_kw = parts.next()?;
    let version_id = parts.next()?.trim();
    if versions_kw != "versions" || project_id.is_empty() || version_id.is_empty() {
        return None;
    }
    Some((project_id.to_string(), version_id.to_string()))
}

fn pick_primary_mrpack_file(version: &ModrinthVersion) -> Option<&ModrinthVersionFile> {
    version
        .files
        .iter()
        .find(|f| f.primary && f.filename.to_lowercase().ends_with(".mrpack"))
        .or_else(|| {
            version
                .files
                .iter()
                .find(|f| f.filename.to_lowercase().ends_with(".mrpack"))
        })
        .or_else(|| version.files.iter().find(|f| f.primary))
        .or_else(|| version.files.first())
}

pub(crate) async fn download_bytes_with_cancel(
    client: &reqwest::Client,
    url: &str,
    expected_size: u64,
    cancel: &Arc<AtomicBool>,
    on_pct: Option<&(dyn Fn(u8) + Send + Sync)>,
) -> RiftResult<Vec<u8>> {
    let progress_state = std::sync::Mutex::new((0u8, Instant::now()));
    let cb = |p: crate::http_retry::DownloadProgress| {
        if let Some(out) = on_pct {
            if let Some(total) = p.total_bytes {
                if total > 0 {
                    let pct = ((p.downloaded_bytes as f64 / total as f64) * 100.0)
                        .round()
                        .clamp(0.0, 100.0) as u8;
                    if let Ok(mut guard) = progress_state.lock() {
                        if p.reset {
                            *guard = (pct, Instant::now());
                            out(pct);
                        } else if (pct >= guard.0.saturating_add(2)
                            && guard.1.elapsed() >= Duration::from_millis(45))
                            || (pct == 100 && guard.0 != 100)
                        {
                            *guard = (pct, Instant::now());
                            out(pct);
                        }
                    }
                }
            }
        }
    };

    let label = url
        .split('?')
        .next()
        .and_then(|s| s.rsplit('/').next())
        .filter(|s| !s.is_empty())
        .unwrap_or("file");

    crate::http_retry::download_bytes_resumable(
        client,
        url,
        (expected_size > 0).then_some(expected_size),
        Some(cancel),
        label,
        false,
        on_pct.is_some().then_some(&cb),
    )
    .await
}

async fn download_single_mrpack_file(
    client: &reqwest::Client,
    instance_dir: &Path,
    file: &MrpackFile,
    cancel: &Arc<AtomicBool>,
) -> RiftResult<String> {
    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let rel_path = sanitize_relative_path(&file.path)?;
    let dest = instance_dir.join(&rel_path);
    let label = rel_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| file.path.clone());

    let valid_urls: Vec<&str> = file
        .downloads
        .iter()
        .map(|u| u.trim())
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
        .collect();

    if valid_urls.is_empty() {
        if dest.is_file() {
            return Ok(label);
        }
        return Err(RiftError::Validation(format!(
            "modpack file '{}' has no valid download URLs",
            file.path
        )));
    }

    let expected_sha512 = file.hashes.get("sha512").map(|s| s.as_str());
    let expected_sha1 = file.hashes.get("sha1").map(|s| s.as_str());

    let mut last_err: Option<RiftError> = None;
    let mut downloaded_bytes: Option<Vec<u8>> = None;

    'urls: for url in &valid_urls {
        for attempt in 0..2 {
            if cancel.load(Ordering::Relaxed) {
                return Err(RiftError::Cancelled);
            }
            match download_bytes_with_cancel(client, url, file.file_size, cancel, None).await {
                Ok(bytes) => match verify_hash_hex(&bytes, expected_sha512, expected_sha1) {
                    Ok(()) => {
                        downloaded_bytes = Some(bytes);
                        break 'urls;
                    }
                    Err(e) => {
                        last_err = Some(e);
                    }
                },
                Err(RiftError::Cancelled) => return Err(RiftError::Cancelled),
                Err(e) => {
                    // download_bytes_with_cancel already retried transient errors with Range resume;
                    // move straight to the next mirror URL instead of multiplying retries.
                    last_err = Some(e);
                    break;
                }
            }
            if attempt == 0 {
                tokio::time::sleep(Duration::from_millis(350)).await;
            }
        }
    }

    let bytes = downloaded_bytes.ok_or_else(|| {
        last_err.unwrap_or_else(|| {
            RiftError::Validation(format!("failed to download modpack file '{}'", file.path))
        })
    })?;

    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let part_name = format!(".{}.{}.part", label, Uuid::new_v4().simple());
    let part_path = dest.with_file_name(part_name);
    {
        let mut out = File::create(&part_path)?;
        out.write_all(&bytes)?;
        out.flush()?;
    }
    std::fs::rename(&part_path, &dest)?;

    Ok(label)
}

async fn download_mrpack_files(
    dl_client: &reqwest::Client,
    instance_dir: &Path,
    client_files: &[MrpackFile],
    max_concurrent: usize,
    import_id: &str,
    pct_start: u8,
    pct_end: u8,
    cancel: &Arc<AtomicBool>,
    progress_sink: &Option<ModpackProgressSink>,
) -> RiftResult<()> {
    let total = client_files.len();
    if total == 0 {
        emit_progress(
            progress_sink,
            import_id,
            "downloading_files",
            pct_end,
            0,
            0,
            None,
        );
        return Ok(());
    }

    let total_u32 = total as u32;
    emit_progress(
        progress_sink,
        import_id,
        "downloading_files",
        pct_start,
        0,
        total_u32,
        None,
    );

    let sem = Arc::new(Semaphore::new(max_concurrent.clamp(1, 16)));
    let completed = Arc::new(AtomicUsize::new(0));
    let mut join_set: JoinSet<RiftResult<String>> = JoinSet::new();

    for file in client_files.iter().cloned() {
        let permit = Arc::clone(&sem)
            .acquire_owned()
            .await
            .map_err(|_| RiftError::Cancelled)?;

        if cancel.load(Ordering::Relaxed) {
            drop(permit);
            join_set.abort_all();
            return Err(RiftError::Cancelled);
        }

        let client = dl_client.clone();
        let dir = instance_dir.to_path_buf();
        let cancel_ref = Arc::clone(cancel);
        let completed_ref = Arc::clone(&completed);
        let sink_ref = progress_sink.clone();
        let imp_id = import_id.to_string();

        join_set.spawn(async move {
            let _permit = permit;
            let res = download_single_mrpack_file(&client, &dir, &file, &cancel_ref).await;
            if let Ok(ref label) = res {
                let done = completed_ref.fetch_add(1, Ordering::SeqCst) + 1;
                let span = (pct_end.saturating_sub(pct_start)) as f64;
                let pct = pct_start + ((done as f64 / total as f64) * span).round() as u8;
                emit_progress(
                    &sink_ref,
                    &imp_id,
                    "downloading_files",
                    pct.min(pct_end),
                    done as u32,
                    total_u32,
                    Some(label.clone()),
                );
            }
            res
        });
    }

    while let Some(res) = join_set.join_next().await {
        match res {
            Ok(Ok(_)) => {}
            Ok(Err(err)) => {
                cancel.store(true, Ordering::SeqCst);
                join_set.abort_all();
                return Err(err);
            }
            Err(join_err) => {
                cancel.store(true, Ordering::SeqCst);
                join_set.abort_all();
                return Err(RiftError::Validation(format!(
                    "modpack download worker failed: {join_err}"
                )));
            }
        }
    }

    Ok(())
}

async fn populate_mod_sources(
    api: &reqwest::Client,
    instance_dir: &Path,
    client_files: &[MrpackFile],
) {
    let mut mod_links: Vec<(String, String, String)> = Vec::new();
    for file in client_files {
        let Ok(rel) = sanitize_relative_path(&file.path) else {
            continue;
        };
        if rel.parent() != Some(Path::new("mods")) {
            continue;
        }
        let Some(file_name) = rel.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !file_name.to_lowercase().ends_with(".jar") {
            continue;
        }
        if let Some((project_id, version_id)) = file
            .downloads
            .iter()
            .find_map(|url| parse_modrinth_cdn_url(url))
        {
            mod_links.push((file_name.to_string(), project_id, version_id));
        }
    }

    if mod_links.is_empty() {
        return;
    }

    let project_ids: Vec<String> = mod_links.iter().map(|(_, pid, _)| pid.clone()).collect();
    let briefs = get_projects_batch(api, &project_ids).await;

    let mods_dir = instance_dir.join("mods");
    let _ = std::fs::create_dir_all(&mods_dir);
    let mut sources = instances::read_mod_sources(&mods_dir);

    for (file_name, project_id, version_id) in mod_links {
        let brief = briefs.get(&project_id);
        sources.insert(
            file_name,
            ModSourceRecord {
                source: "modrinth".to_string(),
                project_id,
                version_id,
                slug: brief.map(|b| b.slug.clone()),
                title: brief.map(|b| b.title.clone()),
                icon_url: brief.and_then(|b| b.icon_url.clone()),
            },
        );
    }

    let _ = instances::write_mod_sources(&mods_dir, &sources);
}

pub(crate) async fn fetch_icon_data_url(client: &reqwest::Client, icon_url: &str) -> Option<String> {
    let trimmed = icon_url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return None;
    }
    let resp = client
        .get(trimmed)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let bytes = resp.bytes().await.ok()?;
    encode_icon_bytes(&bytes, content_type.as_deref().or(Some(trimmed)))
}

#[allow(clippy::too_many_arguments)]
async fn execute_mrpack_import(
    db: &Database,
    paths: &AppPaths,
    mrpack_path: &Path,
    import_id: &str,
    name_override: Option<String>,
    description_override: Option<String>,
    icon_accent: Option<String>,
    icon_data_override: Option<String>,
    mc_options_mode: Option<McOptionsMode>,
    pct_extract: u8,
    pct_dl_start: u8,
    cancel: &Arc<AtomicBool>,
    progress_sink: &Option<ModpackProgressSink>,
) -> RiftResult<Instance> {
    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let mrpack_owned = mrpack_path.to_path_buf();
    let (index, _overrides_count, embedded_icon) =
        tokio::task::spawn_blocking(move || read_mrpack_index_and_icon(&mrpack_owned))
            .await
            .map_err(|e| RiftError::Validation(format!("failed to read modpack: {e}")))??;

    let (mc_version, loader, loader_version) = resolve_dependencies(&index.dependencies)?;
    let client_files: Vec<MrpackFile> = index
        .files
        .into_iter()
        .filter(is_client_file)
        .collect();
    let total_files = client_files.len() as u32;

    let instance_id = Uuid::new_v4().to_string();
    let instance_dir = paths.instance_dir(&instance_id);
    std::fs::create_dir_all(&instance_dir)?;
    let mut dir_guard = CleanupDirGuard::new(instance_dir.clone());

    emit_progress(
        progress_sink,
        import_id,
        "extracting",
        pct_extract,
        0,
        total_files,
        None,
    );

    let mrpack_for_extract = mrpack_path.to_path_buf();
    let dir_for_extract = instance_dir.clone();
    let cancel_for_extract = Arc::clone(cancel);
    tokio::task::spawn_blocking(move || {
        extract_mrpack_overrides(&mrpack_for_extract, &dir_for_extract, &cancel_for_extract)
    })
    .await
    .map_err(|e| RiftError::Validation(format!("failed to extract modpack overrides: {e}")))??;

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let max_concurrent = settings::load_settings(db, paths)
        .map(|s| s.max_concurrent_downloads as usize)
        .unwrap_or(8);

    let dl_client = download_client()?;
    download_mrpack_files(
        &dl_client,
        &instance_dir,
        &client_files,
        max_concurrent,
        import_id,
        pct_dl_start,
        90,
        cancel,
        progress_sink,
    )
    .await?;

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    emit_progress(
        progress_sink,
        import_id,
        "resolving_metadata",
        93,
        total_files,
        total_files,
        None,
    );

    if let Ok(api) = api_client() {
        populate_mod_sources(&api, &instance_dir, &client_files).await;
    }

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    emit_progress(
        progress_sink,
        import_id,
        "finalizing",
        97,
        total_files,
        total_files,
        None,
    );

    let final_name = name_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let trimmed = index.name.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        })
        .unwrap_or_else(|| format!("Modpack {mc_version}"));

    let final_description = description_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            index
                .summary
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });

    let final_icon = icon_data_override
        .filter(|s| !s.trim().is_empty())
        .or(embedded_icon);

    instances::ensure_instance_dirs(&instance_dir)?;

    let created = instances::create_instance_with_id(
        db,
        paths,
        instance_id,
        CreateInstanceInput {
            name: final_name,
            mc_version,
            loader,
            loader_version,
            memory_mb: None,
            icon_accent,
            icon_data: final_icon,
            description: final_description,
            companion_enabled: Some(false),
            mc_options_mode,
        },
    )?;

    dir_guard.disarm();
    emit_progress(
        progress_sink,
        import_id,
        "done",
        100,
        total_files,
        total_files,
        None,
    );

    Ok(created)
}

pub async fn import_mrpack_file(
    db: &Database,
    paths: &AppPaths,
    manager: Arc<ModpackImportManager>,
    input: ImportMrpackInput,
    progress_sink: Option<ModpackProgressSink>,
) -> RiftResult<Instance> {
    let import_id = input.import_id.trim().to_string();
    if import_id.is_empty() {
        return Err(RiftError::Validation("missing import_id".to_string()));
    }
    let cancel = manager.register(&import_id)?;
    let _guard = ImportCancelGuard {
        manager,
        import_id: import_id.clone(),
    };

    emit_progress(&progress_sink, &import_id, "resolving", 4, 0, 0, None);

    execute_mrpack_import(
        db,
        paths,
        Path::new(&input.file_path),
        &import_id,
        input.name,
        input.description,
        input.icon_accent,
        input.icon_data,
        input.mc_options_mode,
        10,
        18,
        &cancel,
        &progress_sink,
    )
    .await
}

pub async fn install_modrinth_modpack(
    db: &Database,
    paths: &AppPaths,
    manager: Arc<ModpackImportManager>,
    input: InstallModrinthModpackInput,
    progress_sink: Option<ModpackProgressSink>,
) -> RiftResult<Instance> {
    let import_id = input.import_id.trim().to_string();
    if import_id.is_empty() {
        return Err(RiftError::Validation("missing import_id".to_string()));
    }
    let cancel = manager.register(&import_id)?;
    let _guard = ImportCancelGuard {
        manager,
        import_id: import_id.clone(),
    };

    emit_progress(&progress_sink, &import_id, "resolving", 3, 0, 0, None);

    let api = api_client()?;
    let dl = download_client()?;

    let target_version = if let Some(vid) = input
        .version_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        get_version_by_id(&api, vid).await?
    } else {
        let loader_opt = match input.loader.as_ref() {
            Some(ModLoader::Vanilla) | None => None,
            other => other,
        };
        let versions = get_modpack_versions(
            &input.project_id,
            input.mc_version.as_deref(),
            loader_opt,
        )
        .await?;
        pick_best_version(&versions).ok_or_else(|| {
            RiftError::NotFound(
                "no compatible Modrinth modpack build found for the selected filters".to_string(),
            )
        })?
    };

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let mrpack_file = pick_primary_mrpack_file(&target_version).ok_or_else(|| {
        RiftError::NotFound(format!(
            "Modrinth modpack version '{}' has no downloadable .mrpack file",
            target_version.version_number
        ))
    })?;

    if mrpack_file.size > MAX_MRPACK_BYTES {
        return Err(RiftError::Validation(
            "modpack archive exceeds maximum supported size".to_string(),
        ));
    }

    // Fetch project details if name/description/icon weren't supplied by caller.
    let mut resolved_name = input
        .name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut resolved_desc = input
        .description
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut resolved_icon_url = input
        .icon_url
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if resolved_name.is_none() || resolved_icon_url.is_none() || resolved_desc.is_none() {
        if let Ok(project) = get_project(&target_version.project_id).await {
            if resolved_name.is_none() {
                resolved_name = Some(project.title);
            }
            if resolved_desc.is_none() && !project.description.trim().is_empty() {
                resolved_desc = Some(project.description);
            }
            if resolved_icon_url.is_none() {
                resolved_icon_url = project.icon_url;
            }
        }
    }

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    emit_progress(
        &progress_sink,
        &import_id,
        "downloading_pack",
        6,
        0,
        0,
        Some(mrpack_file.filename.clone()),
    );

    let pack_sink = progress_sink.clone();
    let pack_import_id = import_id.clone();
    let pack_filename = mrpack_file.filename.clone();
    let on_pack_pct = move |pct: u8| {
        let mapped = 6 + ((pct as u16 * 12) / 100) as u8;
        emit_progress(
            &pack_sink,
            &pack_import_id,
            "downloading_pack",
            mapped,
            0,
            0,
            Some(pack_filename.clone()),
        );
    };

    let mrpack_bytes = download_bytes_with_cancel(
        &dl,
        &mrpack_file.url,
        mrpack_file.size,
        &cancel,
        Some(&on_pack_pct),
    )
    .await?;

    verify_hash_hex(
        &mrpack_bytes,
        mrpack_file.sha512.as_deref(),
        mrpack_file.sha1.as_deref(),
    )?;

    std::fs::create_dir_all(&paths.cache_dir)?;
    let temp_mrpack_path = paths
        .cache_dir
        .join(format!("modpack-{}.mrpack", Uuid::new_v4().simple()));
    let _temp_guard = CleanupFileGuard {
        path: temp_mrpack_path.clone(),
    };
    {
        let mut out = File::create(&temp_mrpack_path)?;
        out.write_all(&mrpack_bytes)?;
        out.flush()?;
    }

    let icon_data = if let Some(ref url) = resolved_icon_url {
        fetch_icon_data_url(&api, url).await
    } else {
        None
    };

    let created = execute_mrpack_import(
        db,
        paths,
        &temp_mrpack_path,
        &import_id,
        resolved_name,
        resolved_desc,
        input.icon_accent,
        icon_data,
        input.mc_options_mode,
        20,
        25,
        &cancel,
        &progress_sink,
    )
    .await?;

    let version_label = if !target_version.version_number.trim().is_empty() {
        target_version.version_number.clone()
    } else {
        target_version.name.clone()
    };

    instances::set_instance_modpack_meta(
        db,
        paths,
        &created.id,
        Some("modrinth"),
        Some(&target_version.project_id),
        Some(&target_version.id),
        Some(&version_label),
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackUpdateInfo {
    pub source: String,
    pub project_id: String,
    pub current_version_id: Option<String>,
    pub current_version_name: Option<String>,
    pub latest_version_id: String,
    pub latest_version_number: String,
    pub latest_version_name: String,
    pub date_published: String,
    pub changelog: Option<String>,
    #[serde(default)]
    pub website_url: Option<String>,
}

pub async fn check_modpack_update(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
) -> RiftResult<Option<ModpackUpdateInfo>> {
    let instance = instances::get_instance(db, paths, instance_id)?;
    let Some(project_id) = instance.modpack_project_id.as_deref() else {
        return Ok(None);
    };

    if instance.modpack_source.as_deref() == Some("curseforge") {
        return crate::curseforge::check_modpack_update(db, &instance).await;
    }

    let loader_opt = match instance.loader {
        ModLoader::Vanilla => None,
        ref other => Some(other),
    };
    let versions = get_modpack_versions(project_id, None, loader_opt).await?;
    let Some(latest) = pick_best_version(&versions) else {
        return Ok(None);
    };

    if instance.modpack_version_id.as_deref() == Some(latest.id.as_str()) {
        return Ok(None);
    }

    Ok(Some(ModpackUpdateInfo {
        source: "modrinth".to_string(),
        project_id: project_id.to_string(),
        current_version_id: instance.modpack_version_id,
        current_version_name: instance.modpack_version_name,
        latest_version_id: latest.id,
        latest_version_number: latest.version_number,
        latest_version_name: latest.name,
        date_published: latest.date_published,
        changelog: latest.changelog,
        website_url: None,
    }))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportMrpackInput {
    pub instance_id: String,
    pub output_path: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub version_id: Option<String>,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default = "default_true_bool")]
    pub include_config: bool,
    #[serde(default = "default_true_bool")]
    pub include_resourcepacks: bool,
    #[serde(default = "default_true_bool")]
    pub include_shaderpacks: bool,
    #[serde(default = "default_true_bool")]
    pub include_options_txt: bool,
    #[serde(default = "default_true_bool")]
    pub include_servers_dat: bool,
    #[serde(default)]
    pub include_saves: bool,
    /// When false, skips contacting Modrinth API (used in offline exports or tests).
    #[serde(default = "default_true_bool")]
    pub resolve_modrinth_links: bool,
}

fn default_true_bool() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportMrpackResult {
    pub output_path: String,
    pub modrinth_files_count: usize,
    pub override_files_count: usize,
    pub total_size_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportIndexJson {
    format_version: u32,
    game: String,
    version_id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    summary: Option<String>,
    files: Vec<ExportIndexFile>,
    dependencies: HashMap<String, String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportIndexFile {
    path: String,
    hashes: HashMap<String, String>,
    env: ExportFileEnv,
    downloads: Vec<String>,
    file_size: u64,
}

#[derive(Debug, Serialize)]
struct ExportFileEnv {
    client: String,
    server: String,
}

fn collect_files_in_dir(
    root: &Path,
    rel_prefix: &str,
    out: &mut Vec<(PathBuf, String)>,
) -> RiftResult<()> {
    if !root.is_dir() {
        return Ok(());
    }
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with(".rift-") || name_str == ".DS_Store" || name_str.ends_with(".part")
        {
            continue;
        }
        let path = entry.path();
        let rel = if rel_prefix.is_empty() {
            name_str.to_string()
        } else {
            format!("{rel_prefix}/{name_str}")
        };
        if path.is_dir() {
            collect_files_in_dir(&path, &rel, out)?;
        } else if path.is_file() {
            out.push((path, rel));
        }
    }
    Ok(())
}

fn decode_data_url_image(data_url: &str) -> Option<(String, Vec<u8>)> {
    let (header, b64) = data_url.split_once("base64,")?;
    let ext = if header.contains("image/webp") {
        "webp"
    } else if header.contains("image/jpeg") || header.contains("image/jpg") {
        "jpg"
    } else {
        "png"
    };
    let bytes = BASE64_STANDARD.decode(b64.trim()).ok()?;
    Some((format!("icon.{ext}"), bytes))
}

pub async fn export_instance_mrpack(
    db: &Database,
    paths: &AppPaths,
    input: ExportMrpackInput,
) -> RiftResult<ExportMrpackResult> {
    export_instance_mrpack_with_timeout(db, paths, input, None).await
}

async fn export_instance_mrpack_with_timeout(
    db: &Database,
    paths: &AppPaths,
    input: ExportMrpackInput,
    network_timeout: Option<Duration>,
) -> RiftResult<ExportMrpackResult> {
    let instance = instances::get_instance(db, paths, &input.instance_id)?;
    let instance_dir = paths.instance_dir(&instance.id);
    if !instance_dir.is_dir() {
        return Err(RiftError::NotFound(format!(
            "Instance directory not found for '{}'",
            instance.name
        )));
    }

    let output_path = PathBuf::from(input.output_path.trim());
    if output_path.as_os_str().is_empty() {
        return Err(RiftError::Validation("output path cannot be empty".to_string()));
    }

    // 1. Collect candidate Modrinth-indexable content files (enabled mods, plus optional zip resourcepacks/shaderpacks)
    let mut indexable_files: Vec<(PathBuf, String)> = Vec::new();
    let mods_dir = instance_dir.join("mods");
    if mods_dir.is_dir() {
        for entry in std::fs::read_dir(&mods_dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(fname) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if fname.ends_with(".jar") && !fname.starts_with('.') {
                indexable_files.push((path, format!("mods/{fname}")));
            }
        }
    }

    if input.include_resourcepacks {
        let rp_dir = instance_dir.join("resourcepacks");
        if rp_dir.is_dir() {
            for entry in std::fs::read_dir(&rp_dir)? {
                let entry = entry?;
                let path = entry.path();
                let Some(fname) = entry.file_name().to_str().map(str::to_string) else {
                    continue;
                };
                if path.is_file() && fname.to_lowercase().ends_with(".zip") && !fname.starts_with('.')
                {
                    indexable_files.push((path, format!("resourcepacks/{fname}")));
                }
            }
        }
    }

    if input.include_shaderpacks {
        let sp_dir = instance_dir.join("shaderpacks");
        if sp_dir.is_dir() {
            for entry in std::fs::read_dir(&sp_dir)? {
                let entry = entry?;
                let path = entry.path();
                let Some(fname) = entry.file_name().to_str().map(str::to_string) else {
                    continue;
                };
                if path.is_file() && fname.to_lowercase().ends_with(".zip") && !fname.starts_with('.')
                {
                    indexable_files.push((path, format!("shaderpacks/{fname}")));
                }
            }
        }
    }

    // Hash all indexable files in blocking pool
    let files_for_hash = indexable_files.clone();
    let hashed_files: Vec<(PathBuf, String, String, String, u64)> =
        tokio::task::spawn_blocking(move || -> RiftResult<_> {
            let mut out = Vec::with_capacity(files_for_hash.len());
            for (path, rel) in files_for_hash {
                let size = std::fs::metadata(&path)?.len();
                let (sha1, sha512) = compute_file_sha1_and_sha512(&path)?;
                out.push((path, rel, sha1, sha512, size));
            }
            Ok(out)
        })
        .await
        .map_err(|e| RiftError::Validation(format!("Failed hashing pack files: {e}")))??;

    // Resolve Modrinth CDN links by SHA-1 in batch
    let sha1_lookup: HashMap<String, ModrinthVersion> =
        if input.resolve_modrinth_links && !hashed_files.is_empty() {
            let hashes: Vec<String> = hashed_files.iter().map(|(_, _, h, _, _)| h.clone()).collect();
            if let Ok(api) = api_client() {
                if let Some(limit) = network_timeout {
                    tokio::time::timeout(limit, lookup_version_files_by_sha1(&api, &hashes))
                        .await
                        .unwrap_or_default()
                } else {
                    lookup_version_files_by_sha1(&api, &hashes).await
                }
            } else {
                HashMap::new()
            }
        } else {
            HashMap::new()
        };

    let mut manifest_files: Vec<ExportIndexFile> = Vec::new();
    let mut override_entries: Vec<(PathBuf, String)> = Vec::new();

    for (path, rel, sha1, sha512, size) in hashed_files {
        if let Some(ver) = sha1_lookup.get(&sha1) {
            if let Some(matched_file) = ver.files.iter().find(|f| {
                f.sha1
                    .as_deref()
                    .is_some_and(|h| h.eq_ignore_ascii_case(&sha1))
            }) {
                let mut hashes = HashMap::new();
                hashes.insert("sha1".to_string(), sha1);
                hashes.insert("sha512".to_string(), sha512);
                manifest_files.push(ExportIndexFile {
                    path: rel,
                    hashes,
                    env: ExportFileEnv {
                        client: "required".to_string(),
                        server: "optional".to_string(),
                    },
                    downloads: vec![matched_file.url.clone()],
                    file_size: size,
                });
                continue;
            }
        }
        // Not available on Modrinth CDN -> bundle into overrides/
        override_entries.push((path, rel));
    }

    // Add directory-based resourcepacks / shaderpacks & shader configs into overrides
    if input.include_resourcepacks {
        let rp_dir = instance_dir.join("resourcepacks");
        if rp_dir.is_dir() {
            for entry in std::fs::read_dir(&rp_dir)? {
                let entry = entry?;
                let p = entry.path();
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with(".rift-") || name == ".DS_Store" {
                    continue;
                }
                if p.is_dir() {
                    collect_files_in_dir(&p, &format!("resourcepacks/{name}"), &mut override_entries)?;
                }
            }
        }
    }
    if input.include_shaderpacks {
        let sp_dir = instance_dir.join("shaderpacks");
        if sp_dir.is_dir() {
            for entry in std::fs::read_dir(&sp_dir)? {
                let entry = entry?;
                let p = entry.path();
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with(".rift-") || name == ".DS_Store" {
                    continue;
                }
                if p.is_dir() {
                    collect_files_in_dir(&p, &format!("shaderpacks/{name}"), &mut override_entries)?;
                } else if p.is_file() && name.to_lowercase().ends_with(".txt") {
                    override_entries.push((p, format!("shaderpacks/{name}")));
                }
            }
        }
    }

    if input.include_config {
        collect_files_in_dir(&instance_dir.join("config"), "config", &mut override_entries)?;
    }
    if input.include_options_txt {
        let opt = instance_dir.join("options.txt");
        if opt.is_file() {
            override_entries.push((opt, "options.txt".to_string()));
        }
    }
    if input.include_servers_dat {
        let srv = instance_dir.join("servers.dat");
        if srv.is_file() {
            override_entries.push((srv, "servers.dat".to_string()));
        }
    }
    if input.include_saves {
        collect_files_in_dir(&instance_dir.join("saves"), "saves", &mut override_entries)?;
    }

    // Build dependencies map
    let mut dependencies: HashMap<String, String> = HashMap::new();
    dependencies.insert("minecraft".to_string(), instance.mc_version.clone());

    if !matches!(instance.loader, ModLoader::Vanilla) {
        let loader_ver = match instance
            .loader_version
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(v) => Some(v.to_string()),
            None if input.resolve_modrinth_links => {
                let available = if let Some(limit) = network_timeout {
                    tokio::time::timeout(
                        limit,
                        minecraft::fetch_loader_versions(paths, &instance.loader, &instance.mc_version),
                    )
                    .await
                    .unwrap_or_default()
                } else {
                    minecraft::fetch_loader_versions(paths, &instance.loader, &instance.mc_version)
                        .await
                };
                available
                    .iter()
                    .find(|v| v.stable)
                    .or_else(|| available.first())
                    .map(|v| v.version.clone())
            }
            None => None,
        };
        if let Some(lv) = loader_ver {
            let key = match instance.loader {
                ModLoader::Fabric => "fabric-loader",
                ModLoader::Quilt => "quilt-loader",
                ModLoader::NeoForge => "neoforge",
                ModLoader::Forge => "forge",
                ModLoader::Vanilla => "",
            };
            if !key.is_empty() {
                dependencies.insert(key.to_string(), lv);
            }
        }
    }

    let pack_name = input
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&instance.name)
        .to_string();
    let version_id = input
        .version_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("1.0.0")
        .to_string();
    let summary = input
        .summary
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| instance.description.clone());

    let modrinth_files_count = manifest_files.len();
    let override_files_count = override_entries.len();

    let index = ExportIndexJson {
        format_version: 1,
        game: "minecraft".to_string(),
        version_id,
        name: pack_name,
        summary,
        files: manifest_files,
        dependencies,
    };
    let index_bytes = serde_json::to_vec_pretty(&index)?;
    let icon_payload = instance
        .icon_data
        .as_deref()
        .and_then(decode_data_url_image);

    let out_path_clone = output_path.clone();
    let total_size_bytes = tokio::task::spawn_blocking(move || -> RiftResult<u64> {
        if let Some(parent) = out_path_clone.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let file = File::create(&out_path_clone)?;
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        zip.start_file("modrinth.index.json", opts)
            .map_err(|e| RiftError::Validation(format!("Failed writing mrpack index: {e}")))?;
        zip.write_all(&index_bytes)?;

        if let Some((icon_name, icon_bytes)) = icon_payload {
            zip.start_file(icon_name, opts)
                .map_err(|e| RiftError::Validation(format!("Failed writing mrpack icon: {e}")))?;
            zip.write_all(&icon_bytes)?;
        }

        for (src_path, rel_path) in override_entries {
            let zip_path = format!("overrides/{rel_path}");
            zip.start_file(&zip_path, opts)
                .map_err(|e| RiftError::Validation(format!("Failed writing override '{rel_path}': {e}")))?;
            let mut src = File::open(&src_path)?;
            std::io::copy(&mut src, &mut zip)?;
        }

        zip.finish()
            .map_err(|e| RiftError::Validation(format!("Failed finalizing .mrpack archive: {e}")))?;
        Ok(std::fs::metadata(&out_path_clone)?.len())
    })
    .await
    .map_err(|e| RiftError::Validation(format!("Export task failed: {e}")))??;

    Ok(ExportMrpackResult {
        output_path: output_path.to_string_lossy().to_string(),
        modrinth_files_count,
        override_files_count,
        total_size_bytes,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedDragExport {
    pub file_path: String,
    pub file_name: String,
    pub total_size_bytes: u64,
    pub cached: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct DragExportMeta {
    fingerprint: String,
    file_name: String,
    total_size_bytes: u64,
}

fn sanitize_mrpack_filename(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut prev_space_or_dash = false;
    for ch in raw.trim().chars() {
        let forbidden = matches!(
            ch,
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'
        ) || ch.is_control();
        if forbidden {
            if !prev_space_or_dash && !cleaned.is_empty() {
                cleaned.push('-');
                prev_space_or_dash = true;
            }
        } else if ch.is_whitespace() {
            if !prev_space_or_dash && !cleaned.is_empty() {
                cleaned.push(' ');
                prev_space_or_dash = true;
            }
        } else {
            cleaned.push(ch);
            prev_space_or_dash = false;
        }
        if cleaned.chars().count() >= 72 {
            break;
        }
    }
    let trimmed = cleaned.trim_matches(|c: char| c.is_whitespace() || c == '.' || c == '-');
    let stem = if trimmed.is_empty() {
        "modpack"
    } else {
        trimmed
    };
    format!("{stem}.mrpack")
}

fn hash_dir_entries_fingerprint(hasher: &mut Sha1, root: &Path, prefix: &str, only_jar: bool) {
    if !root.is_dir() {
        return;
    }
    let mut items: Vec<(String, u64, u64)> = Vec::new();
    if only_jar {
        if let Ok(entries) = std::fs::read_dir(root) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(fname) = entry.file_name().to_str().map(str::to_string) else {
                    continue;
                };
                if !fname.ends_with(".jar") || fname.starts_with('.') {
                    continue;
                }
                if let Ok(meta) = entry.metadata() {
                    let mtime = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    items.push((format!("{prefix}/{fname}"), meta.len(), mtime));
                }
            }
        }
    } else {
        let mut files = Vec::new();
        let _ = collect_files_in_dir(root, prefix, &mut files);
        for (path, rel) in files {
            if let Ok(meta) = std::fs::metadata(&path) {
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                items.push((rel, meta.len(), mtime));
            }
        }
    }
    items.sort_by(|a, b| a.0.cmp(&b.0));
    for (rel, len, mtime) in items {
        hasher.update(rel.as_bytes());
        hasher.update(b":");
        hasher.update(len.to_le_bytes());
        hasher.update(mtime.to_le_bytes());
    }
}

fn compute_drag_export_fingerprint(instance: &instances::Instance, instance_dir: &Path) -> String {
    let mut hasher = Sha1::new();
    hasher.update(b"drag-export-v1|");
    hasher.update(instance.name.as_bytes());
    hasher.update(b"|");
    hasher.update(instance.mc_version.as_bytes());
    hasher.update(b"|");
    hasher.update(instance.loader.as_str().as_bytes());
    hasher.update(b"|");
    if let Some(lv) = instance.loader_version.as_deref() {
        hasher.update(lv.as_bytes());
    }
    hasher.update(b"|");
    if let Some(desc) = instance.description.as_deref() {
        hasher.update(desc.as_bytes());
    }
    hasher.update(b"|");
    if let Some(icon) = instance.icon_data.as_deref() {
        hasher.update(icon.as_bytes());
    }
    hash_dir_entries_fingerprint(&mut hasher, &instance_dir.join("mods"), "mods", true);
    hash_dir_entries_fingerprint(&mut hasher, &instance_dir.join("config"), "config", false);
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Prepares (or reuses a cached) `.mrpack` archive inside Rift's cache directory
/// for native OS drag-and-drop export out of the application window.
pub async fn prepare_instance_drag_export(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
) -> RiftResult<PreparedDragExport> {
    let instance = instances::get_instance(db, paths, instance_id)?;
    let instance_dir = paths.instance_dir(&instance.id);
    if !instance_dir.is_dir() {
        return Err(RiftError::NotFound(format!(
            "Instance directory not found for '{}'",
            instance.name
        )));
    }

    let file_name = sanitize_mrpack_filename(&instance.name);
    let cache_dir = paths.cache_dir.join("drag-exports").join(&instance.id);
    let final_path = cache_dir.join(&file_name);
    let meta_path = cache_dir.join("meta.json");

    let inst_clone = instance.clone();
    let dir_clone = instance_dir.clone();
    let fingerprint = tokio::task::spawn_blocking(move || {
        compute_drag_export_fingerprint(&inst_clone, &dir_clone)
    })
    .await
    .map_err(|e| RiftError::Validation(format!("Failed computing export fingerprint: {e}")))?;

    if let Ok(raw_meta) = std::fs::read_to_string(&meta_path) {
        if let Ok(meta) = serde_json::from_str::<DragExportMeta>(&raw_meta) {
            if meta.fingerprint == fingerprint
                && meta.file_name == file_name
                && final_path.is_file()
            {
                return Ok(PreparedDragExport {
                    file_path: final_path.to_string_lossy().to_string(),
                    file_name,
                    total_size_bytes: meta.total_size_bytes,
                    cached: true,
                });
            }
        }
    }

    std::fs::create_dir_all(&cache_dir)?;
    let tmp_path = cache_dir.join(format!(".tmp-{}.mrpack", Uuid::new_v4()));

    let export_result = export_instance_mrpack_with_timeout(
        db,
        paths,
        ExportMrpackInput {
            instance_id: instance.id.clone(),
            output_path: tmp_path.to_string_lossy().to_string(),
            name: Some(instance.name.clone()),
            version_id: Some("1.0.0".to_string()),
            summary: instance.description.clone(),
            include_config: true,
            include_resourcepacks: false,
            include_shaderpacks: false,
            include_options_txt: false,
            include_servers_dat: false,
            include_saves: false,
            resolve_modrinth_links: true,
        },
        Some(Duration::from_millis(3500)),
    )
    .await;

    let res = match export_result {
        Ok(res) => res,
        Err(err) => {
            let _ = std::fs::remove_file(&tmp_path);
            return Err(err);
        }
    };

    // Clean up any stale renamed `.mrpack` files for this instance
    if let Ok(entries) = std::fs::read_dir(&cache_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p != tmp_path
                && p.extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("mrpack"))
            {
                let _ = std::fs::remove_file(&p);
            }
        }
    }

    std::fs::rename(&tmp_path, &final_path)?;

    let meta = DragExportMeta {
        fingerprint,
        file_name: file_name.clone(),
        total_size_bytes: res.total_size_bytes,
    };
    if let Ok(serialized) = serde_json::to_string(&meta) {
        let _ = std::fs::write(&meta_path, serialized);
    }

    Ok(PreparedDragExport {
        file_path: final_path.to_string_lossy().to_string(),
        file_name,
        total_size_bytes: res.total_size_bytes,
        cached: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modrinth::{build_search_facets_for_type, ModrinthSearchParams};
    use crate::RiftCore;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn create_sample_mrpack(path: &Path) {
        let file = File::create(path).expect("create temp mrpack");
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default();

        let index_json = serde_json::json!({
            "formatVersion": 1,
            "game": "minecraft",
            "versionId": "2.1.0",
            "name": "Test Optimized Pack",
            "summary": "Fast client pack",
            "files": [
                {
                    "path": "mods/server-only.jar",
                    "hashes": { "sha1": "deadbeef" },
                    "env": { "client": "unsupported", "server": "required" },
                    "downloads": ["https://cdn.modrinth.com/data/AAA/versions/BBB/server-only.jar"],
                    "fileSize": 9999
                }
            ],
            "dependencies": {
                "minecraft": "1.21.4",
                "fabric-loader": "0.16.10"
            }
        });

        zip.start_file("modrinth.index.json", opts).unwrap();
        zip.write_all(index_json.to_string().as_bytes()).unwrap();

        zip.start_file("overrides/config/example.toml", opts)
            .unwrap();
        zip.write_all(b"fps = true\n").unwrap();

        zip.start_file("overrides/options.txt", opts).unwrap();
        zip.write_all(b"fov:70\n").unwrap();

        // Client override must take precedence over generic override
        zip.start_file("client-overrides/options.txt", opts)
            .unwrap();
        zip.write_all(b"fov:90\n").unwrap();

        // Server override must NOT be extracted
        zip.start_file("server-overrides/server.properties", opts)
            .unwrap();
        zip.write_all(b"online-mode=true\n").unwrap();

        // Minimal valid PNG header for embedded icon detection
        zip.start_file("icon.png", opts).unwrap();
        zip.write_all(b"\x89PNG\r\n\x1a\nfake-png-body").unwrap();

        zip.finish().unwrap();
    }

    #[test]
    fn resolve_dependencies_detects_all_loaders() {
        let mut deps = HashMap::new();
        deps.insert("minecraft".to_string(), "1.21.4".to_string());
        deps.insert("fabric-loader".to_string(), "0.16.10".to_string());
        let (mc, loader, lv) = resolve_dependencies(&deps).unwrap();
        assert_eq!(mc, "1.21.4");
        assert_eq!(loader, ModLoader::Fabric);
        assert_eq!(lv.as_deref(), Some("0.16.10"));

        let mut quilt = HashMap::new();
        quilt.insert("minecraft".to_string(), "1.20.1".to_string());
        quilt.insert("quilt-loader".to_string(), "0.26.4".to_string());
        let (_, l, v) = resolve_dependencies(&quilt).unwrap();
        assert_eq!(l, ModLoader::Quilt);
        assert_eq!(v.as_deref(), Some("0.26.4"));

        let mut neo = HashMap::new();
        neo.insert("minecraft".to_string(), "1.21.1".to_string());
        neo.insert("neoforge".to_string(), "21.1.72".to_string());
        let (_, l, v) = resolve_dependencies(&neo).unwrap();
        assert_eq!(l, ModLoader::NeoForge);
        assert_eq!(v.as_deref(), Some("21.1.72"));

        let mut forge = HashMap::new();
        forge.insert("minecraft".to_string(), "1.20.1".to_string());
        forge.insert("forge".to_string(), "47.3.0".to_string());
        let (_, l, v) = resolve_dependencies(&forge).unwrap();
        assert_eq!(l, ModLoader::Forge);
        assert_eq!(v.as_deref(), Some("47.3.0"));

        let mut vanilla = HashMap::new();
        vanilla.insert("minecraft".to_string(), "1.21.4".to_string());
        let (_, l, v) = resolve_dependencies(&vanilla).unwrap();
        assert_eq!(l, ModLoader::Vanilla);
        assert!(v.is_none());

        assert!(resolve_dependencies(&HashMap::new()).is_err());
    }

    #[test]
    fn sanitize_relative_path_blocks_traversal() {
        assert_eq!(
            sanitize_relative_path("mods/sodium-0.6.jar").unwrap(),
            PathBuf::from("mods").join("sodium-0.6.jar")
        );
        assert_eq!(
            sanitize_relative_path(r"config\sub\test.json").unwrap(),
            PathBuf::from("config").join("sub").join("test.json")
        );
        assert!(sanitize_relative_path("../escape.jar").is_err());
        assert!(sanitize_relative_path("mods/../../escape.jar").is_err());
        assert!(sanitize_relative_path("/etc/passwd").is_err());
        assert!(sanitize_relative_path(r"C:\Windows\evil.dll").is_err());
        assert!(sanitize_relative_path("").is_err());
    }

    #[test]
    fn parses_modrinth_cdn_urls() {
        assert_eq!(
            parse_modrinth_cdn_url(
                "https://cdn.modrinth.com/data/AANobbMI/versions/u1234567/sodium-fabric-0.6.jar"
            ),
            Some(("AANobbMI".to_string(), "u1234567".to_string()))
        );
        assert_eq!(
            parse_modrinth_cdn_url("https://example.com/custom.jar"),
            None
        );
    }

    #[test]
    fn modpack_facets_use_exact_quilt_and_modpack_type() {
        let params = ModrinthSearchParams {
            query: "optimized".to_string(),
            mc_version: Some("1.21.1".to_string()),
            loader: Some(ModLoader::Quilt),
            categories: vec!["optimization".to_string()],
            sort: None,
            offset: 0,
            limit: 20,
        };
        let facets = build_search_facets_for_type(&params, "modpack");
        assert_eq!(
            facets,
            r#"[["project_type:modpack"],["versions:1.21.1"],["categories:quilt"],["categories:optimization"]]"#
        );
    }

    #[tokio::test]
    async fn inspect_and_import_mrpack_end_to_end() {
        let temp_root = std::env::temp_dir().join(format!("rift-mrpack-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_root).unwrap();
        let mrpack_path = temp_root.join("sample.mrpack");
        create_sample_mrpack(&mrpack_path);

        let info = inspect_mrpack(&mrpack_path).expect("inspect mrpack");
        assert_eq!(info.name, "Test Optimized Pack");
        assert_eq!(info.version_id, "2.1.0");
        assert_eq!(info.mc_version, "1.21.4");
        assert_eq!(info.loader, ModLoader::Fabric);
        assert_eq!(info.loader_version.as_deref(), Some("0.16.10"));
        // Server-only file excluded from client file count!
        assert_eq!(info.file_count, 0);
        assert_eq!(info.overrides_count, 3);
        assert!(info
            .icon_data
            .as_deref()
            .unwrap_or("")
            .starts_with("data:image/png;base64,"));

        let core = RiftCore::init(temp_root.join("data")).expect("init core");
        let created = import_mrpack_file(
            &core.db,
            &core.paths,
            Arc::clone(&core.modpack_imports),
            ImportMrpackInput {
                import_id: "test-import-1".to_string(),
                file_path: mrpack_path.to_string_lossy().to_string(),
                name: Some("My Imported Pack".to_string()),
                description: None,
                icon_accent: None,
                icon_data: None,
                mc_options_mode: None,
            },
            None,
        )
        .await
        .expect("import mrpack");

        assert_eq!(created.name, "My Imported Pack");
        assert_eq!(created.mc_version, "1.21.4");
        assert_eq!(created.loader, ModLoader::Fabric);
        assert_eq!(created.loader_version.as_deref(), Some("0.16.10"));
        assert_eq!(created.description.as_deref(), Some("Fast client pack"));
        assert!(created.icon_data.is_some());

        let inst_dir = PathBuf::from(&created.path);
        assert_eq!(
            std::fs::read_to_string(inst_dir.join("config/example.toml")).unwrap(),
            "fps = true\n"
        );
        // client-overrides/options.txt overwrote overrides/options.txt
        assert_eq!(
            std::fs::read_to_string(inst_dir.join("options.txt")).unwrap(),
            "fov:90\n"
        );
        // server-overrides was NOT extracted
        assert!(!inst_dir.join("server.properties").exists());

        // Export the imported instance back to .mrpack and verify inspect_mrpack roundtrip
        let exported_path = temp_root.join("exported.mrpack");
        let export_res = export_instance_mrpack(
            &core.db,
            &core.paths,
            ExportMrpackInput {
                instance_id: created.id.clone(),
                output_path: exported_path.to_string_lossy().to_string(),
                name: Some("Exported Test Pack".to_string()),
                version_id: Some("1.2.3".to_string()),
                summary: Some("Roundtrip test".to_string()),
                include_config: true,
                include_resourcepacks: true,
                include_shaderpacks: true,
                include_options_txt: true,
                include_servers_dat: true,
                include_saves: false,
                resolve_modrinth_links: false,
            },
        )
        .await
        .expect("export mrpack");
        assert!(export_res.total_size_bytes > 0);
        assert!(export_res.override_files_count >= 2);

        let inspected = inspect_mrpack(&exported_path).expect("inspect exported mrpack");
        assert_eq!(inspected.name, "Exported Test Pack");
        assert_eq!(inspected.version_id, "1.2.3");
        assert_eq!(inspected.mc_version, "1.21.4");
        assert_eq!(inspected.loader, ModLoader::Fabric);
        assert_eq!(inspected.loader_version.as_deref(), Some("0.16.10"));

        let _ = std::fs::remove_dir_all(&temp_root);
    }

    #[tokio::test]
    async fn prepare_drag_export_caches_and_invalidates_on_change() {
        assert_eq!(
            sanitize_mrpack_filename("Выживание: 1.21/4"),
            "Выживание-1.21-4.mrpack"
        );
        assert_eq!(sanitize_mrpack_filename("   ...  "), "modpack.mrpack");

        let temp_root =
            std::env::temp_dir().join(format!("rift-drag-export-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_root).unwrap();
        let core = crate::RiftCore::init(temp_root.join("data")).unwrap();

        let created = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "Drag Pack 1.21".to_string(),
                mc_version: "1.21.4".to_string(),
                loader: ModLoader::Vanilla,
                loader_version: None,
                memory_mb: None,
                icon_accent: None,
                icon_data: None,
                description: None,
                companion_enabled: None,
                mc_options_mode: Some(McOptionsMode::Off),
            },
        )
        .unwrap();

        let first = prepare_instance_drag_export(&core.db, &core.paths, &created.id)
            .await
            .expect("first drag export");
        assert!(!first.cached);
        assert_eq!(first.file_name, "Drag Pack 1.21.mrpack");
        assert!(PathBuf::from(&first.file_path).is_file());
        assert!(first.total_size_bytes > 0);

        let second = prepare_instance_drag_export(&core.db, &core.paths, &created.id)
            .await
            .expect("cached drag export");
        assert!(second.cached);
        assert_eq!(second.file_path, first.file_path);

        // Mutating a config file invalidates the fingerprint and rebuilds the archive
        std::fs::write(
            PathBuf::from(&created.path).join("config/test.toml"),
            "enabled = true\n",
        )
        .unwrap();
        let third = prepare_instance_drag_export(&core.db, &core.paths, &created.id)
            .await
            .expect("rebuilt drag export");
        assert!(!third.cached);

        let _ = std::fs::remove_dir_all(&temp_root);
    }
}
