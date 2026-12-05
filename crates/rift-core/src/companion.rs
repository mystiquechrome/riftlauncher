//! Built-in Rift Companion mod discovery, status detection, and installation/updating.
//!
//! Rift Companion is shipped with the launcher (and built locally during development).
//! Comparing SHA-256 digests between the bundled JAR and an instance's installed JAR
//! ensures every new build—even with the same version string—is detected immediately.

use std::collections::{BTreeSet, HashMap};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rusqlite::params;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::ZipArchive;

use crate::error::{RiftError, RiftResult};
use crate::instances::{self, Instance, ModLoader};
use crate::storage::{AppPaths, Database};

pub const COMPANION_MOD_ID: &str = "riftcompanion";
pub const FABRIC_API_MOD_ID: &str = "fabric-api";
pub const FABRIC_API_MODRINTH_PROJECT_ID: &str = "P7dR8mSH";

#[derive(Debug, Clone)]
pub struct BundledCompanionJar {
    pub path: PathBuf,
    pub file_name: String,
    pub version: String,
    pub mc_version: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub mtime_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionInstanceStatus {
    pub instance_id: String,
    pub supported: bool,
    pub unsupported_reason: Option<String>,
    pub supported_mc_versions: Vec<String>,
    pub bundled_version: Option<String>,
    pub bundled_sha256: Option<String>,
    pub bundled_file_name: Option<String>,
    pub bundled_mtime_ms: Option<u64>,
    pub installed: bool,
    pub installed_enabled: bool,
    pub installed_version: Option<String>,
    pub installed_sha256: Option<String>,
    pub installed_file_name: Option<String>,
    pub update_available: bool,
    pub has_fabric_api: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionOverviewSummary {
    pub bundled_version: Option<String>,
    pub bundled_sha256: Option<String>,
    pub bundled_mtime_ms: Option<u64>,
    pub supported_mc_versions: Vec<String>,
    pub instances: HashMap<String, CompanionInstanceStatus>,
    pub outdated_instance_ids: Vec<String>,
    pub eligible_not_installed_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionInstallResult {
    pub status: CompanionInstanceStatus,
    pub installed_file_name: String,
    pub was_update: bool,
    pub fabric_api_installed: bool,
    pub fabric_api_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionBatchError {
    pub instance_id: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionBatchUpdateResult {
    pub updated: Vec<CompanionInstallResult>,
    pub failed: Vec<CompanionBatchError>,
}

#[derive(Debug, Clone)]
struct FabricModMeta {
    id: String,
    version: Option<String>,
    minecraft_dep: Option<String>,
}

#[derive(Debug, Clone)]
struct InstalledCompanionScan {
    file_name: String,
    enabled: bool,
    version: Option<String>,
    sha256: String,
}

fn sha256_file(path: &Path) -> RiftResult<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 32 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

fn file_mtime_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn read_fabric_mod_meta(jar_path: &Path) -> Option<FabricModMeta> {
    let file = File::open(jar_path).ok()?;
    let mut archive = ZipArchive::new(file).ok()?;
    let mut entry = archive.by_name("fabric.mod.json").ok()?;
    let mut raw = String::new();
    entry.read_to_string(&mut raw).ok()?;
    let json: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let id = json.get("id")?.as_str()?.trim().to_string();
    if id.is_empty() {
        return None;
    }
    let version = json
        .get("version")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let minecraft_dep = match json.get("depends").and_then(|d| d.get("minecraft")) {
        Some(serde_json::Value::String(s)) => Some(s.trim().to_string()),
        Some(serde_json::Value::Array(arr)) => arr
            .first()
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string()),
        _ => None,
    };
    Some(FabricModMeta {
        id,
        version,
        minecraft_dep,
    })
}

fn normalize_mc_version_constraint(raw: &str) -> Option<String> {
    let trimmed = raw
        .trim()
        .trim_start_matches('~')
        .trim_start_matches('^')
        .trim_start_matches(">=")
        .trim_start_matches("<=")
        .trim_start_matches('=')
        .trim();
    if trimmed.is_empty() || trimmed == "*" {
        return None;
    }
    // Strip trailing wildcard like "26.3.x" -> "26.3"
    let cleaned = trimmed
        .trim_end_matches(".x")
        .trim_end_matches(".*")
        .trim();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

fn parse_mc_version_from_filename(file_name: &str) -> Option<String> {
    // Expected pattern: rift-companion-mc26.3-0.1.0.jar
    let marker = "-mc";
    let idx = file_name.find(marker)?;
    let rest = &file_name[idx + marker.len()..];
    let end = rest.find('-')?;
    let ver = rest[..end].trim();
    if ver.is_empty() {
        None
    } else {
        Some(ver.to_string())
    }
}

fn mc_version_matches(instance_mc: &str, target_mc: &str) -> bool {
    let inst = instance_mc.trim();
    let target = target_mc.trim();
    inst == target || inst.starts_with(&format!("{target}."))
}

/// Discovers bundled Rift Companion JARs across candidate directories.
/// If multiple directories contain a JAR for the same MC version, the newest `mtime_ms` wins
/// (so fresh local dev builds in `companion-mod/build/libs` automatically take precedence).
pub fn discover_bundled_jars(search_dirs: &[PathBuf]) -> Vec<BundledCompanionJar> {
    let mut by_mc: HashMap<String, BundledCompanionJar> = HashMap::new();

    for dir in search_dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(file_name) = entry.file_name().to_str().map(|s| s.to_string()) else {
                continue;
            };
            let lower = file_name.to_lowercase();
            if !lower.ends_with(".jar")
                || lower.ends_with("-sources.jar")
                || lower.ends_with("-dev.jar")
                || lower.ends_with("-javadoc.jar")
            {
                continue;
            }
            if !lower.contains("companion") {
                continue;
            }

            let Some(meta) = read_fabric_mod_meta(&path) else {
                continue;
            };
            if meta.id != COMPANION_MOD_ID {
                continue;
            }

            let mc_version = meta
                .minecraft_dep
                .as_deref()
                .and_then(normalize_mc_version_constraint)
                .or_else(|| parse_mc_version_from_filename(&file_name));
            let Some(mc_version) = mc_version else {
                continue;
            };

            let Ok(sha256) = sha256_file(&path) else {
                continue;
            };
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let mtime_ms = file_mtime_ms(&path);
            let version = meta.version.unwrap_or_else(|| "0.1.0".to_string());

            let candidate = BundledCompanionJar {
                path,
                file_name,
                version,
                mc_version: mc_version.clone(),
                sha256,
                size_bytes,
                mtime_ms,
            };

            match by_mc.get(&mc_version) {
                Some(existing) if existing.mtime_ms >= candidate.mtime_ms => {}
                _ => {
                    by_mc.insert(mc_version, candidate);
                }
            }
        }
    }

    let mut out: Vec<BundledCompanionJar> = by_mc.into_values().collect();
    out.sort_by(|a, b| b.mc_version.cmp(&a.mc_version));
    out
}

fn scan_instance_mods_for_companion(mods_dir: &Path) -> (Option<InstalledCompanionScan>, bool) {
    let Ok(entries) = std::fs::read_dir(mods_dir) else {
        return (None, false);
    };

    let mut installed: Option<InstalledCompanionScan> = None;
    let mut has_fabric_api = false;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        let lower = file_name.to_lowercase();
        let enabled = if lower.ends_with(".jar") {
            true
        } else if lower.ends_with(".jar.disabled") {
            false
        } else {
            continue;
        };

        if enabled && lower.starts_with("fabric-api-") {
            has_fabric_api = true;
        }

        if let Some(meta) = read_fabric_mod_meta(&path) {
            if meta.id == COMPANION_MOD_ID {
                if let Ok(sha256) = sha256_file(&path) {
                    // Prefer an enabled copy if duplicates exist
                    let replace = match &installed {
                        None => true,
                        Some(prev) => !prev.enabled && enabled,
                    };
                    if replace {
                        installed = Some(InstalledCompanionScan {
                            file_name,
                            enabled,
                            version: meta.version,
                            sha256,
                        });
                    }
                }
            } else if enabled && meta.id == FABRIC_API_MOD_ID {
                has_fabric_api = true;
            }
        }
    }

    (installed, has_fabric_api)
}

fn find_matching_bundled<'a>(
    bundled: &'a [BundledCompanionJar],
    mc_version: &str,
) -> Option<&'a BundledCompanionJar> {
    bundled
        .iter()
        .find(|j| mc_version_matches(mc_version, &j.mc_version))
}

