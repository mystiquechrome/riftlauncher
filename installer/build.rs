use std::env;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter};
use std::path::{Path, PathBuf};

use base64::prelude::{Engine as _, BASE64_STANDARD};
use flate2::write::GzEncoder;
use flate2::Compression;

fn read_app_version(manifest_dir: &Path) -> String {
    let conf_path = manifest_dir.join("../src-tauri/tauri.conf.json");
    println!("cargo:rerun-if-changed={}", conf_path.display());
    if let Ok(raw) = fs::read_to_string(&conf_path) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(ver) = json.get("version").and_then(|v| v.as_str()) {
                return ver.trim_start_matches('v').to_string();
            }
        }
    }
    "0.1.0".to_string()
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());

    let version = read_app_version(&manifest_dir);
    println!("cargo:rustc-env=RIFT_APP_VERSION={version}");

    // The standalone installer loads its HTML from memory, without a filesystem base URL.
    let logo = BASE64_STANDARD.encode(include_bytes!("../src-tauri/icons/128x128.png"));
    let html = include_str!("src/ui.html").replace(
        "../../src-tauri/icons/128x128.png",
        &format!("data:image/png;base64,{logo}"),
    );
    fs::write(out_dir.join("ui.html"), html).expect("Failed to embed installer logo");

    // Locate compiled Windows launcher binary to compress and embed inside Rift-Setup.exe
    let launcher_exe = env::var("RIFT_LAUNCHER_EXE")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            manifest_dir.join("../target/x86_64-pc-windows-msvc/release/rift-launcher.exe")
        });

    println!("cargo:rerun-if-env-changed=RIFT_LAUNCHER_EXE");
    println!("cargo:rerun-if-changed={}", launcher_exe.display());

    if !launcher_exe.exists() {
        panic!(
            "Rift launcher Windows binary not found at {}. Build rift-launcher for x86_64-pc-windows-msvc first or set RIFT_LAUNCHER_EXE.",
            launcher_exe.display()
        );
    }

    let raw_size = fs::metadata(&launcher_exe)
        .expect("Failed to stat launcher binary")
        .len();
    println!("cargo:rustc-env=RIFT_PAYLOAD_RAW_SIZE={raw_size}");

    let gz_path = out_dir.join("rift-payload.exe.gz");
    let mut input = BufReader::new(File::open(&launcher_exe).expect("Failed to open launcher exe"));
    let output = BufWriter::new(File::create(&gz_path).expect("Failed to create payload gz"));
    let mut encoder = GzEncoder::new(output, Compression::best());
    std::io::copy(&mut input, &mut encoder).expect("Failed to compress launcher exe");
    encoder.finish().expect("Failed to finalize compressed payload");

    // Embed Rift icon, DPI-aware asInvoker manifest, and Windows VersionInfo
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "windows" {
        let icon_path = manifest_dir.join("../src-tauri/icons/icon.ico");
        println!("cargo:rerun-if-changed={}", icon_path.display());

        let mut res = tauri_winres::WindowsResource::new();
        res.set_icon(icon_path.to_str().expect("Valid UTF-8 icon path"));
        res.set("FileDescription", "Rift Installer");
        res.set("ProductName", "Rift");
        res.set("CompanyName", "Rift");
        res.set("OriginalFilename", "Rift-Setup.exe");
        res.set("InternalName", "Rift-Setup");
        res.set("FileVersion", &version);
        res.set("ProductVersion", &version);
        res.set_manifest(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity version="1.0.0.0" processorArchitecture="*" name="Rift.Installer" type="win32"/>
  <description>Rift Launcher Installer</description>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2, PerMonitor</dpiAwareness>
    </windowsSettings>
  </application>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
      <supportedOS Id="{1f676c76-80e1-4239-95bb-83d0f6d0da78}"/>
    </application>
  </compatibility>
</assembly>"#,
        );
        res.compile().expect("Failed to compile Windows resources");
    }
}
