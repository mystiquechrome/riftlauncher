#[cfg(windows)]
use std::path::PathBuf;
#[cfg(windows)]
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
#[cfg(windows)]
use tauri::Emitter;
use tauri::{AppHandle, State};

#[cfg(windows)]
const UPDATER_PUBKEY_B64: &str =
    "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDA2N0UxQTI5M0QxM0JGMUMKUldRY3Z4TTlLUnArQmpyQVZuWUZvaFN0anRScTFzaTZWTDh5dFBheHRsUnJlVkJSRkI0RWpRUkUK";

#[cfg(windows)]
const WINDOWS_DIRECT_UPDATER_BASE: &str =
    "https://rift-api-production.up.railway.app/api/v1/updater/windows-direct/x86_64";

#[cfg(windows)]
const CHECK_MAX_ATTEMPTS: usize = 3;
#[cfg(windows)]
const CHECK_RETRY_DELAYS_SECS: [u64; 2] = [1, 3];
#[cfg(windows)]
const DOWNLOAD_CONNECT_TIMEOUT_SECS: u64 = 10;
#[cfg(windows)]
const DOWNLOAD_IDLE_TIMEOUT_SECS: u64 = 30;
#[cfg(windows)]
const DOWNLOAD_MAX_CONSECUTIVE_FAILURES: usize = 5;
#[cfg(windows)]
const DOWNLOAD_MAX_TOTAL_ATTEMPTS: usize = 15;
#[cfg(windows)]
const DOWNLOAD_RETRY_DELAYS_SECS: [u64; 5] = [2, 4, 8, 15, 20];
#[cfg(windows)]
const DOWNLOAD_PROGRESS_BYTES_FOR_RESET: u64 = 64 * 1024;

#[cfg(windows)]
fn is_retryable_status(status: reqwest::StatusCode) -> bool {
    status.is_server_error()
        || status == reqwest::StatusCode::REQUEST_TIMEOUT
        || status == reqwest::StatusCode::TOO_MANY_REQUESTS
}

#[cfg(windows)]
fn parse_content_range_total(header_value: &str) -> Option<u64> {
    let (_, total_part) = header_value.rsplit_once('/')?;
    let trimmed = total_part.trim();
    if trimmed == "*" {
        return None;
    }
    trimmed.parse::<u64>().ok()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectUpdateInfo {
    pub version: String,
    pub notes: String,
    pub url: String,
    pub signature: String,
}

#[cfg(windows)]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DirectUpdateProgressEvent {
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
}

#[cfg(windows)]
struct StagedDirectUpdate {
    version: String,
    staged_path: PathBuf,
}

#[derive(Default)]
pub struct DirectUpdateState {
    #[cfg(windows)]
    staged: Mutex<Option<StagedDirectUpdate>>,
}

/// Cleans up any leftover `Rift.exe.old` / `Rift.exe.new` files from a previous
/// atomic in-place self-update on Windows.
pub fn cleanup_stale_windows_binary() {
    #[cfg(windows)]
    {
        if let Ok(current_exe) = std::env::current_exe() {
            let old_exe = sibling_with_suffix(&current_exe, ".old");
            let new_exe = sibling_with_suffix(&current_exe, ".new");
            let _ = std::fs::remove_file(&old_exe);
            let _ = std::fs::remove_file(&new_exe);
        }
    }
}

#[cfg(windows)]
fn sibling_with_suffix(exe_path: &std::path::Path, suffix: &str) -> PathBuf {
    let mut name = exe_path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| std::ffi::OsString::from("Rift.exe"));
    name.push(suffix);
    exe_path.with_file_name(name)
}