pub fn inspect_instance_companion(
    paths: &AppPaths,
    instance: &Instance,
    bundled: &[BundledCompanionJar],
) -> CompanionInstanceStatus {
    let supported_mc_versions: Vec<String> = bundled
        .iter()
        .map(|b| b.mc_version.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .rev()
        .collect();

    let matching_jar = find_matching_bundled(bundled, &instance.mc_version);

    let (supported, unsupported_reason, effective_jar) = if bundled.is_empty() {
        (false, Some("not_bundled".to_string()), None)
    } else if !matches!(instance.loader, ModLoader::Fabric) {
        if matching_jar.is_some() {
            (false, Some("requires_fabric".to_string()), None)
        } else {
            (false, Some("unsupported_mc_version".to_string()), None)
        }
    } else if let Some(jar) = matching_jar {
        (true, None, Some(jar))
    } else {
        (false, Some("unsupported_mc_version".to_string()), None)
    };

    let mods_dir = paths.instance_dir(&instance.id).join("mods");
    let (installed_scan, has_fabric_api) = scan_instance_mods_for_companion(&mods_dir);

    let update_available = match (&installed_scan, effective_jar) {
        (Some(inst), Some(jar)) => inst.sha256 != jar.sha256,
        _ => false,
    };

    CompanionInstanceStatus {
        instance_id: instance.id.clone(),
        supported,
        unsupported_reason,
        supported_mc_versions,
        bundled_version: effective_jar.map(|j| j.version.clone()),
        bundled_sha256: effective_jar.map(|j| j.sha256.clone()),
        bundled_file_name: effective_jar.map(|j| j.file_name.clone()),
        bundled_mtime_ms: effective_jar.map(|j| j.mtime_ms),
        installed: installed_scan.is_some(),
        installed_enabled: installed_scan.as_ref().map(|i| i.enabled).unwrap_or(false),
        installed_version: installed_scan.as_ref().and_then(|i| i.version.clone()),
        installed_sha256: installed_scan.as_ref().map(|i| i.sha256.clone()),
        installed_file_name: installed_scan.as_ref().map(|i| i.file_name.clone()),
        update_available,
        has_fabric_api,
    }
}

pub fn get_companion_overview(
    db: &Database,
    paths: &AppPaths,
    search_dirs: &[PathBuf],
) -> RiftResult<CompanionOverviewSummary> {
    let bundled = discover_bundled_jars(search_dirs);
    let all_instances = instances::list_instances(db, paths)?;

    let supported_mc_versions: Vec<String> = bundled
        .iter()
        .map(|b| b.mc_version.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .rev()
        .collect();

    let primary_jar = bundled.first();
    let mut instances_map = HashMap::with_capacity(all_instances.len());
    let mut outdated_instance_ids = Vec::new();
    let mut eligible_not_installed_ids = Vec::new();

    for inst in &all_instances {
        let st = inspect_instance_companion(paths, inst, &bundled);
        if st.update_available {
            outdated_instance_ids.push(inst.id.clone());
        } else if st.supported && !st.installed {
            eligible_not_installed_ids.push(inst.id.clone());
        }
        instances_map.insert(inst.id.clone(), st);
    }

    Ok(CompanionOverviewSummary {
        bundled_version: primary_jar.map(|j| j.version.clone()),
        bundled_sha256: primary_jar.map(|j| j.sha256.clone()),
        bundled_mtime_ms: primary_jar.map(|j| j.mtime_ms),
        supported_mc_versions,
        instances: instances_map,
        outdated_instance_ids,
        eligible_not_installed_ids,
    })
}

pub fn get_instance_companion_status(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    search_dirs: &[PathBuf],
) -> RiftResult<CompanionInstanceStatus> {
    let inst = instances::get_instance(db, paths, instance_id)?;
    let bundled = discover_bundled_jars(search_dirs);
    Ok(inspect_instance_companion(paths, &inst, &bundled))
}

fn set_instance_companion_flag(db: &Database, instance_id: &str, enabled: bool) -> RiftResult<()> {
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE instances SET companion_enabled = ?1 WHERE id = ?2",
            params![if enabled { 1 } else { 0 }, instance_id],
        )?;
        Ok(())
    })
}

