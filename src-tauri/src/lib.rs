mod commands;
mod embedded_companion;
mod updater;

use std::sync::Arc;
use rift_core::ipc::{CompanionBridgeEvent, CompanionClientMessage};
use rift_core::RiftCore;
use tauri::{Emitter, LogicalSize, Manager, Size, Theme};
use tauri::window::Color;

fn opaque_window_background(is_light: bool) -> Color {
    if is_light {
        Color(0xde, 0xda, 0xd1, 0xff)
    } else {
        Color(0x2a, 0x2a, 0x2a, 0xff)
    }
}

pub(crate) fn sync_window_appearance(
    webview: &tauri::WebviewWindow,
    theme: &str,
    window_transparency: bool,
    reapply_macos_effect: bool,
) {
    let target_theme = match theme {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    };
    let _ = webview.set_theme(target_theme);

    let is_light = match target_theme {
        Some(Theme::Light) => true,
        Some(_) => false,
        None => matches!(webview.theme(), Ok(Theme::Light)),
    };

    #[cfg(target_os = "macos")]
    {
        use tauri::window::{Effect, EffectState, EffectsBuilder};
        if window_transparency {
            if reapply_macos_effect {
                let _ = webview.set_effects(
                    EffectsBuilder::new()
                        .effect(Effect::HudWindow)
                        .state(EffectState::Active)
                        .build(),
                );
            }
            let _ = webview.set_background_color(Some(Color(0, 0, 0, 0)));
        } else {
            if reapply_macos_effect {
                let _ = webview.set_effects(None);
            }
            let _ = webview.set_background_color(Some(opaque_window_background(is_light)));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let _ = reapply_macos_effect;
        if window_transparency {
            let acrylic_tint = if is_light {
                (0xde, 0xda, 0xd1, 0x96)
            } else {
                (0x14, 0x14, 0x14, 0x8c)
            };
            // On Windows 11 22H2+, `apply_acrylic` uses hardware-accelerated DWM Acrylic
            // (`DWMSBT_TRANSIENTWINDOW`). On Windows 10 1809+, it uses SWCA with `acrylic_tint`.
            // Fall back to Mica / Blur if Acrylic fails, and keep an opaque surface if none work.
            let applied = window_vibrancy::apply_acrylic(webview, Some(acrylic_tint)).is_ok()
                || window_vibrancy::apply_mica(webview, Some(!is_light)).is_ok()
                || window_vibrancy::apply_blur(webview, Some(acrylic_tint)).is_ok();
            if applied {
                let _ = webview.set_background_color(Some(Color(0, 0, 0, 0)));
            } else {
                let _ = webview.set_background_color(Some(opaque_window_background(is_light)));
            }
        } else {
            let _ = window_vibrancy::clear_acrylic(webview);
            let _ = window_vibrancy::clear_mica(webview);
            let _ = window_vibrancy::clear_tabbed(webview);
            let _ = window_vibrancy::clear_blur(webview);
            let _ = webview.set_background_color(Some(opaque_window_background(is_light)));
        }
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = reapply_macos_effect;
        if window_transparency {
            let _ = webview.set_background_color(Some(Color(0, 0, 0, 0)));
        } else {
            let _ = webview.set_background_color(Some(opaque_window_background(is_light)));
        }
    }
}

pub const MIN_CSS_WIDTH: f64 = 920.0;
pub const MIN_CSS_HEIGHT: f64 = 580.0;
const WORK_AREA_MARGIN: f64 = 24.0;
const HARD_FLOOR_WIDTH: f64 = 640.0;
const HARD_FLOOR_HEIGHT: f64 = 440.0;

pub(crate) fn sync_window_bounds_for_scale(
    webview: &tauri::WebviewWindow,
    scale: f64,
    clamp_to_work_area: bool,
) {
    let scale = rift_core::settings::clamp_ui_scale(scale);
    let desired_min_w = (MIN_CSS_WIDTH * scale).round();
    let desired_min_h = (MIN_CSS_HEIGHT * scale).round();

    let work_fit = webview
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| webview.primary_monitor().ok().flatten())
        .map(|monitor| {
            let sf = monitor.scale_factor().max(0.5);
            let area = monitor.work_area().size;
            let w = (area.width as f64 / sf - WORK_AREA_MARGIN).max(HARD_FLOOR_WIDTH);
            let h = (area.height as f64 / sf - WORK_AREA_MARGIN).max(HARD_FLOOR_HEIGHT);
            (w, h)
        });

    let (min_w, min_h) = match work_fit {
        Some((fit_w, fit_h)) => (
            desired_min_w.min(fit_w).round(),
            desired_min_h.min(fit_h).round(),
        ),
        None => (desired_min_w, desired_min_h),
    };

    let _ = webview.set_min_size(Some(Size::Logical(LogicalSize::new(min_w, min_h))));

    if webview.is_maximized().unwrap_or(false) || webview.is_fullscreen().unwrap_or(false) {
        return;
    }

    if let (Ok(inner_phys), Ok(sf)) = (webview.inner_size(), webview.scale_factor()) {
        let sf = sf.max(0.5);
        let cur_w = inner_phys.width as f64 / sf;
        let cur_h = inner_phys.height as f64 / sf;

        let mut target_w = cur_w.max(min_w);
        let mut target_h = cur_h.max(min_h);

        if clamp_to_work_area {
            if let Some((fit_w, fit_h)) = work_fit {
                target_w = target_w.min(fit_w).max(min_w);
                target_h = target_h.min(fit_h).max(min_h);
            }
        }

        if (target_w - cur_w).abs() > 1.0 || (target_h - cur_h).abs() > 1.0 {
            let _ = webview.set_size(Size::Logical(LogicalSize::new(
                target_w.round(),
                target_h.round(),
            )));
            if clamp_to_work_area {
                let _ = webview.center();
            }
        }
    }
}

