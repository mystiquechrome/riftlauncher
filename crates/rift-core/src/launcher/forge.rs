use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use zip::ZipArchive;

use crate::error::{RiftError, RiftResult};
use crate::instances::{Instance, ModLoader};
use crate::launcher::events::{emit_log, emit_progress, LaunchEventSink};
use crate::launcher::mojang::{
    download_single_file_pub, is_cached_valid_pub, maven_coord_to_path, sha1_of_file_pub,
    DownloadTask, LibraryEntry, LoaderProfileOverlay, VersionArguments,
};
use crate::minecraft;
use crate::storage::AppPaths;

const FORGE_MAVEN_BASE: &str = "https://maven.minecraftforge.net/";
const NEOFORGE_MAVEN_BASE: &str = "https://maven.neoforged.net/releases/";
const MOJANG_LIBS_BASE: &str = "https://libraries.minecraft.net/";
static INSTALLER_PUBLISH_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Debug, Deserialize)]
struct InstallProfile {
    #[serde(default)]
    spec: Option<u32>,
    #[serde(default)]
    json: Option<String>,
    #[serde(default)]
    data: HashMap<String, SideDataValue>,
    #[serde(default)]
    processors: Vec<ForgeProcessor>,
    #[serde(default)]
    libraries: Vec<LibraryEntry>,
    // Legacy Forge (1.12.2 and earlier)
    #[serde(default)]
    install: Option<LegacyForgeInstall>,
    #[serde(rename = "versionInfo", default)]
    version_info: Option<LegacyVersionInfo>,
}

#[derive(Debug, Deserialize)]
struct SideDataValue {
    client: String,
    #[allow(dead_code)]
    #[serde(default)]
    server: String,
}

#[derive(Debug, Deserialize)]
struct ForgeProcessor {
    #[serde(default)]
    sides: Option<Vec<String>>,
    jar: String,
    #[serde(default)]
    classpath: Vec<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    outputs: Option<HashMap<String, String>>,
}

#[derive(Debug, Deserialize)]
struct LegacyForgeInstall {
    #[serde(rename = "filePath")]
    file_path: String,
    path: String,
}

#[derive(Debug, Deserialize)]
struct LegacyVersionInfo {
    #[serde(rename = "mainClass")]
    main_class: Option<String>,
    #[serde(rename = "minecraftArguments")]
    minecraft_arguments: Option<String>,
    #[serde(default)]
    libraries: Vec<LibraryEntry>,
}

#[derive(Debug, Serialize, Deserialize)]
struct InstalledMarker {
    loader: String,
    mc_version: String,
    loader_version: String,
    outputs: Vec<String>,
}

struct TemporaryInstaller(PathBuf);

impl Drop for TemporaryInstaller {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn sanitize_profile_segment(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

pub fn build_installer_urls(
    loader: &ModLoader,
    mc_version: &str,
    loader_version: &str,
) -> Vec<String> {
    let trimmed = loader_version.trim();
    match loader {
        ModLoader::NeoForge => {
            if mc_version == "1.20.1" {
                let full = if trimmed.starts_with("1.20.1-") {
                    trimmed.to_string()
                } else {
                    format!("1.20.1-{trimmed}")
                };
                vec![
                    format!("{NEOFORGE_MAVEN_BASE}net/neoforged/forge/{full}/forge-{full}-installer.jar"),
                    format!("{NEOFORGE_MAVEN_BASE}net/neoforged/neoforge/{trimmed}/neoforge-{trimmed}-installer.jar"),
                ]
            } else {
                vec![format!(
                    "{NEOFORGE_MAVEN_BASE}net/neoforged/neoforge/{trimmed}/neoforge-{trimmed}-installer.jar"
                )]
            }
        }
        ModLoader::Forge => {
            let full = if trimmed.starts_with(&format!("{mc_version}-")) {
                trimmed.to_string()
            } else {
                format!("{mc_version}-{trimmed}")
            };
            vec![
                format!("{FORGE_MAVEN_BASE}net/minecraftforge/forge/{full}/forge-{full}-installer.jar"),
                format!("{FORGE_MAVEN_BASE}net/minecraftforge/forge/{full}-{mc_version}/forge-{full}-{mc_version}-installer.jar"),
            ]
        }
        _ => Vec::new(),
    }
}

pub fn normalize_forge_maven_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("http://files.minecraftforge.net/maven") {
        trimmed.replacen("http://files.minecraftforge.net/maven", "https://maven.minecraftforge.net", 1)
    } else if trimmed.starts_with("https://files.minecraftforge.net/maven") {
        trimmed.replacen("https://files.minecraftforge.net/maven", "https://maven.minecraftforge.net", 1)
    } else if trimmed.starts_with("http://maven.minecraftforge.net") {
        trimmed.replacen("http://maven.minecraftforge.net", "https://maven.minecraftforge.net", 1)
    } else {
        trimmed.to_string()
    }
}

/// Resolves a Maven bracket notation `[group:artifact:version[:classifier][@ext]]` into a path under `libraries_dir`.
pub fn resolve_maven_bracket(value: &str, libraries_dir: &Path) -> Option<PathBuf> {
    let inner = value.strip_prefix('[')?.strip_suffix(']')?;
    let (rel_path, _) = maven_coord_to_path(inner)?;
    let mut path = libraries_dir.to_path_buf();
    for segment in rel_path.split('/') {
        if !segment.is_empty() {
            path.push(segment);
        }
    }
    Some(path)
}

/// Resolves a Forge processor argument/data token using `{VAR}`, `[maven:coord]`, and `'literal'` rules.
pub fn resolve_processor_token(
    raw: &str,
    data_map: &HashMap<String, String>,
    libraries_dir: &Path,
) -> String {
    if let Some(stripped) = raw.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        return stripped.to_string();
    }
    if let Some(maven_path) = resolve_maven_bracket(raw, libraries_dir) {
        return maven_path.to_string_lossy().to_string();
    }

