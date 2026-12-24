#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod win;

#[cfg(not(windows))]
fn main() {
    eprintln!("rift-installer is a Windows-only binary");
}

#[cfg(windows)]
fn main() {
    if let Err(err) = run_installer() {
        win::show_error_box("Rift Installer", &err);
    }
}

#[cfg(windows)]
const APP_VERSION: &str = env!("RIFT_APP_VERSION");

#[cfg(windows)]
const PAYLOAD_GZ: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/rift-payload.exe.gz"));

#[cfg(windows)]
const PAYLOAD_RAW_SIZE_STR: &str = env!("RIFT_PAYLOAD_RAW_SIZE");

#[cfg(windows)]
const UI_HTML: &str = include_str!(concat!(env!("OUT_DIR"), "/ui.html"));

#[cfg(windows)]
#[derive(serde::Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum IpcCommand {
    Init,
    Ready,
    Drag,
    Minimize,
    Close,
    PickFolder {
        current: String,
    },
    Install {
        #[serde(rename = "installDir")]
        install_dir: String,
        #[serde(rename = "desktopShortcut")]
        desktop_shortcut: bool,
        #[serde(rename = "startMenuShortcut")]
        start_menu_shortcut: bool,
        #[serde(rename = "launchAfter")]
        launch_after: bool,
    },
    Uninstall {
        #[serde(rename = "installDir")]
        install_dir: String,
        #[serde(rename = "removeData")]
        remove_data: bool,
    },
    LaunchAndExit {
        #[serde(rename = "installDir")]
        install_dir: String,
    },
}

#[cfg(windows)]
enum UserEvent {
    Ipc(String),
    Progress {
        step: String,
        pct: u8,
        detail: String,
    },
    Done {
        step: String,
        auto_launch_dir: Option<std::path::PathBuf>,
    },
    Error(String),
    Exit,
}