#[cfg(target_os = "macos")]
const ZOOM_IN_ACCELERATOR: &str = "CmdOrCtrl+Equal";
#[cfg(target_os = "macos")]
const ZOOM_OUT_ACCELERATOR: &str = "CmdOrCtrl+Minus";
#[cfg(target_os = "macos")]
const ZOOM_RESET_ACCELERATOR: &str = "CmdOrCtrl+Digit0";

#[cfg(target_os = "macos")]
fn install_macos_zoom_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu};
    use tauri::Emitter;

    let menu = Menu::default(app.handle())?;

    let zoom_in = MenuItem::with_id(
        app,
        "rift_zoom_in",
        "Zoom In",
        true,
        Some(ZOOM_IN_ACCELERATOR),
    )?;
    let zoom_out = MenuItem::with_id(
        app,
        "rift_zoom_out",
        "Zoom Out",
        true,
        Some(ZOOM_OUT_ACCELERATOR),
    )?;
    let zoom_reset = MenuItem::with_id(
        app,
        "rift_zoom_reset",
        "Actual Size",
        true,
        Some(ZOOM_RESET_ACCELERATOR),
    )?;
    let separator = PredefinedMenuItem::separator(app)?;

    let mut attached = false;
    for item in menu.items()? {
        if let MenuItemKind::Submenu(submenu) = item {
            if submenu.text().map(|t| t == "View").unwrap_or(false) {
                submenu.insert_items(&[&zoom_in, &zoom_out, &zoom_reset, &separator], 0)?;
                attached = true;
                break;
            }
        }
    }

    if !attached {
        let view = Submenu::with_items(
            app,
            "View",
            true,
            &[&zoom_in, &zoom_out, &zoom_reset],
        )?;
        menu.append(&view)?;
    }

    app.set_menu(menu)?;
    app.on_menu_event(|app_handle, event| {
        let action = match event.id().as_ref() {
            "rift_zoom_in" => Some("in"),
            "rift_zoom_out" => Some("out"),
            "rift_zoom_reset" => Some("reset"),
            _ => None,
        };
        if let Some(action) = action {
            let _ = app_handle.emit("rift://zoom", action);
        }
    });

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    updater::cleanup_stale_windows_binary();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(commands::AutoHiddenWindow::default())
        .manage(updater::DirectUpdateState::default())
        .setup(|app| {
            let default_data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve Rift app data directory");
            let active_data_dir = rift_core::storage::resolve_data_dir(&default_data_dir);

            let core = RiftCore::init_with_default(default_data_dir, active_data_dir)
                .expect("Failed to initialize RiftCore");

            #[cfg(not(debug_assertions))]
            {
                let _ = embedded_companion::sync_embedded_companion_jars(&core.paths.root);
            }

            if let Some(webview) = app.get_webview_window("main") {
                #[cfg(not(target_os = "macos"))]
                {
                    // macOS uses `titleBarStyle: "Overlay"` with native traffic lights.
                    // Windows & Linux use frameless custom titlebar chrome so there is never a double titlebar.
                    let _ = webview.set_decorations(false);
                }

                if let Ok(initial) = rift_core::settings::load_settings(&core.db, &core.paths) {
                    sync_window_appearance(
                        &webview,
                        &initial.theme,
                        initial.window_transparency,
                        true,
                    );
                    if (initial.ui_scale - 1.0).abs() > f64::EPSILON {
                        let _ = webview.set_zoom(initial.ui_scale);
                    }
                    sync_window_bounds_for_scale(&webview, initial.ui_scale, true);
                } else {
                    sync_window_appearance(
                        &webview,
                        rift_core::settings::DEFAULT_THEME,
                        rift_core::settings::DEFAULT_WINDOW_TRANSPARENCY,
                        true,
                    );
                    sync_window_bounds_for_scale(
                        &webview,
                        rift_core::settings::DEFAULT_UI_SCALE,
                        true,
                    );
                }
            }

            #[cfg(target_os = "macos")]
            {
                if let Err(err) = install_macos_zoom_menu(app) {
                    eprintln!("[rift] failed to install macOS zoom menu: {err}");
                }
            }

            let companion_app = app.handle().clone();
            core.ipc.set_event_sink(Arc::new(move |event: CompanionBridgeEvent| {
                if let CompanionBridgeEvent::Action {
                    message: CompanionClientMessage::OpenLauncherPage { .. },
                    ..
                } = &event
                {
                    let ui = companion_app.clone();
                    let _ = companion_app.run_on_main_thread(move || {
                        if let Some(window) = ui.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    });
                }
                let _ = companion_app.emit("rift://companion-event", &event);
            }));

            app.manage(core);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_platform_info,
            commands::get_minecraft_versions,
            commands::get_loader_versions,
            commands::list_instances,
            commands::create_instance,
            commands::update_instance,
            commands::duplicate_instance,
            commands::toggle_favorite,
            commands::reorder_instances,
            commands::prepare_instance_drag_export,
            commands::start_file_drag,
            commands::delete_instance,
            commands::list_instance_mods,
            commands::toggle_instance_mod,
            commands::set_instance_mods_enabled,
            commands::install_instance_mods,
            commands::delete_instance_mod,
            commands::delete_instance_mods,
            commands::modrinth_search_mods,
            commands::modrinth_search_modpacks,
            commands::modrinth_search_resourcepacks,
            commands::modrinth_search_shaders,
            commands::modrinth_get_project,
            commands::modrinth_get_project_versions,
            commands::modrinth_get_modpack_versions,
            commands::modrinth_get_content_versions,
            commands::modrinth_install_mod,
            commands::modrinth_install_content_pack,
            commands::modrinth_install_modpack,
            commands::curseforge_get_api_key_status,
            commands::curseforge_save_api_key,
            commands::curseforge_search_mods,
            commands::curseforge_search_modpacks,
            commands::curseforge_search_resourcepacks,
            commands::curseforge_search_shaders,
            commands::curseforge_get_project,
            commands::curseforge_get_project_versions,
            commands::curseforge_get_modpack_versions,
            commands::curseforge_get_content_versions,
            commands::curseforge_install_mod,
            commands::curseforge_install_content_pack,
            commands::curseforge_install_modpack,
            commands::import_curseforge_zip,
            commands::check_instance_mod_updates,
            commands::update_instance_mods,
            commands::check_modpack_update,
            commands::export_instance_mrpack,
            commands::list_instance_resourcepacks,
            commands::toggle_instance_resourcepack,
            commands::install_local_resourcepacks,
            commands::delete_instance_resourcepack,
            commands::list_instance_shaderpacks,
            commands::toggle_instance_shaderpack,
            commands::install_local_shaderpacks,
            commands::delete_instance_shaderpack,
            commands::list_instance_worlds,
            commands::download_instance_world,
            commands::backup_instance_world,
            commands::delete_instance_world,
            commands::list_all_screenshots,
            commands::read_screenshot_image,
            commands::toggle_screenshot_favorite,
            commands::delete_screenshot,
            commands::pick_save_mrpack_path,
            commands::pick_zip_files,
            commands::reveal_in_file_manager,
            commands::inspect_mrpack,
            commands::import_mrpack,
            commands::cancel_modpack_import,
            commands::list_accounts,
            commands::create_offline_account,
            commands::set_active_account,
            commands::delete_account,
            commands::has_microsoft_client_id,
            commands::get_microsoft_client_id_status,
            commands::save_microsoft_client_id,
            commands::start_microsoft_auth,
            commands::poll_microsoft_auth,
            commands::authenticate_microsoft_browser,
            commands::cancel_microsoft_browser_auth,
            commands::refresh_microsoft_account,
            commands::get_settings,
            commands::update_settings,
            commands::set_ui_scale,
            commands::get_global_mc_options,
            commands::save_global_mc_options,
            commands::get_instance_mc_options,
            commands::set_instance_mc_options_mode,
            commands::update_instance_mc_options,
            commands::apply_global_mc_options_to_instance,
            commands::apply_global_mc_options_to_instances,
            commands::import_mc_options_from_instance,
            commands::import_mc_options_from_file,
            commands::pick_options_txt_file,
            commands::detect_java_installations,
            commands::pick_java_binary,
            commands::pick_mod_files,
            commands::pick_modpack_file,
            commands::pick_skin_file,
            commands::list_skin_history,
            commands::sync_account_skins,
            commands::upload_skin,
            commands::import_skin_by_username,
            commands::apply_skin,
            commands::update_skin,
            commands::delete_skin,
            commands::reset_active_skin,
            commands::set_active_cape,
            commands::get_storage_stats,
            commands::clear_cache,
            commands::check_for_updates,
            updater::check_direct_windows_update,
            updater::download_direct_windows_update,
            updater::apply_direct_windows_update,
            commands::upload_log_to_mclogs,
            commands::launch_instance,
            commands::stop_instance,
            commands::repair_instance,
            commands::list_instance_log_files,
            commands::read_instance_log_file,
            commands::analyze_log_text,
            commands::list_managed_javas,
            commands::install_managed_java,
            commands::remove_managed_java,
            commands::pick_folder,
            commands::get_data_dir_info,
            commands::set_custom_data_dir,
            commands::restart_app,
            commands::open_folder,
            commands::open_url,
            commands::companion_push_snapshot,
            commands::companion_send_toast,
            commands::companion_connected_instances,
            commands::get_companion_overview,
            commands::get_instance_companion_status,
            commands::install_or_update_companion,
            commands::update_all_outdated_companions,
            commands::remove_companion,
            commands::read_clipboard_images,
            commands::asr_get_status,
            commands::asr_download_models,
            commands::asr_delete_models,
            commands::asr_transcribe_pcm,
            commands::asr_transcribe_pcm_raw,
            commands::asr_stream_start,
            commands::asr_stream_push,
            commands::asr_stream_push_raw,
            commands::asr_stream_finish,
            commands::asr_stream_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Rift");
}