    let mut out = raw.to_string();
    for (k, v) in data_map {
        let needle = format!("{{{k}}}");
        if out.contains(&needle) {
            out = out.replace(&needle, v);
        }
    }

    if let Some(maven_path) = resolve_maven_bracket(&out, libraries_dir) {
        return maven_path.to_string_lossy().to_string();
    }
    out
}

/// Parses `Main-Class` from a JAR's `META-INF/MANIFEST.MF`, handling RFC-style folded continuation lines.
pub fn parse_manifest_main_class(manifest_text: &str) -> Option<String> {
    let mut unfolded: Vec<String> = Vec::new();
    for raw_line in manifest_text.lines() {
        let line = raw_line.trim_end_matches('\r');
        if let Some(cont) = line.strip_prefix(' ') {
            if let Some(last) = unfolded.last_mut() {
                last.push_str(cont);
            }
        } else {
            unfolded.push(line.to_string());
        }
    }

    for line in unfolded {
        if let Some((key, val)) = line.split_once(':') {
            if key.trim().eq_ignore_ascii_case("Main-Class") {
                let cls = val.trim();
                if !cls.is_empty() {
                    return Some(cls.to_string());
                }
            }
        }
    }
    None
}

fn read_jar_main_class(jar_path: &Path) -> RiftResult<String> {
    let file = File::open(jar_path).map_err(|e| {
        RiftError::Launch(format!(
            "Processor JAR not found ({}): {e}",
            jar_path.display()
        ))
    })?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| RiftError::Launch(format!("Invalid processor JAR {}: {e}", jar_path.display())))?;
    let mut manifest = archive.by_name("META-INF/MANIFEST.MF").map_err(|_| {
        RiftError::Launch(format!(
            "Processor JAR {} is missing META-INF/MANIFEST.MF",
            jar_path.display()
        ))
    })?;
    let mut text = String::new();
    manifest.read_to_string(&mut text)?;
    parse_manifest_main_class(&text).ok_or_else(|| {
        RiftError::Launch(format!(
            "Processor JAR {} has no Main-Class in MANIFEST.MF",
            jar_path.display()
        ))
    })
}

fn read_zip_text(archive: &mut ZipArchive<File>, entry_name: &str) -> Option<String> {
    let clean = entry_name.trim_start_matches('/');
    let mut entry = archive.by_name(clean).ok()?;
    let mut text = String::new();
    entry.read_to_string(&mut text).ok()?;
    Some(text)
}

fn is_valid_installer_archive(path: &Path) -> bool {
    let Ok(file) = File::open(path) else {
        return false;
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return false;
    };
    let Ok(mut entry) = archive.by_name("install_profile.json") else {
        return false;
    };
    let mut profile = String::new();
    entry.read_to_string(&mut profile).is_ok()
        && serde_json::from_str::<InstallProfile>(&profile).is_ok()
}