#[cfg(windows)]
fn run_installer() -> Result<(), String> {
    use std::path::PathBuf;
    use std::process::Command;
    use tao::dpi::LogicalSize;
    use tao::event::{Event, WindowEvent};
    use tao::event_loop::{ControlFlow, EventLoopBuilder};
    use tao::platform::windows::WindowExtWindows;
    use tao::window::WindowBuilder;
    use wry::WebViewBuilder;

    let args: Vec<String> = std::env::args().collect();
    let is_uninstall = args.iter().any(|a| a.eq_ignore_ascii_case("--uninstall"));
    let is_silent = args
        .iter()
        .any(|a| a.eq_ignore_ascii_case("--silent") || a.eq_ignore_ascii_case("/S"));

    let default_dir = if is_uninstall {
        win::read_registered_install_dir().unwrap_or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.to_path_buf()))
                .unwrap_or_else(win::default_install_dir)
        })
    } else {
        win::default_install_dir()
    };

    // Headless silent install fallback (e.g. if called with /S or --silent)
    if is_silent && !is_uninstall {
        perform_install(
            default_dir.clone(),
            true,
            true,
            |_, _, _| {},
        )?;
        let exe = default_dir.join("Rift.exe");
        let _ = Command::new(exe).spawn();
        return Ok(());
    }

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window = WindowBuilder::new()
        .with_title("Rift")
        .with_inner_size(LogicalSize::new(500.0, if is_uninstall { 340.0 } else { 420.0 }))
        .with_resizable(false)
        .with_decorations(false)
        .with_visible(false)
        .build(&event_loop)
        .map_err(|e| format!("Failed to create installer window: {e}"))?;

    // Center window on primary monitor
    if let Some(monitor) = window.current_monitor().or_else(|| window.primary_monitor()) {
        let mon_size = monitor.size();
        let mon_pos = monitor.position();
        let win_size = window.outer_size();
        let x = mon_pos.x + (mon_size.width as i32 - win_size.width as i32) / 2;
        let y = mon_pos.y + (mon_size.height as i32 - win_size.height as i32) / 2;
        window.set_outer_position(tao::dpi::PhysicalPosition::new(x.max(0), y.max(0)));
    }

    let hwnd_raw = window.hwnd();
    win::apply_dark_rounded_frame(hwnd_raw);

    let ipc_proxy = proxy.clone();
    let webview_res = WebViewBuilder::new()
        .with_background_color((9, 10, 12, 255))
        .with_html(UI_HTML)
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(req.body().to_string()));
        })
        .build(&window);

    let webview = match webview_res {
        Ok(wv) => wv,
        Err(err) => {
            // Rare fallback when WebView2 Runtime is missing on an old Windows 10 machine:
            // install directly into default_dir so the user is never blocked.
            if !is_uninstall {
                perform_install(default_dir.clone(), true, true, |_, _, _| {})?;
                let _ = Command::new(default_dir.join("Rift.exe")).spawn();
                return Ok(());
            }
            return Err(format!("WebView2 initialization failed: {err}"));
        }
    };

    let is_ru = win::detect_is_russian();
    let already_installed = default_dir.join("Rift.exe").exists();

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(user_event) => match user_event {
                UserEvent::Ipc(raw) => {
                    let Ok(cmd) = serde_json::from_str::<IpcCommand>(&raw) else {
                        return;
                    };
                    match cmd {
                        IpcCommand::Init => {
                            let cfg = serde_json::json!({
                                "lang": if is_ru { "ru" } else { "en" },
                                "mode": if is_uninstall { "uninstall" } else { "install" },
                                "version": APP_VERSION,
                                "installDir": default_dir.to_string_lossy(),
                                "alreadyInstalled": already_installed,
                            });
                            let js = format!("window.__riftInit({cfg});");
                            let _ = webview.evaluate_script(&js);
                        }
                        IpcCommand::Ready => {
                            window.set_visible(true);
                            window.set_focus();
                        }
                        IpcCommand::Drag => {
                            let _ = window.drag_window();
                        }
                        IpcCommand::Minimize => {
                            window.set_minimized(true);
                        }
                        IpcCommand::Close => {
                            *control_flow = ControlFlow::Exit;
                        }
                        IpcCommand::PickFolder { current } => {
                            if let Some(chosen) =
                                win::pick_folder_dialog(hwnd_raw, &PathBuf::from(current))
                            {
                                // Ensure folder ends with \Rift if the user picked a parent folder
                                let target = if chosen
                                    .file_name()
                                    .map(|n| n.eq_ignore_ascii_case("Rift"))
                                    .unwrap_or(false)
                                {
                                    chosen
                                } else {
                                    chosen.join("Rift")
                                };
                                let lit = serde_json::to_string(&target.to_string_lossy().to_string())
                                    .unwrap_or_else(|_| "\"\"".into());
                                let _ = webview
                                    .evaluate_script(&format!("window.__riftFolderPicked({lit});"));
                            }
                        }
                        IpcCommand::Install {
                            install_dir,
                            desktop_shortcut,
                            start_menu_shortcut,
                            launch_after,
                        } => {
                            let bg_proxy = proxy.clone();
                            let dir = PathBuf::from(install_dir);
                            std::thread::spawn(move || {
                                let res = perform_install(
                                    dir.clone(),
                                    desktop_shortcut,
                                    start_menu_shortcut,
                                    |step, pct, detail| {
                                        let _ = bg_proxy.send_event(UserEvent::Progress {
                                            step: step.to_string(),
                                            pct,
                                            detail,
                                        });
                                    },
                                );
                                match res {
                                    Ok(()) => {
                                        let _ = bg_proxy.send_event(UserEvent::Done {
                                            step: if launch_after {
                                                "launching".into()
                                            } else {
                                                "doneInstall".into()
                                            },
                                            auto_launch_dir: if launch_after {
                                                Some(dir)
                                            } else {
                                                None
                                            },
                                        });
                                    }
                                    Err(err) => {
                                        let _ = bg_proxy.send_event(UserEvent::Error(err));
                                    }
                                }
                            });
                        }
                        IpcCommand::Uninstall {
                            install_dir,
                            remove_data,
                        } => {
                            let bg_proxy = proxy.clone();
                            let dir = PathBuf::from(install_dir);
                            std::thread::spawn(move || {
                                let res = perform_uninstall(dir, remove_data, |step, pct, detail| {
                                    let _ = bg_proxy.send_event(UserEvent::Progress {
                                        step: step.to_string(),
                                        pct,
                                        detail,
                                    });
                                });
                                match res {
                                    Ok(()) => {
                                        let _ = bg_proxy.send_event(UserEvent::Done {
                                            step: "doneUninstall".into(),
                                            auto_launch_dir: None,
                                        });
                                    }
                                    Err(err) => {
                                        let _ = bg_proxy.send_event(UserEvent::Error(err));
                                    }
                                }
                            });
                        }
                        IpcCommand::LaunchAndExit { install_dir } => {
                            let exe = PathBuf::from(install_dir).join("Rift.exe");
                            let _ = Command::new(exe).spawn();
                            *control_flow = ControlFlow::Exit;
                        }
                    }
                }
                UserEvent::Progress { step, pct, detail } => {
                    let s = serde_json::to_string(&step).unwrap_or_else(|_| "\"\"".into());
                    let d = serde_json::to_string(&detail).unwrap_or_else(|_| "\"\"".into());
                    let _ = webview
                        .evaluate_script(&format!("window.__riftProgress({s}, {pct}, {d});"));
                }
                UserEvent::Done {
                    step,
                    auto_launch_dir,
                } => {
                    let s = serde_json::to_string(&step).unwrap_or_else(|_| "\"\"".into());
                    let _ = webview.evaluate_script(&format!("window.__riftDone({s});"));
                    if let Some(dir) = auto_launch_dir {
                        let exit_proxy = proxy.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_millis(650));
                            let _ = Command::new(dir.join("Rift.exe")).spawn();
                            let _ = exit_proxy.send_event(UserEvent::Exit);
                        });
                    }
                }
                UserEvent::Error(msg) => {
                    let m = serde_json::to_string(&msg).unwrap_or_else(|_| "\"Error\"".into());
                    let _ = webview.evaluate_script(&format!("window.__riftError({m});"));
                }
                UserEvent::Exit => {
                    *control_flow = ControlFlow::Exit;
                }
            },
            _ => {}
        }
    });
}

