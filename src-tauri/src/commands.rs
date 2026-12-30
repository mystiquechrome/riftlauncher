use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use tauri::{ipc::Channel, AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use rift_core::accounts::{
    self, Account, MicrosoftAuthPollResult, MicrosoftClientIdStatus, MicrosoftDeviceCode,
};
use rift_core::asr::{
    AsrDownloadProgress, AsrStatus, AsrStreamUpdate, AsrTranscriptionResult,
};
use rift_core::companion::{
    self, CompanionBatchUpdateResult, CompanionInstallResult, CompanionInstanceStatus,
    CompanionOverviewSummary,
};
use rift_core::content::{
    self, InstalledResourcePack, InstalledShaderPack, ScreenshotItem, WorldBackupResult,
    WorldSummary,
};
use rift_core::curseforge::{
    self, CurseForgeApiKeyStatus, ImportCurseForgeZipInput, InstallCurseForgeModpackInput,
};
use rift_core::diagnostics::{self, CrashDiagnosis, InstanceLogContent, InstanceLogFile};
use rift_core::instances::{
    self, CreateInstanceInput, InstalledMod, Instance, ModLoader, UpdateInstanceInput,
};
use rift_core::launcher::events::{LaunchEvent, LaunchEventSink};
use rift_core::launcher::java::{
    self, JavaInstallProgress, JavaInstallProgressSink, ManagedJavaRuntime,
};
use rift_core::launcher::{
    LaunchOptions, RepairInstanceResult, RepairProgress, RepairProgressSink,
};
use rift_core::mc_options::{
    self, ApplyPresetSummary, GlobalMcOptionsPreset, InstanceMcOptionsState, McOptionsMode,
    SaveGlobalMcOptionsInput, UpdateInstanceMcOptionsInput,
};
use rift_core::minecraft::{self, LoaderVersionSummary, MinecraftVersionSummary};
use rift_core::modrinth::{
    self, BatchModUpdateResult, ContentInstallResult, ContentPackKind, ExportMrpackInput,
    ExportMrpackResult, ImportMrpackInput, InstallModrinthModpackInput, ModUpdateInfo,
    ModUpdateTarget, ModpackImportProgress, ModpackProgressSink, ModpackUpdateInfo,
    ModrinthInstallResult, ModrinthProjectDetails, ModrinthSearchParams, ModrinthSearchResult,
    ModrinthVersion, MrpackInspectInfo, PreparedDragExport,
};
use rift_core::platform::{
    self, JavaInstallation, PlatformInfo, StorageStats, UpdateCheckResult,
};
use rift_core::settings::{self, AppSettings, UpdateSettingsInput};
use rift_core::skins::{
    self, SkinEntry, SkinProfileState, SkinVariant, UpdateSkinInput, UploadSkinInput,
};
use rift_core::storage::{self, DataDirChangeResult, DataDirInfo};
use rift_core::RiftCore;

fn map_err<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

#[derive(Default)]
pub(crate) struct AutoHiddenWindow(Mutex<HashSet<String>>);

#[tauri::command]
pub fn get_platform_info(core: State<'_, RiftCore>) -> PlatformInfo {
    core.platform.clone()
}

#[tauri::command]
pub async fn get_minecraft_versions(
    core: State<'_, RiftCore>,
    force_refresh: Option<bool>,
) -> Result<Vec<MinecraftVersionSummary>, String> {
    Ok(minecraft::fetch_version_manifest(&core.paths, force_refresh.unwrap_or(false)).await)
}

#[tauri::command]
pub async fn get_loader_versions(
    core: State<'_, RiftCore>,
    loader: ModLoader,
    mc_version: String,
) -> Result<Vec<LoaderVersionSummary>, String> {
    Ok(minecraft::fetch_loader_versions(&core.paths, &loader, &mc_version).await)
}

#[tauri::command]
pub fn list_instances(core: State<'_, RiftCore>) -> Result<Vec<Instance>, String> {
    instances::list_instances(&core.db, &core.paths).map_err(map_err)
}

#[tauri::command]
pub fn create_instance(
    core: State<'_, RiftCore>,
    input: CreateInstanceInput,
) -> Result<Instance, String> {
    instances::create_instance(&core.db, &core.paths, input).map_err(map_err)
}

#[tauri::command]
pub fn update_instance(
    core: State<'_, RiftCore>,
    input: UpdateInstanceInput,
) -> Result<Instance, String> {
    instances::update_instance(&core.db, &core.paths, input).map_err(map_err)
}

#[tauri::command]
pub fn duplicate_instance(core: State<'_, RiftCore>, id: String) -> Result<Instance, String> {
    instances::duplicate_instance(&core.db, &core.paths, &id).map_err(map_err)
}

#[tauri::command]
pub fn toggle_favorite(core: State<'_, RiftCore>, id: String) -> Result<Instance, String> {
    instances::toggle_favorite(&core.db, &core.paths, &id).map_err(map_err)
}

#[tauri::command]
pub fn reorder_instances(
    core: State<'_, RiftCore>,
    ordered_ids: Vec<String>,
) -> Result<Vec<Instance>, String> {
    instances::reorder_instances(&core.db, &core.paths, &ordered_ids).map_err(map_err)
}

#[tauri::command]
pub async fn prepare_instance_drag_export(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<PreparedDragExport, String> {
    modrinth::prepare_instance_drag_export(&core.db, &core.paths, &instance_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn start_file_drag(
    window: tauri::WebviewWindow,
    file_path: String,
    icon_png_base64: Option<String>,
) -> Result<String, String> {
    use base64::Engine as _;

    let path = std::path::PathBuf::from(file_path.trim());
    if !path.is_file() {
        return Err("Export file not found on disk".to_string());
    }
    let canonical = std::fs::canonicalize(&path).unwrap_or(path);

    let fallback_icon: &[u8] = include_bytes!("../icons/32x32.png");
    let icon_bytes = icon_png_base64
        .as_deref()
        .and_then(|raw| {
            let trimmed = raw.trim();
            let b64 = trimmed
                .split_once("base64,")
                .map(|(_, data)| data)
                .unwrap_or(trimmed);
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .ok()?;
            // Ensure valid PNG header before passing to OS drag image APIs
            if bytes.len() >= 8 && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
                Some(bytes)
            } else {
                None
            }
        })
        .unwrap_or_else(|| fallback_icon.to_vec());

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
    let tx_slot = Arc::new(Mutex::new(Some(tx)));
    let tx_for_err = Arc::clone(&tx_slot);
    let win_for_drag = window.clone();

    window
        .run_on_main_thread(move || {
            let item = drag::DragItem::Files(vec![canonical]);
            let image = drag::Image::Raw(icon_bytes);
            let options = drag::Options {
                skip_animatation_on_cancel_or_failure: false,
                mode: drag::DragMode::Copy,
            };

            let tx_for_cb = Arc::clone(&tx_slot);
            let on_drop = move |result: drag::DragResult, _cursor: drag::CursorPosition| {
                let outcome = match result {
                    drag::DragResult::Dropped => "dropped",
                    drag::DragResult::Cancel => "cancelled",
                };
                if let Ok(mut guard) = tx_for_cb.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(Ok(outcome.to_string()));
                    }
                }
            };

            #[cfg(target_os = "linux")]
            let drag_res = match win_for_drag.gtk_window() {
                Ok(gtk_win) => drag::start_drag(&gtk_win, item, image, on_drop, options)
                    .map_err(|e| e.to_string()),
                Err(err) => Err(err.to_string()),
            };

            #[cfg(not(target_os = "linux"))]
            let drag_res = drag::start_drag(&win_for_drag, item, image, on_drop, options)
                .map_err(|e| e.to_string());

            if let Err(err) = drag_res {
                if let Ok(mut guard) = tx_for_err.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(Err(err));
                    }
                }
            }
        })
        .map_err(map_err)?;

    rx.await
        .map_err(|_| "Native file drag session ended unexpectedly".to_string())?
}