fn publish_installer_candidate(candidate: &Path, destination: &Path) -> RiftResult<bool> {
    let _guard = INSTALLER_PUBLISH_LOCK
        .lock()
        .map_err(|_| RiftError::LockPoisoned)?;
    if is_valid_installer_archive(destination) {
        return Ok(true);
    }
    if !is_valid_installer_archive(candidate) {
        return Ok(false);
    }
    if destination.exists() {
        std::fs::remove_file(destination)?;
    }
    std::fs::rename(candidate, destination)?;
    Ok(true)
}

fn extract_zip_entry_to(
    archive: &mut ZipArchive<File>,
    entry_name: &str,
    dest: &Path,
) -> RiftResult<()> {
    let clean = entry_name.trim_start_matches('/');
    let mut entry = archive.by_name(clean).map_err(|_| {
        RiftError::Launch(format!(
            "Forge/NeoForge installer is missing expected entry '{clean}'"
        ))
    })?;
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut out = File::create(dest)?;
    std::io::copy(&mut entry, &mut out)?;
    Ok(())
}

/// Extracts any bundled `maven/...` entries from the installer JAR directly into `libraries_dir`.
fn extract_bundled_maven_files(installer_path: &Path, libraries_dir: &Path) -> RiftResult<usize> {
    let file = File::open(installer_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| RiftError::Launch(format!("Invalid installer archive: {e}")))?;
    let mut count = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| RiftError::Launch(format!("Failed reading installer entry: {e}")))?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().replace('\\', "/");
        let Some(rel) = name.strip_prefix("maven/") else {
            continue;
        };
        if rel.is_empty() || rel.contains("..") || rel.starts_with('/') {
            continue;
        }
        let dest = libraries_dir.join(rel);
        if dest.is_file() && dest.metadata().map(|m| m.len() > 0).unwrap_or(false) {
            continue;
        }
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut out = File::create(&dest)?;
        std::io::copy(&mut entry, &mut out)?;
        count += 1;
    }
    Ok(count)
}

fn build_library_download_task(
    lib: &LibraryEntry,
    paths: &AppPaths,
    default_maven: &str,
) -> Option<DownloadTask> {
    let (maven_rel, _) = maven_coord_to_path(&lib.name)
        .unwrap_or_else(|| (format!("{}.jar", lib.name.replace(':', "/")), lib.name.clone()));

    if let Some(artifact) = lib.downloads.as_ref().and_then(|d| d.artifact.as_ref()) {
        let rel = artifact.path.as_deref().unwrap_or(&maven_rel);
        let dest = paths.libraries_dir.join(rel);
        if is_cached_valid_pub(&dest, artifact.sha1.as_deref(), artifact.size, artifact.sha1.is_some()) {
            return None;
        }
        let url = normalize_forge_maven_url(&artifact.url);
        if url.is_empty() {
            return None;
        }
        let label = dest
            .file_name()
            .map(|f| f.to_string_lossy().to_string())
            .unwrap_or_else(|| lib.name.clone());
        return Some(DownloadTask {
            url,
            dest,
            sha1: artifact.sha1.clone(),
            size: artifact.size,
            label,
        });
    }

    let dest = paths.libraries_dir.join(&maven_rel);
    if is_cached_valid_pub(&dest, lib.sha1.as_deref(), lib.size, lib.sha1.is_some()) {
        return None;
    }

    let base = lib
        .url
        .as_deref()
        .map(normalize_forge_maven_url)
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| default_maven.to_string());
    let url = if base.ends_with('/') {
        format!("{base}{maven_rel}")
    } else {
        format!("{base}/{maven_rel}")
    };
    let label = dest
        .file_name()
        .map(|f| f.to_string_lossy().to_string())
        .unwrap_or_else(|| lib.name.clone());

    Some(DownloadTask {
        url,
        dest,
        sha1: lib.sha1.clone(),
        size: lib.size,
        label,
    })
}

async fn download_library_with_fallbacks(
    client: &reqwest::Client,
    task: &DownloadTask,
    lib_coord: &str,
    default_maven: &str,
    cancel: &Arc<AtomicBool>,
) -> RiftResult<()> {
    match download_single_file_pub(client, task, cancel, None).await {
        Ok(()) => Ok(()),
        Err(RiftError::Cancelled) => Err(RiftError::Cancelled),
        Err(first_err) => {
            let Some((maven_rel, _)) = maven_coord_to_path(lib_coord) else {
                return Err(first_err);
            };
            let fallbacks = [
                default_maven,
                FORGE_MAVEN_BASE,
                NEOFORGE_MAVEN_BASE,
                MOJANG_LIBS_BASE,
                "https://repo1.maven.org/maven2/",
            ];
            for base in fallbacks {
                let candidate = format!("{base}{maven_rel}");
                if candidate == task.url {
                    continue;
                }
                let mut alt = task.clone();
                alt.url = candidate;
                if download_single_file_pub(client, &alt, cancel, None)
                    .await
                    .is_ok()
                {
                    return Ok(());
                }
            }
            Err(first_err)
        }
    }
}

