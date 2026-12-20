use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::error::{RiftError, RiftResult};
use crate::storage::AppPaths;

/// Suppresses flashing console windows when spawning helper processes on Windows.
pub(crate) fn configure_background_command(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[cfg(target_os = "windows")]
fn run_windows_ps_dialog(script_body: &str) -> RiftResult<Option<String>> {
    let full_script = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; {script_body}"
    );
    let mut cmd = Command::new("powershell");
    configure_background_command(&mut cmd);
    let output = cmd
        .args(["-NoProfile", "-STA", "-Command", &full_script])
        .output()?;
    if !output.status.success() {
        return Ok(None);
    }
    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(if chosen.is_empty() { None } else { Some(chosen) })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: String,
    pub arch: String,
    pub target: String,
    pub app_version: String,
    pub total_memory_mb: u32,
}

impl PlatformInfo {
    pub fn current() -> Self {
        let os = std::env::consts::OS;
        let arch = std::env::consts::ARCH;
        let normalized_os = match os {
            "macos" => "macos",
            "windows" => "windows",
            "linux" => "linux",
            other => other,
        };
        let normalized_arch = match arch {
            "aarch64" => "arm64",
            "x86_64" => "x64",
            other => other,
        };

        Self {
            os: os.to_string(),
            arch: arch.to_string(),
            target: format!("{normalized_os}-{normalized_arch}"),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            total_memory_mb: detect_total_memory_mb(),
        }
    }
}

