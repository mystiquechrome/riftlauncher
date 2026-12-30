use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

use crate::error::{RiftError, RiftResult};
use crate::instances::{Instance, ModLoader};
use crate::launcher::events::{emit_log, emit_progress, LaunchEventSink};
use crate::launcher::forge;
use crate::minecraft;
use crate::storage::AppPaths;

const MOJANG_MANIFEST_URL: &str =
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const RESOURCES_BASE_URL: &str = "https://resources.download.minecraft.net";

#[derive(Debug, Deserialize)]
struct RawVersionManifest {
    versions: Vec<RawManifestVersion>,
}

#[derive(Debug, Deserialize)]
struct RawManifestVersion {
    id: String,
    url: String,
    sha1: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionJson {
    pub id: String,
    #[serde(rename = "type", default = "default_release_type")]
    pub version_type: String,
    pub main_class: String,
    #[serde(default)]
    pub minecraft_arguments: Option<String>,
    #[serde(default)]
    pub arguments: Option<VersionArguments>,
    #[serde(default)]
    pub asset_index: Option<AssetIndexRef>,
    #[serde(default)]
    pub assets: Option<String>,
    #[serde(default)]
    pub downloads: Option<VersionDownloads>,
    #[serde(default)]
    pub java_version: Option<JavaVersionRef>,
    #[serde(default)]
    pub libraries: Vec<LibraryEntry>,
}

fn default_release_type() -> String {
    "release".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaVersionRef {
    pub major_version: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct VersionDownloads {
    pub client: Option<DownloadArtifact>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetIndexRef {
    pub id: String,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VersionArguments {
    #[serde(default)]
    pub game: Vec<ArgumentItem>,
    #[serde(default)]
    pub jvm: Vec<ArgumentItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ArgumentItem {
    Simple(String),
    Conditional {
        #[serde(default)]
        rules: Vec<Rule>,
        value: StringOrVec,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum StringOrVec {
    Single(String),
    Multiple(Vec<String>),
}

impl StringOrVec {
    pub fn into_vec(self) -> Vec<String> {
        match self {
            Self::Single(s) => vec![s],
            Self::Multiple(v) => v,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    pub action: String,
    #[serde(default)]
    pub os: Option<OsRule>,
    #[serde(default)]
    pub features: Option<HashMap<String, bool>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OsRule {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub arch: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryEntry {
    pub name: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub sha1: Option<String>,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub downloads: Option<LibraryDownloads>,
    #[serde(default)]
    pub rules: Option<Vec<Rule>>,
    #[serde(default)]
    pub natives: Option<HashMap<String, String>>,
    #[serde(default)]
    pub extract: Option<LibraryExtract>,
    #[serde(default)]
    pub clientreq: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryDownloads {
    #[serde(default)]
    pub artifact: Option<LibraryArtifact>,
    #[serde(default)]
    pub classifiers: Option<HashMap<String, LibraryArtifact>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryArtifact {
    pub path: Option<String>,
    pub url: String,
    pub sha1: Option<String>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryExtract {
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadArtifact {
    pub url: String,
    pub sha1: Option<String>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct LoaderProfileOverlay {
    #[serde(rename = "mainClass", default)]
    pub main_class: Option<String>,
    #[serde(rename = "minecraftArguments", default)]
    pub minecraft_arguments: Option<String>,
    #[serde(default)]
    pub arguments: Option<VersionArguments>,
    #[serde(default)]
    pub libraries: Vec<LibraryEntry>,
}

#[derive(Debug, Deserialize)]
struct AssetIndexFile {
    objects: HashMap<String, AssetObject>,
    #[serde(rename = "virtual", default)]
    is_virtual: bool,
    #[serde(default)]
    map_to_resources: bool,
}

#[derive(Debug, Deserialize)]
struct AssetObject {
    hash: String,
    size: u64,
}

#[derive(Debug, Clone, Default)]
pub struct IntegrityReport {
    pub verified_files: usize,
    pub repaired_files: usize,
    pub removed_corrupted_files: usize,
}

#[derive(Debug, Clone)]
pub struct PreparedVersion {
    pub version_json: VersionJson,
    pub effective_loader_version: Option<String>,
    pub required_java_major: u32,
    pub classpath: Vec<PathBuf>,
    pub libraries_dir: PathBuf,
    pub natives_dir: PathBuf,
    pub assets_root: PathBuf,
    pub asset_index_id: String,
    pub client_jar: PathBuf,
    pub integrity: IntegrityReport,
}

#[derive(Debug, Clone)]
pub(crate) struct DownloadTask {
    pub url: String,
    pub dest: PathBuf,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub label: String,
}

struct TemporaryDownloadFile(PathBuf);

impl Drop for TemporaryDownloadFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn temporary_download_path(dest: &Path) -> PathBuf {
    let extension = dest
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("tmp");
    dest.with_extension(format!("{extension}.{}.part", uuid::Uuid::new_v4()))
}

pub fn mojang_os_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "osx",
        "windows" => "windows",
        _ => "linux",
    }
}

pub fn mojang_arch_matches(rule_arch: &str) -> bool {
    let lower = rule_arch.to_lowercase();
    match std::env::consts::ARCH {
        "aarch64" => matches!(lower.as_str(), "arm64" | "aarch64"),
        "x86_64" => matches!(lower.as_str(), "x64" | "x86_64" | "amd64"),
        "x86" => matches!(lower.as_str(), "x86" | "i386" | "i686"),
        other => lower == other,
    }
}

pub fn evaluate_rules(rules: &[Rule], features: &HashMap<String, bool>) -> bool {
    if rules.is_empty() {
        return true;
    }

    let current_os = mojang_os_name();
    let mut allowed = false;

    for rule in rules {
        let mut matched = true;

        if let Some(os_rule) = &rule.os {
            if let Some(name) = &os_rule.name {
                if name != current_os {
                    matched = false;
                }
            }
            if matched {
                if let Some(arch) = &os_rule.arch {
                    if !mojang_arch_matches(arch) {
                        matched = false;
                    }
                }
            }
        }

        if matched {
            if let Some(req_features) = &rule.features {
                for (feat, expected) in req_features {
                    let actual = features.get(feat).copied().unwrap_or(false);
                    if actual != *expected {
                        matched = false;
                        break;
                    }
                }
            }
        }

        if matched {
            allowed = rule.action == "allow";
        }
    }

    allowed
}

/// Converts a Maven coordinate `group:artifact:version[:classifier][@ext]` into a relative path
/// and deduplication key `(group, artifact, classifier)`.
pub fn maven_coord_to_path(coord: &str) -> Option<(String, String)> {
    let (main_part, ext) = match coord.split_once('@') {
        Some((left, right)) => (left, right),
        None => (coord, "jar"),
    };
    let parts: Vec<&str> = main_part.split(':').collect();
    if parts.len() < 3 {
        return None;
    }
    let group = parts[0];
    let artifact = parts[1];
    let version = parts[2];
    let classifier = parts.get(3).copied().filter(|s| !s.is_empty());

    let group_path = group.replace('.', "/");
    let file_name = match classifier {
        Some(c) => format!("{artifact}-{version}-{c}.{ext}"),
        None => format!("{artifact}-{version}.{ext}"),
    };
    let rel_path = format!("{group_path}/{artifact}/{version}/{file_name}");
    let dedup_key = match classifier {
        Some(c) => format!("{group}:{artifact}:{c}"),
        None => format!("{group}:{artifact}"),
    };
    Some((rel_path, dedup_key))
}

pub(crate) fn sha1_of_file_pub(path: &Path) -> RiftResult<String> {
    sha1_of_file(path)
}

pub(crate) fn is_cached_valid_pub(
    path: &Path,
    expected_sha1: Option<&str>,
    expected_size: Option<u64>,
    verify_hash: bool,
) -> bool {
    is_cached_valid(path, expected_sha1, expected_size, verify_hash)
}

pub(crate) async fn download_single_file_pub(
    client: &reqwest::Client,
    task: &DownloadTask,
    cancel: &Arc<AtomicBool>,
    bytes_counter: Option<&Arc<AtomicU64>>,
) -> RiftResult<()> {
    download_single_file(client, task, cancel, bytes_counter).await
}

fn sha1_of_file(path: &Path) -> RiftResult<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha1::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(format!("{digest:x}"))
}

fn is_cached_valid(path: &Path, expected_sha1: Option<&str>, expected_size: Option<u64>, verify_hash: bool) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() || meta.len() == 0 {
        return false;
    }
    if let Some(size) = expected_size {
        if meta.len() != size {
            return false;
        }
    }
    if verify_hash {
        if let Some(sha1) = expected_sha1 {
            if let Ok(actual) = sha1_of_file(path) {
                return actual.eq_ignore_ascii_case(sha1);
            }
            return false;
        }
    }
    true
}

async fn fetch_or_load_manifest(
    client: &reqwest::Client,
    paths: &AppPaths,
    mc_version: &str,
) -> RiftResult<RawManifestVersion> {
    let cache_file = paths.cache_dir.join("version_manifest_v2.json");

    if let Ok(raw) = std::fs::read_to_string(&cache_file) {
        if let Ok(parsed) = serde_json::from_str::<RawVersionManifest>(&raw) {
            if let Some(found) = parsed.versions.into_iter().find(|v| v.id == mc_version) {
                return Ok(found);
            }
        }
    }

    let resp = client.get(MOJANG_MANIFEST_URL).send().await?;
    if !resp.status().is_success() {
        return Err(RiftError::Launch(format!(
            "Failed to download Mojang version manifest (HTTP {})",
            resp.status()
        )));
    }
    let text = resp.text().await?;
    let parsed: RawVersionManifest = serde_json::from_str(&text)?;
    let _ = std::fs::write(&cache_file, &text);

    parsed
        .versions
        .into_iter()
        .find(|v| v.id == mc_version)
        .ok_or_else(|| {
            RiftError::Launch(format!(
                "Minecraft version '{mc_version}' was not found in Mojang's version manifest"
            ))
        })
}

pub async fn fetch_vanilla_version_json(
    client: &reqwest::Client,
    paths: &AppPaths,
    mc_version: &str,
) -> RiftResult<VersionJson> {
    let version_dir = paths.versions_dir.join(mc_version);
    std::fs::create_dir_all(&version_dir)?;
    let json_path = version_dir.join(format!("{mc_version}.json"));

    if json_path.is_file() {
        if let Ok(raw) = std::fs::read_to_string(&json_path) {
            if let Ok(parsed) = serde_json::from_str::<VersionJson>(&raw) {
                return Ok(parsed);
            }
        }
    }

    let entry = fetch_or_load_manifest(client, paths, mc_version).await?;
    let resp = client.get(&entry.url).send().await?;
    if !resp.status().is_success() {
        return Err(RiftError::Launch(format!(
            "Failed to download version metadata for {mc_version} (HTTP {})",
            resp.status()
        )));
    }
    let text = resp.text().await?;

    if let Some(expected_sha1) = entry.sha1.as_deref() {
        let mut hasher = Sha1::new();
        hasher.update(text.as_bytes());
        let actual = format!("{:x}", hasher.finalize());
        if !actual.eq_ignore_ascii_case(expected_sha1) {
            return Err(RiftError::Launch(format!(
                "SHA-1 mismatch for {mc_version}.json"
            )));
        }
    }

    let parsed: VersionJson = serde_json::from_str(&text)?;
    let _ = std::fs::write(&json_path, &text);
    Ok(parsed)
}

fn apply_loader_overlay(mut base: VersionJson, overlay: LoaderProfileOverlay) -> VersionJson {
    if let Some(mc) = overlay.main_class {
        base.main_class = mc;
    }

    if let Some(legacy_args) = overlay.minecraft_arguments {
        base.minecraft_arguments = Some(legacy_args);
    }

    // Prepend loader libraries so newer loader deps (e.g. ASM) win classpath deduplication.
    let mut merged_libs = overlay.libraries;
    merged_libs.extend(base.libraries);
    base.libraries = merged_libs;

    if let Some(overlay_args) = overlay.arguments {
        let target_args = base.arguments.get_or_insert_with(VersionArguments::default);
        target_args.jvm.extend(overlay_args.jvm);
        target_args.game.extend(overlay_args.game);
    }

    base
}

#[allow(clippy::too_many_arguments)]
async fn fetch_and_merge_loader(
    client: &reqwest::Client,
    paths: &AppPaths,
    instance: &Instance,
    base: VersionJson,
    client_jar: &Path,
    java_bin: &Path,
    cancel: &Arc<AtomicBool>,
    sink: &LaunchEventSink,
) -> RiftResult<(VersionJson, Option<String>)> {
    match instance.loader {
        ModLoader::Vanilla => Ok((base, None)),
        ModLoader::NeoForge | ModLoader::Forge => {
            let (overlay, resolved_ver) = forge::prepare_forge_or_neoforge(
                client,
                paths,
                instance,
                client_jar,
                java_bin,
                cancel,
                sink,
            )
            .await?;
            Ok((apply_loader_overlay(base, overlay), Some(resolved_ver)))
        }
        ModLoader::Fabric | ModLoader::Quilt => {
            let loader_name = instance.loader.as_str();
            let resolved_ver = match instance
                .loader_version
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(v) => v.to_string(),
                None => {
                    let available =
                        minecraft::fetch_loader_versions(paths, &instance.loader, &instance.mc_version)
                            .await;
                    available
                        .iter()
                        .find(|v| v.stable)
                        .or_else(|| available.first())
                        .map(|v| v.version.clone())
                        .ok_or_else(|| {
                            RiftError::Launch(format!(
                                "No {loader_name} loader versions found for Minecraft {}",
                                instance.mc_version
                            ))
                        })?
                }
            };

            let cache_path = paths.versions_dir.join(format!(
                "{loader_name}-{}-{resolved_ver}.json",
                instance.mc_version
            ));

            let overlay: LoaderProfileOverlay = if cache_path.is_file() {
                let raw = std::fs::read_to_string(&cache_path)?;
                serde_json::from_str(&raw)?
            } else {
                let url = match instance.loader {
                    ModLoader::Fabric => format!(
                        "https://meta.fabricmc.net/v2/versions/loader/{}/{resolved_ver}/profile/json",
                        instance.mc_version
                    ),
                    ModLoader::Quilt => format!(
                        "https://meta.quiltmc.org/v3/versions/loader/{}/{resolved_ver}/profile/json",
                        instance.mc_version
                    ),
                    _ => unreachable!(),
                };
                emit_log(
                    sink,
                    &instance.id,
                    format!("fetching {loader_name} {resolved_ver} profile for {}...", instance.mc_version),
                );
                let resp = client.get(&url).send().await?;
                if !resp.status().is_success() {
                    return Err(RiftError::Launch(format!(
                        "Failed to download {loader_name} profile for {} / {resolved_ver} (HTTP {})",
                        instance.mc_version,
                        resp.status()
                    )));
                }
                let text = resp.text().await?;
                let parsed: LoaderProfileOverlay = serde_json::from_str(&text)?;
                let _ = std::fs::write(&cache_path, &text);
                parsed
            };

            Ok((apply_loader_overlay(base, overlay), Some(resolved_ver)))
        }
    }
}

pub fn infer_java_major(version_json: &VersionJson) -> u32 {
    if let Some(jv) = &version_json.java_version {
        return jv.major_version;
    }
    // Heuristic fallback for very old manifests without `javaVersion`
    let parts: Vec<u32> = version_json
        .id
        .split('.')
        .filter_map(|p| p.parse::<u32>().ok())
        .collect();
    if let (Some(&major), Some(&minor)) = (parts.first(), parts.get(1)) {
        if major >= 26 {
            return 25;
        }
        if major == 1 {
            if minor >= 21 || (minor == 20 && parts.get(2).copied().unwrap_or(0) >= 5) {
                return 21;
            }
            if minor >= 17 {
                return 17;
            }
        }
    }
    8
}

#[allow(clippy::too_many_arguments)]
pub async fn prepare_version_files(
    client: &reqwest::Client,
    paths: &AppPaths,
    instance: &Instance,
    vanilla: VersionJson,
    java_bin: &Path,
    max_concurrent: usize,
    verify_hashes: bool,
    cancel: &Arc<AtomicBool>,
    sink: &LaunchEventSink,
) -> RiftResult<PreparedVersion> {
    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    let required_java_major = infer_java_major(&vanilla);

    // 1. Client JAR (Forge/NeoForge installer processors need the vanilla client JAR on disk first)
    let client_jar = paths
        .versions_dir
        .join(&instance.mc_version)
        .join(format!("{}.jar", instance.mc_version));
    let client_dl = vanilla
        .downloads
        .as_ref()
        .and_then(|d| d.client.as_ref())
        .ok_or_else(|| {
            RiftError::Launch(format!(
                "Version {} has no client JAR download metadata",
                instance.mc_version
            ))
        })?
        .clone();

    let mut integrity = IntegrityReport::default();

    let needs_client_jar_eagerly = matches!(instance.loader, ModLoader::Forge | ModLoader::NeoForge);
    if needs_client_jar_eagerly {
        let jar_check = client_jar.clone();
        let jar_sha1 = client_dl.sha1.clone();
        let jar_size = client_dl.size;
        let is_valid = tokio::task::spawn_blocking(move || {
            is_cached_valid(&jar_check, jar_sha1.as_deref(), jar_size, verify_hashes)
        })
        .await
        .unwrap_or(false);
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }
        if is_valid {
            integrity.verified_files += 1;
        } else {
            if client_jar.is_file() {
                let _ = std::fs::remove_file(&client_jar);
                integrity.removed_corrupted_files += 1;
            }
            emit_progress(
                sink,
                &instance.id,
                format!("downloading minecraft-{}.jar...", instance.mc_version),
                24.0,
                Some(format!("minecraft-{}.jar", instance.mc_version)),
                None,
                None,
                None,
            );
            download_single_file(
                client,
                &DownloadTask {
                    url: client_dl.url.clone(),
                    dest: client_jar.clone(),
                    sha1: client_dl.sha1.clone(),
                    size: client_dl.size,
                    label: format!("minecraft-{}.jar", instance.mc_version),
                },
                cancel,
                None,
            )
            .await?;
            integrity.repaired_files += 1;
        }
    }

    let (version_json, effective_loader_version) = fetch_and_merge_loader(
        client,
        paths,
        instance,
        vanilla,
        &client_jar,
        java_bin,
        cancel,
        sink,
    )
    .await?;

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    emit_progress(
        sink,
        &instance.id,
        "verifying game files...",
        10.0,
        None,
        None,
        None,
        None,
    );

    let empty_features = HashMap::new();
    let current_os = mojang_os_name();
    let arch_bits = if cfg!(target_pointer_width = "64") {
        "64"
    } else {
        "32"
    };

    struct CacheCheckItem {
        task: DownloadTask,
        check_hash: bool,
    }

    let mut check_items: Vec<CacheCheckItem> = Vec::new();
    let mut queued_paths: HashSet<PathBuf> = HashSet::new();
    let mut classpath: Vec<PathBuf> = Vec::new();
    let mut seen_lib_keys: HashSet<String> = HashSet::new();
    let mut native_jars: Vec<(PathBuf, Vec<String>)> = Vec::new();

    if !needs_client_jar_eagerly && queued_paths.insert(client_jar.clone()) {
        check_items.push(CacheCheckItem {
            task: DownloadTask {
                url: client_dl.url.clone(),
                dest: client_jar.clone(),
                sha1: client_dl.sha1.clone(),
                size: client_dl.size,
                label: format!("minecraft-{}.jar", instance.mc_version),
            },
            check_hash: verify_hashes,
        });
    }

    // 2. Libraries + native classifiers
    for lib in &version_json.libraries {
        if lib.clientreq == Some(false) {
            continue;
        }
        if let Some(rules) = &lib.rules {
            if !evaluate_rules(rules, &empty_features) {
                continue;
            }
        }

        let (maven_rel, dedup_key) = maven_coord_to_path(&lib.name)
            .unwrap_or_else(|| (format!("{}.jar", lib.name.replace(':', "/")), lib.name.clone()));

        // Main artifact
        let mut has_main_artifact = false;
        if let Some(artifact) = lib.downloads.as_ref().and_then(|d| d.artifact.as_ref()) {
            has_main_artifact = true;
            if seen_lib_keys.insert(dedup_key.clone()) {
                let rel = artifact.path.as_deref().unwrap_or(&maven_rel);
                let dest = paths.libraries_dir.join(rel);
                let clean_url = artifact.url.trim();
                if !clean_url.is_empty() {
                    if queued_paths.insert(dest.clone()) {
                        let label = dest
                            .file_name()
                            .map(|f| f.to_string_lossy().to_string())
                            .unwrap_or_else(|| lib.name.clone());
                        check_items.push(CacheCheckItem {
                            task: DownloadTask {
                                url: clean_url.to_string(),
                                dest: dest.clone(),
                                sha1: artifact.sha1.clone(),
                                size: artifact.size,
                                label,
                            },
                            check_hash: verify_hashes,
                        });
                    }
                } else if dest.is_file() {
                    integrity.verified_files += 1;
                }
                if !clean_url.is_empty() || dest.is_file() {
                    classpath.push(dest);
                }
            }
        }

        // Legacy / Fabric / Quilt Maven library without explicit `downloads.artifact`
        if !has_main_artifact && lib.natives.is_none() {
            if seen_lib_keys.insert(dedup_key.clone()) {
                let base_url = lib
                    .url
                    .as_deref()
                    .unwrap_or("https://libraries.minecraft.net/");
                let url = if base_url.ends_with('/') {
                    format!("{base_url}{maven_rel}")
                } else {
                    format!("{base_url}/{maven_rel}")
                };
                let dest = paths.libraries_dir.join(&maven_rel);
                if queued_paths.insert(dest.clone()) {
                    let label = dest
                        .file_name()
                        .map(|f| f.to_string_lossy().to_string())
                        .unwrap_or_else(|| lib.name.clone());
                    check_items.push(CacheCheckItem {
                        task: DownloadTask {
                            url,
                            dest: dest.clone(),
                            sha1: lib.sha1.clone(),
                            size: lib.size,
                            label,
                        },
                        check_hash: verify_hashes && lib.sha1.is_some(),
                    });
                }
                classpath.push(dest);
            }
        }

        // Legacy native classifier extraction (MC <= 1.18)
        if let Some(natives_map) = &lib.natives {
            if let Some(raw_classifier) = natives_map.get(current_os) {
                let classifier = raw_classifier.replace("${arch}", arch_bits);
                if let Some(artifact) = lib
                    .downloads
                    .as_ref()
                    .and_then(|d| d.classifiers.as_ref())
                    .and_then(|c| c.get(&classifier))
                {
                    let fallback_rel = maven_rel.replace(".jar", &format!("-{classifier}.jar"));
                    let rel = artifact.path.as_deref().unwrap_or(&fallback_rel);
                    let dest = paths.libraries_dir.join(rel);
                    if queued_paths.insert(dest.clone()) {
                        let label = dest
                            .file_name()
                            .map(|f| f.to_string_lossy().to_string())
                            .unwrap_or_else(|| classifier.clone());
                        check_items.push(CacheCheckItem {
                            task: DownloadTask {
                                url: artifact.url.clone(),
                                dest: dest.clone(),
                                sha1: artifact.sha1.clone(),
                                size: artifact.size,
                                label,
                            },
                            check_hash: verify_hashes,
                        });
                    }
                    let excludes = lib
                        .extract
                        .as_ref()
                        .map(|e| e.exclude.clone())
                        .unwrap_or_default();
                    native_jars.push((dest, excludes));
                }
            }
        }
    }

    // Add client JAR to classpath at the end.
    classpath.push(client_jar.clone());

    // 3. Asset index & missing asset objects
    let mut asset_index_id = version_json
        .assets
        .clone()
        .unwrap_or_else(|| "legacy".to_string());
    let mut virtual_assets: Option<(PathBuf, Vec<(String, PathBuf)>)> = None;

    if let Some(index_ref) = &version_json.asset_index {
        asset_index_id = index_ref.id.clone();
        let indexes_dir = paths.assets_dir.join("indexes");
        std::fs::create_dir_all(&indexes_dir)?;
        let index_path = indexes_dir.join(format!("{}.json", index_ref.id));

        let idx_check = index_path.clone();
        let idx_sha1 = index_ref.sha1.clone();
        let idx_size = index_ref.size;
        let idx_valid = tokio::task::spawn_blocking(move || {
            is_cached_valid(&idx_check, idx_sha1.as_deref(), idx_size, verify_hashes)
        })
        .await
        .unwrap_or(false);
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }

        if idx_valid {
            integrity.verified_files += 1;
        } else {
            if index_path.is_file() {
                let _ = std::fs::remove_file(&index_path);
                integrity.removed_corrupted_files += 1;
            }
            download_single_file(
                client,
                &DownloadTask {
                    url: index_ref.url.clone(),
                    dest: index_path.clone(),
                    sha1: index_ref.sha1.clone(),
                    size: index_ref.size,
                    label: format!("assets/{}.json", index_ref.id),
                },
                cancel,
                None,
            )
            .await?;
            integrity.repaired_files += 1;
        }

        let index_raw = std::fs::read_to_string(&index_path)?;
        let index_data: AssetIndexFile = serde_json::from_str(&index_raw)?;
        let objects_dir = paths.assets_dir.join("objects");
        let mut virtual_copies = Vec::new();

        for (asset_name, obj) in &index_data.objects {
            if obj.hash.len() < 2 {
                continue;
            }
            let prefix = &obj.hash[..2];
            let dest = objects_dir.join(prefix).join(&obj.hash);
            if queued_paths.insert(dest.clone()) {
                let short_name = asset_name
                    .rsplit('/')
                    .next()
                    .unwrap_or(asset_name)
                    .to_string();
                check_items.push(CacheCheckItem {
                    task: DownloadTask {
                        url: format!("{RESOURCES_BASE_URL}/{prefix}/{}", obj.hash),
                        dest: dest.clone(),
                        sha1: Some(obj.hash.clone()),
                        size: Some(obj.size),
                        label: short_name,
                    },
                    check_hash: verify_hashes,
                });
            }

            if index_data.is_virtual || index_data.map_to_resources {
                virtual_copies.push((asset_name.clone(), dest));
            }
        }

        if index_data.is_virtual {
            let vroot = paths.assets_dir.join("virtual").join(&index_ref.id);
            virtual_assets = Some((vroot, virtual_copies));
        } else if index_data.map_to_resources {
            let rroot = paths.instance_dir(&instance.id).join("resources");
            virtual_assets = Some((rroot, virtual_copies));
        }
    }

    // Run cache verification off the async runtime with per-item cancel checks and smooth progress.
    let cancel_verify = cancel.clone();
    let sink_verify = sink.clone();
    let instance_id_verify = instance.id.clone();
    let (download_tasks, verified_count, removed_count) =
        tokio::task::spawn_blocking(move || -> RiftResult<(Vec<DownloadTask>, usize, usize)> {
            let total = check_items.len();
            let mut missing = Vec::new();
            let mut verified = 0usize;
            let mut removed = 0usize;
            let mut last_emit = Instant::now();

            for (idx, item) in check_items.into_iter().enumerate() {
                if cancel_verify.load(Ordering::Relaxed) {
                    return Err(RiftError::Cancelled);
                }

                if is_cached_valid(
                    &item.task.dest,
                    item.task.sha1.as_deref(),
                    item.task.size,
                    item.check_hash,
                ) {
                    verified += 1;
                } else {
                    if item.task.dest.is_file() {
                        let _ = std::fs::remove_file(&item.task.dest);
                        removed += 1;
                    }
                    missing.push(item.task);
                }

                let done = idx + 1;
                if done == total || last_emit.elapsed().as_millis() >= 100 {
                    last_emit = Instant::now();
                    let pct = 10.0 + (done as f32 / total.max(1) as f32) * 14.0;
                    emit_progress(
                        &sink_verify,
                        &instance_id_verify,
                        "verifying game files...",
                        pct,
                        None,
                        Some(done),
                        Some(total),
                        None,
                    );
                }
            }

            Ok((missing, verified, removed))
        })
        .await
        .map_err(|e| RiftError::Launch(format!("Cache verification task failed: {e}")))??;

    integrity.verified_files += verified_count;
    integrity.removed_corrupted_files += removed_count;

    // 4. Execute concurrent download queue
    let total_files = download_tasks.len();
    integrity.repaired_files += total_files;
    if total_files > 0 {
        emit_log(
            sink,
            &instance.id,
            format!(
                "downloading {total_files} missing files (concurrency: {})...",
                max_concurrent.clamp(1, 32)
            ),
        );
        run_download_queue(
            client,
            download_tasks,
            max_concurrent.clamp(1, 32),
            &instance.id,
            cancel,
            sink,
        )
        .await?;
    } else {
        emit_log(
            sink,
            &instance.id,
            "all libraries, client JAR, and assets verified in local cache",
        );
        emit_progress(
            sink,
            &instance.id,
            "verified local game files",
            88.0,
            None,
            None,
            None,
            None,
        );
    }

    // 5. Materialize virtual/legacy assets if required
    let mut final_assets_root = paths.assets_dir.clone();
    if let Some((target_root, copies)) = virtual_assets {
        let is_virtual_root = target_root.starts_with(paths.assets_dir.join("virtual"));
        let cancel_copy = cancel.clone();
        tokio::task::spawn_blocking(move || -> RiftResult<()> {
            for (rel, src) in copies {
                if cancel_copy.load(Ordering::Relaxed) {
                    return Err(RiftError::Cancelled);
                }
                let dst = target_root.join(&rel);
                if dst.is_file() {
                    continue;
                }
                if !src.is_file() {
                    return Err(RiftError::Launch(format!(
                        "Asset object is missing while mapping {}",
                        src.display()
                    )));
                }
                if let Some(parent) = dst.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::fs::copy(&src, &dst)?;
            }
            Ok(())
        })
        .await
        .map_err(|e| RiftError::Launch(format!("Asset mapping failed: {e}")))??;
        if is_virtual_root {
            final_assets_root = paths.assets_dir.join("virtual").join(&asset_index_id);
        }
    }

    // 6. Extract legacy native libraries if any
    let natives_dir = paths.instance_dir(&instance.id).join(".natives");
    if natives_dir.exists() {
        std::fs::remove_dir_all(&natives_dir)?;
    }
    std::fs::create_dir_all(&natives_dir)?;
    if !native_jars.is_empty() {
        emit_progress(
            sink,
            &instance.id,
            "extracting native libraries...",
            92.0,
            None,
            None,
            None,
            None,
        );
        let ndir = natives_dir.clone();
        let cancel_natives = cancel.clone();
        tokio::task::spawn_blocking(move || extract_natives(&native_jars, &ndir, &cancel_natives))
            .await
            .map_err(|e| RiftError::Launch(format!("Native extraction task failed: {e}")))??;
    }

    Ok(PreparedVersion {
        version_json,
        effective_loader_version,
        required_java_major,
        classpath,
        libraries_dir: paths.libraries_dir.clone(),
        natives_dir,
        assets_root: final_assets_root,
        asset_index_id,
        client_jar,
        integrity,
    })
}

async fn run_download_queue(
    client: &reqwest::Client,
    tasks: Vec<DownloadTask>,
    concurrency: usize,
    instance_id: &str,
    cancel: &Arc<AtomicBool>,
    sink: &LaunchEventSink,
) -> RiftResult<()> {
    let total = tasks.len();
    let semaphore = Arc::new(Semaphore::new(concurrency));
    let completed = Arc::new(AtomicUsize::new(0));
    let bytes_downloaded = Arc::new(AtomicU64::new(0));
    let started = Instant::now();
    let last_emit_ms = Arc::new(AtomicU64::new(0));

    let mut set = JoinSet::new();
    for task in tasks {
        let permit = semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| RiftError::Launch("Download semaphore closed".to_string()))?;
        let client = client.clone();
        let cancel = cancel.clone();
        let completed = completed.clone();
        let bytes_downloaded = bytes_downloaded.clone();
        let last_emit_ms = last_emit_ms.clone();
        let sink = sink.clone();
        let instance_id = instance_id.to_string();

        set.spawn(async move {
            let _permit = permit;
            if cancel.load(Ordering::Relaxed) {
                return Err(RiftError::Cancelled);
            }

            let label = task.label.clone();
            download_single_file(&client, &task, &cancel, Some(&bytes_downloaded)).await?;

            let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
            let elapsed_ms = started.elapsed().as_millis() as u64;
            let prev = last_emit_ms.load(Ordering::Relaxed);
            if done == total || elapsed_ms.saturating_sub(prev) >= 100 {
                last_emit_ms.store(elapsed_ms, Ordering::Relaxed);
                let secs = (elapsed_ms as f64 / 1000.0).max(0.05);
                let speed = (bytes_downloaded.load(Ordering::Relaxed) as f64 / secs) as u64;
                let pct = 25.0 + (done as f32 / total as f32) * 65.0;
                emit_progress(
                    &sink,
                    &instance_id,
                    "downloading game files...",
                    pct,
                    Some(label),
                    Some(done),
                    Some(total),
                    Some(speed),
                );
            }
            Ok(())
        });
    }

    while let Some(res) = set.join_next().await {
        match res {
            Ok(Ok(())) => {}
            Ok(Err(err)) => {
                cancel.store(true, Ordering::Relaxed);
                set.abort_all();
                return Err(err);
            }
            Err(join_err) => {
                cancel.store(true, Ordering::Relaxed);
                set.abort_all();
                return Err(RiftError::Launch(format!("Download worker failed: {join_err}")));
            }
        }
    }

    Ok(())
}

fn saturating_sub_atomic(counter: &AtomicU64, amount: u64) {
    if amount == 0 {
        return;
    }
    let mut cur = counter.load(Ordering::Relaxed);
    loop {
        let next = cur.saturating_sub(amount);
        match counter.compare_exchange_weak(cur, next, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => return,
            Err(observed) => cur = observed,
        }
    }
}

async fn download_single_file(
    client: &reqwest::Client,
    task: &DownloadTask,
    cancel: &Arc<AtomicBool>,
    bytes_counter: Option<&Arc<AtomicU64>>,
) -> RiftResult<()> {
    if let Some(parent) = task.dest.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let tmp_file = TemporaryDownloadFile(temporary_download_path(&task.dest));
    let tmp_path = &tmp_file.0;

    let mut last_err: Option<RiftError> = None;

    for attempt in 0..3 {
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }

        if attempt > 0 {
            crate::http_retry::sleep_with_cancel(
                Duration::from_millis(500 * attempt as u64),
                Some(cancel),
            )
            .await?;
        }

        let reported = AtomicU64::new(0);
        let on_progress = |p: crate::http_retry::DownloadProgress| {
            if let Some(counter) = bytes_counter {
                let prev = reported.swap(p.downloaded_bytes, Ordering::Relaxed);
                if p.downloaded_bytes >= prev {
                    counter.fetch_add(p.downloaded_bytes - prev, Ordering::Relaxed);
                } else {
                    saturating_sub_atomic(counter, prev - p.downloaded_bytes);
                }
            }
        };

        let dl_res = crate::http_retry::download_to_file_resumable(
            client,
            &task.url,
            tmp_path,
            task.size,
            None,
            Some(cancel),
            &task.label,
            false,
            bytes_counter.is_some().then_some(&on_progress),
        )
        .await;

        if let Err(err) = dl_res {
            if let Some(counter) = bytes_counter {
                let prev = reported.swap(0, Ordering::Relaxed);
                saturating_sub_atomic(counter, prev);
            }
            return Err(err);
        }

        if let Some(expected_size) = task.size {
            let actual_size = std::fs::metadata(tmp_path)?.len();
            if actual_size != expected_size {
                if let Some(counter) = bytes_counter {
                    let prev = reported.swap(0, Ordering::Relaxed);
                    saturating_sub_atomic(counter, prev);
                }
                last_err = Some(RiftError::Launch(format!(
                    "Size mismatch for {} (expected {} bytes, got {})",
                    task.label, expected_size, actual_size
                )));
                continue;
            }
        }

        if let Some(expected_sha1) = task.sha1.as_deref() {
            let mut file = File::open(tmp_path)?;
            let mut hasher = Sha1::new();
            let mut buf = [0u8; 64 * 1024];
            loop {
                let n = file.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
            }
            let actual = format!("{:x}", hasher.finalize());
            if !actual.eq_ignore_ascii_case(expected_sha1) {
                if let Some(counter) = bytes_counter {
                    let prev = reported.swap(0, Ordering::Relaxed);
                    saturating_sub_atomic(counter, prev);
                }
                last_err = Some(RiftError::Launch(format!(
                    "SHA-1 mismatch for {} (expected {}, got {})",
                    task.label, expected_sha1, actual
                )));
                continue;
            }
        }

        if let Err(err) = std::fs::rename(tmp_path, &task.dest) {
            if task.dest.exists() {
                if is_cached_valid(
                    &task.dest,
                    task.sha1.as_deref(),
                    task.size,
                    task.sha1.is_some(),
                ) {
                    return Ok(());
                }
                std::fs::remove_file(&task.dest)?;
                std::fs::rename(tmp_path, &task.dest).map_err(|_| err)?;
            } else {
                return Err(RiftError::Io(err));
            }
        }

        return Ok(());
    }

    Err(last_err.unwrap_or_else(|| {
        RiftError::Launch(format!("Failed to download {}", task.label))
    }))
}

fn extract_natives(
    native_jars: &[(PathBuf, Vec<String>)],
    dest_dir: &Path,
    cancel: &AtomicBool,
) -> RiftResult<()> {
    for (jar_path, excludes) in native_jars {
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }
        if !jar_path.is_file() {
            continue;
        }
        let file = File::open(jar_path)?;
        let Ok(mut archive) = zip::ZipArchive::new(file) else {
            continue;
        };
        for i in 0..archive.len() {
            if cancel.load(Ordering::Relaxed) {
                return Err(RiftError::Cancelled);
            }
            let Ok(mut entry) = archive.by_index(i) else {
                continue;
            };
            let name = entry.name().to_string();
            if entry.is_dir()
                || name.starts_with("META-INF/")
                || excludes.iter().any(|ex| name.starts_with(ex))
            {
                continue;
            }
            let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
                continue;
            };
            let out_path = dest_dir.join(rel);
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = File::create(&out_path)?;
            std::io::copy(&mut entry, &mut out)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_maven_coordinates() {
        let (path, key) = maven_coord_to_path("net.fabricmc:fabric-loader:0.16.10").unwrap();
        assert_eq!(path, "net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar");
        assert_eq!(key, "net.fabricmc:fabric-loader");

        let (path2, key2) =
            maven_coord_to_path("org.lwjgl:lwjgl-glfw:3.3.3:natives-macos-arm64").unwrap();
        assert_eq!(
            path2,
            "org/lwjgl/lwjgl-glfw/3.3.3/lwjgl-glfw-3.3.3-natives-macos-arm64.jar"
        );
        assert_eq!(key2, "org.lwjgl:lwjgl-glfw:natives-macos-arm64");
    }

    #[test]
    fn cached_asset_with_wrong_hash_is_invalid() {
        let path = std::env::temp_dir().join(format!(
            "rift-cache-check-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&path, b"bad!").unwrap();

        assert!(!is_cached_valid(
            &path,
            Some("5a105e8b9d40e1329780d62ea2265d8a984e45fa"),
            Some(4),
            true,
        ));

        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn concurrent_downloads_get_distinct_staging_paths() {
        let dest = Path::new("libraries/example/example.jar");
        let first = temporary_download_path(dest);
        let second = temporary_download_path(dest);

        assert_ne!(first, second);
        assert_eq!(first.parent(), dest.parent());
        assert_eq!(second.parent(), dest.parent());
    }

    #[test]
    fn evaluates_mojang_rules() {
        let empty = HashMap::new();
        let allow_current = vec![Rule {
            action: "allow".to_string(),
            os: Some(OsRule {
                name: Some(mojang_os_name().to_string()),
                arch: None,
                version: None,
            }),
            features: None,
        }];
        assert!(evaluate_rules(&allow_current, &empty));

        let disallow_current = vec![
            Rule {
                action: "allow".to_string(),
                os: None,
                features: None,
            },
            Rule {
                action: "disallow".to_string(),
                os: Some(OsRule {
                    name: Some(mojang_os_name().to_string()),
                    arch: None,
                    version: None,
                }),
                features: None,
            },
        ];
        assert!(!evaluate_rules(&disallow_current, &empty));

        let feature_rule = vec![Rule {
            action: "allow".to_string(),
            os: None,
            features: Some(HashMap::from([(
                "has_custom_resolution".to_string(),
                true,
            )])),
        }];
        assert!(!evaluate_rules(&feature_rule, &empty));
        assert!(evaluate_rules(
            &feature_rule,
            &HashMap::from([("has_custom_resolution".to_string(), true)])
        ));
    }
}