fn check_processor_outputs_valid(
    outputs: &Option<HashMap<String, String>>,
    data_map: &HashMap<String, String>,
    libraries_dir: &Path,
) -> (bool, Vec<String>) {
    let Some(map) = outputs else {
        return (false, Vec::new());
    };
    if map.is_empty() {
        return (false, Vec::new());
    }

    let mut paths = Vec::with_capacity(map.len());
    let mut all_valid = true;

    for (raw_key, raw_sha) in map {
        let resolved_path = resolve_processor_token(raw_key, data_map, libraries_dir);
        let expected_sha = resolve_processor_token(raw_sha, data_map, libraries_dir);
        let p = PathBuf::from(&resolved_path);
        paths.push(resolved_path);

        if !p.is_file() {
            all_valid = false;
            continue;
        }
        if !expected_sha.is_empty() {
            match sha1_of_file_pub(&p) {
                Ok(actual) if actual.eq_ignore_ascii_case(&expected_sha) => {}
                _ => {
                    all_valid = false;
                }
            }
        }
    }

    (all_valid, paths)
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn prepare_forge_or_neoforge(
    client: &reqwest::Client,
    paths: &AppPaths,
    instance: &Instance,
    client_jar: &Path,
    java_bin: &Path,
    cancel: &Arc<AtomicBool>,
    sink: &LaunchEventSink,
) -> RiftResult<(LoaderProfileOverlay, String)> {
    let loader_name = instance.loader.as_str();
    let default_maven = match instance.loader {
        ModLoader::NeoForge => NEOFORGE_MAVEN_BASE,
        _ => FORGE_MAVEN_BASE,
    };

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

    let profile_dir_name = format!(
        "{loader_name}-{}-{}",
        sanitize_profile_segment(&instance.mc_version),
        sanitize_profile_segment(&resolved_ver)
    );
    let profile_dir = paths.versions_dir.join(&profile_dir_name);
    let cached_overlay_path = profile_dir.join("version.json");
    let marker_path = profile_dir.join("installed.json");

    // Fast path: already installed and all processor output files still present on disk
    if cached_overlay_path.is_file() && marker_path.is_file() {
        if let (Ok(overlay_raw), Ok(marker_raw)) = (
            std::fs::read_to_string(&cached_overlay_path),
            std::fs::read_to_string(&marker_path),
        ) {
            if let (Ok(overlay), Ok(marker)) = (
                serde_json::from_str::<LoaderProfileOverlay>(&overlay_raw),
                serde_json::from_str::<InstalledMarker>(&marker_raw),
            ) {
                let all_outputs_exist = marker
                    .outputs
                    .iter()
                    .all(|p| Path::new(p).is_file());
                if all_outputs_exist {
                    emit_log(
                        sink,
                        &instance.id,
                        format!("using cached {loader_name} {resolved_ver} installation"),
                    );
                    return Ok((overlay, resolved_ver));
                }
            }
        }
    }

    std::fs::create_dir_all(&profile_dir)?;

    // 1. Download Forge / NeoForge installer JAR
    let installers_dir = paths.cache_dir.join("installers");
    std::fs::create_dir_all(&installers_dir)?;
    let installer_path = installers_dir.join(format!("{profile_dir_name}-installer.jar"));

    if !is_valid_installer_archive(&installer_path) {
        emit_progress(
            sink,
            &instance.id,
            format!("downloading {loader_name} {resolved_ver} installer..."),
            26.0,
            Some(format!("{profile_dir_name}-installer.jar")),
            None,
            None,
            None,
        );
        emit_log(
            sink,
            &instance.id,
            format!("downloading {loader_name} {resolved_ver} installer..."),
        );

        let urls = build_installer_urls(&instance.loader, &instance.mc_version, &resolved_ver);
        let candidate_path = TemporaryInstaller(installers_dir.join(format!(
            ".{profile_dir_name}-{}.part",
            uuid::Uuid::new_v4()
        )));
        let mut last_err = None;
        let mut downloaded = false;
        for url in urls {
            let task = DownloadTask {
                url,
                dest: candidate_path.0.clone(),
                sha1: None,
                size: None,
                label: format!("{profile_dir_name}-installer.jar"),
            };
            match download_single_file_pub(client, &task, cancel, None).await {
                Ok(()) => {
                    if publish_installer_candidate(&candidate_path.0, &installer_path)? {
                        downloaded = true;
                        break;
                    }
                    let _ = std::fs::remove_file(&candidate_path.0);
                    last_err = Some(RiftError::Launch(format!(
                        "Downloaded {loader_name} installer is not a valid installer archive"
                    )));
                }
                Err(RiftError::Cancelled) => return Err(RiftError::Cancelled),
                Err(e) => last_err = Some(e),
            }
        }
        if !downloaded {
            return Err(last_err.unwrap_or_else(|| {
                RiftError::Launch(format!(
                    "Failed to download {loader_name} {resolved_ver} installer"
                ))
            }));
        }
    }

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    // 2. Parse install_profile.json & version.json from the installer JAR
    let installer_clone = installer_path.clone();
    let libs_clone = paths.libraries_dir.clone();
    let profile_dir_clone = profile_dir.clone();

    let (install_profile, overlay_raw_opt, extracted_data_files) =
        tokio::task::spawn_blocking(move || -> RiftResult<(InstallProfile, Option<String>, HashMap<String, PathBuf>)> {
            let bundled = extract_bundled_maven_files(&installer_clone, &libs_clone)?;
            let _ = bundled;

            let file = File::open(&installer_clone)?;
            let mut archive = ZipArchive::new(file)
                .map_err(|e| RiftError::Launch(format!("Invalid installer JAR: {e}")))?;

            let profile_text = read_zip_text(&mut archive, "install_profile.json").ok_or_else(|| {
                RiftError::Launch("Installer JAR is missing install_profile.json".to_string())
            })?;
            let profile: InstallProfile = serde_json::from_str(&profile_text).map_err(|e| {
                RiftError::Launch(format!("Failed to parse install_profile.json: {e}"))
            })?;

            // Legacy Forge (<= 1.12.2): extract universal jar specified by `install.filePath`
            if let Some(legacy) = &profile.install {
                if let Some((rel, _)) = maven_coord_to_path(&legacy.path) {
                    let dest = libs_clone.join(rel);
                    if !dest.is_file() {
                        let _ = extract_zip_entry_to(&mut archive, &legacy.file_path, &dest);
                    }
                }
            }

            let version_json_entry = profile
                .json
                .as_deref()
                .unwrap_or("/version.json");
            let overlay_text = read_zip_text(&mut archive, version_json_entry);

            // Extract any `/data/...` files referenced in `install_profile.data`
            let mut data_files = HashMap::new();
            let data_out_dir = profile_dir_clone.join("data");
            for (k, v) in &profile.data {
                if v.client.starts_with('/') {
                    let clean = v.client.trim_start_matches('/');
                    let dest = data_out_dir.join(clean);
                    if extract_zip_entry_to(&mut archive, clean, &dest).is_ok() {
                        data_files.insert(k.clone(), dest);
                    }
                }
            }

            Ok((profile, overlay_text, data_files))
        })
        .await
        .map_err(|e| RiftError::Launch(format!("Failed to inspect installer JAR: {e}")))??;

    // 3. Handle Legacy Forge (1.12.2 and earlier) where `versionInfo` is embedded
    if let Some(version_info) = install_profile.version_info {
        let mut normalized_libs = version_info.libraries;
        for lib in &mut normalized_libs {
            if let Some(ref url) = lib.url {
                lib.url = Some(normalize_forge_maven_url(url));
            }
        }
        let overlay = LoaderProfileOverlay {
            main_class: version_info.main_class,
            minecraft_arguments: version_info.minecraft_arguments,
            arguments: None,
            libraries: normalized_libs,
        };
        let overlay_json = serde_json::to_string_pretty(&overlay)?;
        std::fs::write(&cached_overlay_path, overlay_json)?;
        let marker = InstalledMarker {
            loader: loader_name.to_string(),
            mc_version: instance.mc_version.clone(),
            loader_version: resolved_ver.clone(),
            outputs: Vec::new(),
        };
        std::fs::write(&marker_path, serde_json::to_string_pretty(&marker)?)?;
        emit_log(
            sink,
            &instance.id,
            format!("prepared legacy {loader_name} {resolved_ver} profile"),
        );
        return Ok((overlay, resolved_ver));
    }

    // 4. Modern Forge / NeoForge (spec >= 0 with version.json + processors)
    let _spec = install_profile.spec.unwrap_or(0);
    let overlay_raw = overlay_raw_opt.ok_or_else(|| {
        RiftError::Launch(format!(
            "{loader_name} installer is missing version.json"
        ))
    })?;
    let mut overlay: LoaderProfileOverlay = serde_json::from_str(&overlay_raw).map_err(|e| {
        RiftError::Launch(format!("Failed to parse {loader_name} version.json: {e}"))
    })?;
    for lib in &mut overlay.libraries {
        if let Some(ref url) = lib.url {
            lib.url = Some(normalize_forge_maven_url(url));
        }
    }

    // Download processor libraries required by `install_profile.libraries`
    let mut processor_lib_tasks: Vec<(DownloadTask, String)> = Vec::new();
    for lib in &install_profile.libraries {
        if let Some(task) = build_library_download_task(lib, paths, default_maven) {
            processor_lib_tasks.push((task, lib.name.clone()));
        }
    }

    let total_proc_libs = processor_lib_tasks.len();
    if total_proc_libs > 0 {
        emit_log(
            sink,
            &instance.id,
            format!("downloading {total_proc_libs} {loader_name} installer libraries..."),
        );
        for (idx, (task, coord)) in processor_lib_tasks.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                return Err(RiftError::Cancelled);
            }
            let pct = 28.0 + ((idx as f32) / (total_proc_libs.max(1) as f32)) * 12.0;
            emit_progress(
                sink,
                &instance.id,
                format!("downloading {loader_name} installer libraries..."),
                pct,
                Some(task.label.clone()),
                Some(idx + 1),
                Some(total_proc_libs),
                None,
            );
            download_library_with_fallbacks(client, task, coord, default_maven, cancel).await?;
        }
    }

    // Build substitution map for processor variables
    let mut data_map: HashMap<String, String> = HashMap::new();
    data_map.insert("SIDE".to_string(), "client".to_string());
    data_map.insert(
        "MINECRAFT_JAR".to_string(),
        client_jar.to_string_lossy().to_string(),
    );
    data_map.insert("MINECRAFT_VERSION".to_string(), instance.mc_version.clone());
    data_map.insert(
        "ROOT".to_string(),
        paths.root.to_string_lossy().to_string(),
    );
    data_map.insert(
        "INSTALLER".to_string(),
        installer_path.to_string_lossy().to_string(),
    );
    data_map.insert(
        "LIBRARY_DIR".to_string(),
        paths.libraries_dir.to_string_lossy().to_string(),
    );

    for (key, side_val) in &install_profile.data {
        let resolved = if let Some(extracted_path) = extracted_data_files.get(key) {
            extracted_path.to_string_lossy().to_string()
        } else if let Some(maven_path) = resolve_maven_bracket(&side_val.client, &paths.libraries_dir) {
            maven_path.to_string_lossy().to_string()
        } else if let Some(lit) = side_val
            .client
            .strip_prefix('\'')
            .and_then(|s| s.strip_suffix('\''))
        {
            lit.to_string()
        } else {
            side_val.client.clone()
        };
        data_map.insert(key.clone(), resolved);
    }

    // Filter to client processors
    let client_processors: Vec<&ForgeProcessor> = install_profile
        .processors
        .iter()
        .filter(|p| {
            p.sides
                .as_ref()
                .map(|sides| sides.iter().any(|s| s == "client"))
                .unwrap_or(true)
        })
        .collect();

    let total_procs = client_processors.len();
    let cp_sep = if cfg!(windows) { ";" } else { ":" };
    let mut all_tracked_outputs: Vec<String> = Vec::new();

    for (idx, proc_def) in client_processors.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err(RiftError::Cancelled);
        }

        let (already_valid, out_paths) =
            check_processor_outputs_valid(&proc_def.outputs, &data_map, &paths.libraries_dir);
        all_tracked_outputs.extend(out_paths);
        if already_valid {
            emit_log(
                sink,
                &instance.id,
                format!(
                    "processor {}/{total_procs} already up-to-date ({})",
                    idx + 1,
                    proc_def.jar
                ),
            );
            continue;
        }

        let pct = 40.0 + ((idx as f32) / (total_procs.max(1) as f32)) * 18.0;
        let jar_short = proc_def
            .jar
            .split(':')
            .nth(1)
            .unwrap_or(&proc_def.jar)
            .to_string();
        emit_progress(
            sink,
            &instance.id,
            format!("running {loader_name} installer ({}/{total_procs})...", idx + 1),
            pct,
            Some(jar_short.clone()),
            Some(idx + 1),
            Some(total_procs),
            None,
        );
        emit_log(
            sink,
            &instance.id,
            format!("running processor {}/{total_procs}: {}", idx + 1, proc_def.jar),
        );

        let (jar_rel, _) = maven_coord_to_path(&proc_def.jar).ok_or_else(|| {
            RiftError::Launch(format!("Invalid processor Maven coordinate: {}", proc_def.jar))
        })?;
        let proc_jar_path = paths.libraries_dir.join(&jar_rel);
        let main_class = read_jar_main_class(&proc_jar_path)?;

        let mut cp_entries: Vec<String> = vec![proc_jar_path.to_string_lossy().to_string()];
        for cp_coord in &proc_def.classpath {
            if let Some((rel, _)) = maven_coord_to_path(cp_coord) {
                cp_entries.push(paths.libraries_dir.join(rel).to_string_lossy().to_string());
            }
        }
        let classpath_arg = cp_entries.join(cp_sep);

        let resolved_args: Vec<String> = proc_def
            .args
            .iter()
            .map(|a| resolve_processor_token(a, &data_map, &paths.libraries_dir))
            .collect();

        let mut cmd = Command::new(java_bin);
        cmd.arg("-cp")
            .arg(&classpath_arg)
            .arg(&main_class)
            .args(&resolved_args)
            .current_dir(&profile_dir)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(Stdio::null());

        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| {
            RiftError::Launch(format!(
                "Failed to spawn {loader_name} processor '{jar_short}': {e}"
            ))
        })?;

        let stdout_task = child.stdout.take().map(|stdout| {
            let sink = sink.clone();
            let id = instance.id.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() {
                        emit_log(&sink, &id, format!("[installer] {trimmed}"));
                    }
                }
            })
        });

        let stderr_task = child.stderr.take().map(|stderr| {
            let sink = sink.clone();
            let id = instance.id.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() {
                        emit_log(&sink, &id, format!("[installer] {trimmed}"));
                    }
                }
            })
        });

        let status = loop {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill().await;
                let _ = child.wait().await;
                return Err(RiftError::Cancelled);
            }
            if let Some(status) = child.try_wait().map_err(|e| {
                RiftError::Launch(format!("Failed polling {loader_name} processor: {e}"))
            })? {
                break status;
            }
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        };

        if let Some(t) = stdout_task {
            let _ = t.await;
        }
        if let Some(t) = stderr_task {
            let _ = t.await;
        }

        if !status.success() {
            return Err(RiftError::Launch(format!(
                "{loader_name} processor '{jar_short}' exited with status {status}"
            )));
        }

        // Verify expected outputs if declared
        if proc_def.outputs.as_ref().is_some_and(|m| !m.is_empty()) {
            let (valid_after, _) =
                check_processor_outputs_valid(&proc_def.outputs, &data_map, &paths.libraries_dir);
            if !valid_after {
                return Err(RiftError::Launch(format!(
                    "{loader_name} processor '{jar_short}' output verification failed"
                )));
            }
        }
    }

    // Persist overlay JSON and completion marker
    let serialized_overlay = serde_json::to_string_pretty(&overlay)?;
    std::fs::write(&cached_overlay_path, serialized_overlay)?;
    let marker = InstalledMarker {
        loader: loader_name.to_string(),
        mc_version: instance.mc_version.clone(),
        loader_version: resolved_ver.clone(),
        outputs: all_tracked_outputs,
    };
    let mut f = File::create(&marker_path)?;
    f.write_all(serde_json::to_string_pretty(&marker)?.as_bytes())?;

    emit_log(
        sink,
        &instance.id,
        format!("{loader_name} {resolved_ver} installation complete"),
    );

    Ok((overlay, resolved_ver))
}