pub fn detect_total_memory_mb() -> u32 {
    #[cfg(target_os = "macos")]
    {
        if let Ok(output) = Command::new("sysctl").args(["-n", "hw.memsize"]).output() {
            if output.status.success() {
                if let Ok(bytes) = String::from_utf8_lossy(&output.stdout)
                    .trim()
                    .parse::<u64>()
                {
                    let mb = (bytes / (1024 * 1024)) as u32;
                    if mb >= 1024 {
                        return mb;
                    }
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(meminfo) = std::fs::read_to_string("/proc/meminfo") {
            for line in meminfo.lines() {
                if let Some(rest) = line.strip_prefix("MemTotal:") {
                    let kb_str = rest.trim().split_whitespace().next().unwrap_or("");
                    if let Ok(kb) = kb_str.parse::<u64>() {
                        let mb = (kb / 1024) as u32;
                        if mb >= 1024 {
                            return mb;
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("powershell");
        configure_background_command(&mut cmd);
        if let Ok(output) = cmd
            .args([
                "-NoProfile",
                "-Command",
                "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory",
            ])
            .output()
        {
            if output.status.success() {
                if let Ok(bytes) = String::from_utf8_lossy(&output.stdout)
                    .trim()
                    .parse::<u64>()
                {
                    let mb = (bytes / (1024 * 1024)) as u32;
                    if mb >= 1024 {
                        return mb;
                    }
                }
            }
        }
    }

    16384
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaInstallation {
    pub path: String,
    pub version: String,
    pub vendor: String,
    pub major: Option<u32>,
}

pub(crate) fn inspect_java_binary_pub(path: &Path) -> Option<JavaInstallation> {
    inspect_java_binary(path)
}

fn inspect_java_binary(path: &Path) -> Option<JavaInstallation> {
    if !path.is_file() {
        return None;
    }

    // Avoid triggering macOS stub `/usr/bin/java` popup when no JDK is installed
    #[cfg(target_os = "macos")]
    if path == Path::new("/usr/bin/java") {
        let check = Command::new("/usr/libexec/java_home").output();
        if !matches!(check, Ok(o) if o.status.success()) {
            return None;
        }
    }

    let mut cmd = Command::new(path);
    configure_background_command(&mut cmd);
    let output = cmd.arg("-version").output().ok()?;
    if !output.status.success() {
        return None;
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let text = if stderr.trim().is_empty() {
        stdout.as_ref()
    } else {
        stderr.as_ref()
    };

    let mut version = String::from("unknown");
    let mut vendor = String::from("Java");

    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(start) = trimmed.find('"') {
            if let Some(end) = trimmed[start + 1..].find('"') {
                version = trimmed[start + 1..start + 1 + end].to_string();
                break;
            }
        }
    }

    let lower = text.to_lowercase();
    if lower.contains("temurin") || lower.contains("adoptium") {
        vendor = "Eclipse Temurin".to_string();
    } else if lower.contains("zulu") {
        vendor = "Azul Zulu".to_string();
    } else if lower.contains("graalvm") {
        vendor = "GraalVM".to_string();
    } else if lower.contains("corretto") {
        vendor = "Amazon Corretto".to_string();
    } else if lower.contains("microsoft") {
        vendor = "Microsoft OpenJDK".to_string();
    } else if lower.contains("openjdk") {
        vendor = "OpenJDK".to_string();
    } else if lower.contains("java(tm)") {
        vendor = "Oracle Java".to_string();
    }

    let major = parse_java_major(&version);
    let canonical = path
        .canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .to_string();

    Some(JavaInstallation {
        path: canonical,
        version,
        vendor,
        major,
    })
}

fn parse_java_major(version: &str) -> Option<u32> {
    let mut parts = version.split(['.', '_', '-']);
    let first = parts.next()?.parse::<u32>().ok()?;
    if first == 1 {
        parts.next()?.parse::<u32>().ok()
    } else {
        Some(first)
    }
}

pub fn detect_java_installations(paths: &AppPaths) -> Vec<JavaInstallation> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let bin_name = if cfg!(windows) { "java.exe" } else { "java" };

    // 1. Rift managed runtime/java
    if let Ok(entries) = std::fs::read_dir(&paths.java_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            candidates.push(p.join("bin").join(bin_name));
            candidates.push(p.join("Contents/Home/bin").join(bin_name));
        }
    }

    // 2. JAVA_HOME
    if let Ok(java_home) = std::env::var("JAVA_HOME") {
        candidates.push(PathBuf::from(java_home).join("bin").join(bin_name));
    }

    // 3. Platform-standard JDK directories
    #[cfg(target_os = "macos")]
    {
        let mut roots = vec![
            PathBuf::from("/Library/Java/JavaVirtualMachines"),
            PathBuf::from("/opt/homebrew/opt"),
            PathBuf::from("/usr/local/opt"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            roots.push(PathBuf::from(&home).join("Library/Java/JavaVirtualMachines"));
            roots.push(PathBuf::from(&home).join(".sdkman/candidates/java"));
        }
        for root in roots {
            if let Ok(entries) = std::fs::read_dir(root) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    candidates.push(p.join("Contents/Home/bin/java"));
                    candidates.push(p.join("bin/java"));
                    candidates.push(p.join("libexec/openjdk.jdk/Contents/Home/bin/java"));
                }
            }
        }
        if let Ok(output) = Command::new("/usr/libexec/java_home").output() {
            if output.status.success() {
                let p = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !p.is_empty() {
                    candidates.push(PathBuf::from(p).join("bin/java"));
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let mut roots = vec![
            PathBuf::from("/usr/lib/jvm"),
            PathBuf::from("/usr/lib64/jvm"),
            PathBuf::from("/usr/java"),
            PathBuf::from("/opt/jdk"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            let home_path = PathBuf::from(home);
            roots.push(home_path.join(".sdkman/candidates/java"));
            roots.push(home_path.join(".jdks"));
            roots.push(home_path.join(".asdf/installs/java"));
            roots.push(home_path.join(".local/share/mise/installs/java"));
        }
        for root in roots {
            if let Ok(entries) = std::fs::read_dir(root) {
                for entry in entries.flatten() {
                    candidates.push(entry.path().join("bin/java"));
                }
            }
        }
        candidates.push(PathBuf::from("/usr/bin/java"));
    }

    #[cfg(target_os = "windows")]
    {
        let mut roots: Vec<PathBuf> = [
            r"C:\Program Files\Java",
            r"C:\Program Files\Eclipse Adoptium",
            r"C:\Program Files\Microsoft",
            r"C:\Program Files\Zulu",
            r"C:\Program Files\Amazon Corretto",
            r"C:\Program Files\BellSoft",
            r"C:\Program Files\Semeru",
            r"C:\Program Files\GraalVM",
        ]
        .into_iter()
        .map(PathBuf::from)
        .collect();

        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            roots.push(PathBuf::from(&local_app).join("Programs").join("Eclipse Adoptium"));
            roots.push(PathBuf::from(&local_app).join("Programs").join("Java"));
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let p = PathBuf::from(&profile);
            roots.push(p.join(".jdks"));
            roots.push(p.join("scoop").join("apps"));
        }

        for root in roots {
            if let Ok(entries) = std::fs::read_dir(root) {
                for entry in entries.flatten() {
                    let ep = entry.path();
                    candidates.push(ep.join("bin").join("java.exe"));
                    candidates.push(ep.join("current").join("bin").join("java.exe"));
                }
            }
        }
    }

    // 4. PATH lookup across all platforms (avoiding macOS `/usr/bin/java` stub handled in inspect)
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let bin = dir.join(bin_name);
            if bin.is_file() {
                candidates.push(bin);
            }
        }
    }

    let mut seen = HashSet::new();
    let mut found = Vec::new();

    for candidate in candidates {
        if let Some(info) = inspect_java_binary(&candidate) {
            if seen.insert(info.path.clone()) {
                found.push(info);
            }
        }
    }

    found.sort_by(|a, b| b.major.unwrap_or(0).cmp(&a.major.unwrap_or(0)));
    found
}

pub fn pick_java_binary() -> RiftResult<Option<String>> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("osascript")
            .args([
                "-e",
                r#"try
                    POSIX path of (choose file with prompt "Select Java executable")
                on error number -128
                    ""
                end try"#,
            ])
            .output()?;
        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Ok(if chosen.is_empty() { None } else { Some(chosen) });
    }

    #[cfg(target_os = "windows")]
    {
        return run_windows_ps_dialog(
            "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'Java Executable (java.exe;javaw.exe)|java*.exe|All Files (*.*)|*.*'; if ($d.ShowDialog() -eq 'OK') { $d.FileName }",
        );
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args(["--file-selection", "--title=Select Java executable"])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
            return Ok(None);
        }
        if let Ok(output) = Command::new("kdialog")
            .args(["--getopenfilename", ".", "*|All Files"])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
        }
        return Ok(None);
    }

    #[allow(unreachable_code)]
    Ok(None)
}

pub fn pick_mod_files() -> RiftResult<Vec<String>> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("osascript")
            .args([
                "-e",
                r#"try
                    set picked to choose file with prompt "Select .jar mod files" of type {"jar", "java-archive"} with multiple selections allowed
                    set out to ""
                    repeat with f in picked
                        set out to out & (POSIX path of f) & linefeed
                    end repeat
                    out
                on error number -128
                    ""
                end try"#,
            ])
            .output()?;
        if !output.status.success() {
            return Ok(Vec::new());
        }
        return Ok(String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect());
    }

    #[cfg(target_os = "windows")]
    {
        let Some(raw) = run_windows_ps_dialog(
            "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Multiselect = $true; $d.Filter = 'Mod JAR files (*.jar)|*.jar'; if ($d.ShowDialog() -eq 'OK') { $d.FileNames -join \"`n\" }",
        )? else {
            return Ok(Vec::new());
        };
        return Ok(raw
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect());
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args([
                "--file-selection",
                "--multiple",
                "--separator=\n",
                "--file-filter=JAR mods (*.jar) | *.jar",
                "--title=Select .jar mod files",
            ])
            .output()
        {
            if output.status.success() {
                return Ok(String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect());
            }
            return Ok(Vec::new());
        }
        if let Ok(output) = Command::new("kdialog")
            .args([
                "--getopenfilename",
                ".",
                "*.jar|JAR mods (*.jar)",
                "--multiple",
                "--separate-output",
            ])
            .output()
        {
            if output.status.success() {
                return Ok(String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect());
            }
        }
        return Ok(Vec::new());
    }

    #[allow(unreachable_code)]
    Ok(Vec::new())
}

pub fn pick_modpack_file() -> RiftResult<Option<String>> {
    #[cfg(target_os = "macos")]
    {
        // Omit `of type` on macOS so `.mrpack` files are never greyed out when
        // no third-party launcher has registered a custom UTI for `.mrpack`.
        let output = Command::new("osascript")
            .args([
                "-e",
                r#"try
                    POSIX path of (choose file with prompt "Select modpack archive (.mrpack or CurseForge .zip)")
                on error number -128
                    ""
                end try"#,
            ])
            .output()?;
        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Ok(if chosen.is_empty() { None } else { Some(chosen) });
    }

    #[cfg(target_os = "windows")]
    {
        return run_windows_ps_dialog(
            "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'Modpack Archives (*.mrpack;*.zip)|*.mrpack;*.zip|Modrinth Modpack (*.mrpack)|*.mrpack|CurseForge Modpack (*.zip)|*.zip|All Files (*.*)|*.*'; if ($d.ShowDialog() -eq 'OK') { $d.FileName }",
        );
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args([
                "--file-selection",
                "--file-filter=Modpack Archives (*.mrpack, *.zip) | *.mrpack *.zip",
                "--file-filter=All files | *",
                "--title=Select modpack archive (.mrpack or CurseForge .zip)",
            ])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
            return Ok(None);
        }
        if let Ok(output) = Command::new("kdialog")
            .args([
                "--getopenfilename",
                ".",
                "*.mrpack *.zip|Modpack Archives (*.mrpack, *.zip)",
            ])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
        }
        return Ok(None);
    }

    #[allow(unreachable_code)]
    Ok(None)
}