#[cfg(windows)]
fn perform_install<F>(
    install_dir: std::path::PathBuf,
    desktop_shortcut: bool,
    start_menu_shortcut: bool,
    mut on_progress: F,
) -> Result<(), String>
where
    F: FnMut(&str, u8, String),
{
    use flate2::read::GzDecoder;
    use std::fs::{self, File};
    use std::io::{BufWriter, Read, Write};

    on_progress("preparing", 8, install_dir.to_string_lossy().to_string());
    win::terminate_running_rift();

    fs::create_dir_all(&install_dir)
        .map_err(|e| format!("Не удалось создать папку {}: {e}", install_dir.display()))?;

    let target_exe = install_dir.join("Rift.exe");
    let staging_exe = install_dir.join("Rift.exe.tmp");
    let old_exe = install_dir.join("Rift.exe.old");
    let _ = fs::remove_file(&old_exe);
    let _ = fs::remove_file(&staging_exe);

    let total_raw: u64 = PAYLOAD_RAW_SIZE_STR.parse().unwrap_or(24 * 1024 * 1024);
    on_progress("extracting", 14, target_exe.to_string_lossy().to_string());

    {
        let mut decoder = GzDecoder::new(PAYLOAD_GZ);
        let file = File::create(&staging_exe)
            .map_err(|e| format!("Не удалось создать {}: {e}", staging_exe.display()))?;
        let mut writer = BufWriter::with_capacity(256 * 1024, file);
        let mut buf = [0u8; 64 * 1024];
        let mut written: u64 = 0;
        let mut last_pct: u8 = 14;

        loop {
            let n = decoder
                .read(&mut buf)
                .map_err(|e| format!("Ошибка распаковки: {e}"))?;
            if n == 0 {
                break;
            }
            writer
                .write_all(&buf[..n])
                .map_err(|e| format!("Ошибка записи Rift.exe: {e}"))?;
            written += n as u64;
            let pct = (14 + ((written.min(total_raw) * 62) / total_raw.max(1))) as u8;
            if pct > last_pct {
                last_pct = pct;
                on_progress("extracting", pct, target_exe.to_string_lossy().to_string());
            }
        }
        writer
            .flush()
            .map_err(|e| format!("Ошибка сохранения Rift.exe: {e}"))?;
    }

    if target_exe.exists() {
        let _ = fs::rename(&target_exe, &old_exe);
    }
    if let Err(err) = fs::rename(&staging_exe, &target_exe) {
        if old_exe.exists() && !target_exe.exists() {
            let _ = fs::rename(&old_exe, &target_exe);
        }
        return Err(format!("Не удалось заменить Rift.exe: {err}"));
    }
    let _ = fs::remove_file(&old_exe);

    // Copy ourselves as the branded uninstaller
    let uninstaller_path = install_dir.join("Rift-Uninstall.exe");
    if let Ok(self_exe) = std::env::current_exe() {
        if self_exe != uninstaller_path {
            let _ = fs::copy(&self_exe, &uninstaller_path);
        }
    }

    on_progress("shortcuts", 82, "Rift.lnk".to_string());
    if desktop_shortcut {
        if let Some(desktop) = win::desktop_dir() {
            let lnk = desktop.join("Rift.lnk");
            let _ = win::create_shortcut(
                &lnk,
                &target_exe,
                &install_dir,
                "Rift — Minecraft Launcher",
                &target_exe,
            );
        }
    }

    if start_menu_shortcut {
        if let Some(programs) = win::start_menu_programs_dir() {
            let lnk = programs.join("Rift.lnk");
            let _ = win::create_shortcut(
                &lnk,
                &target_exe,
                &install_dir,
                "Rift — Minecraft Launcher",
                &target_exe,
            );
        }
    }

    on_progress("registering", 92, "Windows Apps".to_string());
    win::register_uninstall_entry(
        &install_dir,
        &target_exe,
        &uninstaller_path,
        APP_VERSION,
        total_raw,
    )?;

    on_progress("doneInstall", 100, install_dir.to_string_lossy().to_string());
    Ok(())
}