/// Ensures legacy Forge `VersionArguments` merge helper stays accessible.
#[allow(dead_code)]
fn _touch_version_args(_: Option<VersionArguments>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_installer_must_be_a_zip_with_install_profile() {
        let path = std::env::temp_dir().join(format!(
            "rift-forge-installer-{}.jar",
            uuid::Uuid::new_v4()
        ));

        std::fs::write(&path, b"not a jar").unwrap();
        assert!(!is_valid_installer_archive(&path));

        let file = File::create(&path).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        archive
            .start_file("install_profile.json", zip::write::SimpleFileOptions::default())
            .unwrap();
        archive.write_all(br#"{"spec":0}"#).unwrap();
        archive.finish().unwrap();
        assert!(is_valid_installer_archive(&path));

        let file = File::create(&path).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        archive
            .start_file("install_profile.json", zip::write::SimpleFileOptions::default())
            .unwrap();
        archive.write_all(b"{").unwrap();
        archive.finish().unwrap();
        assert!(!is_valid_installer_archive(&path));

        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn invalid_downloaded_installer_is_not_published() {
        let candidate = std::env::temp_dir().join(format!(
            "rift-forge-candidate-{}.jar",
            uuid::Uuid::new_v4()
        ));
        let destination = std::env::temp_dir().join(format!(
            "rift-forge-published-{}.jar",
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&candidate, b"not a jar").unwrap();

        assert!(!publish_installer_candidate(&candidate, &destination).unwrap());
        assert!(!destination.exists());

        let file = File::create(&destination).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        archive
            .start_file("install_profile.json", zip::write::SimpleFileOptions::default())
            .unwrap();
        archive.write_all(br#"{"spec":0}"#).unwrap();
        archive.finish().unwrap();
        assert!(publish_installer_candidate(&candidate, &destination).unwrap());
        assert!(is_valid_installer_archive(&destination));

        std::fs::remove_file(candidate).unwrap();
        std::fs::remove_file(destination).unwrap();
    }

    #[test]
    fn resolves_forge_and_neoforge_installer_urls() {
        let nf = build_installer_urls(&ModLoader::NeoForge, "1.21.1", "21.1.94");
        assert_eq!(
            nf[0],
            "https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.94/neoforge-21.1.94-installer.jar"
        );

        let nf_legacy = build_installer_urls(&ModLoader::NeoForge, "1.20.1", "47.1.106");
        assert_eq!(
            nf_legacy[0],
            "https://maven.neoforged.net/releases/net/neoforged/forge/1.20.1-47.1.106/forge-1.20.1-47.1.106-installer.jar"
        );

        let forge = build_installer_urls(&ModLoader::Forge, "1.20.1", "47.3.0");
        assert_eq!(
            forge[0],
            "https://maven.minecraftforge.net/net/minecraftforge/forge/1.20.1-47.3.0/forge-1.20.1-47.3.0-installer.jar"
        );

        let forge_prefixed = build_installer_urls(&ModLoader::Forge, "1.20.1", "1.20.1-47.3.0");
        assert_eq!(forge_prefixed[0], forge[0]);
    }

    #[test]
    fn resolves_processor_tokens_and_maven_brackets() {
        let libs = Path::new("/tmp/rift/libraries");
        let mut data = HashMap::new();
        data.insert("MINECRAFT_JAR".to_string(), "/tmp/mc/1.21.1.jar".to_string());
        data.insert("SIDE".to_string(), "client".to_string());

        assert_eq!(
            resolve_processor_token("{MINECRAFT_JAR}", &data, libs),
            "/tmp/mc/1.21.1.jar"
        );
        assert_eq!(
            resolve_processor_token("'literal-value'", &data, libs),
            "literal-value"
        );
        let expected_maven = libs
            .join("net")
            .join("minecraft")
            .join("client")
            .join("1.21.1")
            .join("client-1.21.1-srg.jar");
        assert_eq!(
            resolve_processor_token("[net.minecraft:client:1.21.1:srg@jar]", &data, libs),
            expected_maven.to_string_lossy()
        );
        assert_eq!(
            resolve_processor_token("--side={SIDE}", &data, libs),
            "--side=client"
        );
    }

    #[test]
    fn parses_folded_manifest_main_class() {
        let manifest = "Manifest-Version: 1.0\r\nMain-Class: net.minecraftforge.installertools.\r\n ConsoleTool\r\nImplementation-Title: Test\r\n";
        assert_eq!(
            parse_manifest_main_class(manifest).as_deref(),
            Some("net.minecraftforge.installertools.ConsoleTool")
        );
    }

    #[test]
    fn normalizes_legacy_forge_maven_http_urls() {
        assert_eq!(
            normalize_forge_maven_url("http://files.minecraftforge.net/maven/"),
            "https://maven.minecraftforge.net/"
        );
    }
}