fn remove_companion_jars_in_dir(mods_dir: &Path) -> RiftResult<bool> {
    if !mods_dir.exists() {
        return Ok(false);
    }
    let mut removed_any = false;
    let mut sources = instances::read_mod_sources(mods_dir);
    let mut sources_changed = false;

    for entry in std::fs::read_dir(mods_dir)?.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        let lower = file_name.to_lowercase();
        if !lower.ends_with(".jar") && !lower.ends_with(".jar.disabled") {
            continue;
        }
        let is_companion = read_fabric_mod_meta(&path)
            .map(|m| m.id == COMPANION_MOD_ID)
            .unwrap_or(false);
        if is_companion {
            std::fs::remove_file(&path)?;
            removed_any = true;
            let canonical = file_name.strip_suffix(".disabled").unwrap_or(&file_name);
            if sources.remove(canonical).is_some() {
                sources_changed = true;
            }
        }
    }

    if sources_changed {
        let _ = instances::write_mod_sources(mods_dir, &sources);
    }
    Ok(removed_any)
}

/// Installs or updates Rift Companion in a compatible instance (Fabric + matching MC version),
/// and automatically installs Fabric API from Modrinth if not already present.
pub async fn install_or_update_companion(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    search_dirs: &[PathBuf],
) -> RiftResult<CompanionInstallResult> {
    let inst = instances::get_instance(db, paths, instance_id)?;
    let bundled = discover_bundled_jars(search_dirs);

    if !matches!(inst.loader, ModLoader::Fabric) {
        return Err(RiftError::Validation(
            "Rift Companion currently requires the Fabric mod loader".to_string(),
        ));
    }

    let jar = find_matching_bundled(&bundled, &inst.mc_version)
        .cloned()
        .ok_or_else(|| {
            let versions: Vec<&str> = bundled.iter().map(|b| b.mc_version.as_str()).collect();
            if versions.is_empty() {
                RiftError::NotFound("Bundled Rift Companion JAR not found".to_string())
            } else {
                RiftError::Validation(format!(
                    "Rift Companion is currently supported only for Minecraft {}",
                    versions.join(", ")
                ))
            }
        })?;

    let mods_dir = paths.instance_dir(instance_id).join("mods");
    std::fs::create_dir_all(&mods_dir)?;

    let (was_update, has_fabric_api) = {
        let _guard = crate::modrinth::try_local_install_lock(&mods_dir)?;
        let (prev_scan, has_fapi) = scan_instance_mods_for_companion(&mods_dir);
        let had_prev = prev_scan.is_some();

        remove_companion_jars_in_dir(&mods_dir)?;

        let dest = mods_dir.join(&jar.file_name);
        let staged = mods_dir.join(format!(".rift-companion-{}.part", Uuid::new_v4()));
        let copy_res = std::fs::copy(&jar.path, &staged).and_then(|_| std::fs::rename(&staged, &dest));
        if let Err(err) = copy_res {
            let _ = std::fs::remove_file(&staged);
            return Err(err.into());
        }

        (had_prev, has_fapi)
    };

    set_instance_companion_flag(db, instance_id, true)?;

    let mut fabric_api_installed = false;
    let mut fabric_api_error = None;
    if !has_fabric_api {
        match crate::modrinth::install_mod(
            paths,
            instance_id,
            &inst.mc_version,
            &inst.loader,
            FABRIC_API_MODRINTH_PROJECT_ID,
            None,
            Some("fabric-api".to_string()),
            Some("Fabric API".to_string()),
            None,
            None,
        )
        .await
        {
            Ok(_) => {
                fabric_api_installed = true;
            }
            Err(err) => {
                fabric_api_error = Some(err.to_string());
            }
        }
    }

    let status = inspect_instance_companion(paths, &inst, &bundled);
    Ok(CompanionInstallResult {
        status,
        installed_file_name: jar.file_name,
        was_update,
        fabric_api_installed,
        fabric_api_error,
    })
}

