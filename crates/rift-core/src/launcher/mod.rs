pub mod events;
pub mod forge;
pub mod icons;
pub mod java;
pub mod mojang;

use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{oneshot, Notify};

use crate::accounts::{self, Account, AccountKind};
use crate::error::{RiftError, RiftResult};
use crate::instances::{self, Instance, ModLoader};
use crate::ipc::CompanionLaunchConfig;
use crate::launcher::events::{emit_log, emit_progress, emit_raw_log, LaunchEvent, LaunchEventSink};
use crate::launcher::mojang::{evaluate_rules, ArgumentItem, PreparedVersion};
use crate::mc_options;
use crate::settings;
use crate::storage::{AppPaths, Database};

#[derive(Debug, Clone, Default)]
pub struct LaunchOptions {
    pub quick_play_singleplayer: Option<String>,
    pub quick_play_multiplayer: Option<String>,
    pub allow_offline_fallback: bool,
    pub companion_ipc: Option<CompanionLaunchConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairProgress {
    pub stage: String,
    pub progress: f32,
    pub current_file: Option<String>,
    pub completed_files: Option<usize>,
    pub total_files: Option<usize>,
}

pub type RepairProgressSink = Arc<dyn Fn(RepairProgress) + Send + Sync>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairInstanceResult {
    pub instance_id: String,
    pub cleared_cache_files: usize,
    pub verified_files: usize,
    pub repaired_files: usize,
    pub removed_corrupted_files: usize,
}

struct ActiveSession {
    cancel: Arc<AtomicBool>,
    cancel_notify: Arc<Notify>,
    kill_tx: Option<oneshot::Sender<()>>,
}

async fn cancellable<T>(
    cancel: &AtomicBool,
    cancel_notify: &Notify,
    fut: impl Future<Output = RiftResult<T>>,
) -> RiftResult<T> {
    let notified = cancel_notify.notified();
    tokio::pin!(notified);
    notified.as_mut().enable();
    if cancel.load(Ordering::SeqCst) {
        return Err(RiftError::Cancelled);
    }
    tokio::select! {
        biased;
        _ = notified => Err(RiftError::Cancelled),
        res = fut => {
            if cancel.load(Ordering::SeqCst) {
                Err(RiftError::Cancelled)
            } else {
                res
            }
        }
    }
}

#[derive(Default)]
pub struct LaunchManager {
    active: Mutex<HashMap<String, ActiveSession>>,
}

impl LaunchManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_running(&self, instance_id: &str) -> bool {
        self.active
            .lock()
            .map(|map| map.contains_key(instance_id))
            .unwrap_or(false)
    }

    pub fn active_instance_ids(&self) -> Vec<String> {
        self.active
            .lock()
            .map(|map| map.keys().cloned().collect())
            .unwrap_or_default()
    }

    pub fn stop_instance(&self, instance_id: &str) -> bool {
        let Ok(mut map) = self.active.lock() else {
            return false;
        };
        if let Some(session) = map.get_mut(instance_id) {
            session.cancel.store(true, Ordering::SeqCst);
            session.cancel_notify.notify_waiters();
            if let Some(tx) = session.kill_tx.take() {
                let _ = tx.send(());
            }
            return true;
        }
        false
    }

    pub fn delete_instance(&self, db: &Database, paths: &AppPaths, id: &str) -> RiftResult<()> {
        let active = self.active.lock().map_err(|_| RiftError::LockPoisoned)?;
        if active.contains_key(id) {
            return Err(RiftError::Validation(
                "Stop the instance before deleting it".to_string(),
            ));
        }
        instances::delete_instance(db, paths, id)
    }

