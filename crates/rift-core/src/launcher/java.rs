use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::error::{RiftError, RiftResult};
use crate::launcher::events::{emit_log, emit_progress, LaunchEvent, LaunchEventSink};
use crate::platform;
use crate::storage::AppPaths;

pub const STANDARD_JAVA_MAJORS: [u32; 4] = [8, 17, 21, 25];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedJavaRuntime {
    pub major: u32,
    pub installed: bool,
    pub version: Option<String>,
    pub vendor: Option<String>,
    pub path: Option<String>,
    pub size_bytes: u64,
    pub recommended_for: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaInstallProgress {
    pub major: u32,
    pub stage: String,
    pub progress: f32,
    pub speed_bytes_per_sec: Option<u64>,
}

pub type JavaInstallProgressSink = Arc<dyn Fn(JavaInstallProgress) + Send + Sync>;

static JAVA_INSTALL_LOCKS: OnceLock<
    std::sync::Mutex<std::collections::HashMap<PathBuf, Weak<tokio::sync::Mutex<()>>>>,
> = OnceLock::new();

struct TemporaryPath(PathBuf);

impl Drop for TemporaryPath {
    fn drop(&mut self) {
        if self.0.is_dir() {
            let _ = std::fs::remove_dir_all(&self.0);
        } else {
            let _ = std::fs::remove_file(&self.0);
        }
    }
}

fn java_install_lock(path: &Path) -> RiftResult<Arc<tokio::sync::Mutex<()>>> {
    let locks = JAVA_INSTALL_LOCKS.get_or_init(|| std::sync::Mutex::new(Default::default()));
    let mut locks = locks.lock().map_err(|_| RiftError::LockPoisoned)?;
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(path).and_then(Weak::upgrade) {
        return Ok(lock);
    }

    let lock = Arc::new(tokio::sync::Mutex::new(()));
    locks.insert(path.to_path_buf(), Arc::downgrade(&lock));
    Ok(lock)
}

fn normalize_adoptium_major(required_major: u32) -> u32 {
    match required_major {
        0..=8 => 8,
        9..=17 => 17,
        18..=21 => 21,
        other => other,
    }
}

fn find_java_binary_in_dir(root: &Path) -> Option<PathBuf> {
    let bin_name = if cfg!(windows) { "java.exe" } else { "java" };
    let direct = [
        root.join("bin").join(bin_name),
        root.join("Contents/Home/bin").join(bin_name),
    ];
    for p in direct {
        if p.is_file() {
            return Some(p);
        }
    }

    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            for sub in [
                p.join("bin").join(bin_name),
                p.join("Contents/Home/bin").join(bin_name),
            ] {
                if sub.is_file() {
                    return Some(sub);
                }
            }
        }
    }

    None
}