pub fn pick_skin_file() -> RiftResult<Option<String>> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("osascript")
            .args([
                "-e",
                r#"try
                    POSIX path of (choose file with prompt "Select Minecraft PNG skin" of type {"public.png", "png"})
                on error number -128
                    ""
                end try"#,
            ])
            .output()?;
        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Ok(if chosen.is_empty() { None } else { Some(chosen) });
    }

    #[cfg(target_os = "windows")]
    {
        return run_windows_ps_dialog(
            "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'Minecraft Skin PNG (*.png)|*.png|All Files (*.*)|*.*'; if ($d.ShowDialog() -eq 'OK') { $d.FileName }",
        );
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args([
                "--file-selection",
                "--file-filter=PNG Skins (*.png) | *.png",
                "--title=Select Minecraft PNG skin",
            ])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
            return Ok(None);
        }
        if let Ok(output) = Command::new("kdialog")
            .args(["--getopenfilename", ".", "*.png|PNG Skins (*.png)"])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
        }
        return Ok(None);
    }

    #[allow(unreachable_code)]
    Ok(None)
}

pub fn pick_options_txt_file() -> RiftResult<Option<String>> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("osascript")
            .args([
                "-e",
                r#"try
                    POSIX path of (choose file with prompt "Select Minecraft options.txt file")
                on error number -128
                    ""
                end try"#,
            ])
            .output()?;
        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Ok(if chosen.is_empty() { None } else { Some(chosen) });
    }

    #[cfg(target_os = "windows")]
    {
        return run_windows_ps_dialog(
            "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'Minecraft Options (options.txt)|options.txt|Text Files (*.txt)|*.txt|All Files (*.*)|*.*'; if ($d.ShowDialog() -eq 'OK') { $d.FileName }",
        );
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args([
                "--file-selection",
                "--file-filter=Minecraft options.txt | options.txt *.txt",
                "--file-filter=All files | *",
                "--title=Select Minecraft options.txt file",
            ])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
            return Ok(None);
        }
        if let Ok(output) = Command::new("kdialog")
            .args(["--getopenfilename", ".", "options.txt *.txt|Minecraft Options"])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
        }
        return Ok(None);
    }

    #[allow(unreachable_code)]
    Ok(None)
}

