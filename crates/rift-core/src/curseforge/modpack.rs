use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use uuid::Uuid;
use zip::ZipArchive;

use crate::curseforge::{
    cf_api_client, fetch_cf_files, get_files_batch, get_mods_batch, get_raw_file, get_raw_mod,
    mod_loader_to_cf_id, parse_cf_mod_id, pick_best_cf_file, require_api_key,
    resolve_file_download_url, verify_cf_hashes, RawCfFile, RawCfMod, CLASS_RESOURCEPACKS,
    CLASS_SHADERS,
};
use crate::error::{RiftError, RiftResult};
use crate::instances::{self, CreateInstanceInput, Instance, ModLoader, ModSourceRecord};
use crate::mc_options::McOptionsMode;
use crate::modrinth::modpack::{
    download_bytes_with_cancel, encode_icon_bytes, fetch_icon_data_url, inspect_mrpack,
    sanitize_relative_path, ModpackImportManager, ModpackImportProgress, ModpackProgressSink,
    MrpackInspectInfo,
};
use crate::modrinth::{
    clean_opt_url, download_client, read_pack_sources, sanitize_jar_filename, write_pack_sources,
    RESOURCEPACK_SOURCES_MANIFEST, SHADERPACK_SOURCES_MANIFEST,
};
use crate::settings;
use crate::storage::{AppPaths, Database};

