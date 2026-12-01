#![cfg(windows)]

use std::ffi::OsStr;
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use windows::core::{Interface, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, MAX_PATH};
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE,
    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DWM_WINDOW_CORNER_PREFERENCE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{
    OpenProcess, TerminateProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
};
use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_Programs, FileOpenDialog, IFileOpenDialog, IShellItem, IShellLinkW,
    SHCreateItemFromParsingName, SHGetKnownFolderPath, ShellLink, FOS_FORCEFILESYSTEM,
    FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, KNOWN_FOLDER_FLAG, SIGDN_FILESYSPATH,
};
use windows::Win32::UI::WindowsAndMessaging::{
    LoadImageW, MessageBoxW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_DEFAULTSIZE,
    LR_SHARED, MB_ICONERROR, MB_OK, WM_SETICON,
};
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
use winreg::RegKey;

const UNINSTALL_REG_PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Rift";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn to_wide_null(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(std::iter::once(0)).collect()
}

struct ComGuard;

impl ComGuard {
    fn init() -> Self {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        }
        Self
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}

pub fn apply_dark_rounded_frame(hwnd_raw: isize) {
    let hwnd = HWND(hwnd_raw as *mut _);
    unsafe {
        let dark: i32 = 1;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark as *const _ as _,
            size_of::<i32>() as u32,
        );

        let corner: DWM_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const _ as _,
            size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32,
        );

        // COLORREF is 0x00BBGGRR — subtle #272b32 dark border on Windows 11
        let border_color: u32 = 0x0032_2b27;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_color as *const _ as _,
            size_of::<u32>() as u32,
        );

        // Explicitly bind the embedded Rift GROUP_ICON (IDI_APPLICATION = 32512) to taskbar & Alt-Tab
        if let Ok(hmod) = GetModuleHandleW(None) {
            let icon_id = PCWSTR(32512usize as *const u16);
            if let Ok(big) = LoadImageW(
                Some(hmod.into()),
                icon_id,
                IMAGE_ICON,
                0,
                0,
                LR_DEFAULTSIZE | LR_SHARED,
            ) {
                SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(windows::Win32::Foundation::WPARAM(ICON_BIG as usize)),
                    Some(windows::Win32::Foundation::LPARAM(big.0 as isize)),
                );
            }
            if let Ok(small) = LoadImageW(
                Some(hmod.into()),
                icon_id,
                IMAGE_ICON,
                16,
                16,
                LR_SHARED,
            ) {
                SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(windows::Win32::Foundation::WPARAM(ICON_SMALL as usize)),
                    Some(windows::Win32::Foundation::LPARAM(small.0 as isize)),
                );
            }
        }
    }
}

pub fn detect_is_russian() -> bool {
    unsafe {
        let lang_id = GetUserDefaultUILanguage();
        let primary = lang_id & 0x03ff;
        // 0x19 = Russian, 0x22 = Ukrainian, 0x23 = Belarusian, 0x3f = Kazakh
        matches!(primary, 0x19 | 0x22 | 0x23 | 0x3f)
    }
}

pub fn default_install_dir() -> PathBuf {
    if let Some(existing) = read_registered_install_dir() {
        return existing;
    }
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local_app_data).join("Programs").join("Rift");
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(profile)
            .join("AppData")
            .join("Local")
            .join("Programs")
            .join("Rift");
    }
    PathBuf::from(r"C:\Rift")
}

pub fn app_data_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(roaming) = std::env::var("APPDATA") {
        dirs.push(PathBuf::from(roaming).join("app.rift.launcher"));
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        dirs.push(PathBuf::from(local).join("app.rift.launcher"));
    }
    dirs
}

pub fn read_registered_install_dir() -> Option<PathBuf> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu.open_subkey_with_flags(UNINSTALL_REG_PATH, KEY_READ).ok()?;
    let val: String = key.get_value("InstallLocation").ok()?;
    let trimmed = val.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

fn known_folder(id: &windows::core::GUID) -> Option<PathBuf> {
    unsafe {
        let pwstr: PWSTR = SHGetKnownFolderPath(id, KNOWN_FOLDER_FLAG(0), None).ok()?;
        let s = pwstr.to_string().ok();
        CoTaskMemFree(Some(pwstr.0 as *const _));
        s.map(PathBuf::from)
    }
}

pub fn desktop_dir() -> Option<PathBuf> {
    known_folder(&FOLDERID_Desktop)
}

pub fn start_menu_programs_dir() -> Option<PathBuf> {
    known_folder(&FOLDERID_Programs)
}

pub fn pick_folder_dialog(owner_hwnd: isize, initial_dir: &Path) -> Option<PathBuf> {
    let _com = ComGuard::init();
    unsafe {
        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        let opts = dialog.GetOptions().unwrap_or_default();
        let _ = dialog.SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);

        if initial_dir.exists() {
            let wide = to_wide_null(initial_dir);
            if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(
                PCWSTR::from_raw(wide.as_ptr()),
                None,
            ) {
                let _ = dialog.SetFolder(&item);
            }
        }

        if dialog.Show(Some(HWND(owner_hwnd as *mut _))).is_err() {
            return None;
        }
        let item = dialog.GetResult().ok()?;
        let pwstr = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path_str = pwstr.to_string().ok();
        CoTaskMemFree(Some(pwstr.0 as *const _));
        path_str.map(PathBuf::from)
    }
}