pub fn pick_save_mrpack_path(default_name: &str) -> RiftResult<Option<String>> {
    let clean_name: String = default_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim()
        .to_string();
    let suggested = if clean_name.is_empty() {
        "modpack.mrpack".to_string()
    } else if clean_name.to_lowercase().ends_with(".mrpack") {
        clean_name
    } else {
        format!("{clean_name}.mrpack")
    };

    #[cfg(target_os = "macos")]
    {
        let escaped = suggested.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            r#"try
                POSIX path of (choose file name with prompt "Export Modrinth .mrpack" default name "{escaped}")
            on error number -128
                ""
            end try"#
        );
        let output = Command::new("osascript").args(["-e", &script]).output()?;
        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        return Ok(Some(if chosen.to_lowercase().ends_with(".mrpack") {
            chosen
        } else {
            format!("{chosen}.mrpack")
        }));
    }

    #[cfg(target_os = "windows")]
    {
        let escaped = suggested.replace('\'', "''");
        let ps = format!(
            "$d = New-Object System.Windows.Forms.SaveFileDialog; $d.FileName = '{escaped}'; $d.Filter = 'Modrinth Modpack (*.mrpack)|*.mrpack'; $d.DefaultExt = 'mrpack'; if ($d.ShowDialog() -eq 'OK') {{ $d.FileName }}"
        );
        return run_windows_ps_dialog(&ps);
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args([
                "--file-selection",
                "--save",
                "--confirm-overwrite",
                &format!("--filename={suggested}"),
                "--file-filter=Modrinth Modpack (*.mrpack) | *.mrpack",
                "--title=Export Modrinth .mrpack",
            ])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
            return Ok(None);
        }
        if let Ok(output) = Command::new("kdialog")
            .args([
                "--getsavefilename",
                &suggested,
                "*.mrpack *.zip|Modpack Archives (*.mrpack, *.zip)",
            ])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
        }
        return Ok(None);
    }

    #[allow(unreachable_code)]
    Ok(None)
}