#[tauri::command]
pub async fn check_direct_windows_update(
    app: AppHandle,
) -> Result<Option<DirectUpdateInfo>, String> {
    #[cfg(not(windows))]
    {
        let _ = app;
        return Ok(None);
    }

    #[cfg(windows)]
    {
        let current_version = app.package_info().version.to_string();
        let url = format!("{WINDOWS_DIRECT_UPDATER_BASE}/{current_version}");

        let client = reqwest::Client::builder()
            .user_agent(format!("Rift/{current_version}"))
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;

        #[derive(Deserialize)]
        struct ServerManifest {
            version: String,
            #[serde(default)]
            notes: String,
            url: String,
            signature: String,
        }

        let mut last_err = String::new();
        let mut manifest: Option<ServerManifest> = None;

        for attempt in 0..CHECK_MAX_ATTEMPTS {
            let resp = match client.get(&url).send().await {
                Ok(r) => r,
                Err(e) => {
                    last_err = e.to_string();
                    if attempt + 1 < CHECK_MAX_ATTEMPTS {
                        tokio::time::sleep(std::time::Duration::from_secs(
                            CHECK_RETRY_DELAYS_SECS[attempt],
                        ))
                        .await;
                        continue;
                    }
                    return Err(last_err);
                }
            };

            if resp.status() == reqwest::StatusCode::NO_CONTENT {
                return Ok(None);
            }
            if !resp.status().is_success() {
                let status = resp.status();
                last_err = format!("Updater endpoint returned HTTP {status}");
                if is_retryable_status(status) && attempt + 1 < CHECK_MAX_ATTEMPTS {
                    tokio::time::sleep(std::time::Duration::from_secs(
                        CHECK_RETRY_DELAYS_SECS[attempt],
                    ))
                    .await;
                    continue;
                }
                return Err(last_err);
            }

            match resp.json::<ServerManifest>().await {
                Ok(parsed) => {
                    manifest = Some(parsed);
                    break;
                }
                Err(e) => {
                    last_err = e.to_string();
                    if attempt + 1 < CHECK_MAX_ATTEMPTS {
                        tokio::time::sleep(std::time::Duration::from_secs(
                            CHECK_RETRY_DELAYS_SECS[attempt],
                        ))
                        .await;
                        continue;
                    }
                    return Err(last_err);
                }
            }
        }

        let manifest = manifest.ok_or_else(|| {
            if last_err.is_empty() {
                "Failed to check for updates".to_string()
            } else {
                last_err
            }
        })?;
        if manifest.url.trim().is_empty() || manifest.signature.trim().is_empty() {
            return Ok(None);
        }

        Ok(Some(DirectUpdateInfo {
            version: manifest.version.trim().trim_start_matches('v').to_string(),
            notes: manifest.notes,
            url: manifest.url,
            signature: manifest.signature,
        }))
    }
}