fn ensure_executable(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(path) {
            let mut perms = meta.permissions();
            let mode = perms.mode();
            if mode & 0o111 == 0 {
                perms.set_mode(mode | 0o755);
                let _ = std::fs::set_permissions(path, perms);
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

fn adoptium_os_arch(major: u32) -> (&'static str, &'static str) {
    let os = match std::env::consts::OS {
        "macos" => "mac",
        "windows" => "windows",
        _ => "linux",
    };

    let mut arch = match std::env::consts::ARCH {
        "aarch64" => "aarch64",
        "x86" => "x32",
        _ => "x64",
    };

    // Eclipse Adoptium does not publish macOS aarch64 builds for Java 8 (x64 runs via Rosetta 2),
    // nor Windows aarch64 builds for Java <= 17 (x64 runs via Windows ARM64 emulation).
    if os == "mac" && arch == "aarch64" && major <= 8 {
        arch = "x64";
    } else if os == "windows" && arch == "aarch64" && major <= 17 {
        arch = "x64";
    }

    (os, arch)
}

fn java_recommended_label(major: u32) -> &'static str {
    match major {
        8 => "MC ≤ 1.16.5",
        17 => "MC 1.17 – 1.20.4",
        21 => "MC 1.20.5 – 1.21.x",
        25 => "MC 26+",
        _ => "Custom",
    }
}

fn inspect_managed_slot(paths: &AppPaths, major: u32) -> ManagedJavaRuntime {
    let dir = paths.java_dir.join(format!("temurin-{major}"));
    if !dir.is_dir() {
        return ManagedJavaRuntime {
            major,
            installed: false,
            version: None,
            vendor: None,
            path: None,
            size_bytes: 0,
            recommended_for: java_recommended_label(major).to_string(),
        };
    }

    let size_bytes = platform::dir_size_pub(&dir);
    let bin = find_java_binary_in_dir(&dir);
    let info = bin.as_deref().and_then(platform::inspect_java_binary_pub);

    ManagedJavaRuntime {
        major,
        installed: bin.is_some(),
        version: info.as_ref().map(|i| i.version.clone()),
        vendor: info
            .as_ref()
            .map(|i| i.vendor.clone())
            .or_else(|| bin.as_ref().map(|_| "Eclipse Temurin".to_string())),
        path: info
            .map(|i| i.path)
            .or_else(|| bin.map(|p| p.to_string_lossy().to_string())),
        size_bytes,
        recommended_for: java_recommended_label(major).to_string(),
    }
}

pub fn list_managed_javas(paths: &AppPaths) -> Vec<ManagedJavaRuntime> {
    let mut majors: Vec<u32> = STANDARD_JAVA_MAJORS.to_vec();

    if let Ok(entries) = std::fs::read_dir(&paths.java_dir) {
        for entry in entries.flatten() {
            if !entry.path().is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(rest) = name.strip_prefix("temurin-") {
                if let Ok(m) = rest.parse::<u32>() {
                    if !majors.contains(&m) {
                        majors.push(m);
                    }
                }
            }
        }
    }

    majors.sort_unstable();
    majors
        .into_iter()
        .map(|m| inspect_managed_slot(paths, m))
        .collect()
}

pub async fn install_managed_java(
    paths: &AppPaths,
    major: u32,
    on_progress: Option<JavaInstallProgressSink>,
) -> RiftResult<ManagedJavaRuntime> {
    if !matches!(major, 8 | 11 | 17 | 21 | 25) {
        return Err(RiftError::Validation(format!(
            "Unsupported managed Java major version: {major}"
        )));
    }

    let install_lock = java_install_lock(&paths.java_dir.join(format!("temurin-{major}")))?;
    let _guard = install_lock.lock().await;

    let client = reqwest::Client::builder()
        .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .build()?;

    let cancel = Arc::new(AtomicBool::new(false));
    let progress_cb = on_progress.clone();
    let sink: LaunchEventSink = Arc::new(move |event| {
        if let LaunchEvent::Progress {
            stage,
            progress,
            speed_bytes_per_sec,
            ..
        } = event
        {
            if let Some(cb) = &progress_cb {
                // Remap internal 10..24% launch progress slice to 0..95% standalone progress
                let normalized = ((progress - 10.0) / 14.0).clamp(0.0, 1.0) * 95.0;
                cb(JavaInstallProgress {
                    major,
                    stage,
                    progress: normalized,
                    speed_bytes_per_sec,
                });
            }
        }
    });

    download_adoptium_jre(&client, paths, major, "java-manager", &cancel, &sink).await?;

    if let Some(cb) = &on_progress {
        cb(JavaInstallProgress {
            major,
            stage: "done".to_string(),
            progress: 100.0,
            speed_bytes_per_sec: None,
        });
    }

    let paths_clone = paths.clone();
    tokio::task::spawn_blocking(move || inspect_managed_slot(&paths_clone, major))
        .await
        .map_err(|e| RiftError::Launch(format!("Failed inspecting installed Java: {e}")))
}

pub fn remove_managed_java(paths: &AppPaths, major: u32) -> RiftResult<Vec<ManagedJavaRuntime>> {
    let dir = paths.java_dir.join(format!("temurin-{major}"));
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    Ok(list_managed_javas(paths))
}

#[allow(clippy::too_many_arguments)]
pub async fn resolve_or_install_java(
    client: &reqwest::Client,
    paths: &AppPaths,
    required_major: u32,
    instance_java_path: Option<&str>,
    global_java_path: Option<&str>,
    instance_id: &str,
    cancel: &Arc<AtomicBool>,
    sink: &LaunchEventSink,
) -> RiftResult<PathBuf> {
    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    // 1. Instance-specific override
    if let Some(custom) = instance_java_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            emit_log(sink, instance_id, format!("using instance Java: {}", p.display()));
            return Ok(p);
        }
        return Err(RiftError::Launch(format!(
            "Instance Java binary not found: {}",
            p.display()
        )));
    }

    // 2. Global settings override
    if let Some(custom) = global_java_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            emit_log(sink, instance_id, format!("using global Java: {}", p.display()));
            return Ok(p);
        }
        emit_log(
            sink,
            instance_id,
            format!("WARN: configured global Java not found at {}, falling back to auto-detection", p.display()),
        );
    }

    let target_major = normalize_adoptium_major(required_major);

    // 3. Check Rift managed runtime dir first (fast, no subprocess spawn needed if present)
    let managed_dir = paths.java_dir.join(format!("temurin-{target_major}"));
    if let Some(bin) = find_java_binary_in_dir(&managed_dir) {
        ensure_executable(&bin);
        emit_log(
            sink,
            instance_id,
            format!("using managed Java {target_major}: {}", bin.display()),
        );
        return Ok(bin);
    }

    // 4. Scan installed system JDKs / JREs
    emit_progress(
        sink,
        instance_id,
        format!("checking Java {target_major}..."),
        8.0,
        None,
        None,
        None,
        None,
    );

    let paths_clone = paths.clone();
    let detected = tokio::task::spawn_blocking(move || platform::detect_java_installations(&paths_clone))
        .await
        .unwrap_or_default();

    if let Some(exact) = detected.iter().find(|j| j.major == Some(target_major)) {
        emit_log(
            sink,
            instance_id,
            format!(
                "using detected {} {} ({})",
                exact.vendor, exact.version, exact.path
            ),
        );
        return Ok(PathBuf::from(&exact.path));
    }

    // For Java 17+ requirements, a newer LTS (e.g. 21 for MC 1.18–1.20.4) is usable if offline,
    // but downloading the exact required JRE gives the best mod compatibility.
    let install_lock = java_install_lock(&paths.java_dir.join(format!("temurin-{target_major}")))?;
    let _install_guard = install_lock.lock().await;
    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }
    if let Some(bin) = find_java_binary_in_dir(&managed_dir) {
        ensure_executable(&bin);
        emit_log(
            sink,
            instance_id,
            format!("using managed Java {target_major}: {}", bin.display()),
        );
        return Ok(bin);
    }

    emit_log(
        sink,
        instance_id,
        format!("Java {target_major} not found locally — downloading Eclipse Temurin {target_major} JRE..."),
    );

    match download_adoptium_jre(client, paths, target_major, instance_id, cancel, sink).await {
        Ok(bin) => Ok(bin),
        Err(RiftError::Cancelled) => Err(RiftError::Cancelled),
        Err(download_err) => {
            // Fallback to a compatible installed Java if auto-download fails (e.g. offline)
            if target_major >= 17 {
                if let Some(compat) = detected
                    .iter()
                    .find(|j| j.major.unwrap_or(0) >= target_major)
                {
                    emit_log(
                        sink,
                        instance_id,
                        format!(
                            "WARN: Temurin {target_major} download failed ({download_err}); falling back to {} {}",
                            compat.vendor, compat.version
                        ),
                    );
                    return Ok(PathBuf::from(&compat.path));
                }
            }
            Err(RiftError::Launch(format!(
                "Failed to install Java {target_major}: {download_err}"
            )))
        }
    }
}