pub fn pick_zip_files(prompt_title: &str) -> RiftResult<Vec<String>> {
    #[cfg(target_os = "macos")]
    {
        let escaped = prompt_title.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            r#"try
                set picked to choose file with prompt "{escaped}" of type {{"zip", "public.zip-archive"}} with multiple selections allowed
                set out to ""
                repeat with f in picked
                    set out to out & (POSIX path of f) & linefeed
                end repeat
                out
            on error number -128
                ""
            end try"#
        );
        let output = Command::new("osascript").args(["-e", &script]).output()?;
        if !output.status.success() {
            return Ok(Vec::new());
        }
        return Ok(String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect());
    }

    #[cfg(target_os = "windows")]
    {
        let Some(raw) = run_windows_ps_dialog(
            "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Multiselect = $true; $d.Filter = 'ZIP Archives (*.zip)|*.zip|All Files (*.*)|*.*'; if ($d.ShowDialog() -eq 'OK') { $d.FileNames -join \"`n\" }",
        )? else {
            return Ok(Vec::new());
        };
        return Ok(raw
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect());
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args([
                "--file-selection",
                "--multiple",
                "--separator=\n",
                "--file-filter=ZIP Archives (*.zip) | *.zip",
                &format!("--title={prompt_title}"),
            ])
            .output()
        {
            if output.status.success() {
                return Ok(String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect());
            }
            return Ok(Vec::new());
        }
        if let Ok(output) = Command::new("kdialog")
            .args([
                "--getopenfilename",
                ".",
                "*.zip|ZIP Archives (*.zip)",
                "--multiple",
                "--separate-output",
            ])
            .output()
        {
            if output.status.success() {
                return Ok(String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect());
            }
        }
        return Ok(Vec::new());
    }

    #[allow(unreachable_code)]
    Ok(Vec::new())
}

pub fn pick_folder(prompt_title: &str) -> RiftResult<Option<String>> {
    #[cfg(target_os = "macos")]
    {
        let escaped = prompt_title.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            r#"try
                POSIX path of (choose folder with prompt "{escaped}")
            on error number -128
                ""
            end try"#
        );
        let output = Command::new("osascript").args(["-e", &script]).output()?;
        if !output.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&output.stdout)
            .trim()
            .trim_end_matches('/')
            .to_string();
        return Ok(if chosen.is_empty() { None } else { Some(chosen) });
    }

    #[cfg(target_os = "windows")]
    {
        let escaped = prompt_title.replace('\'', "''");
        let ps = format!(
            "$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '{escaped}'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq 'OK') {{ $d.SelectedPath }}"
        );
        return run_windows_ps_dialog(&ps);
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = Command::new("zenity")
            .args([
                "--file-selection",
                "--directory",
                &format!("--title={prompt_title}"),
            ])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
            return Ok(None);
        }
        if let Ok(output) = Command::new("kdialog")
            .args(["--getexistingdirectory", "."])
            .output()
        {
            if output.status.success() {
                let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return Ok(if chosen.is_empty() { None } else { Some(chosen) });
            }
        }
        return Ok(None);
    }

    #[allow(unreachable_code)]
    Ok(None)
}