const MAX_MANIFEST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ICON_BYTES: usize = 512 * 1024;
const MAX_MODPACK_ZIP_BYTES: u64 = 512 * 1024 * 1024;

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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurseForgeManifest {
    pub minecraft: CurseForgeManifestMinecraft,
    #[serde(default)]
    pub manifest_type: String,
    #[serde(default)]
    pub manifest_version: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub files: Vec<CurseForgeManifestFile>,
    #[serde(default)]
    pub overrides: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurseForgeManifestMinecraft {
    pub version: String,
    #[serde(default)]
    pub mod_loaders: Vec<CurseForgeManifestLoader>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurseForgeManifestLoader {
    pub id: String,
    #[serde(default)]
    pub primary: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CurseForgeManifestFile {
    #[serde(rename = "projectID", alias = "projectId")]
    pub project_id: u64,
    #[serde(rename = "fileID", alias = "fileId")]
    pub file_id: u64,
    #[serde(default = "default_required")]
    pub required: bool,
}

fn default_required() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCurseForgeZipInput {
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
pub struct InstallCurseForgeModpackInput {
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

pub fn parse_curseforge_loader(loaders: &[CurseForgeManifestLoader]) -> (ModLoader, Option<String>) {
    let chosen = loaders
        .iter()
        .find(|l| l.primary)
        .or_else(|| loaders.first());

    let Some(entry) = chosen else {
        return (ModLoader::Vanilla, None);
    };

    let raw = entry.id.trim();
    let lower = raw.to_lowercase();
    if let Some(ver) = lower.strip_prefix("neoforge-") {
        let exact = raw[raw.len() - ver.len()..].trim();
        return (
            ModLoader::NeoForge,
            (!exact.is_empty()).then(|| exact.to_string()),
        );
    }
    if let Some(ver) = lower.strip_prefix("forge-") {
        let exact = raw[raw.len() - ver.len()..].trim();
        return (
            ModLoader::Forge,
            (!exact.is_empty()).then(|| exact.to_string()),
        );
    }
    if let Some(ver) = lower.strip_prefix("fabric-") {
        let exact = raw[raw.len() - ver.len()..].trim();
        return (
            ModLoader::Fabric,
            (!exact.is_empty()).then(|| exact.to_string()),
        );
    }
    if let Some(ver) = lower.strip_prefix("quilt-") {
        let exact = raw[raw.len() - ver.len()..].trim();
        return (
            ModLoader::Quilt,
            (!exact.is_empty()).then(|| exact.to_string()),
        );
    }

    (ModLoader::Vanilla, None)
}

fn overrides_prefix(manifest: &CurseForgeManifest) -> String {
    let raw = manifest
        .overrides
        .as_deref()
        .unwrap_or("overrides")
        .replace('\\', "/");
    let trimmed = raw.trim().trim_matches('/');
    if trimmed.is_empty() {
        "overrides/".to_string()
    } else {
        format!("{trimmed}/")
    }
}

fn read_curseforge_manifest_and_icon(
    file_path: &Path,
) -> RiftResult<(CurseForgeManifest, usize, Option<String>)> {
    if !file_path.is_file() {
        return Err(RiftError::NotFound(format!(
            "modpack file not found: '{}'",
            file_path.display()
        )));
    }

    let file = File::open(file_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| RiftError::Validation(format!("invalid CurseForge modpack archive: {e}")))?;

    let manifest: CurseForgeManifest = {
        let entry = archive.by_name("manifest.json").map_err(|_| {
            RiftError::Validation(
                "not a valid CurseForge modpack: missing manifest.json".to_string(),
            )
        })?;
        let mut raw = Vec::new();
        entry.take(MAX_MANIFEST_BYTES).read_to_end(&mut raw)?;
        serde_json::from_slice(&raw).map_err(|e| {
            RiftError::Validation(format!("failed to parse CurseForge manifest.json: {e}"))
        })?
    };

    if !manifest.manifest_type.is_empty()
        && !manifest
            .manifest_type
            .eq_ignore_ascii_case("minecraftModpack")
    {
        return Err(RiftError::Validation(format!(
            "unsupported CurseForge manifestType '{}'",
            manifest.manifest_type
        )));
    }
    if manifest.minecraft.version.trim().is_empty() {
        return Err(RiftError::Validation(
            "CurseForge manifest.json is missing minecraft.version".to_string(),
        ));
    }

    let prefix = overrides_prefix(&manifest);
    let mut overrides_count = 0usize;
    let mut icon_entry: Option<(usize, String)> = None;

    for i in 0..archive.len() {
        let Ok(entry) = archive.by_index(i) else {
            continue;
        };
        if entry.is_dir() {
            continue;
        }
        let norm = entry.name().replace('\\', "/");
        if norm.starts_with(&prefix) && !norm.ends_with('/') {
            overrides_count += 1;
        } else if icon_entry.is_none()
            && matches!(
                norm.to_lowercase().as_str(),
                "icon.png" | "icon.webp" | "icon.jpg" | "icon.jpeg"
            )
        {
            icon_entry = Some((i, norm));
        }
    }

    let icon_data = if let Some((idx, icon_name)) = icon_entry {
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

    Ok((manifest, overrides_count, icon_data))
}

pub fn inspect_curseforge_zip(file_path: &Path) -> RiftResult<MrpackInspectInfo> {
    let (manifest, overrides_count, icon_data) = read_curseforge_manifest_and_icon(file_path)?;
    let (loader, loader_version) = parse_curseforge_loader(&manifest.minecraft.mod_loaders);

    let name = {
        let trimmed = manifest.name.trim();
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

    let summary = {
        let author = manifest.author.trim();
        if author.is_empty() {
            None
        } else {
            Some(format!("by {author}"))
        }
    };

    Ok(MrpackInspectInfo {
        format: "curseforge".to_string(),
        file_path: file_path.to_string_lossy().to_string(),
        name,
        version_id: manifest.version,
        summary,
        mc_version: manifest.minecraft.version.trim().to_string(),
        loader,
        loader_version,
        file_count: manifest.files.len(),
        total_download_bytes: 0,
        overrides_count,
        icon_data,
    })
}

/// Auto-detects whether a local archive is a Modrinth `.mrpack` or CurseForge `.zip` modpack.
pub fn inspect_modpack_archive(file_path: &Path) -> RiftResult<MrpackInspectInfo> {
    if !file_path.is_file() {
        return Err(RiftError::NotFound(format!(
            "modpack file not found: '{}'",
            file_path.display()
        )));
    }
    let file = File::open(file_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| RiftError::Validation(format!("invalid modpack archive: {e}")))?;

    let has_mrpack = archive.by_name("modrinth.index.json").is_ok();
    let has_cf = archive.by_name("manifest.json").is_ok();
    drop(archive);

    if has_mrpack {
        inspect_mrpack(file_path)
    } else if has_cf {
        inspect_curseforge_zip(file_path)
    } else {
        Err(RiftError::Validation(
            "unsupported archive: expected Modrinth (.mrpack) or CurseForge modpack (.zip)"
                .to_string(),
        ))
    }
}

fn extract_cf_overrides(
    zip_path: &Path,
    prefix: &str,
    instance_dir: &Path,
    cancel: &Arc<AtomicBool>,
) -> RiftResult<usize> {
    let file = File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| RiftError::Validation(format!("invalid CurseForge archive: {e}")))?;

    let mut extracted = 0usize;
    for i in 0..archive.len() {
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }
        let mut entry = archive
            .by_index(i)
            .map_err(|e| RiftError::Validation(format!("failed to read zip entry: {e}")))?;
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

#[derive(Debug, Clone)]
struct ResolvedPackDownload {
    project_id: u64,
    file: RawCfFile,
    download_url: String,
    target_subdir: &'static str,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
}

fn target_subdir_for_class(class_id: Option<u32>) -> &'static str {
    match class_id {
        Some(CLASS_RESOURCEPACKS) => "resourcepacks",
        Some(CLASS_SHADERS) => "shaderpacks",
        _ => "mods",
    }
}

async fn download_single_cf_pack_file(
    dl_client: &reqwest::Client,
    instance_dir: &Path,
    item: &ResolvedPackDownload,
    cancel: &Arc<AtomicBool>,
) -> RiftResult<(String, &'static str)> {
    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let raw_name = if !item.file.file_name.trim().is_empty() {
        item.file.file_name.as_str()
    } else {
        "file.jar"
    };
    let filename = sanitize_jar_filename(raw_name)?;
    let target_dir = instance_dir.join(item.target_subdir);
    let dest = target_dir.join(&filename);

    let mut last_err: Option<RiftError> = None;
    let mut downloaded_bytes: Option<Vec<u8>> = None;

    for attempt in 0..2 {
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }
        match download_bytes_with_cancel(
            dl_client,
            &item.download_url,
            item.file.file_length,
            cancel,
            None,
        )
        .await
        {
            Ok(bytes) => match verify_cf_hashes(&bytes, &item.file.hashes) {
                Ok(()) => {
                    downloaded_bytes = Some(bytes);
                    break;
                }
                Err(e) => last_err = Some(e),
            },
            Err(RiftError::Cancelled) => return Err(RiftError::Cancelled),
            Err(e) => {
                // download_bytes_with_cancel already retried transient errors with Range resume.
                last_err = Some(e);
                break;
            }
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
    }

    let bytes = downloaded_bytes.ok_or_else(|| {
        last_err.unwrap_or_else(|| {
            RiftError::Validation(format!("failed to download CurseForge file '{}'", filename))
        })
    })?;

    std::fs::create_dir_all(&target_dir)?;
    let part_path = dest.with_file_name(format!(".{filename}.{}.part", Uuid::new_v4().simple()));
    {
        let mut out = File::create(&part_path)?;
        out.write_all(&bytes)?;
        out.flush()?;
    }
    std::fs::rename(&part_path, &dest)?;

    Ok((filename, item.target_subdir))
}

#[allow(clippy::too_many_arguments)]
async fn execute_curseforge_zip_import(
    db: &Database,
    paths: &AppPaths,
    zip_path: &Path,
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

    let zip_owned = zip_path.to_path_buf();
    let (manifest, _overrides_count, embedded_icon) =
        tokio::task::spawn_blocking(move || read_curseforge_manifest_and_icon(&zip_owned))
            .await
            .map_err(|e| RiftError::Validation(format!("failed to read CurseForge modpack: {e}")))??;

    let mc_version = manifest.minecraft.version.trim().to_string();
    let (loader, loader_version) = parse_curseforge_loader(&manifest.minecraft.mod_loaders);
    let prefix = overrides_prefix(&manifest);

    let api_key = if manifest.files.is_empty() {
        None
    } else {
        Some(require_api_key(db)?)
    };

    let instance_id = Uuid::new_v4().to_string();
    let instance_dir = paths.instance_dir(&instance_id);
    std::fs::create_dir_all(&instance_dir)?;
    let mut dir_guard = CleanupDirGuard::new(instance_dir.clone());

    let total_manifest_files = manifest.files.len() as u32;
    emit_progress(
        progress_sink,
        import_id,
        "extracting",
        pct_extract,
        0,
        total_manifest_files,
        None,
    );

    let zip_for_extract = zip_path.to_path_buf();
    let dir_for_extract = instance_dir.clone();
    let cancel_for_extract = Arc::clone(cancel);
    let prefix_for_extract = prefix.clone();
    tokio::task::spawn_blocking(move || {
        extract_cf_overrides(
            &zip_for_extract,
            &prefix_for_extract,
            &dir_for_extract,
            &cancel_for_extract,
        )
    })
    .await
    .map_err(|e| RiftError::Validation(format!("failed to extract modpack overrides: {e}")))??;

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let mut resolved_downloads: Vec<ResolvedPackDownload> = Vec::new();
    let mut restricted_mods: Vec<String> = Vec::new();

    if let Some(key) = api_key {
        emit_progress(
            progress_sink,
            import_id,
            "resolving_metadata",
            pct_dl_start.saturating_sub(4).max(pct_extract + 1),
            0,
            total_manifest_files,
            None,
        );

        let api = cf_api_client(&key)?;
        let file_ids: Vec<u64> = manifest.files.iter().map(|f| f.file_id).collect();
        let mod_ids: Vec<u64> = manifest.files.iter().map(|f| f.project_id).collect();

        let (files_map_res, mods_map) =
            tokio::join!(get_files_batch(&api, &file_ids), get_mods_batch(&api, &mod_ids));
        let mut files_map = files_map_res?;

        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }

        for entry in &manifest.files {
            if cancel.load(Ordering::Relaxed) {
                return Err(RiftError::Cancelled);
            }
            let file = match files_map.remove(&entry.file_id) {
                Some(f) => f,
                None => match get_raw_file(&api, entry.project_id, entry.file_id).await {
                    Ok(f) => f,
                    Err(_) if !entry.required => continue,
                    Err(e) => return Err(e),
                },
            };

            let mod_meta: Option<&RawCfMod> = mods_map.get(&entry.project_id);
            let title = mod_meta
                .map(|m| m.name.trim().to_string())
                .filter(|s| !s.is_empty());
            let slug = mod_meta.map(|m| m.slug.clone());
            let icon_url = mod_meta
                .and_then(|m| m.logo.as_ref())
                .and_then(|l| clean_opt_url(l.thumbnail_url.clone()).or_else(|| clean_opt_url(l.url.clone())));
            let target_subdir = target_subdir_for_class(mod_meta.and_then(|m| m.class_id));

            let download_url = resolve_file_download_url(&api, &file).await;
            let Some(url) = download_url else {
                if entry.required {
                    let label = title
                        .clone()
                        .unwrap_or_else(|| format!("project #{}", entry.project_id));
                    restricted_mods.push(label);
                }
                continue;
            };

            resolved_downloads.push(ResolvedPackDownload {
                project_id: entry.project_id,
                file,
                download_url: url,
                target_subdir,
                slug,
                title,
                icon_url,
            });
        }
    }

    if !restricted_mods.is_empty() {
        let preview: String = restricted_mods
            .iter()
            .take(5)
            .cloned()
            .collect::<Vec<_>>()
            .join(", ");
        let extra = if restricted_mods.len() > 5 {
            format!(" (+{})", restricted_mods.len() - 5)
        } else {
            String::new()
        };
        return Err(RiftError::Validation(format!(
            "CurseForge modpack contains {} required file(s) with third-party downloads disabled by their authors: {preview}{extra}",
            restricted_mods.len()
        )));
    }

    let max_concurrent = settings::load_settings(db, paths)
        .map(|s| s.max_concurrent_downloads as usize)
        .unwrap_or(8);

    let total_dl = resolved_downloads.len();
    let total_dl_u32 = total_dl as u32;
    let dl_client = download_client()?;

    if total_dl > 0 {
        emit_progress(
            progress_sink,
            import_id,
            "downloading_files",
            pct_dl_start,
            0,
            total_dl_u32,
            None,
        );

        let sem = Arc::new(Semaphore::new(max_concurrent.clamp(1, 16)));
        let completed = Arc::new(AtomicUsize::new(0));
        let mut join_set: JoinSet<RiftResult<(String, &'static str, ResolvedPackDownload)>> =
            JoinSet::new();

        for item in resolved_downloads {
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
            let dir = instance_dir.clone();
            let cancel_ref = Arc::clone(cancel);
            let completed_ref = Arc::clone(&completed);
            let sink_ref = progress_sink.clone();
            let imp_id = import_id.to_string();

            join_set.spawn(async move {
                let _permit = permit;
                let (filename, subdir) =
                    download_single_cf_pack_file(&client, &dir, &item, &cancel_ref).await?;
                let done = completed_ref.fetch_add(1, Ordering::SeqCst) + 1;
                let span = (92u8.saturating_sub(pct_dl_start)) as f64;
                let pct = pct_dl_start + ((done as f64 / total_dl as f64) * span).round() as u8;
                emit_progress(
                    &sink_ref,
                    &imp_id,
                    "downloading_files",
                    pct.min(92),
                    done as u32,
                    total_dl_u32,
                    Some(filename.clone()),
                );
                Ok((filename, subdir, item))
            });
        }

        let mut mod_sources = instances::read_mod_sources(&instance_dir.join("mods"));
        let mut rp_sources =
            read_pack_sources(&instance_dir.join("resourcepacks"), RESOURCEPACK_SOURCES_MANIFEST);
        let mut shader_sources =
            read_pack_sources(&instance_dir.join("shaderpacks"), SHADERPACK_SOURCES_MANIFEST);

        while let Some(res) = join_set.join_next().await {
            match res {
                Ok(Ok((filename, subdir, item))) => {
                    let rec = ModSourceRecord {
                        source: "curseforge".to_string(),
                        project_id: item.project_id.to_string(),
                        version_id: item.file.id.to_string(),
                        slug: item.slug,
                        title: item.title,
                        icon_url: item.icon_url,
                    };
                    match subdir {
                        "resourcepacks" => {
                            rp_sources.insert(filename, rec);
                        }
                        "shaderpacks" => {
                            shader_sources.insert(filename, rec);
                        }
                        _ => {
                            mod_sources.insert(filename, rec);
                        }
                    }
                }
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

        if !mod_sources.is_empty() {
            let mods_dir = instance_dir.join("mods");
            let _ = std::fs::create_dir_all(&mods_dir);
            let _ = instances::write_mod_sources(&mods_dir, &mod_sources);
        }
        if !rp_sources.is_empty() {
            let rp_dir = instance_dir.join("resourcepacks");
            let _ = std::fs::create_dir_all(&rp_dir);
            let _ = write_pack_sources(&rp_dir, RESOURCEPACK_SOURCES_MANIFEST, &rp_sources);
        }
        if !shader_sources.is_empty() {
            let shader_dir = instance_dir.join("shaderpacks");
            let _ = std::fs::create_dir_all(&shader_dir);
            let _ = write_pack_sources(&shader_dir, SHADERPACK_SOURCES_MANIFEST, &shader_sources);
        }
    }

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    emit_progress(
        progress_sink,
        import_id,
        "finalizing",
        97,
        total_dl_u32,
        total_dl_u32,
        None,
    );

    let final_name = name_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let trimmed = manifest.name.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        })
        .unwrap_or_else(|| format!("Modpack {mc_version}"));

    let final_description = description_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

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
        total_dl_u32,
        total_dl_u32,
        None,
    );

    Ok(created)
}

pub async fn import_curseforge_zip(
    db: &Database,
    paths: &AppPaths,
    manager: Arc<ModpackImportManager>,
    input: ImportCurseForgeZipInput,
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

    execute_curseforge_zip_import(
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

pub async fn install_curseforge_modpack(
    db: &Database,
    paths: &AppPaths,
    manager: Arc<ModpackImportManager>,
    input: InstallCurseForgeModpackInput,
    progress_sink: Option<ModpackProgressSink>,
) -> RiftResult<Instance> {
    let import_id = input.import_id.trim().to_string();
    if import_id.is_empty() {
        return Err(RiftError::Validation("missing import_id".to_string()));
    }
    let mod_id = parse_cf_mod_id(&input.project_id)?;
    let cancel = manager.register(&import_id)?;
    let _guard = ImportCancelGuard {
        manager,
        import_id: import_id.clone(),
    };

    emit_progress(&progress_sink, &import_id, "resolving", 3, 0, 0, None);

    let api_key = require_api_key(db)?;
    let api = cf_api_client(&api_key)?;
    let dl = download_client()?;

    let target_file = if let Some(vid) = input
        .version_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let file_id = vid
            .parse::<u64>()
            .map_err(|_| RiftError::Validation(format!("invalid CurseForge file id '{vid}'")))?;
        get_raw_file(&api, mod_id, file_id).await?
    } else {
        let loader_opt = match input.loader.as_ref() {
            Some(ModLoader::Vanilla) | None => None,
            other => other,
        };
        let mut files = fetch_cf_files(
            &api,
            mod_id,
            input.mc_version.as_deref(),
            mod_loader_to_cf_id(loader_opt),
        )
        .await?;
        if files.is_empty() && loader_opt.is_some() {
            files = fetch_cf_files(&api, mod_id, input.mc_version.as_deref(), None).await?;
        }
        pick_best_cf_file(&files).ok_or_else(|| {
            RiftError::NotFound(
                "no compatible CurseForge modpack build found for the selected filters".to_string(),
            )
        })?
    };

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    if target_file.file_length > MAX_MODPACK_ZIP_BYTES {
        return Err(RiftError::Validation(
            "modpack archive exceeds maximum supported size".to_string(),
        ));
    }

    let download_url = resolve_file_download_url(&api, &target_file)
        .await
        .ok_or_else(|| {
            RiftError::Validation(
                "this CurseForge modpack has third-party downloads disabled by its author"
                    .to_string(),
            )
        })?;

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

    if resolved_name.is_none() || resolved_desc.is_none() || resolved_icon_url.is_none() {
        if let Ok(project) = get_raw_mod(&api, mod_id).await {
            if resolved_name.is_none() && !project.name.trim().is_empty() {
                resolved_name = Some(project.name);
            }
            if resolved_desc.is_none() && !project.summary.trim().is_empty() {
                resolved_desc = Some(project.summary);
            }
            if resolved_icon_url.is_none() {
                resolved_icon_url = project.logo.and_then(|l| {
                    clean_opt_url(l.url).or_else(|| clean_opt_url(l.thumbnail_url))
                });
            }
        }
    }

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let pack_filename = if !target_file.file_name.trim().is_empty() {
        target_file.file_name.clone()
    } else {
        format!("modpack-{}.zip", target_file.id)
    };

    emit_progress(
        &progress_sink,
        &import_id,
        "downloading_pack",
        6,
        0,
        0,
        Some(pack_filename.clone()),
    );

    let pack_sink = progress_sink.clone();
    let pack_import_id = import_id.clone();
    let pack_name_for_cb = pack_filename.clone();
    let on_pack_pct = move |pct: u8| {
        let mapped = 6 + ((pct as u16 * 12) / 100) as u8;
        emit_progress(
            &pack_sink,
            &pack_import_id,
            "downloading_pack",
            mapped,
            0,
            0,
            Some(pack_name_for_cb.clone()),
        );
    };

    let zip_bytes = download_bytes_with_cancel(
        &dl,
        &download_url,
        target_file.file_length,
        &cancel,
        Some(&on_pack_pct),
    )
    .await?;

    verify_cf_hashes(&zip_bytes, &target_file.hashes)?;

    std::fs::create_dir_all(&paths.cache_dir)?;
    let temp_zip_path = paths
        .cache_dir
        .join(format!("cf-modpack-{}.zip", Uuid::new_v4().simple()));
    let _temp_guard = CleanupFileGuard {
        path: temp_zip_path.clone(),
    };
    {
        let mut out = File::create(&temp_zip_path)?;
        out.write_all(&zip_bytes)?;
        out.flush()?;
    }

    let icon_data = if let Some(ref url) = resolved_icon_url {
        fetch_icon_data_url(&dl, url).await
    } else {
        None
    };

    let created = execute_curseforge_zip_import(
        db,
        paths,
        &temp_zip_path,
        &import_id,
        resolved_name,
        resolved_desc,
        input.icon_accent,
        icon_data,
        input.mc_options_mode,
        20,
        28,
        &cancel,
        &progress_sink,
    )
    .await?;

    let version_label = if !target_file.display_name.trim().is_empty() {
        target_file.display_name.clone()
    } else {
        pack_filename
    };

    instances::set_instance_modpack_meta(
        db,
        paths,
        &created.id,
        Some("curseforge"),
        Some(&mod_id.to_string()),
        Some(&target_file.id.to_string()),
        Some(&version_label),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    #[test]
    fn parses_curseforge_modloaders() {
        let loaders = vec![
            CurseForgeManifestLoader {
                id: "forge-47.2.0".to_string(),
                primary: true,
            },
        ];
        assert_eq!(
            parse_curseforge_loader(&loaders),
            (ModLoader::Forge, Some("47.2.0".to_string()))
        );

        let nf = vec![CurseForgeManifestLoader {
            id: "neoforge-21.1.72".to_string(),
            primary: true,
        }];
        assert_eq!(
            parse_curseforge_loader(&nf),
            (ModLoader::NeoForge, Some("21.1.72".to_string()))
        );

        let fab = vec![CurseForgeManifestLoader {
            id: "fabric-0.16.10".to_string(),
            primary: false,
        }];
        assert_eq!(
            parse_curseforge_loader(&fab),
            (ModLoader::Fabric, Some("0.16.10".to_string()))
        );
    }

    #[test]
    fn inspects_curseforge_zip_archive() {
        let dir = std::env::temp_dir().join(format!("rift-cf-zip-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let zip_path = dir.join("pack.zip");

        let manifest = r#"{
            "minecraft": {
                "version": "1.20.1",
                "modLoaders": [{ "id": "forge-47.3.0", "primary": true }]
            },
            "manifestType": "minecraftModpack",
            "manifestVersion": 1,
            "name": "Test CF Pack",
            "version": "1.2.0",
            "author": "Tester",
            "files": [
                { "projectID": 238222, "fileID": 4567891, "required": true }
            ],
            "overrides": "overrides"
        }"#;

        {
            let file = File::create(&zip_path).unwrap();
            let mut zip = ZipWriter::new(file);
            let opts = SimpleFileOptions::default();
            zip.start_file("manifest.json", opts).unwrap();
            zip.write_all(manifest.as_bytes()).unwrap();
            zip.start_file("overrides/config/test.toml", opts).unwrap();
            zip.write_all(b"ok = true").unwrap();
            zip.finish().unwrap();
        }

        let info = inspect_modpack_archive(&zip_path).unwrap();
        assert_eq!(info.format, "curseforge");
        assert_eq!(info.name, "Test CF Pack");
        assert_eq!(info.mc_version, "1.20.1");
        assert_eq!(info.loader, ModLoader::Forge);
        assert_eq!(info.loader_version.as_deref(), Some("47.3.0"));
        assert_eq!(info.file_count, 1);
        assert_eq!(info.overrides_count, 1);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