#[tauri::command]
pub async fn download_direct_windows_update(
    app: AppHandle,
    state: State<'_, DirectUpdateState>,
    info: DirectUpdateInfo,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (app, state, info);
        return Err("Direct Windows update is only supported on Windows".to_string());
    }

    #[cfg(windows)]
    {
        use base64::Engine;
        use flate2::read::GzDecoder;
        use std::io::{BufWriter, Read, Write};

        let current_version = app.package_info().version.to_string();
        let client = reqwest::Client::builder()
            .user_agent(format!("Rift/{current_version}"))
            .connect_timeout(std::time::Duration::from_secs(DOWNLOAD_CONNECT_TIMEOUT_SECS))
            .build()
            .map_err(|e| e.to_string())?;

        let idle_timeout = std::time::Duration::from_secs(DOWNLOAD_IDLE_TIMEOUT_SECS);
        let mut compressed: Vec<u8> = Vec::new();
        let mut downloaded_bytes: u64 = 0;
        let mut total_bytes: Option<u64> = None;
        let mut consecutive_failures: usize = 0;
        let mut total_attempts: usize = 0;
        let mut last_error: Option<String> = None;
        let mut completed = false;

        let _ = app.emit(
            "rift://direct-update-progress",
            DirectUpdateProgressEvent {
                downloaded_bytes: 0,
                total_bytes: None,
            },
        );

        while total_attempts < DOWNLOAD_MAX_TOTAL_ATTEMPTS {
            total_attempts += 1;

            let mut req = client.get(&info.url);
            let requesting_resume = downloaded_bytes > 0;
            if requesting_resume {
                req = req.header(
                    reqwest::header::RANGE,
                    format!("bytes={downloaded_bytes}-"),
                );
            }

            let mut resp = match tokio::time::timeout(idle_timeout, req.send()).await {
                Ok(Ok(r)) => r,
                Ok(Err(e)) => {
                    last_error = Some(format!("Failed to download update: {e}"));
                    consecutive_failures += 1;
                    if consecutive_failures >= DOWNLOAD_MAX_CONSECUTIVE_FAILURES
                        || total_attempts >= DOWNLOAD_MAX_TOTAL_ATTEMPTS
                    {
                        break;
                    }
                    let delay = DOWNLOAD_RETRY_DELAYS_SECS
                        [(consecutive_failures - 1).min(DOWNLOAD_RETRY_DELAYS_SECS.len() - 1)];
                    tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
                    continue;
                }
                Err(_) => {
                    last_error = Some("Update download connection timed out".to_string());
                    consecutive_failures += 1;
                    if consecutive_failures >= DOWNLOAD_MAX_CONSECUTIVE_FAILURES
                        || total_attempts >= DOWNLOAD_MAX_TOTAL_ATTEMPTS
                    {
                        break;
                    }
                    let delay = DOWNLOAD_RETRY_DELAYS_SECS
                        [(consecutive_failures - 1).min(DOWNLOAD_RETRY_DELAYS_SECS.len() - 1)];
                    tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
                    continue;
                }
            };

            let status = resp.status();
            if requesting_resume && status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
                if total_bytes == Some(downloaded_bytes) {
                    completed = true;
                    break;
                }
                compressed.clear();
                downloaded_bytes = 0;
                total_bytes = None;
                let _ = app.emit(
                    "rift://direct-update-progress",
                    DirectUpdateProgressEvent {
                        downloaded_bytes: 0,
                        total_bytes: None,
                    },
                );
                consecutive_failures += 1;
                if consecutive_failures >= DOWNLOAD_MAX_CONSECUTIVE_FAILURES
                    || total_attempts >= DOWNLOAD_MAX_TOTAL_ATTEMPTS
                {
                    last_error = Some("Update download returned HTTP 416".to_string());
                    break;
                }
                continue;
            }

            if !status.is_success() {
                let err_msg = format!("Update download returned HTTP {status}");
                if is_retryable_status(status)
                    && consecutive_failures + 1 < DOWNLOAD_MAX_CONSECUTIVE_FAILURES
                    && total_attempts < DOWNLOAD_MAX_TOTAL_ATTEMPTS
                {
                    last_error = Some(err_msg);
                    consecutive_failures += 1;
                    let delay = DOWNLOAD_RETRY_DELAYS_SECS
                        [(consecutive_failures - 1).min(DOWNLOAD_RETRY_DELAYS_SECS.len() - 1)];
                    tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
                    continue;
                }
                return Err(err_msg);
            }

            if requesting_resume && status == reqwest::StatusCode::PARTIAL_CONTENT {
                let expected_prefix = format!("bytes {downloaded_bytes}-");
                let content_range = resp
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.trim().to_string());

                let valid_range = content_range
                    .as_deref()
                    .map(|cr| cr.starts_with(&expected_prefix))
                    .unwrap_or(false);

                if !valid_range {
                    compressed.clear();
                    downloaded_bytes = 0;
                    total_bytes = None;
                    let _ = app.emit(
                        "rift://direct-update-progress",
                        DirectUpdateProgressEvent {
                            downloaded_bytes: 0,
                            total_bytes: None,
                        },
                    );
                    consecutive_failures += 1;
                    if consecutive_failures >= DOWNLOAD_MAX_CONSECUTIVE_FAILURES
                        || total_attempts >= DOWNLOAD_MAX_TOTAL_ATTEMPTS
                    {
                        last_error = Some("Server returned invalid Content-Range".to_string());
                        break;
                    }
                    continue;
                }

                if let Some(cr) = content_range.as_deref() {
                    if let Some(parsed_total) = parse_content_range_total(cr) {
                        total_bytes = Some(parsed_total);
                    }
                }
            } else {
                // Fresh response (200 OK or server ignored Range): reset buffer cleanly.
                if downloaded_bytes > 0 {
                    compressed.clear();
                    downloaded_bytes = 0;
                }
                total_bytes = resp.content_length();
                if let Some(expected) = total_bytes {
                    let cap = expected.min(512 * 1024 * 1024) as usize;
                    if compressed.capacity() < cap {
                        compressed.reserve(cap - compressed.capacity());
                    }
                }
                let _ = app.emit(
                    "rift://direct-update-progress",
                    DirectUpdateProgressEvent {
                        downloaded_bytes: 0,
                        total_bytes,
                    },
                );
            }

            let mut attempt_bytes: u64 = 0;
            let mut stream_err: Option<String> = None;

            loop {
                match tokio::time::timeout(idle_timeout, resp.chunk()).await {
                    Ok(Ok(Some(chunk))) => {
                        compressed.extend_from_slice(&chunk);
                        let len = chunk.len() as u64;
                        downloaded_bytes += len;
                        attempt_bytes += len;
                        let _ = app.emit(
                            "rift://direct-update-progress",
                            DirectUpdateProgressEvent {
                                downloaded_bytes,
                                total_bytes,
                            },
                        );
                    }
                    Ok(Ok(None)) => break,
                    Ok(Err(e)) => {
                        stream_err = Some(format!("Update stream error: {e}"));
                        break;
                    }
                    Err(_) => {
                        stream_err = Some("Update stream timed out".to_string());
                        break;
                    }
                }
            }

            if stream_err.is_none() {
                if let Some(expected) = total_bytes {
                    if downloaded_bytes < expected {
                        stream_err = Some(format!(
                            "Update download incomplete ({downloaded_bytes}/{expected} bytes)"
                        ));
                    } else if downloaded_bytes > expected {
                        compressed.clear();
                        downloaded_bytes = 0;
                        total_bytes = None;
                        stream_err = Some("Update size changed during download".to_string());
                    } else {
                        completed = true;
                        break;
                    }
                } else {
                    completed = true;
                    break;
                }
            }

            last_error = stream_err;
            if attempt_bytes >= DOWNLOAD_PROGRESS_BYTES_FOR_RESET {
                consecutive_failures = 0;
            } else {
                consecutive_failures += 1;
            }

            if consecutive_failures >= DOWNLOAD_MAX_CONSECUTIVE_FAILURES
                || total_attempts >= DOWNLOAD_MAX_TOTAL_ATTEMPTS
            {
                break;
            }

            let delay_idx = consecutive_failures
                .saturating_sub(1)
                .min(DOWNLOAD_RETRY_DELAYS_SECS.len() - 1);
            let delay = DOWNLOAD_RETRY_DELAYS_SECS[delay_idx];
            tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
        }

        if !completed {
            return Err(last_error
                .unwrap_or_else(|| "Failed to download update after multiple attempts".to_string()));
        }

        // Verify Ed25519 minisign signature (exact same keypair as Tauri updater)
        let pubkey_raw = base64::engine::general_purpose::STANDARD
            .decode(UPDATER_PUBKEY_B64.trim())
            .map_err(|e| format!("Invalid updater public key: {e}"))?;
        let pubkey_str = String::from_utf8(pubkey_raw)
            .map_err(|e| format!("Invalid updater public key UTF-8: {e}"))?;
        let public_key = minisign_verify::PublicKey::decode(&pubkey_str)
            .map_err(|e| format!("Failed to parse updater public key: {e}"))?;

        let sig_raw = base64::engine::general_purpose::STANDARD
            .decode(info.signature.trim())
            .map_err(|e| format!("Invalid update signature encoding: {e}"))?;
        let sig_str = String::from_utf8(sig_raw)
            .map_err(|e| format!("Invalid update signature UTF-8: {e}"))?;
        let signature = minisign_verify::Signature::decode(&sig_str)
            .map_err(|e| format!("Failed to parse update signature: {e}"))?;

        public_key
            .verify(&compressed, &signature, false)
            .map_err(|e| format!("Update signature verification failed: {e}"))?;

        // Decompress verified .exe.gz next to current_exe for instant atomic rename
        let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let staged_path = sibling_with_suffix(&current_exe, ".new");
        let _ = std::fs::remove_file(&staged_path);

        let decompress_result = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
            let mut decoder = GzDecoder::new(&compressed[..]);
            let file = std::fs::File::create(&staged_path)
                .map_err(|e| format!("Failed to create staged binary: {e}"))?;
            let mut writer = BufWriter::with_capacity(256 * 1024, file);
            let mut buf = [0u8; 64 * 1024];
            let mut header = [0u8; 2];
            let mut total_written: u64 = 0;

            loop {
                let n = decoder
                    .read(&mut buf)
                    .map_err(|e| format!("Failed to decompress update: {e}"))?;
                if n == 0 {
                    break;
                }
                if total_written < 2 {
                    for i in 0..n {
                        let idx = (total_written as usize) + i;
                        if idx < 2 {
                            header[idx] = buf[i];
                        }
                    }
                }
                writer
                    .write_all(&buf[..n])
                    .map_err(|e| format!("Failed to write staged binary: {e}"))?;
                total_written += n as u64;
            }
            writer
                .flush()
                .map_err(|e| format!("Failed to flush staged binary: {e}"))?;

            if &header != b"MZ" || total_written < 1_000_000 {
                let _ = std::fs::remove_file(&staged_path);
                return Err("Decompressed update is not a valid Windows executable".to_string());
            }

            Ok(staged_path)
        })
        .await
        .map_err(|e| e.to_string())??;

        let mut guard = state.staged.lock().map_err(|_| "Updater state poisoned")?;
        *guard = Some(StagedDirectUpdate {
            version: info.version,
            staged_path: decompress_result,
        });

        Ok(())
    }
}