    pub async fn repair_instance(
        &self,
        db: &Database,
        paths: &AppPaths,
        instance_id: &str,
        on_progress: Option<RepairProgressSink>,
    ) -> RiftResult<RepairInstanceResult> {
        if self.is_running(instance_id) {
            return Err(RiftError::Validation(
                "Stop the instance before repairing it".to_string(),
            ));
        }

        let instance = instances::get_instance(db, paths, instance_id)?;
        let app_settings = settings::load_settings(db, paths)?;

        let emit_repair = |stage: &str, progress: f32, file: Option<String>| {
            if let Some(cb) = &on_progress {
                cb(RepairProgress {
                    stage: stage.to_string(),
                    progress,
                    current_file: file,
                    completed_files: None,
                    total_files: None,
                });
            }
        };

        emit_repair("clearing cached metadata...", 4.0, None);
        let cleared_cache_files = clear_instance_metadata_cache(paths, &instance);

        let client = reqwest::Client::builder()
            .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(crate::http_retry::DOWNLOAD_CONNECT_TIMEOUT)
            .read_timeout(crate::http_retry::DOWNLOAD_IDLE_TIMEOUT)
            .build()?;

        emit_repair(
            &format!("fetching metadata for {}...", instance.mc_version),
            8.0,
            Some(format!("{}.json", instance.mc_version)),
        );
        let vanilla =
            mojang::fetch_vanilla_version_json(&client, paths, &instance.mc_version).await?;
        let required_java_major = mojang::infer_java_major(&vanilla);

        let cancel = Arc::new(AtomicBool::new(false));
        let progress_sink_clone = on_progress.clone();
        let sink: LaunchEventSink = Arc::new(move |event| {
            if let LaunchEvent::Progress {
                stage,
                progress,
                current_file,
                completed_files,
                total_files,
                ..
            } = event
            {
                if let Some(cb) = &progress_sink_clone {
                    cb(RepairProgress {
                        stage,
                        progress,
                        current_file,
                        completed_files,
                        total_files,
                    });
                }
            }
        });

        let java_bin = java::resolve_or_install_java(
            &client,
            paths,
            required_java_major,
            instance.java_path.as_deref(),
            app_settings.custom_java_path.as_deref(),
            instance_id,
            &cancel,
            &sink,
        )
        .await?;

        let prepared = mojang::prepare_version_files(
            &client,
            paths,
            &instance,
            vanilla,
            &java_bin,
            app_settings.max_concurrent_downloads as usize,
            true,
            &cancel,
            &sink,
        )
        .await?;

        emit_repair("verification complete", 100.0, None);

        Ok(RepairInstanceResult {
            instance_id: instance.id,
            cleared_cache_files,
            verified_files: prepared.integrity.verified_files,
            repaired_files: prepared.integrity.repaired_files,
            removed_corrupted_files: prepared.integrity.removed_corrupted_files,
        })
    }

    pub fn launch_instance(
        self: &Arc<Self>,
        db: Arc<Database>,
        paths: AppPaths,
        instance_id: String,
        sink: LaunchEventSink,
    ) -> RiftResult<()> {
        self.launch_instance_with_options(db, paths, instance_id, LaunchOptions::default(), sink)
    }