pub fn create_shortcut(
    lnk_path: &Path,
    target_exe: &Path,
    working_dir: &Path,
    description: &str,
    icon_path: &Path,
) -> Result<(), String> {
    let _com = ComGuard::init();
    if let Some(parent) = lnk_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| format!("IShellLinkW: {e}"))?;

        let target_w = to_wide_null(target_exe);
        link.SetPath(PCWSTR::from_raw(target_w.as_ptr()))
            .map_err(|e| format!("SetPath: {e}"))?;

        let dir_w = to_wide_null(working_dir);
        link.SetWorkingDirectory(PCWSTR::from_raw(dir_w.as_ptr()))
            .map_err(|e| format!("SetWorkingDirectory: {e}"))?;

        let desc_w = to_wide_null(description);
        link.SetDescription(PCWSTR::from_raw(desc_w.as_ptr()))
            .map_err(|e| format!("SetDescription: {e}"))?;

        let icon_w = to_wide_null(icon_path);
        link.SetIconLocation(PCWSTR::from_raw(icon_w.as_ptr()), 0)
            .map_err(|e| format!("SetIconLocation: {e}"))?;

        let persist: IPersistFile = link
            .cast()
            .map_err(|e| format!("IPersistFile cast: {e}"))?;
        let lnk_w = to_wide_null(lnk_path);
        persist
            .Save(PCWSTR::from_raw(lnk_w.as_ptr()), true)
            .map_err(|e| format!("IPersistFile::Save: {e}"))?;
    }

    Ok(())
}

pub fn terminate_running_rift() {
    let my_pid = std::process::id();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return;
        };

        let mut entry: PROCESSENTRY32W = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;

        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let pid = entry.th32ProcessID;
                if pid != my_pid && pid != 0 {
                    let len = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(MAX_PATH as usize);
                    let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase();
                    if name == "rift.exe" || name == "rift-launcher.exe" {
                        if let Ok(handle) =
                            OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, false, pid)
                        {
                            let _ = TerminateProcess(handle, 0);
                            let _ = WaitForSingleObject(handle, 3000);
                            let _ = CloseHandle(handle);
                        }
                    }
                }
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
    }
}

pub fn register_uninstall_entry(
    install_dir: &Path,
    exe_path: &Path,
    uninstaller_path: &Path,
    version: &str,
    raw_size_bytes: u64,
) -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey_with_flags(UNINSTALL_REG_PATH, KEY_WRITE)
        .map_err(|e| format!("Registry create failed: {e}"))?;

    let size_kb = ((raw_size_bytes + 1023) / 1024) as u32;
    let uninstall_cmd = format!("\"{}\" --uninstall", uninstaller_path.display());
    let display_icon = format!("{},0", exe_path.display());

    key.set_value("DisplayName", &"Rift")
        .map_err(|e| e.to_string())?;
    key.set_value("DisplayVersion", &version)
        .map_err(|e| e.to_string())?;
    key.set_value("Publisher", &"Rift")
        .map_err(|e| e.to_string())?;
    key.set_value("DisplayIcon", &display_icon)
        .map_err(|e| e.to_string())?;
    key.set_value("InstallLocation", &install_dir.to_string_lossy().as_ref())
        .map_err(|e| e.to_string())?;
    key.set_value("UninstallString", &uninstall_cmd)
        .map_err(|e| e.to_string())?;
    key.set_value("EstimatedSize", &size_kb)
        .map_err(|e| e.to_string())?;
    key.set_value("NoModify", &1u32).map_err(|e| e.to_string())?;
    key.set_value("NoRepair", &1u32).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn remove_uninstall_entry() {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(UNINSTALL_REG_PATH);
}

pub fn schedule_self_delete(uninstaller_path: &Path, install_dir: &Path) {
    let uninst = uninstaller_path.to_string_lossy().replace('"', "");
    let dir = install_dir.to_string_lossy().replace('"', "");
    let script = format!(
        "ping 127.0.0.1 -n 2 > NUL & del /F /Q \"{uninst}\" > NUL 2>&1 & rmdir \"{dir}\" > NUL 2>&1"
    );
    let _ = Command::new("cmd.exe")
        .args(["/C", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

pub fn show_error_box(title: &str, message: &str) {
    let title_w = to_wide_null(title);
    let msg_w = to_wide_null(message);
    unsafe {
        MessageBoxW(
            None,
            PCWSTR::from_raw(msg_w.as_ptr()),
            PCWSTR::from_raw(title_w.as_ptr()),
            MB_OK | MB_ICONERROR,
        );
    }
}