async fn download_adoptium_jre(
    client: &reqwest::Client,
    paths: &AppPaths,
    major: u32,
    instance_id: &str,
    cancel: &Arc<AtomicBool>,
    sink: &LaunchEventSink,
) -> RiftResult<PathBuf> {
    let (os, arch) = adoptium_os_arch(major);
    let url = format!(
        "https://api.adoptium.net/v3/binary/latest/{major}/ga/{os}/{arch}/jre/hotspot/normal/eclipse"
    );
    let archive_ext = if cfg!(windows) { "zip" } else { "tar.gz" };
    let archive_name = format!("temurin-{major}-{os}-{arch}.{archive_ext}");
    let tmp_archive = TemporaryPath(
        paths
            .java_dir
            .join(format!(".{archive_name}.part")),
    );

    emit_progress(
        sink,
        instance_id,
        format!("downloading Java {major}..."),
        10.0,
        Some(archive_name.clone()),
        None,
        None,
        None,
    );

    let mut resp = client.get(&url).send().await?;
    if !resp.status().is_success() {
        return Err(RiftError::Launch(format!(
            "Adoptium API returned HTTP {} for Java {major} ({os}/{arch})",
            resp.status()
        )));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = File::create(&tmp_archive.0)?;
    let mut downloaded: u64 = 0;
    let started = Instant::now();
    let mut last_emit = Instant::now();

    while let Some(chunk) = resp.chunk().await? {
        if cancel.load(Ordering::Relaxed) {
            drop(file);
            return Err(RiftError::Cancelled);
        }
        file.write_all(&chunk)?;
        downloaded += chunk.len() as u64;

        if last_emit.elapsed().as_millis() >= 120 {
            let secs = started.elapsed().as_secs_f64().max(0.05);
            let speed = (downloaded as f64 / secs) as u64;
            let pct = if total_bytes > 0 {
                10.0 + (downloaded as f32 / total_bytes as f32) * 14.0
            } else {
                15.0
            };
            emit_progress(
                sink,
                instance_id,
                format!("downloading Java {major}..."),
                pct,
                Some(archive_name.clone()),
                None,
                None,
                Some(speed),
            );
            last_emit = Instant::now();
        }
    }
    file.flush()?;
    drop(file);

    emit_progress(
        sink,
        instance_id,
        format!("extracting Java {major}..."),
        24.0,
        Some(archive_name),
        None,
        None,
        None,
    );

    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }
    let extract_tmp = TemporaryPath(paths.java_dir.join(format!(".temurin-{major}-extract")));
    let final_dir = paths.java_dir.join(format!("temurin-{major}"));
    if extract_tmp.0.exists() {
        std::fs::remove_dir_all(&extract_tmp.0)?;
    }
    std::fs::create_dir_all(&extract_tmp.0)?;

    let archive_clone = tmp_archive.0.clone();
    let extract_clone = extract_tmp.0.clone();
    let is_zip = cfg!(windows);

    let extract_res = tokio::task::spawn_blocking(move || -> RiftResult<()> {
        if is_zip {
            extract_zip(&archive_clone, &extract_clone)?;
        } else {
            extract_tar_gz(&archive_clone, &extract_clone)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| RiftError::Launch(format!("Java extraction task failed: {e}")))?;

    if let Err(err) = extract_res {
        return Err(err);
    }

    if find_java_binary_in_dir(&extract_tmp.0).is_none() {
        return Err(RiftError::Launch(format!(
            "Extracted Java {major} runtime did not contain a java executable"
        )));
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(RiftError::Cancelled);
    }

    if final_dir.exists() {
        std::fs::remove_dir_all(&final_dir)?;
    }
    std::fs::rename(&extract_tmp.0, &final_dir)?;

    let bin = find_java_binary_in_dir(&final_dir).ok_or_else(|| {
        RiftError::Launch(format!(
            "Extracted Java {major} runtime did not contain a java executable"
        ))
    })?;
    ensure_executable(&bin);

    emit_log(
        sink,
        instance_id,
        format!("installed Eclipse Temurin {major} JRE at {}", bin.display()),
    );
    Ok(bin)
}

fn extract_tar_gz(archive_path: &Path, dest: &Path) -> RiftResult<()> {
    let file = File::open(archive_path)?;
    let gz = flate2::read::GzDecoder::new(file);
    let mut archive = tar::Archive::new(gz);
    archive.unpack(dest)?;
    Ok(())
}

fn extract_zip(archive_path: &Path, dest: &Path) -> RiftResult<()> {
    let file = File::open(archive_path)?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| RiftError::Launch(format!("Failed to open Java zip archive: {e}")))?;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| RiftError::Launch(format!("Failed to read zip entry: {e}")))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = dest.join(rel_path);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path)?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out_file = File::create(&out_path)?;
            std::io::copy(&mut entry, &mut out_file)?;
        }
    }
    Ok(())
}