#[cfg(windows)]
fn perform_uninstall<F>(
    install_dir: std::path::PathBuf,
    remove_data: bool,
    mut on_progress: F,
) -> Result<(), String>
where
    F: FnMut(&str, u8, String),
{
    use std::fs;

    on_progress("removing", 20, install_dir.to_string_lossy().to_string());
    win::terminate_running_rift();

    if let Some(desktop) = win::desktop_dir() {
        let _ = fs::remove_file(desktop.join("Rift.lnk"));
    }
    if let Some(programs) = win::start_menu_programs_dir() {
        let _ = fs::remove_file(programs.join("Rift.lnk"));
        let _ = fs::remove_dir_all(programs.join("Rift"));
    }

    on_progress("removing", 50, "Rift.exe".to_string());
    let _ = fs::remove_file(install_dir.join("Rift.exe"));
    let _ = fs::remove_file(install_dir.join("Rift.exe.old"));
    let _ = fs::remove_file(install_dir.join("Rift.exe.new"));
    let _ = fs::remove_file(install_dir.join("Rift.exe.tmp"));

    if remove_data {
        on_progress("removing", 72, "AppData".to_string());
        for data_dir in win::app_data_dirs() {
            let _ = fs::remove_dir_all(&data_dir);
        }
    }

    on_progress("removing", 90, "Registry".to_string());
    win::remove_uninstall_entry();

    if let Ok(self_exe) = std::env::current_exe() {
        win::schedule_self_delete(&self_exe, &install_dir);
    }

    on_progress("doneUninstall", 100, String::new());
    Ok(())
}