pub fn reveal_in_file_manager(path: &Path) -> RiftResult<()> {
    #[cfg(target_os = "macos")]
    {
        if path.exists() {
            Command::new("open").args(["-R"]).arg(path).spawn()?;
            return Ok(());
        }
    }
    #[cfg(target_os = "windows")]
    {
        let normalized: PathBuf = path.components().collect();
        if normalized.is_file() {
            let arg = format!("/select,{}", normalized.display());
            Command::new("explorer").arg(arg).spawn()?;
            return Ok(());
        } else if normalized.is_dir() {
            Command::new("explorer").arg(&normalized).spawn()?;
            return Ok(());
        } else if let Some(parent) = normalized.parent().filter(|p| p.exists()) {
            Command::new("explorer").arg(parent).spawn()?;
            return Ok(());
        }
    }
    #[cfg(target_os = "linux")]
    {
        let target = if path.is_file() {
            path.parent().unwrap_or(path)
        } else {
            path
        };
        if target.exists() {
            Command::new("xdg-open").arg(target).spawn()?;
            return Ok(());
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStats {
    pub total_bytes: u64,
    pub instances_bytes: u64,
    pub assets_bytes: u64,
    pub libraries_bytes: u64,
    pub cache_bytes: u64,
    pub java_bytes: u64,
}

pub(crate) fn dir_size_pub(path: &Path) -> u64 {
    dir_size(path)
}

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        match entry.file_type() {
            Ok(file_type) if file_type.is_dir() => {
                total = total.saturating_add(dir_size(&entry.path()));
            }
            Ok(file_type) if file_type.is_file() => {
                if let Ok(meta) = entry.metadata() {
                    total = total.saturating_add(meta.len());
                }
            }
            _ => {}
        }
    }
    total
}

#[cfg(all(test, unix))]
#[test]
fn disk_usage_does_not_double_count_linked_directories() {
    let root = std::env::temp_dir().join(format!("rift-storage-{}", uuid::Uuid::new_v4()));
    let data = root.join("data");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("example.txt"), b"data").unwrap();
    std::os::unix::fs::symlink(&data, root.join("alias")).unwrap();

    let total = dir_size(&root);
    std::fs::remove_dir_all(&root).unwrap();
    assert_eq!(total, 4);
}

pub fn get_storage_stats(paths: &AppPaths) -> StorageStats {
    let instances_bytes = dir_size(&paths.instances_dir);
    let assets_bytes = dir_size(&paths.assets_dir);
    let libraries_bytes = dir_size(&paths.libraries_dir);
    let cache_bytes = dir_size(&paths.cache_dir);
    let java_bytes = dir_size(&paths.java_dir);
    let total_bytes = dir_size(&paths.root);

    StorageStats {
        total_bytes,
        instances_bytes,
        assets_bytes,
        libraries_bytes,
        cache_bytes,
        java_bytes,
    }
}

pub fn clear_cache(paths: &AppPaths) -> RiftResult<StorageStats> {
    if paths.cache_dir.exists() {
        std::fs::remove_dir_all(&paths.cache_dir)?;
    }
    std::fs::create_dir_all(&paths.cache_dir)?;
    Ok(get_storage_stats(paths))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub status: String,
    pub release_url: Option<String>,
    pub asset_url: Option<String>,
    pub release_notes: Option<String>,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GithubReleaseAsset>,
}

#[derive(Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
}

fn parse_release_version(raw: &str) -> Option<semver::Version> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core_end = trimmed.find(['-', '+']).unwrap_or(trimmed.len());
    let core = &trimmed[..core_end];
    let suffix = &trimmed[core_end..];
    let components = core.matches('.').count();
    let normalized = match components {
        0 => format!("{core}.0.0{suffix}"),
        1 => format!("{core}.0{suffix}"),
        _ => trimmed.to_string(),
    };
    semver::Version::parse(&normalized).ok()
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_release_version(current), parse_release_version(candidate)) {
        (Some(current), Some(candidate)) => candidate.cmp_precedence(&current).is_gt(),
        _ => candidate.trim().trim_start_matches(['v', 'V']) != current.trim(),
    }
}

fn pick_matching_release_asset(
    assets: &[GithubReleaseAsset],
    os: &str,
    arch: &str,
) -> Option<String> {
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum AssetArch {
        Arm64,
        X64,
        X86,
        Unknown,
    }

    fn asset_arch(lower: &str) -> AssetArch {
        let contains_any = |needles: &[&str]| needles.iter().any(|needle| lower.contains(needle));
        if contains_any(&["aarch64", "arm64", "armv8"]) {
            AssetArch::Arm64
        } else if contains_any(&["x86_64", "x86-64", "amd64", "x64", "win64"]) {
            AssetArch::X64
        } else if contains_any(&["i386", "i486", "i586", "i686", "x86"]) {
            AssetArch::X86
        } else {
            AssetArch::Unknown
        }
    }

    let target_arch = match arch {
        "aarch64" | "arm64" => AssetArch::Arm64,
        "x86_64" | "x64" => AssetArch::X64,
        "x86" => AssetArch::X86,
        _ => return None,
    };

    let score = |name: &str| -> Option<i32> {
        let lower = name.to_lowercase();
        let named_arch = asset_arch(&lower);
        if named_arch != AssetArch::Unknown && named_arch != target_arch {
            return None;
        }
        let arch_score = if named_arch == target_arch { 30 } else { 0 };
        match os {
            "macos" => {
                if !lower.ends_with(".dmg") {
                    return None;
                }
                Some(if lower.contains("universal") { 80 } else { 60 + arch_score })
            }
            "windows" => {
                if lower.ends_with(".msi") {
                    Some(70 + arch_score)
                } else if lower.ends_with(".exe") {
                    Some(65 + arch_score)
                } else {
                    None
                }
            }
            "linux" => {
                if lower.ends_with(".appimage") {
                    Some(70 + arch_score)
                } else if lower.ends_with(".deb") {
                    Some(60 + arch_score)
                } else {
                    None
                }
            }
            _ => None,
        }
    };

    assets
        .iter()
        .filter_map(|a| {
            score(&a.name).map(|s| (s, a.browser_download_url.clone()))
        })
        .max_by_key(|(s, _)| *s)
        .map(|(_, url)| url)
}