    pub fn launch_instance_with_options(
        self: &Arc<Self>,
        db: Arc<Database>,
        paths: AppPaths,
        instance_id: String,
        options: LaunchOptions,
        sink: LaunchEventSink,
    ) -> RiftResult<()> {
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_notify = Arc::new(Notify::new());
        let (instance, app_settings) = {
            let mut map = self.active.lock().map_err(|_| RiftError::LockPoisoned)?;
            if map.contains_key(&instance_id) {
                return Err(RiftError::Validation(
                    "Instance is already launching or running".to_string(),
                ));
            }
            // Validate and register under the same lock used to delete an instance.
            let instance = instances::get_instance(&db, &paths, &instance_id)?;
            let app_settings = settings::load_settings(&db, &paths)?;
            if accounts::get_active_account(&db)?.is_none() {
                return Err(RiftError::Validation(
                    "No active profile found — create an offline profile or sign in first".to_string(),
                ));
            }
            map.insert(
                instance_id.clone(),
                ActiveSession {
                    cancel: cancel.clone(),
                    cancel_notify: cancel_notify.clone(),
                    kill_tx: None,
                },
            );
            (instance, app_settings)
        };

        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let result = manager
                .run_session(
                    db,
                    paths,
                    instance,
                    app_settings,
                    options,
                    cancel.clone(),
                    cancel_notify.clone(),
                    sink.clone(),
                )
                .await;

            // Always remove active entry when session finishes
            if let Ok(mut map) = manager.active.lock() {
                map.remove(&instance_id);
            }

            match result {
                Ok((exit_code, playtime_delta)) => {
                    sink(LaunchEvent::Exited {
                        instance_id,
                        exit_code,
                        playtime_delta_seconds: playtime_delta,
                    });
                }
                Err(RiftError::Cancelled) => {
                    emit_log(&sink, &instance_id, "launch cancelled");
                    sink(LaunchEvent::Exited {
                        instance_id,
                        exit_code: 0,
                        playtime_delta_seconds: 0,
                    });
                }
                Err(RiftError::OfflineAuthAvailable(reason)) => {
                    emit_log(
                        &sink,
                        &instance_id,
                        format!(
                            "WARN: Microsoft authentication servers unreachable ({reason}) — offline launch is available"
                        ),
                    );
                    sink(LaunchEvent::OfflineFallbackAvailable {
                        instance_id: instance_id.clone(),
                        reason,
                    });
                    sink(LaunchEvent::Exited {
                        instance_id,
                        exit_code: 0,
                        playtime_delta_seconds: 0,
                    });
                }
                Err(err) => {
                    let msg = err.to_string();
                    emit_log(&sink, &instance_id, format!("ERROR: {msg}"));
                    sink(LaunchEvent::Error {
                        instance_id: instance_id.clone(),
                        message: msg,
                    });
                    sink(LaunchEvent::Exited {
                        instance_id,
                        exit_code: 1,
                        playtime_delta_seconds: 0,
                    });
                }
            }
        });

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_session(
        &self,
        db: Arc<Database>,
        paths: AppPaths,
        instance: Instance,
        app_settings: settings::AppSettings,
        options: LaunchOptions,
        cancel: Arc<AtomicBool>,
        cancel_notify: Arc<Notify>,
        sink: LaunchEventSink,
    ) -> RiftResult<(i32, i64)> {
        let instance_id = instance.id.clone();
        let instance_dir = paths.instance_dir(&instance_id);
        std::fs::create_dir_all(&instance_dir)?;

        emit_log(
            &sink,
            &instance_id,
            format!(
                "preparing \"{}\" ({} / {}{})",
                instance.name,
                instance.mc_version,
                instance.loader.as_str(),
                instance
                    .loader_version
                    .as_deref()
                    .map(|v| format!(" {v}"))
                    .unwrap_or_default()
            ),
        );

        emit_progress(
            &sink,
            &instance_id,
            "checking account session...",
            2.0,
            None,
            None,
            None,
            None,
        );

        let creds = cancellable(
            &cancel,
            &cancel_notify,
            accounts::ensure_fresh_active_credentials_with_fallback(
                &db,
                options.allow_offline_fallback,
            ),
        )
        .await?;
        let account = creds.account;
        let access_token = creds.access_token;
        let xuid = creds.xuid;
        let offline_fallback = creds.offline_fallback;

        emit_log(
            &sink,
            &instance_id,
            format!(
                "profile: {} ({}{})",
                account.username,
                account.kind.as_str(),
                if offline_fallback {
                    ", offline fallback"
                } else if creds.refreshed {
                    ", session refreshed"
                } else {
                    ""
                }
            ),
        );
        if offline_fallback {
            emit_log(
                &sink,
                &instance_id,
                "WARN: Microsoft auth servers unreachable — launching in offline mode (singleplayer & LAN only)",
            );
        }

        let client = reqwest::Client::builder()
            .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(crate::http_retry::DOWNLOAD_CONNECT_TIMEOUT)
            .read_timeout(crate::http_retry::DOWNLOAD_IDLE_TIMEOUT)
            .build()?;

        // 1. Fetch vanilla version metadata first so we know which Java major version is required
        emit_progress(
            &sink,
            &instance_id,
            format!("fetching metadata for {}...", instance.mc_version),
            4.0,
            Some(format!("{}.json", instance.mc_version)),
            None,
            None,
            None,
        );
        let vanilla = cancellable(
            &cancel,
            &cancel_notify,
            mojang::fetch_vanilla_version_json(&client, &paths, &instance.mc_version),
        )
        .await?;
        let required_java_major = mojang::infer_java_major(&vanilla);

        // 2. Resolve or auto-install the required Java runtime (needed before Forge/NeoForge processors)
        let java_bin = cancellable(
            &cancel,
            &cancel_notify,
            java::resolve_or_install_java(
                &client,
                &paths,
                required_java_major,
                instance.java_path.as_deref(),
                app_settings.custom_java_path.as_deref(),
                &instance_id,
                &cancel,
                &sink,
            ),
        )
        .await?;

        // 3. Resolve loader overlay (Fabric/Quilt/Forge/NeoForge), libraries, assets, and natives
        let prepared = cancellable(
            &cancel,
            &cancel_notify,
            mojang::prepare_version_files(
                &client,
                &paths,
                &instance,
                vanilla,
                &java_bin,
                app_settings.max_concurrent_downloads as usize,
                false,
                &cancel,
                &sink,
            ),
        )
        .await?;

        // 2.5 Sync global Minecraft options.txt preset if configured for this instance
        match mc_options::sync_before_launch(&db, &paths, &instance) {
            Ok(count) if count > 0 => {
                emit_log(
                    &sink,
                    &instance_id,
                    format!("applied {count} Minecraft setting(s) from global preset"),
                );
            }
            Ok(_) => {}
            Err(err) => {
                emit_log(
                    &sink,
                    &instance_id,
                    format!("WARN: failed to apply Minecraft settings preset: {err}"),
                );
            }
        }

        // 3. Optional pre-launch hook
        if let Some(hook) = instance
            .pre_launch_hook
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            emit_log(&sink, &instance_id, format!("running pre-launch hook: {hook}"));
            cancellable(
                &cancel,
                &cancel_notify,
                run_shell_hook(hook, &instance_dir, &instance_id, &sink),
            )
            .await?;
        }

        if cancel.load(Ordering::SeqCst) {
            return Err(RiftError::Cancelled);
        }

        // 4. Build JVM + Minecraft arguments
        emit_progress(
            &sink,
            &instance_id,
            "starting JVM...",
            97.0,
            None,
            None,
            None,
            None,
        );

        let memory_mb = instance
            .memory_mb
            .unwrap_or(app_settings.default_memory_mb)
            .clamp(512, 131072);

        let icon_paths = paths.clone();
        let icon_instance = instance.clone();
        let icon_assets_root = prepared.assets_root.clone();
        let icon_index_id = prepared.asset_index_id.clone();
        let launch_icon = cancellable(&cancel, &cancel_notify, async {
            tokio::task::spawn_blocking(move || {
                icons::prepare_launch_icon(
                    &icon_paths,
                    &icon_instance,
                    &icon_assets_root,
                    &icon_index_id,
                )
            })
            .await
            .map_err(|e| RiftError::Launch(format!("Launch icon task failed: {e}")))?
        })
        .await;
        let launch_icon = match launch_icon {
            Ok(icon) => Some(icon),
            Err(RiftError::Cancelled) => return Err(RiftError::Cancelled),
            Err(err) => {
                emit_log(
                    &sink,
                    &instance_id,
                    format!("WARN: failed to prepare launch icon: {err}"),
                );
                None
            }
        };

        let args = build_launch_args(
            &instance,
            &instance_dir,
            &prepared,
            &account,
            access_token.as_deref(),
            xuid.as_deref(),
            offline_fallback,
            memory_mb,
            &options,
            launch_icon.as_ref(),
        );

        if let Some(world) = options
            .quick_play_singleplayer
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            emit_log(&sink, &instance_id, format!("quick play world: {world}"));
        } else if let Some(server) = options
            .quick_play_multiplayer
            .as_deref()
            .or(instance.quick_play_server.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            emit_log(&sink, &instance_id, format!("quick play server: {server}"));
        }

        emit_log(
            &sink,
            &instance_id,
            format!(
                "launching {} ({} MB RAM, Java {}, {} classpath entries)",
                prepared.version_json.main_class,
                memory_mb,
                prepared.required_java_major,
                prepared.classpath.len()
            ),
        );

        let mut cmd = Command::new(&java_bin);
        cmd.current_dir(&instance_dir)
            .args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(Stdio::null());

        if let Some(raw_env) = instance.env_vars.as_deref() {
            for (k, v) in parse_env_vars(raw_env) {
                cmd.env(k, v);
            }
        }

        // Hide console window on Windows
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| {
            RiftError::Launch(format!("Failed to start Java process ({}): {e}", java_bin.display()))
        })?;

        let pid = child.id().unwrap_or(0);
        let launched_at = Instant::now();
        let _ = instances::record_instance_launch(&db, &instance_id);

        // Register kill channel so `stop_instance` can terminate the running JVM.
        let (kill_tx, mut kill_rx) = oneshot::channel::<()>();
        let cancelled_during_spawn = {
            if let Ok(mut map) = self.active.lock() {
                if let Some(session) = map.get_mut(&instance_id) {
                    if session.cancel.load(Ordering::SeqCst) {
                        true
                    } else {
                        session.kill_tx = Some(kill_tx);
                        false
                    }
                } else {
                    false
                }
            } else {
                false
            }
        };
        if cancelled_during_spawn {
            let _ = child.kill().await;
            return Err(RiftError::Cancelled);
        }

        sink(LaunchEvent::Started {
            instance_id: instance_id.clone(),
            pid,
        });

        // Stream stdout & stderr concurrently into ConsoleView
        let stdout_task = child.stdout.take().map(|stdout| {
            let sink = sink.clone();
            let id = instance_id.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    emit_raw_log(&sink, &id, line);
                }
            })
        });

        let stderr_task = child.stderr.take().map(|stderr| {
            let sink = sink.clone();
            let id = instance_id.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    emit_raw_log(&sink, &id, line);
                }
            })
        });

        let mut killed_by_user = false;
        let status = tokio::select! {
            res = child.wait() => res,
            _ = &mut kill_rx => {
                killed_by_user = true;
                emit_log(&sink, &instance_id, "stopping Minecraft process...");
                let _ = child.kill().await;
                child.wait().await
            }
        }
        .map_err(|e| RiftError::Launch(format!("Failed waiting for game process: {e}")))?;

        if let Some(t) = stdout_task {
            let _ = t.await;
        }
        if let Some(t) = stderr_task {
            let _ = t.await;
        }

        let elapsed_secs = launched_at.elapsed().as_secs() as i64;
        if elapsed_secs > 0 {
            let _ = instances::record_instance_playtime(&db, &instance_id, elapsed_secs);
        }

        // Optional post-exit hook
        if let Some(hook) = instance
            .post_exit_hook
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            emit_log(&sink, &instance_id, format!("running post-exit hook: {hook}"));
            if let Err(err) = run_shell_hook(hook, &instance_dir, &instance_id, &sink).await {
                emit_log(&sink, &instance_id, format!("WARN: post-exit hook failed: {err}"));
            }
        }

        let exit_code = if killed_by_user {
            0
        } else {
            status.code().unwrap_or(1)
        };

        Ok((exit_code, elapsed_secs))
    }
}