#[tauri::command]
pub fn apply_direct_windows_update(
    app: AppHandle,
    state: State<'_, DirectUpdateState>,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (app, state);
        return Err("Direct Windows update is only supported on Windows".to_string());
    }

    #[cfg(windows)]
    {
        let staged = {
            let mut guard = state.staged.lock().map_err(|_| "Updater state poisoned")?;
            guard
                .take()
                .ok_or_else(|| "No downloaded update is ready to apply".to_string())?
        };

        if !staged.staged_path.exists() {
            return Err("Staged update file no longer exists".to_string());
        }

        let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let old_exe = sibling_with_suffix(&current_exe, ".old");
        let _ = std::fs::remove_file(&old_exe);

        // Windows NTFS allows renaming a running executable on the same volume.
        std::fs::rename(&current_exe, &old_exe)
            .map_err(|e| format!("Failed to move running executable aside: {e}"))?;

        if let Err(err) = std::fs::rename(&staged.staged_path, &current_exe) {
            // Roll back so the user is never left without Rift.exe
            let _ = std::fs::rename(&old_exe, &current_exe);
            return Err(format!("Failed to swap updated executable: {err}"));
        }

        // Best-effort: keep Windows Installed Apps version in sync
        {
            use winreg::enums::{HKEY_CURRENT_USER, KEY_WRITE};
            use winreg::RegKey;
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            if let Ok(key) = hkcu.open_subkey_with_flags(
                r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Rift",
                KEY_WRITE,
            ) {
                let _ = key.set_value("DisplayVersion", &staged.version);
            }
        }

        // Launch the updated Rift.exe cleanly and exit the old process immediately
        std::process::Command::new(&current_exe)
            .spawn()
            .map_err(|e| format!("Updated binary installed, but relaunch failed: {e}"))?;

        app.exit(0);
        Ok(())
    }
}