const DEFAULT_RIFT_API_BASE: &str = "https://rift-api-production.up.railway.app";
const DEFAULT_RIFT_SITE_URL: &str = "https://rift-site-production.up.railway.app";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RiftLatestRelease {
    version: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    platforms: serde_json::Value,
    #[serde(default)]
    downloads: serde_json::Value,
}

fn pick_rift_release_download(
    release: &RiftLatestRelease,
    os: &str,
    arch: &str,
) -> Option<String> {
    let target_os = match os {
        "macos" => "darwin",
        other => other,
    };
    let platform_key = format!("{target_os}-{arch}");
    let os_key = match os {
        "macos" => "macos",
        "windows" => "windows",
        "linux" => "linux",
        other => other,
    };

    release
        .downloads
        .get(&platform_key)
        .and_then(|v| v.as_str())
        .or_else(|| release.downloads.get(os_key).and_then(|v| v.as_str()))
        .or_else(|| {
            release
                .platforms
                .get(&platform_key)
                .and_then(|p| p.get("url"))
                .and_then(|v| v.as_str())
        })
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub async fn check_for_updates() -> UpdateCheckResult {
    let current = env!("CARGO_PKG_VERSION").to_string();

    let Ok(client) = reqwest::Client::builder()
        .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(12))
        .build()
    else {
        return UpdateCheckResult {
            current_version: current.clone(),
            latest_version: current,
            update_available: false,
            status: "error".to_string(),
            release_url: Some(DEFAULT_RIFT_SITE_URL.to_string()),
            asset_url: None,
            release_notes: None,
        };
    };

    let api_base = std::env::var("RIFT_API_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_RIFT_API_BASE.to_string());

    let rift_url = format!("{api_base}/api/v1/releases/latest");
    if let Ok(resp) = client.get(&rift_url).send().await {
        if resp.status().is_success() {
            if let Ok(release) = resp.json::<RiftLatestRelease>().await {
                let latest = release
                    .version
                    .trim()
                    .trim_start_matches(['v', 'V'])
                    .to_string();
                let update_available = is_newer_version(&current, &latest);
                let asset_url =
                    pick_rift_release_download(&release, std::env::consts::OS, std::env::consts::ARCH);
                return UpdateCheckResult {
                    current_version: current,
                    latest_version: latest,
                    update_available,
                    status: if update_available {
                        "update_available".to_string()
                    } else {
                        "up_to_date".to_string()
                    },
                    release_url: Some(DEFAULT_RIFT_SITE_URL.to_string()),
                    asset_url,
                    release_notes: Some(release.notes)
                        .map(|b| b.trim().to_string())
                        .filter(|b| !b.is_empty()),
                };
            }
        }
    }

    let repo = std::env::var("RIFT_UPDATE_REPO")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            option_env!("RIFT_UPDATE_REPO")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });

    let Some(repo_slug) = repo else {
        return UpdateCheckResult {
            current_version: current.clone(),
            latest_version: current,
            update_available: false,
            status: "error".to_string(),
            release_url: Some(DEFAULT_RIFT_SITE_URL.to_string()),
            asset_url: None,
            release_notes: None,
        };
    };

    let url = format!("https://api.github.com/repos/{repo_slug}/releases/latest");
    let resp = match client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => {
            return UpdateCheckResult {
                current_version: current.clone(),
                latest_version: current,
                update_available: false,
                status: "error".to_string(),
                release_url: Some(format!("https://github.com/{repo_slug}/releases")),
                asset_url: None,
                release_notes: None,
            };
        }
    };

    let Ok(release) = resp.json::<GithubRelease>().await else {
        return UpdateCheckResult {
            current_version: current.clone(),
            latest_version: current,
            update_available: false,
            status: "error".to_string(),
            release_url: Some(format!("https://github.com/{repo_slug}/releases")),
            asset_url: None,
            release_notes: None,
        };
    };

    let latest = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let update_available = is_newer_version(&current, &latest);
    let asset_url =
        pick_matching_release_asset(&release.assets, std::env::consts::OS, std::env::consts::ARCH);

    UpdateCheckResult {
        current_version: current,
        latest_version: latest,
        update_available,
        status: if update_available {
            "update_available".to_string()
        } else {
            "up_to_date".to_string()
        },
        release_url: Some(release.html_url),
        asset_url,
        release_notes: release.body.map(|b| b.trim().to_string()).filter(|b| !b.is_empty()),
    }
}