fn clear_instance_metadata_cache(paths: &AppPaths, instance: &Instance) -> usize {
    let mut removed = 0usize;

    let manifest_cache = paths.cache_dir.join("version_manifest_v2.json");
    if manifest_cache.is_file() && std::fs::remove_file(&manifest_cache).is_ok() {
        removed += 1;
    }

    let vanilla_json = paths
        .versions_dir
        .join(&instance.mc_version)
        .join(format!("{}.json", instance.mc_version));
    if vanilla_json.is_file() && std::fs::remove_file(&vanilla_json).is_ok() {
        removed += 1;
    }

    let loader_prefix = format!("{}-{}-", instance.loader.as_str(), instance.mc_version);
    if let Ok(entries) = std::fs::read_dir(&paths.versions_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with(&loader_prefix) {
                continue;
            }
            let p = entry.path();
            if matches!(instance.loader, ModLoader::Fabric | ModLoader::Quilt) && p.is_file() {
                if std::fs::remove_file(&p).is_ok() {
                    removed += 1;
                }
            } else if matches!(instance.loader, ModLoader::Forge | ModLoader::NeoForge) && p.is_dir()
            {
                for marker_file in ["installed.json", "version.json"] {
                    let target = p.join(marker_file);
                    if target.is_file() && std::fs::remove_file(&target).is_ok() {
                        removed += 1;
                    }
                }
            }
        }
    }

    let natives_dir = paths.instance_dir(&instance.id).join(".natives");
    if natives_dir.is_dir() && std::fs::remove_dir_all(&natives_dir).is_ok() {
        removed += 1;
    }

    removed
}