#[tauri::command]
pub fn delete_instance(core: State<'_, RiftCore>, id: String) -> Result<(), String> {
    core.launcher.delete_instance(&core.db, &core.paths, &id).map_err(map_err)
}

#[tauri::command]
pub fn list_instance_mods(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<Vec<InstalledMod>, String> {
    instances::list_instance_mods(&core.paths, &instance_id).map_err(map_err)
}

#[tauri::command]
pub fn toggle_instance_mod(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<Vec<InstalledMod>, String> {
    instances::toggle_instance_mod(&core.paths, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub fn set_instance_mods_enabled(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_names: Vec<String>,
    enabled: bool,
) -> Result<Vec<InstalledMod>, String> {
    instances::set_instance_mods_enabled(&core.paths, &instance_id, file_names, enabled)
        .map_err(map_err)
}

#[tauri::command]
pub fn install_instance_mods(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_paths: Vec<String>,
) -> Result<Vec<InstalledMod>, String> {
    instances::install_instance_mods(&core.paths, &instance_id, file_paths).map_err(map_err)
}

#[tauri::command]
pub fn delete_instance_mod(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<Vec<InstalledMod>, String> {
    instances::delete_instance_mod(&core.paths, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub fn delete_instance_mods(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_names: Vec<String>,
) -> Result<Vec<InstalledMod>, String> {
    instances::delete_instance_mods(&core.paths, &instance_id, file_names).map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_search_mods(
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    modrinth::search_mods(params).await.map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_search_modpacks(
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    modrinth::search_modpacks(params).await.map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_search_resourcepacks(
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    modrinth::search_resourcepacks(params)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_search_shaders(
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    modrinth::search_shaders(params).await.map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_get_content_versions(
    project_id: String,
    mc_version: Option<String>,
) -> Result<Vec<ModrinthVersion>, String> {
    modrinth::get_content_versions(&project_id, mc_version.as_deref())
        .await
        .map_err(map_err)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn modrinth_install_content_pack(
    core: State<'_, RiftCore>,
    instance_id: String,
    kind: ContentPackKind,
    project_id: String,
    version_id: Option<String>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    on_progress: Channel<modrinth::ModInstallProgress>,
) -> Result<ContentInstallResult, String> {
    let instance = instances::get_instance(&core.db, &core.paths, &instance_id).map_err(map_err)?;
    let progress_sink: modrinth::ModInstallProgressSink = Arc::new(move |progress| {
        let _ = on_progress.send(progress);
    });
    modrinth::install_content_pack(
        &core.paths,
        &instance_id,
        &instance.mc_version,
        kind,
        &project_id,
        version_id.as_deref(),
        slug,
        title,
        icon_url,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub async fn check_instance_mod_updates(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<Vec<ModUpdateInfo>, String> {
    let instance = instances::get_instance(&core.db, &core.paths, &instance_id).map_err(map_err)?;
    let (mr_res, cf_updates) = tokio::join!(
        modrinth::check_instance_mod_updates(
            &core.paths,
            &instance_id,
            &instance.mc_version,
            &instance.loader,
        ),
        curseforge::check_instance_mod_updates(
            &core.db,
            &core.paths,
            &instance_id,
            &instance.mc_version,
            &instance.loader,
        )
    );
    let mut updates = mr_res.map_err(map_err)?;
    let mut seen_files: HashSet<String> = updates.iter().map(|u| u.file_name.clone()).collect();
    for cf_item in cf_updates {
        if seen_files.insert(cf_item.file_name.clone()) {
            updates.push(cf_item);
        }
    }
    updates.sort_by(|a, b| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()));
    Ok(updates)
}

#[tauri::command]
pub async fn update_instance_mods(
    core: State<'_, RiftCore>,
    instance_id: String,
    targets: Vec<ModUpdateTarget>,
) -> Result<BatchModUpdateResult, String> {
    let instance = instances::get_instance(&core.db, &core.paths, &instance_id).map_err(map_err)?;
    let (cf_targets, mr_targets): (Vec<_>, Vec<_>) = targets
        .into_iter()
        .partition(|t| t.source.eq_ignore_ascii_case("curseforge"));

    let mut updated_count = 0usize;
    let mut failed = Vec::new();

    if !mr_targets.is_empty() {
        let mr_res = modrinth::update_instance_mods(
            &core.paths,
            &instance_id,
            &instance.mc_version,
            &instance.loader,
            mr_targets,
        )
        .await
        .map_err(map_err)?;
        updated_count += mr_res.updated_count;
        failed.extend(mr_res.failed);
    }

    if !cf_targets.is_empty() {
        let mods_dir = core.paths.instance_dir(&instance_id).join("mods");
        for target in cf_targets {
            let existing_sources = instances::read_mod_sources(&mods_dir);
            let canonical = target
                .file_name
                .strip_suffix(".disabled")
                .unwrap_or(&target.file_name);
            let prev_meta = existing_sources.get(canonical).cloned();
            let was_tracked = prev_meta
                .as_ref()
                .is_some_and(|s| s.source == "curseforge" && s.project_id == target.project_id);

            match curseforge::install_mod(
                &core.db,
                &core.paths,
                &instance_id,
                &instance.mc_version,
                &instance.loader,
                &target.project_id,
                Some(&target.version_id),
                prev_meta.as_ref().and_then(|s| s.slug.clone()),
                prev_meta.as_ref().and_then(|s| s.title.clone()),
                prev_meta.as_ref().and_then(|s| s.icon_url.clone()),
                None,
            )
            .await
            {
                Ok(res) => {
                    if !was_tracked && res.installed_file != target.file_name {
                        let old_path = mods_dir.join(&target.file_name);
                        if old_path.is_file() {
                            let _ = std::fs::remove_file(old_path);
                        }
                    }
                    if !target.enabled {
                        let _ = instances::toggle_instance_mod(
                            &core.paths,
                            &instance_id,
                            &res.installed_file,
                        );
                    }
                    updated_count += 1;
                }
                Err(err) => {
                    failed.push(format!("{}: {err}", target.file_name));
                }
            }
        }
    }

    let mods = instances::list_instance_mods(&core.paths, &instance_id).map_err(map_err)?;
    Ok(BatchModUpdateResult {
        updated_count,
        failed,
        mods,
    })
}

#[tauri::command]
pub async fn check_modpack_update(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<Option<ModpackUpdateInfo>, String> {
    modrinth::check_modpack_update(&core.db, &core.paths, &instance_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn export_instance_mrpack(
    core: State<'_, RiftCore>,
    input: ExportMrpackInput,
) -> Result<ExportMrpackResult, String> {
    modrinth::export_instance_mrpack(&core.db, &core.paths, input)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub fn list_instance_resourcepacks(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<Vec<InstalledResourcePack>, String> {
    content::list_instance_resourcepacks(&core.paths, &instance_id).map_err(map_err)
}

#[tauri::command]
pub fn toggle_instance_resourcepack(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<Vec<InstalledResourcePack>, String> {
    content::toggle_instance_resourcepack(&core.paths, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub fn install_local_resourcepacks(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_paths: Vec<String>,
) -> Result<Vec<InstalledResourcePack>, String> {
    content::install_local_resourcepacks(&core.paths, &instance_id, file_paths).map_err(map_err)
}

#[tauri::command]
pub fn delete_instance_resourcepack(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<Vec<InstalledResourcePack>, String> {
    content::delete_instance_resourcepack(&core.paths, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub fn list_instance_shaderpacks(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<Vec<InstalledShaderPack>, String> {
    content::list_instance_shaderpacks(&core.paths, &instance_id).map_err(map_err)
}

#[tauri::command]
pub fn toggle_instance_shaderpack(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<Vec<InstalledShaderPack>, String> {
    content::toggle_instance_shaderpack(&core.paths, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub fn install_local_shaderpacks(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_paths: Vec<String>,
) -> Result<Vec<InstalledShaderPack>, String> {
    content::install_local_shaderpacks(&core.paths, &instance_id, file_paths).map_err(map_err)
}

#[tauri::command]
pub fn delete_instance_shaderpack(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<Vec<InstalledShaderPack>, String> {
    content::delete_instance_shaderpack(&core.paths, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub async fn list_instance_worlds(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<Vec<WorldSummary>, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || content::list_instance_worlds(&paths, &instance_id))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn download_instance_world(
    core: State<'_, RiftCore>,
    instance_id: String,
    map_id: String,
) -> Result<(), String> {
    let instance = instances::get_instance(&core.db, &core.paths, &instance_id).map_err(map_err)?;
    content::download_instance_world(std::path::Path::new(&instance.path), &map_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn backup_instance_world(
    core: State<'_, RiftCore>,
    instance_id: String,
    folder_name: String,
) -> Result<WorldBackupResult, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || {
        content::backup_instance_world(&paths, &instance_id, &folder_name)
    })
    .await
    .map_err(map_err)?
    .map_err(map_err)
}

#[tauri::command]
pub async fn delete_instance_world(
    core: State<'_, RiftCore>,
    instance_id: String,
    folder_name: String,
) -> Result<Vec<WorldSummary>, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || {
        content::delete_instance_world(&paths, &instance_id, &folder_name)
    })
    .await
    .map_err(map_err)?
    .map_err(map_err)
}

#[tauri::command]
pub async fn list_all_screenshots(
    core: State<'_, RiftCore>,
) -> Result<Vec<ScreenshotItem>, String> {
    let db = Arc::clone(&core.db);
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || content::list_all_screenshots(&db, &paths))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn read_screenshot_image(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<String, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || {
        content::read_screenshot_image(&paths, &instance_id, &file_name)
    })
    .await
    .map_err(map_err)?
    .map_err(map_err)
}

#[tauri::command]
pub fn toggle_screenshot_favorite(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<bool, String> {
    content::toggle_screenshot_favorite(&core.db, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub fn delete_screenshot(
    core: State<'_, RiftCore>,
    instance_id: String,
    file_name: String,
) -> Result<(), String> {
    content::delete_screenshot(&core.db, &core.paths, &instance_id, &file_name).map_err(map_err)
}

#[tauri::command]
pub async fn pick_save_mrpack_path(default_name: String) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || platform::pick_save_mrpack_path(&default_name))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn pick_zip_files(prompt_title: Option<String>) -> Result<Vec<String>, String> {
    let title = prompt_title.unwrap_or_else(|| "Select .zip pack files".to_string());
    tokio::task::spawn_blocking(move || platform::pick_zip_files(&title))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub fn reveal_in_file_manager(path: String) -> Result<(), String> {
    platform::reveal_in_file_manager(std::path::Path::new(&path)).map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_get_project(project_id: String) -> Result<ModrinthProjectDetails, String> {
    modrinth::get_project(&project_id).await.map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_get_project_versions(
    project_id: String,
    mc_version: Option<String>,
    loader: Option<ModLoader>,
) -> Result<Vec<ModrinthVersion>, String> {
    modrinth::get_project_versions(&project_id, mc_version.as_deref(), loader.as_ref())
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_get_modpack_versions(
    project_id: String,
    mc_version: Option<String>,
    loader: Option<ModLoader>,
) -> Result<Vec<ModrinthVersion>, String> {
    modrinth::get_modpack_versions(&project_id, mc_version.as_deref(), loader.as_ref())
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn inspect_mrpack(file_path: String) -> Result<MrpackInspectInfo, String> {
    tokio::task::spawn_blocking(move || {
        curseforge::inspect_modpack_archive(std::path::Path::new(&file_path))
    })
    .await
    .map_err(map_err)?
    .map_err(map_err)
}

#[tauri::command]
pub async fn import_mrpack(
    app: AppHandle,
    core: State<'_, RiftCore>,
    input: ImportMrpackInput,
) -> Result<Instance, String> {
    let app_handle = app.clone();
    let progress_sink: ModpackProgressSink =
        Arc::new(move |payload: ModpackImportProgress| {
            let _ = app_handle.emit("rift://modpack-import-progress", payload);
        });

    modrinth::import_mrpack_file(
        &core.db,
        &core.paths,
        Arc::clone(&core.modpack_imports),
        input,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub async fn modrinth_install_modpack(
    app: AppHandle,
    core: State<'_, RiftCore>,
    input: InstallModrinthModpackInput,
) -> Result<Instance, String> {
    let app_handle = app.clone();
    let progress_sink: ModpackProgressSink =
        Arc::new(move |payload: ModpackImportProgress| {
            let _ = app_handle.emit("rift://modpack-import-progress", payload);
        });

    modrinth::install_modrinth_modpack(
        &core.db,
        &core.paths,
        Arc::clone(&core.modpack_imports),
        input,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub fn cancel_modpack_import(core: State<'_, RiftCore>, import_id: String) -> bool {
    core.modpack_imports.cancel(&import_id)
}

#[tauri::command]
pub async fn modrinth_install_mod(
    core: State<'_, RiftCore>,
    instance_id: String,
    project_id: String,
    version_id: Option<String>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    on_progress: Channel<modrinth::ModInstallProgress>,
) -> Result<ModrinthInstallResult, String> {
    let instance = instances::get_instance(&core.db, &core.paths, &instance_id).map_err(map_err)?;
    let progress_sink: modrinth::ModInstallProgressSink = Arc::new(move |progress| {
        let _ = on_progress.send(progress);
    });
    modrinth::install_mod(
        &core.paths,
        &instance_id,
        &instance.mc_version,
        &instance.loader,
        &project_id,
        version_id.as_deref(),
        slug,
        title,
        icon_url,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub fn curseforge_get_api_key_status(core: State<'_, RiftCore>) -> CurseForgeApiKeyStatus {
    curseforge::get_api_key_status(&core.db)
}

#[tauri::command]
pub fn curseforge_save_api_key(
    core: State<'_, RiftCore>,
    api_key: Option<String>,
) -> Result<CurseForgeApiKeyStatus, String> {
    curseforge::save_api_key(&core.db, api_key.as_deref()).map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_search_mods(
    core: State<'_, RiftCore>,
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    curseforge::search_mods(&core.db, params)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_search_modpacks(
    core: State<'_, RiftCore>,
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    curseforge::search_modpacks(&core.db, params)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_search_resourcepacks(
    core: State<'_, RiftCore>,
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    curseforge::search_resourcepacks(&core.db, params)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_search_shaders(
    core: State<'_, RiftCore>,
    params: ModrinthSearchParams,
) -> Result<ModrinthSearchResult, String> {
    curseforge::search_shaders(&core.db, params)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_get_project(
    core: State<'_, RiftCore>,
    project_id: String,
) -> Result<ModrinthProjectDetails, String> {
    curseforge::get_project(&core.db, &project_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_get_project_versions(
    core: State<'_, RiftCore>,
    project_id: String,
    mc_version: Option<String>,
    loader: Option<ModLoader>,
) -> Result<Vec<ModrinthVersion>, String> {
    curseforge::get_project_versions(&core.db, &project_id, mc_version.as_deref(), loader.as_ref())
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_get_modpack_versions(
    core: State<'_, RiftCore>,
    project_id: String,
    mc_version: Option<String>,
    loader: Option<ModLoader>,
) -> Result<Vec<ModrinthVersion>, String> {
    curseforge::get_modpack_versions(&core.db, &project_id, mc_version.as_deref(), loader.as_ref())
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_get_content_versions(
    core: State<'_, RiftCore>,
    project_id: String,
    mc_version: Option<String>,
) -> Result<Vec<ModrinthVersion>, String> {
    curseforge::get_content_versions(&core.db, &project_id, mc_version.as_deref())
        .await
        .map_err(map_err)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn curseforge_install_mod(
    core: State<'_, RiftCore>,
    instance_id: String,
    project_id: String,
    version_id: Option<String>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    on_progress: Channel<modrinth::ModInstallProgress>,
) -> Result<ModrinthInstallResult, String> {
    let instance = instances::get_instance(&core.db, &core.paths, &instance_id).map_err(map_err)?;
    let progress_sink: modrinth::ModInstallProgressSink = Arc::new(move |progress| {
        let _ = on_progress.send(progress);
    });
    curseforge::install_mod(
        &core.db,
        &core.paths,
        &instance_id,
        &instance.mc_version,
        &instance.loader,
        &project_id,
        version_id.as_deref(),
        slug,
        title,
        icon_url,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn curseforge_install_content_pack(
    core: State<'_, RiftCore>,
    instance_id: String,
    kind: ContentPackKind,
    project_id: String,
    version_id: Option<String>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    on_progress: Channel<modrinth::ModInstallProgress>,
) -> Result<ContentInstallResult, String> {
    let instance = instances::get_instance(&core.db, &core.paths, &instance_id).map_err(map_err)?;
    let progress_sink: modrinth::ModInstallProgressSink = Arc::new(move |progress| {
        let _ = on_progress.send(progress);
    });
    curseforge::install_content_pack(
        &core.db,
        &core.paths,
        &instance_id,
        &instance.mc_version,
        kind,
        &project_id,
        version_id.as_deref(),
        slug,
        title,
        icon_url,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub async fn curseforge_install_modpack(
    app: AppHandle,
    core: State<'_, RiftCore>,
    input: InstallCurseForgeModpackInput,
) -> Result<Instance, String> {
    let app_handle = app.clone();
    let progress_sink: ModpackProgressSink =
        Arc::new(move |payload: ModpackImportProgress| {
            let _ = app_handle.emit("rift://modpack-import-progress", payload);
        });

    curseforge::install_curseforge_modpack(
        &core.db,
        &core.paths,
        Arc::clone(&core.modpack_imports),
        input,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub async fn import_curseforge_zip(
    app: AppHandle,
    core: State<'_, RiftCore>,
    input: ImportCurseForgeZipInput,
) -> Result<Instance, String> {
    let app_handle = app.clone();
    let progress_sink: ModpackProgressSink =
        Arc::new(move |payload: ModpackImportProgress| {
            let _ = app_handle.emit("rift://modpack-import-progress", payload);
        });

    curseforge::import_curseforge_zip(
        &core.db,
        &core.paths,
        Arc::clone(&core.modpack_imports),
        input,
        Some(progress_sink),
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub fn list_accounts(core: State<'_, RiftCore>) -> Result<Vec<Account>, String> {
    accounts::list_accounts(&core.db).map_err(map_err)
}

#[tauri::command]
pub fn create_offline_account(
    core: State<'_, RiftCore>,
    username: String,
) -> Result<Account, String> {
    accounts::create_offline_account(&core.db, &username).map_err(map_err)
}

#[tauri::command]
pub fn set_active_account(
    core: State<'_, RiftCore>,
    id: String,
) -> Result<Vec<Account>, String> {
    accounts::set_active_account(&core.db, &id).map_err(map_err)
}

#[tauri::command]
pub fn delete_account(core: State<'_, RiftCore>, id: String) -> Result<Vec<Account>, String> {
    accounts::delete_account(&core.db, &id).map_err(map_err)
}

#[tauri::command]
pub fn has_microsoft_client_id(core: State<'_, RiftCore>) -> bool {
    accounts::resolve_microsoft_client_id(Some(&core.db), None).is_some()
}

#[tauri::command]
pub fn get_microsoft_client_id_status(core: State<'_, RiftCore>) -> MicrosoftClientIdStatus {
    accounts::get_microsoft_client_id_status(&core.db)
}

#[tauri::command]
pub fn save_microsoft_client_id(
    core: State<'_, RiftCore>,
    client_id: Option<String>,
) -> Result<MicrosoftClientIdStatus, String> {
    accounts::save_microsoft_client_id(&core.db, client_id.as_deref()).map_err(map_err)?;
    Ok(accounts::get_microsoft_client_id_status(&core.db))
}

#[tauri::command]
pub async fn start_microsoft_auth(
    core: State<'_, RiftCore>,
    client_id: Option<String>,
) -> Result<MicrosoftDeviceCode, String> {
    accounts::start_microsoft_auth(&core.db, client_id.as_deref())
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn poll_microsoft_auth(
    core: State<'_, RiftCore>,
    device_code: String,
    client_id: Option<String>,
) -> Result<MicrosoftAuthPollResult, String> {
    accounts::poll_microsoft_auth(&core.db, &device_code, client_id.as_deref())
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn authenticate_microsoft_browser(
    app: AppHandle,
    core: State<'_, RiftCore>,
    client_id: Option<String>,
) -> Result<Account, String> {
    let app_handle = app.clone();
    accounts::authenticate_microsoft_browser(&core.db, client_id.as_deref(), move |url| {
        let _ = app_handle.emit("rift://ms-browser-auth-url", url);
        app_handle
            .opener()
            .open_url(url, None::<&str>)
            .map_err(|e| rift_core::error::RiftError::Auth(format!("Failed to open browser: {e}")))
    })
    .await
    .map_err(map_err)
}

#[tauri::command]
pub fn cancel_microsoft_browser_auth() {
    accounts::cancel_microsoft_browser_auth();
}

#[tauri::command]
pub async fn refresh_microsoft_account(
    core: State<'_, RiftCore>,
    account_id: String,
) -> Result<Account, String> {
    accounts::refresh_microsoft_account(&core.db, &account_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub fn get_settings(core: State<'_, RiftCore>) -> Result<AppSettings, String> {
    settings::load_settings(&core.db, &core.paths).map_err(map_err)
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    core: State<'_, RiftCore>,
    input: UpdateSettingsInput,
) -> Result<AppSettings, String> {
    let updated_scale = input.ui_scale.is_some();
    let updated_theme = input.theme.is_some();
    let updated_transparency = input.window_transparency.is_some();
    let saved = settings::save_settings(&core.db, &core.paths, input).map_err(map_err)?;
    if updated_scale || updated_theme || updated_transparency {
        let scale = saved.ui_scale;
        let theme = saved.theme.clone();
        let window_transparency = saved.window_transparency;
        let ui = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(webview) = ui.get_webview_window("main") {
                if updated_theme || updated_transparency {
                    crate::sync_window_appearance(
                        &webview,
                        &theme,
                        window_transparency,
                        updated_transparency,
                    );
                }
                if updated_scale {
                    crate::sync_window_bounds_for_scale(&webview, scale, false);
                }
            }
        });
    }
    Ok(saved)
}

#[tauri::command]
pub fn set_ui_scale(
    app: AppHandle,
    core: State<'_, RiftCore>,
    scale: f64,
) -> Result<f64, String> {
    let saved = settings::save_ui_scale(&core.db, &core.paths, scale).map_err(map_err)?;
    let ui = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(webview) = ui.get_webview_window("main") {
            crate::sync_window_bounds_for_scale(&webview, saved, false);
        }
    });
    Ok(saved)
}

#[tauri::command]
pub fn get_global_mc_options(core: State<'_, RiftCore>) -> Result<GlobalMcOptionsPreset, String> {
    mc_options::load_global_preset(&core.db).map_err(map_err)
}

#[tauri::command]
pub fn save_global_mc_options(
    core: State<'_, RiftCore>,
    input: SaveGlobalMcOptionsInput,
) -> Result<GlobalMcOptionsPreset, String> {
    mc_options::save_global_preset(&core.db, input).map_err(map_err)
}

#[tauri::command]
pub fn get_instance_mc_options(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<InstanceMcOptionsState, String> {
    mc_options::get_instance_mc_options(&core.db, &core.paths, &instance_id).map_err(map_err)
}

#[tauri::command]
pub fn set_instance_mc_options_mode(
    core: State<'_, RiftCore>,
    instance_id: String,
    mode: McOptionsMode,
    apply_now: Option<bool>,
) -> Result<InstanceMcOptionsState, String> {
    mc_options::set_instance_mc_options_mode(
        &core.db,
        &core.paths,
        &instance_id,
        mode,
        apply_now.unwrap_or(true),
    )
    .map_err(map_err)
}

#[tauri::command]
pub fn update_instance_mc_options(
    core: State<'_, RiftCore>,
    input: UpdateInstanceMcOptionsInput,
) -> Result<InstanceMcOptionsState, String> {
    mc_options::update_instance_mc_options(&core.db, &core.paths, input).map_err(map_err)
}

#[tauri::command]
pub fn apply_global_mc_options_to_instance(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<InstanceMcOptionsState, String> {
    mc_options::apply_global_preset_to_instance(&core.db, &core.paths, &instance_id)
        .map_err(map_err)
}

#[tauri::command]
pub fn apply_global_mc_options_to_instances(
    core: State<'_, RiftCore>,
    instance_ids: Option<Vec<String>>,
) -> Result<ApplyPresetSummary, String> {
    mc_options::apply_global_preset_to_instances(&core.db, &core.paths, instance_ids)
        .map_err(map_err)
}

#[tauri::command]
pub fn import_mc_options_from_instance(
    core: State<'_, RiftCore>,
    instance_id: String,
    include_mod_keys: Option<bool>,
) -> Result<GlobalMcOptionsPreset, String> {
    mc_options::import_preset_from_instance(
        &core.db,
        &core.paths,
        &instance_id,
        include_mod_keys.unwrap_or(true),
    )
    .map_err(map_err)
}

#[tauri::command]
pub fn import_mc_options_from_file(
    core: State<'_, RiftCore>,
    file_path: String,
    include_mod_keys: Option<bool>,
) -> Result<GlobalMcOptionsPreset, String> {
    mc_options::import_preset_from_file(
        &core.db,
        std::path::Path::new(&file_path),
        include_mod_keys.unwrap_or(true),
    )
    .map_err(map_err)
}

#[tauri::command]
pub async fn pick_options_txt_file() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(platform::pick_options_txt_file)
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn detect_java_installations(
    core: State<'_, RiftCore>,
) -> Result<Vec<JavaInstallation>, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || platform::detect_java_installations(&paths))
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn pick_java_binary() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(platform::pick_java_binary)
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn pick_mod_files() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(platform::pick_mod_files)
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn pick_modpack_file() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(platform::pick_modpack_file)
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn pick_skin_file() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(platform::pick_skin_file)
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub fn list_skin_history(
    core: State<'_, RiftCore>,
    account_id: String,
) -> Result<Vec<SkinEntry>, String> {
    skins::list_skin_history(&core.db, &core.paths, &account_id).map_err(map_err)
}

#[tauri::command]
pub async fn sync_account_skins(
    core: State<'_, RiftCore>,
    account_id: String,
) -> Result<SkinProfileState, String> {
    skins::sync_account_skins(&core.db, &core.paths, &account_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn upload_skin(
    core: State<'_, RiftCore>,
    input: UploadSkinInput,
) -> Result<SkinProfileState, String> {
    skins::upload_skin(&core.db, &core.paths, input)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn import_skin_by_username(
    core: State<'_, RiftCore>,
    account_id: String,
    username: String,
    apply_now: bool,
) -> Result<SkinProfileState, String> {
    skins::import_skin_by_username(&core.db, &core.paths, &account_id, &username, apply_now)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn apply_skin(
    core: State<'_, RiftCore>,
    account_id: String,
    skin_id: String,
    variant: Option<SkinVariant>,
) -> Result<SkinProfileState, String> {
    skins::apply_skin(&core.db, &core.paths, &account_id, &skin_id, variant)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub fn update_skin(
    core: State<'_, RiftCore>,
    input: UpdateSkinInput,
) -> Result<Vec<SkinEntry>, String> {
    skins::update_skin(&core.db, &core.paths, input).map_err(map_err)
}

#[tauri::command]
pub fn delete_skin(
    core: State<'_, RiftCore>,
    account_id: String,
    skin_id: String,
) -> Result<Vec<SkinEntry>, String> {
    skins::delete_skin(&core.db, &core.paths, &account_id, &skin_id).map_err(map_err)
}

#[tauri::command]
pub async fn reset_active_skin(
    core: State<'_, RiftCore>,
    account_id: String,
) -> Result<SkinProfileState, String> {
    skins::reset_active_skin(&core.db, &core.paths, &account_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn set_active_cape(
    core: State<'_, RiftCore>,
    account_id: String,
    cape_id: Option<String>,
) -> Result<SkinProfileState, String> {
    skins::set_active_cape(&core.db, &core.paths, &account_id, cape_id.as_deref())
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn get_storage_stats(core: State<'_, RiftCore>) -> Result<StorageStats, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || platform::get_storage_stats(&paths))
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn clear_cache(core: State<'_, RiftCore>) -> Result<StorageStats, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || platform::clear_cache(&paths))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    Ok(platform::check_for_updates().await)
}

#[tauri::command]
pub async fn upload_log_to_mclogs(content: String) -> Result<String, String> {
    platform::upload_log_to_mclogs(&content)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn launch_instance(
    app: AppHandle,
    core: State<'_, RiftCore>,
    instance_id: String,
    quick_play_singleplayer: Option<String>,
    quick_play_multiplayer: Option<String>,
    allow_offline_fallback: Option<bool>,
) -> Result<(), String> {
    let instance_meta = instances::get_instance(&core.db, &core.paths, &instance_id).ok();
    let close_on_launch = instance_meta
        .as_ref()
        .and_then(|inst| inst.close_on_launch)
        .unwrap_or_else(|| {
            settings::load_settings(&core.db, &core.paths)
                .map(|s| s.close_on_launch)
                .unwrap_or(false)
        });

    // Ensure local Companion IPC server is running and issue a per-launch session token.
    let instance_name = instance_meta
        .map(|inst| inst.name)
        .unwrap_or_else(|| instance_id.clone());
    let companion_ipc = match core.ipc.ensure_started().await {
        Ok(_) => core.ipc.register_session(&instance_id, &instance_name),
        Err(err) => {
            eprintln!("[rift-ipc] failed to start local IPC server: {err}");
            None
        }
    };
    let ipc_server = Arc::clone(&core.ipc);
    let ipc_token = companion_ipc.as_ref().map(|c| c.token.clone());

    let app_handle = app.clone();

    let sink: LaunchEventSink = Arc::new(move |event: LaunchEvent| {
        if let LaunchEvent::Exited { .. } = &event {
            if let Some(token) = ipc_token.as_deref() {
                ipc_server.unregister_session(token);
            }
        }
        if close_on_launch {
            let visibility_change = match &event {
                LaunchEvent::Started { instance_id, .. } => Some((instance_id.clone(), true)),
                LaunchEvent::Exited { instance_id, .. } => Some((instance_id.clone(), false)),
                _ => None,
            };
            if let Some((instance_id, started)) = visibility_change {
                let ui = app_handle.clone();
                let _ = app_handle.run_on_main_thread(move || {
                    let state = ui.state::<AutoHiddenWindow>();
                    let Some(window) = ui.get_webview_window("main") else {
                        return;
                    };
                    let Ok(mut active) = state.0.lock() else {
                        return;
                    };
                    if started {
                        active.insert(instance_id);
                        let _ = window.hide();
                    } else if active.remove(&instance_id) && active.is_empty() {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                });
            }
        }
        let _ = app_handle.emit("rift://launch-event", &event);
    });

    core.launcher
        .launch_instance_with_options(
            Arc::clone(&core.db),
            core.paths.clone(),
            instance_id,
            LaunchOptions {
                quick_play_singleplayer,
                quick_play_multiplayer,
                allow_offline_fallback: allow_offline_fallback.unwrap_or(false),
                companion_ipc,
            },
            sink,
        )
        .map_err(map_err)
}

#[tauri::command]
pub fn stop_instance(core: State<'_, RiftCore>, instance_id: String) -> bool {
    core.launcher.stop_instance(&instance_id)
}

#[tauri::command]
pub async fn repair_instance(
    core: State<'_, RiftCore>,
    instance_id: String,
    on_progress: Channel<RepairProgress>,
) -> Result<RepairInstanceResult, String> {
    let sink: RepairProgressSink = Arc::new(move |progress| {
        let _ = on_progress.send(progress);
    });
    core.launcher
        .repair_instance(&core.db, &core.paths, &instance_id, Some(sink))
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn list_instance_log_files(
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<Vec<InstanceLogFile>, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || diagnostics::list_instance_log_files(&paths, &instance_id))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn read_instance_log_file(
    core: State<'_, RiftCore>,
    instance_id: String,
    relative_path: String,
    max_lines: Option<usize>,
) -> Result<InstanceLogContent, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || {
        diagnostics::read_instance_log_file(&paths, &instance_id, &relative_path, max_lines)
    })
    .await
    .map_err(map_err)?
    .map_err(map_err)
}

#[tauri::command]
pub fn analyze_log_text(content: String) -> Vec<CrashDiagnosis> {
    diagnostics::analyze_log_text(&content)
}

#[tauri::command]
pub async fn list_managed_javas(
    core: State<'_, RiftCore>,
) -> Result<Vec<ManagedJavaRuntime>, String> {
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || java::list_managed_javas(&paths))
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn install_managed_java(
    core: State<'_, RiftCore>,
    major: u32,
    on_progress: Channel<JavaInstallProgress>,
) -> Result<ManagedJavaRuntime, String> {
    let sink: JavaInstallProgressSink = Arc::new(move |progress| {
        let _ = on_progress.send(progress);
    });
    java::install_managed_java(&core.paths, major, Some(sink))
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn remove_managed_java(
    core: State<'_, RiftCore>,
    major: u32,
) -> Result<Vec<ManagedJavaRuntime>, String> {
    if !core.launcher.active_instance_ids().is_empty() {
        return Err("Stop running instances before removing a Java runtime".to_string());
    }
    let paths = core.paths.clone();
    tokio::task::spawn_blocking(move || java::remove_managed_java(&paths, major))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub async fn pick_folder(prompt_title: Option<String>) -> Result<Option<String>, String> {
    let title = prompt_title.unwrap_or_else(|| "Select Rift data folder".to_string());
    tokio::task::spawn_blocking(move || platform::pick_folder(&title))
        .await
        .map_err(map_err)?
        .map_err(map_err)
}

#[tauri::command]
pub fn get_data_dir_info(core: State<'_, RiftCore>) -> DataDirInfo {
    storage::get_data_dir_info(&core.default_data_dir, &core.paths.root)
}

#[tauri::command]
pub async fn set_custom_data_dir(
    core: State<'_, RiftCore>,
    target_dir: Option<String>,
    migrate_data: bool,
) -> Result<DataDirChangeResult, String> {
    if !core.launcher.active_instance_ids().is_empty() {
        return Err("Stop running instances before changing the data folder".to_string());
    }
    let default_dir = core.default_data_dir.clone();
    let paths = core.paths.clone();
    let db = Arc::clone(&core.db);
    tokio::task::spawn_blocking(move || {
        let target_path = target_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(std::path::PathBuf::from);
        storage::set_custom_data_dir(
            &default_dir,
            &paths,
            &db,
            target_path.as_deref(),
            migrate_data,
        )
    })
    .await
    .map_err(map_err)?
    .map_err(map_err)
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}

#[tauri::command]
pub fn open_folder(app: AppHandle, path: String) -> Result<(), String> {
    let normalized: std::path::PathBuf = std::path::Path::new(&path).components().collect();
    if !normalized.exists() {
        let _ = std::fs::create_dir_all(&normalized);
    }
    app.opener()
        .open_path(normalized.to_string_lossy().to_string(), None::<&str>)
        .map_err(map_err)
}

#[tauri::command]
pub fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    app.opener().open_url(url, None::<&str>).map_err(map_err)
}

#[tauri::command]
pub fn companion_push_snapshot(
    core: State<'_, RiftCore>,
    instance_id: Option<String>,
    snapshot_json: String,
) {
    if let Some(id) = instance_id {
        core.ipc.send_snapshot_to(&id, snapshot_json);
    } else {
        core.ipc.broadcast_snapshot(snapshot_json);
    }
}

#[tauri::command]
pub fn companion_send_toast(
    core: State<'_, RiftCore>,
    instance_id: Option<String>,
    toast_json: String,
) {
    core.ipc.send_json(instance_id.as_deref(), toast_json);
}

#[tauri::command]
pub fn companion_connected_instances(core: State<'_, RiftCore>) -> Vec<String> {
    core.ipc.connected_instance_ids()
}

fn companion_search_dirs(app: &AppHandle, core: &RiftCore) -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(custom) = std::env::var("RIFT_COMPANION_JAR_DIR") {
        let p = std::path::PathBuf::from(custom.trim());
        if !p.as_os_str().is_empty() {
            dirs.push(p);
        }
    }
    #[cfg(debug_assertions)]
    {
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        dirs.push(manifest_dir.join("../companion-mod/build/libs"));
        dirs.push(manifest_dir.join("resources/companion"));
    }
    #[cfg(not(debug_assertions))]
    {
        if let Some(bundled_dir) =
            crate::embedded_companion::sync_embedded_companion_jars(&core.paths.root)
        {
            dirs.push(bundled_dir);
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        dirs.push(res_dir.join("resources").join("companion"));
        dirs.push(res_dir.join("companion"));
    }
    dirs.push(core.paths.root.join("companion"));
    dirs
}

#[tauri::command]
pub async fn get_companion_overview(
    app: AppHandle,
    core: State<'_, RiftCore>,
) -> Result<CompanionOverviewSummary, String> {
    let db = core.db.clone();
    let paths = core.paths.clone();
    let dirs = companion_search_dirs(&app, &core);
    tokio::task::spawn_blocking(move || companion::get_companion_overview(&db, &paths, &dirs))
        .await
        .map_err(|e| format!("companion overview task failed: {e}"))?
        .map_err(map_err)
}

#[tauri::command]
pub async fn get_instance_companion_status(
    app: AppHandle,
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<CompanionInstanceStatus, String> {
    let db = core.db.clone();
    let paths = core.paths.clone();
    let dirs = companion_search_dirs(&app, &core);
    tokio::task::spawn_blocking(move || {
        companion::get_instance_companion_status(&db, &paths, &instance_id, &dirs)
    })
    .await
    .map_err(|e| format!("companion status task failed: {e}"))?
    .map_err(map_err)
}

#[tauri::command]
pub async fn install_or_update_companion(
    app: AppHandle,
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<CompanionInstallResult, String> {
    let dirs = companion_search_dirs(&app, &core);
    companion::install_or_update_companion(&core.db, &core.paths, &instance_id, &dirs)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn update_all_outdated_companions(
    app: AppHandle,
    core: State<'_, RiftCore>,
) -> Result<CompanionBatchUpdateResult, String> {
    let dirs = companion_search_dirs(&app, &core);
    companion::update_all_outdated_companions(&core.db, &core.paths, &dirs)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn remove_companion(
    app: AppHandle,
    core: State<'_, RiftCore>,
    instance_id: String,
) -> Result<CompanionInstanceStatus, String> {
    let db = core.db.clone();
    let paths = core.paths.clone();
    let dirs = companion_search_dirs(&app, &core);
    tokio::task::spawn_blocking(move || {
        companion::remove_companion(&db, &paths, &instance_id, &dirs)
    })
    .await
    .map_err(|e| format!("companion remove task failed: {e}"))?
    .map_err(map_err)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardImagePayload {
    pub data_url: String,
    pub file_name: String,
    pub mime_type: String,
}

#[cfg(target_os = "macos")]
fn image_mime_for_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        "tif" | "tiff" => Some("image/tiff"),
        "avif" => Some("image/avif"),
        "heic" | "heif" => Some("image/heic"),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
fn read_macos_clipboard_images() -> Result<Vec<ClipboardImagePayload>, String> {
    use base64::Engine as _;
    use std::path::Path;
    use std::process::Command;

    const MAX_CLIPBOARD_IMAGE_BYTES: u64 = 25 * 1024 * 1024;
    const SCRIPT: &str = r#"(() => {
  ObjC.import("AppKit");
  const pb = $.NSPasteboard.generalPasteboard;
  const classes = $([$.NSURL]);
  const urls = pb.readObjectsForClassesOptions(classes, $({
    NSPasteboardURLReadingFileURLsOnlyKey: true,
  }));
  const paths = [];
  if (urls && urls.count > 0) {
    for (let i = 0; i < urls.count; i++) {
      const u = urls.objectAtIndex(i);
      if (u && u.isFileURL) {
        const p = ObjC.unwrap(u.path);
        if (typeof p === "string" && p.length > 0) paths.push(p);
      }
    }
  }
  if (paths.length > 0) {
    return JSON.stringify({ kind: "files", paths });
  }
  const types = ObjC.deepUnwrap(pb.types) || [];
  if (types.includes("public.png")) {
    const png = pb.dataForType("public.png");
    if (png && png.length > 0) {
      return JSON.stringify({
        kind: "data",
        mime: "image/png",
        name: "screenshot.png",
        b64: ObjC.unwrap(png.base64EncodedStringWithOptions(0)),
      });
    }
  }
  if (types.includes("public.jpeg")) {
    const jpeg = pb.dataForType("public.jpeg");
    if (jpeg && jpeg.length > 0) {
      return JSON.stringify({
        kind: "data",
        mime: "image/jpeg",
        name: "screenshot.jpg",
        b64: ObjC.unwrap(jpeg.base64EncodedStringWithOptions(0)),
      });
    }
  }
  if (types.includes("public.tiff")) {
    const tiff = pb.dataForType("public.tiff");
    if (tiff && tiff.length > 0) {
      const rep = $.NSBitmapImageRep.imageRepWithData(tiff);
      if (rep) {
        const out = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
        if (out && out.length > 0) {
          return JSON.stringify({
            kind: "data",
            mime: "image/png",
            name: "screenshot.png",
            b64: ObjC.unwrap(out.base64EncodedStringWithOptions(0)),
          });
        }
      }
    }
  }
  return JSON.stringify({ kind: "none" });
})()"#;

    let output = Command::new("osascript")
        .args(["-l", "JavaScript", "-e", SCRIPT])
        .output()
        .map_err(|e| format!("failed to read macOS clipboard: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("clipboard read failed: {}", stderr.trim()));
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let parsed: serde_json::Value =
        serde_json::from_str(raw.trim()).map_err(|e| format!("invalid clipboard payload: {e}"))?;

    match parsed.get("kind").and_then(|v| v.as_str()) {
        Some("files") => {
            let mut out = Vec::new();
            if let Some(paths) = parsed.get("paths").and_then(|v| v.as_array()) {
                for p in paths.iter().filter_map(|v| v.as_str()).take(6) {
                    let path = Path::new(p);
                    let ext = path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.to_ascii_lowercase())
                        .unwrap_or_default();
                    let Some(mime) = image_mime_for_extension(&ext) else {
                        continue;
                    };
                    let Ok(meta) = std::fs::metadata(path) else {
                        continue;
                    };
                    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_CLIPBOARD_IMAGE_BYTES {
                        continue;
                    }
                    let Ok(bytes) = std::fs::read(path) else {
                        continue;
                    };
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                    let file_name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("image.png")
                        .to_string();
                    out.push(ClipboardImagePayload {
                        data_url: format!("data:{mime};base64,{b64}"),
                        file_name,
                        mime_type: mime.to_string(),
                    });
                }
            }
            Ok(out)
        }
        Some("data") => {
            let mime = parsed
                .get("mime")
                .and_then(|v| v.as_str())
                .unwrap_or("image/png");
            let name = parsed
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("screenshot.png");
            let Some(b64) = parsed.get("b64").and_then(|v| v.as_str()) else {
                return Ok(Vec::new());
            };
            if b64.is_empty() {
                return Ok(Vec::new());
            }
            Ok(vec![ClipboardImagePayload {
                data_url: format!("data:{mime};base64,{b64}"),
                file_name: name.to_string(),
                mime_type: mime.to_string(),
            }])
        }
        _ => Ok(Vec::new()),
    }
}

#[tauri::command]
pub async fn read_clipboard_images() -> Result<Vec<ClipboardImagePayload>, String> {
    #[cfg(target_os = "macos")]
    {
        tokio::task::spawn_blocking(read_macos_clipboard_images)
            .await
            .map_err(|e| format!("clipboard task failed: {e}"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(Vec::new())
    }
}

// =========================================================================
// TinyASR — local speech recognition & on-demand model downloads
// =========================================================================

#[tauri::command]
pub fn asr_get_status(core: State<'_, RiftCore>) -> AsrStatus {
    core.asr.status()
}

#[tauri::command]
pub async fn asr_download_models(
    app: AppHandle,
    core: State<'_, RiftCore>,
) -> Result<AsrStatus, String> {
    let asr = Arc::clone(&core.asr);
    asr.download_models(move |progress: AsrDownloadProgress| {
        let _ = app.emit("asr-download-progress", progress);
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn asr_delete_models(core: State<'_, RiftCore>) -> Result<AsrStatus, String> {
    core.asr.delete_models().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asr_transcribe_pcm(
    core: State<'_, RiftCore>,
    samples: Vec<f32>,
    lang: Option<String>,
    fallback_lang: Option<String>,
    context_texts: Option<Vec<String>>,
) -> Result<AsrTranscriptionResult, String> {
    let asr = Arc::clone(&core.asr);
    tokio::task::spawn_blocking(move || {
        asr.transcribe_pcm(
            &samples,
            lang.as_deref(),
            fallback_lang.as_deref(),
            context_texts.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("ASR task failed: {e}"))?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asr_transcribe_pcm_raw(
    core: State<'_, RiftCore>,
    request: tauri::ipc::Request<'_>,
) -> Result<AsrTranscriptionResult, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.as_slice(),
        _ => return Err("expected raw f32 PCM bytes".to_string()),
    };
    if bytes.len() % 4 != 0 {
        return Err("invalid f32 PCM byte length".to_string());
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    let lang = request
        .headers()
        .get("x-asr-lang")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let fallback_lang = request
        .headers()
        .get("x-asr-fallback-lang")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let asr = Arc::clone(&core.asr);
    tokio::task::spawn_blocking(move || {
        asr.transcribe_pcm(&samples, lang.as_deref(), fallback_lang.as_deref(), None)
    })
    .await
    .map_err(|e| format!("ASR task failed: {e}"))?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asr_stream_start(
    core: State<'_, RiftCore>,
    lang: Option<String>,
    fallback_lang: Option<String>,
    context_texts: Option<Vec<String>>,
) -> Result<String, String> {
    let asr = Arc::clone(&core.asr);
    tokio::task::spawn_blocking(move || {
        asr.stream_start(lang.as_deref(), fallback_lang.as_deref(), context_texts)
    })
    .await
    .map_err(|e| format!("ASR stream start failed: {e}"))?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asr_stream_push(
    core: State<'_, RiftCore>,
    samples: Vec<f32>,
) -> Result<AsrStreamUpdate, String> {
    let asr = Arc::clone(&core.asr);
    tokio::task::spawn_blocking(move || asr.stream_push(samples))
        .await
        .map_err(|e| format!("ASR stream push failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asr_stream_push_raw(
    core: State<'_, RiftCore>,
    request: tauri::ipc::Request<'_>,
) -> Result<AsrStreamUpdate, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.as_slice(),
        _ => return Err("expected raw f32 PCM bytes".to_string()),
    };
    if bytes.len() % 4 != 0 {
        return Err("invalid f32 PCM byte length".to_string());
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    let asr = Arc::clone(&core.asr);
    tokio::task::spawn_blocking(move || asr.stream_push(samples))
        .await
        .map_err(|e| format!("ASR stream push failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn asr_stream_finish(
    core: State<'_, RiftCore>,
) -> Result<AsrTranscriptionResult, String> {
    let asr = Arc::clone(&core.asr);
    tokio::task::spawn_blocking(move || asr.stream_finish())
        .await
        .map_err(|e| format!("ASR stream finish failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn asr_stream_cancel(core: State<'_, RiftCore>) {
    core.asr.stream_cancel();
}