#[cfg(test)]
mod update_tests {
    use super::*;

    #[test]
    fn compares_semver_versions() {
        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.1.0", "v0.1.1"));
        assert!(is_newer_version("0.2.0-beta.1", "0.2.0"));
        assert!(!is_newer_version("0.2.0", "0.2.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(is_newer_version("1.2", "1.2.1-alpha"));
        assert!(is_newer_version("1.2.0-alpha", "1.2.0-alpha.1"));
        assert!(is_newer_version("1.2.0-beta", "1.2.0-rc.1"));
        assert!(is_newer_version("1.2.0-rc.1", "1.2.0"));
        assert!(!is_newer_version("1.2.0+build.1", "1.2.0+build.2"));
    }

    #[test]
    fn picks_best_platform_release_asset() {
        let assets = vec![
            GithubReleaseAsset {
                name: "Rift_0.2.0_aarch64.dmg".to_string(),
                browser_download_url: "https://example.com/mac-arm.dmg".to_string(),
            },
            GithubReleaseAsset {
                name: "Rift_0.2.0_x64.dmg".to_string(),
                browser_download_url: "https://example.com/mac-x64.dmg".to_string(),
            },
            GithubReleaseAsset {
                name: "Rift_0.2.0_arm64.msi".to_string(),
                browser_download_url: "https://example.com/win-arm.msi".to_string(),
            },
            GithubReleaseAsset {
                name: "Rift_0.2.0_x64-setup.exe".to_string(),
                browser_download_url: "https://example.com/win-x64.exe".to_string(),
            },
            GithubReleaseAsset {
                name: "Rift_0.2.0_aarch64.AppImage".to_string(),
                browser_download_url: "https://example.com/linux-arm.AppImage".to_string(),
            },
            GithubReleaseAsset {
                name: "Rift_0.2.0_amd64.deb".to_string(),
                browser_download_url: "https://example.com/linux-amd64.deb".to_string(),
            },
        ];

        assert_eq!(
            pick_matching_release_asset(&assets, "macos", "aarch64").as_deref(),
            Some("https://example.com/mac-arm.dmg")
        );
        assert_eq!(pick_matching_release_asset(&assets[..1], "macos", "x86_64"), None);
        assert_eq!(
            pick_matching_release_asset(&assets, "windows", "x86_64").as_deref(),
            Some("https://example.com/win-x64.exe")
        );
        assert_eq!(
            pick_matching_release_asset(&assets, "linux", "x86_64").as_deref(),
            Some("https://example.com/linux-amd64.deb")
        );
    }
}

#[derive(Deserialize)]
struct MclogsResponse {
    success: bool,
    url: Option<String>,
    error: Option<String>,
}

pub async fn upload_log_to_mclogs(content: &str) -> RiftResult<String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err(RiftError::Validation("log is empty".to_string()));
    }

    let client = reqwest::Client::builder()
        .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(15))
        .build()?;

    let resp = client
        .post("https://api.mclo.gs/1/log")
        .form(&[("content", trimmed)])
        .send()
        .await?;

    if !resp.status().is_success() {
        return Err(RiftError::Auth(format!(
            "mclo.gs upload failed with HTTP {}",
            resp.status()
        )));
    }

    let parsed: MclogsResponse = resp.json().await?;
    if parsed.success {
        if let Some(url) = parsed.url {
            return Ok(url);
        }
    }

    Err(RiftError::Validation(
        parsed
            .error
            .unwrap_or_else(|| "mclo.gs rejected log upload".to_string()),
    ))
}