pub async fn update_all_outdated_companions(
    db: &Database,
    paths: &AppPaths,
    search_dirs: &[PathBuf],
) -> RiftResult<CompanionBatchUpdateResult> {
    let overview = get_companion_overview(db, paths, search_dirs)?;
    let mut updated = Vec::new();
    let mut failed = Vec::new();

    for id in overview.outdated_instance_ids {
        match install_or_update_companion(db, paths, &id, search_dirs).await {
            Ok(res) => updated.push(res),
            Err(err) => failed.push(CompanionBatchError {
                instance_id: id,
                error: err.to_string(),
            }),
        }
    }

    Ok(CompanionBatchUpdateResult { updated, failed })
}

pub fn remove_companion(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    search_dirs: &[PathBuf],
) -> RiftResult<CompanionInstanceStatus> {
    let inst = instances::get_instance(db, paths, instance_id)?;
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    {
        let _guard = crate::modrinth::try_local_install_lock(&mods_dir)?;
        remove_companion_jars_in_dir(&mods_dir)?;
    }
    set_instance_companion_flag(db, instance_id, false)?;
    let bundled = discover_bundled_jars(search_dirs);
    Ok(inspect_instance_companion(paths, &inst, &bundled))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instances::CreateInstanceInput;
    use crate::RiftCore;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn write_test_jar(path: &Path, mod_id: &str, version: &str, mc_dep: &str, payload: &[u8]) {
        let file = File::create(path).expect("create jar");
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default();
        zip.start_file("fabric.mod.json", opts).unwrap();
        let meta = serde_json::json!({
            "schemaVersion": 1,
            "id": mod_id,
            "version": version,
            "name": "Rift Companion",
            "depends": {
                "minecraft": mc_dep
            }
        });
        zip.write_all(meta.to_string().as_bytes()).unwrap();
        zip.start_file("payload.bin", opts).unwrap();
        zip.write_all(payload).unwrap();
        zip.finish().unwrap();
    }

    #[tokio::test]
    async fn companion_detects_install_and_hash_updates() {
        let temp_dir = std::env::temp_dir().join(format!("rift-comp-test-{}", Uuid::new_v4()));
        let bundle_dir = temp_dir.join("bundled");
        std::fs::create_dir_all(&bundle_dir).unwrap();

        let jar_path = bundle_dir.join("rift-companion-mc26.3-0.1.0.jar");
        write_test_jar(&jar_path, "riftcompanion", "0.1.0", "~26.3", b"build-1");

        let core = RiftCore::init(temp_dir.join("data")).unwrap();

        let fabric_26_3 = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "Test 26.3".to_string(),
                mc_version: "26.3".to_string(),
                loader: ModLoader::Fabric,
                loader_version: None,
                memory_mb: None,
                icon_accent: None,
                icon_data: None,
                description: None,
                companion_enabled: None,
                mc_options_mode: None,
            },
        )
        .unwrap();

        let fabric_1_21 = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "Old 1.21.1".to_string(),
                mc_version: "1.21.1".to_string(),
                loader: ModLoader::Fabric,
                loader_version: None,
                memory_mb: None,
                icon_accent: None,
                icon_data: None,
                description: None,
                companion_enabled: None,
                mc_options_mode: None,
            },
        )
        .unwrap();

        // Put fake fabric-api jar so test stays 100% offline
        let fapi_jar = core
            .paths
            .instance_dir(&fabric_26_3.id)
            .join("mods")
            .join("fabric-api-0.168.0+26.3.jar");
        write_test_jar(&fapi_jar, "fabric-api", "0.168.0+26.3", "~26.3", b"fapi");

        let search_dirs = vec![bundle_dir.clone()];

        let overview = get_companion_overview(&core.db, &core.paths, &search_dirs).unwrap();
        assert_eq!(overview.supported_mc_versions, vec!["26.3".to_string()]);
        assert_eq!(overview.eligible_not_installed_ids, vec![fabric_26_3.id.clone()]);
        assert!(overview.outdated_instance_ids.is_empty());
        assert!(!overview.instances[&fabric_1_21.id].supported);
        assert_eq!(
            overview.instances[&fabric_1_21.id].unsupported_reason.as_deref(),
            Some("unsupported_mc_version")
        );

        // Install
        let install_res =
            install_or_update_companion(&core.db, &core.paths, &fabric_26_3.id, &search_dirs)
                .await
                .unwrap();
        assert!(!install_res.was_update);
        assert!(install_res.status.installed);
        assert!(install_res.status.installed_enabled);
        assert!(!install_res.status.update_available);

        // Rebuild JAR with same version 0.1.0 but different content -> SHA-256 detects update!
        write_test_jar(&jar_path, "riftcompanion", "0.1.0", "~26.3", b"build-2-updated");

        let overview2 = get_companion_overview(&core.db, &core.paths, &search_dirs).unwrap();
        assert_eq!(overview2.outdated_instance_ids, vec![fabric_26_3.id.clone()]);
        assert!(overview2.instances[&fabric_26_3.id].update_available);

        // Batch update
        let batch = update_all_outdated_companions(&core.db, &core.paths, &search_dirs)
            .await
            .unwrap();
        assert_eq!(batch.updated.len(), 1);
        assert!(batch.updated[0].was_update);
        assert!(!batch.updated[0].status.update_available);
        assert!(batch.failed.is_empty());

        // Remove
        let removed = remove_companion(&core.db, &core.paths, &fabric_26_3.id, &search_dirs).unwrap();
        assert!(!removed.installed);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