async fn run_shell_hook(
    script: &str,
    cwd: &Path,
    instance_id: &str,
    sink: &LaunchEventSink,
) -> RiftResult<()> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", script]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", script]);
        c
    };

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd
        .current_dir(cwd)
        .output()
        .await
        .map_err(|e| RiftError::Launch(format!("Hook command failed to start: {e}")))?;

    for line in String::from_utf8_lossy(&output.stdout).lines() {
        if !line.trim().is_empty() {
            emit_log(sink, instance_id, format!("[hook] {line}"));
        }
    }
    for line in String::from_utf8_lossy(&output.stderr).lines() {
        if !line.trim().is_empty() {
            emit_log(sink, instance_id, format!("[hook stderr] {line}"));
        }
    }

    if !output.status.success() {
        return Err(RiftError::Launch(format!(
            "Hook exited with status {}",
            output.status
        )));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn build_launch_args(
    instance: &Instance,
    instance_dir: &Path,
    prepared: &PreparedVersion,
    account: &Account,
    access_token: Option<&str>,
    xuid: Option<&str>,
    offline_fallback: bool,
    memory_mb: u32,
    options: &LaunchOptions,
    launch_icon: Option<&icons::PreparedLaunchIcon>,
) -> Vec<String> {
    let cp_sep = if cfg!(windows) { ";" } else { ":" };
    let classpath_str = prepared
        .classpath
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join(cp_sep);

    let has_custom_res = instance.window_width.is_some() && instance.window_height.is_some();
    let quick_play_sp = options
        .quick_play_singleplayer
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let quick_play_mp = if quick_play_sp.is_some() {
        None
    } else {
        options
            .quick_play_multiplayer
            .as_deref()
            .or(instance.quick_play_server.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };

    let mut features = HashMap::new();
    features.insert("has_custom_resolution".to_string(), has_custom_res);
    features.insert("is_demo_user".to_string(), false);
    features.insert(
        "has_quick_plays_support".to_string(),
        quick_play_sp.is_some() || quick_play_mp.is_some(),
    );
    features.insert("is_quick_play_singleplayer".to_string(), quick_play_sp.is_some());
    features.insert("is_quick_play_multiplayer".to_string(), quick_play_mp.is_some());
    features.insert("is_quick_play_realms".to_string(), false);

    let uuid_compact = account.uuid.replace('-', "");
    let token = match account.kind {
        AccountKind::Microsoft if !offline_fallback => access_token.unwrap_or("0"),
        _ => "0",
    };
    let user_type = match account.kind {
        AccountKind::Microsoft if !offline_fallback => "msa",
        _ => "legacy",
    };

    let mut vars: HashMap<&str, String> = HashMap::new();
    vars.insert("auth_player_name", account.username.clone());
    vars.insert("version_name", instance.mc_version.clone());
    vars.insert("game_directory", instance_dir.to_string_lossy().to_string());
    let effective_assets_root = launch_icon
        .and_then(|icon| icon.assets_root.as_deref())
        .unwrap_or(&prepared.assets_root);
    vars.insert(
        "assets_root",
        effective_assets_root.to_string_lossy().to_string(),
    );
    vars.insert(
        "game_assets",
        effective_assets_root.to_string_lossy().to_string(),
    );
    vars.insert("assets_index_name", prepared.asset_index_id.clone());
    vars.insert("auth_uuid", uuid_compact);
    vars.insert("auth_access_token", token.to_string());
    vars.insert("auth_session", token.to_string());
    vars.insert("user_type", user_type.to_string());
    vars.insert("user_properties", "{}".to_string());
    vars.insert(
        "version_type",
        prepared.version_json.version_type.clone(),
    );
    vars.insert("clientid", "0".to_string());
    vars.insert("auth_xuid", xuid.unwrap_or("0").to_string());
    vars.insert(
        "natives_directory",
        prepared.natives_dir.to_string_lossy().to_string(),
    );
    vars.insert("launcher_name", "Rift".to_string());
    vars.insert(
        "launcher_version",
        env!("CARGO_PKG_VERSION").to_string(),
    );
    vars.insert("classpath", classpath_str.clone());
    vars.insert("classpath_separator", cp_sep.to_string());
    vars.insert(
        "library_directory",
        prepared.libraries_dir.to_string_lossy().to_string(),
    );
    if let (Some(w), Some(h)) = (instance.window_width, instance.window_height) {
        vars.insert("resolution_width", w.to_string());
        vars.insert("resolution_height", h.to_string());
    }
    if let Some(world) = quick_play_sp {
        vars.insert("quickPlaySingleplayer", world.to_string());
    }
    if let Some(server) = quick_play_mp {
        vars.insert("quickPlayMultiplayer", server.to_string());
    }

    let custom_jvm_args: Vec<String> = instance
        .jvm_args
        .as_deref()
        .map(split_shell_words)
        .unwrap_or_default();
    let user_set_xmx = custom_jvm_args.iter().any(|a| a.starts_with("-Xmx"));
    let user_set_xms = custom_jvm_args.iter().any(|a| a.starts_with("-Xms"));

    let mut jvm_args: Vec<String> = Vec::new();
    if !user_set_xms {
        jvm_args.push(format!("-Xms{}M", memory_mb.min(512)));
    }
    if !user_set_xmx {
        jvm_args.push(format!("-Xmx{memory_mb}M"));
    }

    if let Some(arg_block) = &prepared.version_json.arguments {
        for item in &arg_block.jvm {
            for raw in expand_argument_item(item, &features) {
                jvm_args.push(substitute_vars(&raw, &vars));
            }
        }
    } else {
        jvm_args.push(format!(
            "-Djava.library.path={}",
            prepared.natives_dir.to_string_lossy()
        ));
        jvm_args.push("-cp".to_string());
        jvm_args.push(classpath_str.clone());
    }

    // Ensure macOS always passes -XstartOnFirstThread (required by GLFW/LWJGL)
    #[cfg(target_os = "macos")]
    {
        if !jvm_args.iter().any(|a| a == "-XstartOnFirstThread") {
            jvm_args.insert(0, "-XstartOnFirstThread".to_string());
        }
        // Nice dock / menu title and icon on macOS before Minecraft opens its window.
        let mut dock_args: Vec<String> = Vec::new();
        if !jvm_args.iter().any(|a| a.starts_with("-Xdock:name="))
            && !custom_jvm_args.iter().any(|a| a.starts_with("-Xdock:name="))
        {
            dock_args.push(format!("-Xdock:name={}", instance.name));
        }
        if let Some(icon) = launch_icon {
            if icon.icns_path.is_file()
                && !jvm_args.iter().any(|a| a.starts_with("-Xdock:icon="))
                && !custom_jvm_args.iter().any(|a| a.starts_with("-Xdock:icon="))
            {
                dock_args.push(format!("-Xdock:icon={}", icon.icns_path.display()));
            }
        }
        if !dock_args.is_empty() {
            if let Some(cp_idx) = jvm_args.iter().position(|a| a == "-cp" || a == "-classpath") {
                for (offset, arg) in dock_args.into_iter().enumerate() {
                    jvm_args.insert(cp_idx + offset, arg);
                }
            } else {
                jvm_args.extend(dock_args);
            }
        }
    }

    // Ensure -cp was emitted even if an unusual version JSON omitted it
    if !jvm_args.iter().any(|a| a == "-cp" || a == "-classpath") {
        jvm_args.push("-cp".to_string());
        jvm_args.push(classpath_str);
    }

    // Inject Rift Companion local IPC system properties right before `-cp`
    if let Some(ipc) = &options.companion_ipc {
        let ipc_args = [
            format!("-Drift.ipc.port={}", ipc.port),
            format!("-Drift.ipc.token={}", ipc.token),
            format!("-Drift.instance.id={}", ipc.instance_id),
            format!("-Drift.instance.name={}", ipc.instance_name),
        ];
        if let Some(cp_idx) = jvm_args.iter().position(|a| a == "-cp" || a == "-classpath") {
            for (offset, arg) in ipc_args.into_iter().enumerate() {
                jvm_args.insert(cp_idx + offset, arg);
            }
        } else {
            jvm_args.extend(ipc_args);
        }
    }

    // Insert user custom JVM args right before `-cp` so they never break `-cp <value>`
    if !custom_jvm_args.is_empty() {
        if let Some(cp_idx) = jvm_args.iter().position(|a| a == "-cp" || a == "-classpath") {
            for (offset, arg) in custom_jvm_args.into_iter().enumerate() {
                jvm_args.insert(cp_idx + offset, arg);
            }
        } else {
            jvm_args.extend(custom_jvm_args);
        }
    }

    let mut game_args: Vec<String> = Vec::new();
    if let Some(arg_block) = &prepared.version_json.arguments {
        for item in &arg_block.game {
            for raw in expand_argument_item(item, &features) {
                game_args.push(substitute_vars(&raw, &vars));
            }
        }
    } else if let Some(legacy_str) = &prepared.version_json.minecraft_arguments {
        for raw in split_shell_words(legacy_str) {
            game_args.push(substitute_vars(&raw, &vars));
        }
        if let (Some(w), Some(h)) = (instance.window_width, instance.window_height) {
            game_args.push("--width".to_string());
            game_args.push(w.to_string());
            game_args.push("--height".to_string());
            game_args.push(h.to_string());
        }
    }

    if instance.fullscreen && !game_args.iter().any(|a| a == "--fullscreen") {
        game_args.push("--fullscreen".to_string());
    }

    if let Some(world) = quick_play_sp {
        if !game_args.iter().any(|a| a == "--quickPlaySingleplayer") {
            game_args.push("--quickPlaySingleplayer".to_string());
            game_args.push(world.to_string());
        }
    }
    if let Some(server) = quick_play_mp {
        if !game_args.iter().any(|a| a == "--quickPlayMultiplayer") {
            game_args.push("--quickPlayMultiplayer".to_string());
            game_args.push(server.to_string());
        }
    }

    let mut full = Vec::with_capacity(jvm_args.len() + 1 + game_args.len());
    full.extend(jvm_args);
    full.push(prepared.version_json.main_class.clone());
    full.extend(game_args);
    full
}

fn expand_argument_item(item: &ArgumentItem, features: &HashMap<String, bool>) -> Vec<String> {
    match item {
        ArgumentItem::Simple(s) => vec![s.clone()],
        ArgumentItem::Conditional { rules, value } => {
            if evaluate_rules(rules, features) {
                value.clone().into_vec()
            } else {
                Vec::new()
            }
        }
    }
}

fn substitute_vars(template: &str, vars: &HashMap<&str, String>) -> String {
    let mut out = template.to_string();
    for (key, value) in vars {
        let needle = format!("${{{key}}}");
        if out.contains(&needle) {
            out = out.replace(&needle, value);
        }
    }
    out
}

pub fn split_shell_words(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;

    for ch in input.chars() {
        if escaped {
            cur.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' && quote != Some('\'') {
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                cur.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch.is_whitespace() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

pub fn parse_env_vars(raw: &str) -> Vec<(String, String)> {
    raw.lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                return None;
            }
            let (k, v) = trimmed.split_once('=')?;
            let key = k.trim();
            if key.is_empty() {
                return None;
            }
            Some((key.to_string(), v.trim().to_string()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_deletion_while_an_instance_is_launching() {
        let root = std::env::temp_dir().join(format!("rift-launch-test-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).unwrap();
        let db = Database::open(Path::new(":memory:")).unwrap();
        let manager = LaunchManager::new();
        manager.active.lock().unwrap().insert(
            "launching".to_string(),
            ActiveSession {
                cancel: Arc::new(AtomicBool::new(false)),
                cancel_notify: Arc::new(Notify::new()),
                kill_tx: None,
            },
        );

        let result = manager.delete_instance(&db, &paths, "launching");
        std::fs::remove_dir_all(root).unwrap();
        assert!(matches!(result, Err(RiftError::Validation(_))));
    }

    #[tokio::test]
    async fn cancellable_aborts_pending_future_immediately() {
        let cancel = Arc::new(AtomicBool::new(false));
        let notify = Arc::new(Notify::new());
        let cancel_bg = cancel.clone();
        let notify_bg = notify.clone();

        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(15)).await;
            cancel_bg.store(true, Ordering::SeqCst);
            notify_bg.notify_waiters();
        });

        let started = Instant::now();
        let res = cancellable(&cancel, &notify, async {
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            Ok(())
        })
        .await;

        assert!(matches!(res, Err(RiftError::Cancelled)));
        assert!(started.elapsed() < std::time::Duration::from_millis(500));
    }

    #[test]
    fn splits_shell_words_with_quotes() {
        let words = split_shell_words(r#"-XX:+UseG1GC -Dfoo="hello world" -Dbar='a b'"#);
        assert_eq!(words, vec!["-XX:+UseG1GC", "-Dfoo=hello world", "-Dbar=a b"]);
    }

    #[test]
    fn parses_env_vars_cleanly() {
        let parsed = parse_env_vars("# comment\nFOO=bar\n\nBAZ = 1=2\nINVALID");
        assert_eq!(
            parsed,
            vec![
                ("FOO".to_string(), "bar".to_string()),
                ("BAZ".to_string(), "1=2".to_string())
            ]
        );
    }
}
