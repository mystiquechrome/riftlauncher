use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};

use crate::error::{RiftError, RiftResult};
use crate::storage::AppPaths;

const MAX_READ_BYTES: usize = 6 * 1024 * 1024;
const DEFAULT_MAX_LINES: usize = 4000;
const MAX_ARCHIVED_LOGS: usize = 15;
const MAX_CRASH_REPORTS: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LogFileKind {
    Latest,
    Crash,
    Log,
    Archived,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceLogFile {
    pub file_name: String,
    pub relative_path: String,
    pub kind: LogFileKind,
    pub size_bytes: u64,
    pub modified_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosisSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosisAction {
    IncreaseRam,
    RepairInstance,
    OpenMods,
    OpenSettings,
    CheckJava,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashDiagnosis {
    pub code: String,
    pub severity: DiagnosisSeverity,
    pub suspects: Vec<String>,
    pub detail: Option<String>,
    pub suggested_action: Option<DiagnosisAction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceLogContent {
    pub relative_path: String,
    pub file_name: String,
    pub kind: LogFileKind,
    pub lines: Vec<String>,
    pub total_lines: usize,
    pub truncated: bool,
    pub size_bytes: u64,
    pub modified_at: Option<String>,
    pub diagnostics: Vec<CrashDiagnosis>,
}

fn modified_iso(meta: &std::fs::Metadata) -> Option<String> {
    meta.modified().ok().map(|st| {
        let dt: DateTime<Utc> = st.into();
        dt.to_rfc3339()
    })
}

fn modified_epoch(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|st| st.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn list_instance_log_files(paths: &AppPaths, instance_id: &str) -> RiftResult<Vec<InstanceLogFile>> {
    let instance_dir = paths.instance_dir(instance_id);
    if !instance_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut out: Vec<InstanceLogFile> = Vec::new();
    let logs_dir = instance_dir.join("logs");
    let crash_dir = instance_dir.join("crash-reports");

    // 1. Primary latest.log
    let latest_path = logs_dir.join("latest.log");
    if let Ok(meta) = std::fs::metadata(&latest_path) {
        if meta.is_file() {
            out.push(InstanceLogFile {
                file_name: "latest.log".to_string(),
                relative_path: "logs/latest.log".to_string(),
                kind: LogFileKind::Latest,
                size_bytes: meta.len(),
                modified_at: modified_iso(&meta),
            });
        }
    }

    // 2. Crash reports (newest first)
    let mut crashes: Vec<(u64, InstanceLogFile)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&crash_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let lower = name.to_lowercase();
            if !lower.ends_with(".txt") && !lower.ends_with(".log") {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                crashes.push((
                    modified_epoch(&meta),
                    InstanceLogFile {
                        file_name: name.to_string(),
                        relative_path: format!("crash-reports/{name}"),
                        kind: LogFileKind::Crash,
                        size_bytes: meta.len(),
                        modified_at: modified_iso(&meta),
                    },
                ));
            }
        }
    }
    crashes.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.file_name.cmp(&a.1.file_name)));
    out.extend(crashes.into_iter().take(MAX_CRASH_REPORTS).map(|(_, item)| item));

    // 3. Other logs in `logs/` (debug.log, *.log, *.log.gz)
    let mut extra_logs: Vec<(u64, InstanceLogFile)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&logs_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name == "latest.log" {
                continue;
            }
            let lower = name.to_lowercase();
            let kind = if lower.ends_with(".log.gz") {
                LogFileKind::Archived
            } else if lower.ends_with(".log") || lower.ends_with(".txt") {
                LogFileKind::Log
            } else {
                continue;
            };
            if let Ok(meta) = entry.metadata() {
                extra_logs.push((
                    modified_epoch(&meta),
                    InstanceLogFile {
                        file_name: name.to_string(),
                        relative_path: format!("logs/{name}"),
                        kind,
                        size_bytes: meta.len(),
                        modified_at: modified_iso(&meta),
                    },
                ));
            }
        }
    }
    extra_logs.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.file_name.cmp(&a.1.file_name)));
    out.extend(
        extra_logs
            .into_iter()
            .take(MAX_ARCHIVED_LOGS)
            .map(|(_, item)| item),
    );

    Ok(out)
}

fn resolve_safe_log_path(
    instance_dir: &Path,
    relative_path: &str,
) -> RiftResult<(PathBuf, String, LogFileKind)> {
    let normalized = relative_path.trim().replace('\\', "/");
    let (dir_name, file_name) = normalized.split_once('/').ok_or_else(|| {
        RiftError::Validation("Log path must be inside logs/ or crash-reports/".to_string())
    })?;

    if !matches!(dir_name, "logs" | "crash-reports") {
        return Err(RiftError::Validation(
            "Only logs/ and crash-reports/ files can be inspected".to_string(),
        ));
    }

    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name == "."
        || file_name == ".."
        || file_name.contains("..")
    {
        return Err(RiftError::Validation("Invalid log file name".to_string()));
    }

    let kind = if dir_name == "crash-reports" {
        LogFileKind::Crash
    } else if file_name == "latest.log" {
        LogFileKind::Latest
    } else if file_name.to_lowercase().ends_with(".gz") {
        LogFileKind::Archived
    } else {
        LogFileKind::Log
    };

    Ok((
        instance_dir.join(dir_name).join(file_name),
        file_name.to_string(),
        kind,
    ))
}

fn read_text_bounded(path: &Path, kind: &LogFileKind) -> RiftResult<(String, bool)> {
    let mut file = File::open(path)?;
    let limit = MAX_READ_BYTES as u64 + 1;
    let mut buf = Vec::new();

    if path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("gz")) {
        GzDecoder::new(file).take(limit).read_to_end(&mut buf)?;
    } else {
        let size = file.metadata()?.len();
        if *kind != LogFileKind::Crash && size >= limit {
            // Include the byte before the window to tell whether the first line is complete.
            file.seek(SeekFrom::Start(size - limit))?;
            file.take(limit).read_to_end(&mut buf)?;
            if let Some((&previous, tail)) = buf.split_first() {
                let start = if previous == b'\n' {
                    0
                } else {
                    tail.iter()
                        .position(|&b| b == b'\n')
                        .map(|i| i + 1)
                        .filter(|&next| next < tail.len())
                        .unwrap_or(0)
                };
                return Ok((String::from_utf8_lossy(&tail[start..]).into_owned(), true));
            }
        } else {
            file.take(limit).read_to_end(&mut buf)?;
        }
    }

    let truncated = buf.len() > MAX_READ_BYTES;
    buf.truncate(MAX_READ_BYTES);
    Ok((String::from_utf8_lossy(&buf).into_owned(), truncated))
}

pub fn read_instance_log_file(
    paths: &AppPaths,
    instance_id: &str,
    relative_path: &str,
    max_lines: Option<usize>,
) -> RiftResult<InstanceLogContent> {
    let instance_dir = paths.instance_dir(instance_id);
    let (full_path, file_name, kind) = resolve_safe_log_path(&instance_dir, relative_path)?;

    if !full_path.is_file() {
        return Err(RiftError::NotFound(format!(
            "Log file not found: {relative_path}"
        )));
    }

    let meta = std::fs::metadata(&full_path)?;
    let (raw_text, truncated_bytes) = read_text_bounded(&full_path, &kind)?;

    let diagnostics = analyze_log_text(&raw_text);

    let all_lines: Vec<String> = raw_text.lines().map(|l| l.to_string()).collect();
    let total_lines = all_lines.len();
    let cap = max_lines.unwrap_or(DEFAULT_MAX_LINES).clamp(200, 20_000);

    let (lines, truncated_lines) = if total_lines > cap {
        if kind == LogFileKind::Crash {
            // Crash reports put the summary and root stacktrace at the top.
            (all_lines[..cap].to_vec(), true)
        } else {
            // Regular logs put the latest errors at the bottom.
            (all_lines[total_lines - cap..].to_vec(), true)
        }
    } else {
        (all_lines, false)
    };

    Ok(InstanceLogContent {
        relative_path: relative_path.replace('\\', "/"),
        file_name,
        kind,
        lines,
        total_lines,
        truncated: truncated_bytes || truncated_lines,
        size_bytes: meta.len(),
        modified_at: modified_iso(&meta),
        diagnostics,
    })
}

// ---------------------------------------------------------------------------
// Automatic Minecraft Crash & Log Diagnostics Engine
// ---------------------------------------------------------------------------

fn class_file_version_to_java(major_class: u32) -> Option<u32> {
    if major_class >= 45 {
        Some(major_class - 44)
    } else {
        None
    }
}

fn push_unique(list: &mut Vec<String>, seen: &mut HashSet<String>, value: &str) {
    let cleaned = value
        .trim()
        .trim_matches(|c: char| matches!(c, '\'' | '"' | '`' | '(' | ')' | '[' | ']' | ':' | ',' | ';'));
    if cleaned.len() < 2 || cleaned.len() > 64 {
        return;
    }
    let key = cleaned.to_lowercase();
    if seen.insert(key) && list.len() < 8 {
        list.push(cleaned.to_string());
    }
}

fn extract_quoted_tokens(line: &str) -> Vec<String> {
    let mut found = Vec::new();
    for quote in ['\'', '"'] {
        let mut rest = line;
        while let Some(start) = rest.find(quote) {
            let after = &rest[start + 1..];
            if let Some(end) = after.find(quote) {
                let token = after[..end].trim();
                if !token.is_empty() && token.len() <= 60 {
                    found.push(token.to_string());
                }
                rest = &after[end + 1..];
            } else {
                break;
            }
        }
    }
    found
}

fn trim_detail_line(line: &str) -> String {
    let trimmed = line.trim();
    if trimmed.chars().count() > 220 {
        let clipped: String = trimmed.chars().take(217).collect();
        format!("{clipped}...")
    } else {
        trimmed.to_string()
    }
}

pub fn analyze_log_text(text: &str) -> Vec<CrashDiagnosis> {
    if text.trim().is_empty() {
        return Vec::new();
    }

    let lines: Vec<&str> = text.lines().collect();
    let mut results: Vec<CrashDiagnosis> = Vec::new();
    let mut emitted_codes: HashSet<&'static str> = HashSet::new();

    // 1. Out of Memory
    for line in &lines {
        let lower = line.to_lowercase();
        if lower.contains("java.lang.outofmemoryerror")
            || lower.contains("out of memory error")
            || lower.contains("gc overhead limit exceeded")
        {
            if emitted_codes.insert("out_of_memory") {
                results.push(CrashDiagnosis {
                    code: "out_of_memory".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects: Vec::new(),
                    detail: Some(trim_detail_line(line)),
                    suggested_action: Some(DiagnosisAction::IncreaseRam),
                });
            }
            break;
        }
    }

    // 2. Wrong Java Version
    for line in &lines {
        if line.contains("UnsupportedClassVersionError") || line.contains("class file version ") {
            let mut detail_str = trim_detail_line(line);
            if let Some(idx) = line.find("class file version ") {
                let tail = &line[idx + "class file version ".len()..];
                let num_str: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
                if let Ok(class_ver) = num_str.parse::<u32>() {
                    if let Some(java_major) = class_file_version_to_java(class_ver) {
                        detail_str = format!("Java {java_major}+ (class file {class_ver}.0)");
                    }
                }
            }
            if emitted_codes.insert("java_version_mismatch") {
                results.push(CrashDiagnosis {
                    code: "java_version_mismatch".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects: Vec::new(),
                    detail: Some(detail_str),
                    suggested_action: Some(DiagnosisAction::CheckJava),
                });
            }
            break;
        }

        if line.contains("AppClassLoader cannot be cast to")
            && line.contains("URLClassLoader")
        {
            if emitted_codes.insert("java_version_mismatch") {
                results.push(CrashDiagnosis {
                    code: "java_version_mismatch".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects: Vec::new(),
                    detail: Some("Java 8 required for legacy Forge/Minecraft".to_string()),
                    suggested_action: Some(DiagnosisAction::CheckJava),
                });
            }
            break;
        }

        if line.contains("InaccessibleObjectException") {
            if emitted_codes.insert("java_version_mismatch") {
                results.push(CrashDiagnosis {
                    code: "java_version_mismatch".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects: Vec::new(),
                    detail: Some(trim_detail_line(line)),
                    suggested_action: Some(DiagnosisAction::CheckJava),
                });
            }
            break;
        }
    }

    // 3. Missing Mod Dependency (Fabric / Quilt / Forge / NeoForge)
    {
        let mut dep_detail: Option<String> = None;
        let mut suspects: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        for (idx, line) in lines.iter().enumerate() {
            let lower = line.to_lowercase();
            let is_dep_line = lower.contains("missing or unsupported mandatory dependencies")
                || lower.contains("could not find required mod")
                || (lower.contains("requires ") && (lower.contains("mod '") || lower.contains("mod ") || lower.contains("version ")))
                || (lower.contains("install ") && lower.contains(" of "))
                || lower.contains("modresolutionexception");

            if !is_dep_line {
                continue;
            }

            // Avoid matching generic "incompatible mods" unless actual missing dependency keywords appear
            if lower.contains("modresolutionexception") {
                // Scan next 12 lines for dependency hints
                for follow in lines.iter().skip(idx).take(14) {
                    let fl = follow.to_lowercase();
                    if fl.contains("requires ") || fl.contains("install ") || fl.contains("missing") {
                        if dep_detail.is_none() {
                            dep_detail = Some(trim_detail_line(follow));
                        }
                        for tok in extract_quoted_tokens(follow) {
                            if !tok.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '-' || c == '+') {
                                push_unique(&mut suspects, &mut seen, &tok);
                            }
                        }
                    }
                }
            } else {
                if dep_detail.is_none() {
                    dep_detail = Some(trim_detail_line(line));
                }
                for tok in extract_quoted_tokens(line) {
                    if !tok.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '-' || c == '+') {
                        push_unique(&mut suspects, &mut seen, &tok);
                    }
                }
                // Forge format: "Mod ID: 'geckolib', Requested by: 'examplemod'"
                if let Some(pos) = lower.find("mod id:") {
                    let after = &line[pos + 7..];
                    if let Some(first) = after.split(',').next() {
                        push_unique(&mut suspects, &mut seen, first);
                    }
                }
            }
        }

        if let Some(detail) = dep_detail {
            if emitted_codes.insert("missing_dependency") {
                results.push(CrashDiagnosis {
                    code: "missing_dependency".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects,
                    detail: Some(detail),
                    suggested_action: Some(DiagnosisAction::OpenMods),
                });
            }
        }
    }

    // 4. Mod Conflict / Mixin Crash / Duplicate Mods
    {
        let mut conflict_detail: Option<String> = None;
        let mut suspects: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        for line in &lines {
            let lower = line.to_lowercase();
            let is_conflict = lower.contains("incompatible mods found")
                || lower.contains("incompatible mod set")
                || lower.contains("duplicate mods found")
                || lower.contains("mixintransformererror")
                || lower.contains("mixinapplyerror")
                || lower.contains("critical injection failure")
                || lower.contains("breaks with ");

            if is_conflict {
                if conflict_detail.is_none() {
                    conflict_detail = Some(trim_detail_line(line));
                }
                for tok in extract_quoted_tokens(line) {
                    if !tok.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '-') {
                        push_unique(&mut suspects, &mut seen, &tok);
                    }
                }
                // Extract mixin config name like `sodium.mixins.json` or `from mod foo`
                for word in line.split_whitespace() {
                    let clean = word.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '_' && c != '-');
                    if clean.ends_with(".mixins.json") || clean.ends_with(".jar") {
                        let base = clean
                            .trim_end_matches(".mixins.json")
                            .trim_end_matches(".jar");
                        push_unique(&mut suspects, &mut seen, base);
                    }
                }
            } else if lower.contains("from mod ") {
                if let Some(pos) = lower.find("from mod ") {
                    let after = &line[pos + 9..];
                    if let Some(name) = after.split_whitespace().next() {
                        push_unique(&mut suspects, &mut seen, name);
                    }
                }
            }
        }

        if let Some(detail) = conflict_detail {
            if emitted_codes.insert("mod_conflict") {
                results.push(CrashDiagnosis {
                    code: "mod_conflict".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects,
                    detail: Some(detail),
                    suggested_action: Some(DiagnosisAction::OpenMods),
                });
            }
        }
    }

    // 5. GPU / OpenGL / Display Driver Crash (Windows, Linux Wayland/X11, macOS)
    for line in &lines {
        let lower = line.to_lowercase();
        let is_gpu = lower.contains("glfw error 65542")
            || lower.contains("glfw error 65543")
            || lower.contains("glfw error 65544")
            || lower.contains("wgl: the driver does not appear to support opengl")
            || lower.contains("glx: failed to create context")
            || lower.contains("no opengl context found")
            || lower.contains("pixel format not accelerated")
            || lower.contains("atio6axx.dll")
            || lower.contains("nvoglv64.dll")
            || lower.contains("ig75icd64.dll")
            || lower.contains("ig9icd64.dll")
            || lower.contains("igxelpicd64.dll")
            || lower.contains("radeonsi_dri.so")
            || lower.contains("iris_dri.so")
            || lower.contains("-xstartonfirstthread");

        if is_gpu {
            let mut suspects = Vec::new();
            let mut seen = HashSet::new();
            for driver in [
                "atio6axx.dll",
                "nvoglv64.dll",
                "ig75icd64.dll",
                "ig9icd64.dll",
                "igxelpicd64.dll",
                "radeonsi_dri.so",
                "iris_dri.so",
            ] {
                if lower.contains(driver) {
                    push_unique(&mut suspects, &mut seen, driver);
                }
            }
            if emitted_codes.insert("graphics_driver") {
                results.push(CrashDiagnosis {
                    code: "graphics_driver".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects,
                    detail: Some(trim_detail_line(line)),
                    suggested_action: Some(DiagnosisAction::OpenSettings),
                });
            }
            break;
        }
    }

    // 6. Corrupted Game / Library / Native Files
    for line in &lines {
        let lower = line.to_lowercase();
        let is_corrupt = lower.contains("java.util.zip.zipexception")
            || lower.contains("invalid cen header")
            || lower.contains("error in opening zip file")
            || lower.contains("noclassdeffounderror: net/minecraft/")
            || lower.contains("classnotfoundexception: net.minecraft.")
            || (lower.contains("unsatisfiedlinkerror") && (lower.contains("lwjgl") || lower.contains("glfw") || lower.contains("openal")));

        if is_corrupt {
            if emitted_codes.insert("corrupted_files") {
                results.push(CrashDiagnosis {
                    code: "corrupted_files".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects: Vec::new(),
                    detail: Some(trim_detail_line(line)),
                    suggested_action: Some(DiagnosisAction::RepairInstance),
                });
            }
            break;
        }
    }

    // 7. World session locked by another process
    for line in &lines {
        let lower = line.to_lowercase();
        if lower.contains("sessionlock$exception")
            || lower.contains("already locked (possibly by other minecraft instance")
            || lower.contains("failed to check session lock")
        {
            if emitted_codes.insert("world_locked") {
                results.push(CrashDiagnosis {
                    code: "world_locked".to_string(),
                    severity: DiagnosisSeverity::Warning,
                    suspects: Vec::new(),
                    detail: Some(trim_detail_line(line)),
                    suggested_action: None,
                });
            }
            break;
        }
    }

    // 8. Invalid JVM Arguments
    for line in &lines {
        let lower = line.to_lowercase();
        if lower.contains("unrecognized vm option")
            || lower.contains("unrecognized option:")
            || lower.contains("invalid maximum heap size")
            || lower.contains("could not create the java virtual machine")
        {
            if emitted_codes.insert("invalid_jvm_args") {
                results.push(CrashDiagnosis {
                    code: "invalid_jvm_args".to_string(),
                    severity: DiagnosisSeverity::Error,
                    suspects: Vec::new(),
                    detail: Some(trim_detail_line(line)),
                    suggested_action: Some(DiagnosisAction::OpenSettings),
                });
            }
            break;
        }
    }

    results
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn diagnoses_oom_and_java_mismatch() {
        let log = r#"
[12:00:01] [main/ERROR]: java.lang.UnsupportedClassVersionError: net/minecraft/client/main/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0
[12:00:02] [Render thread/FATAL]: java.lang.OutOfMemoryError: Java heap space
"#;
        let diags = analyze_log_text(log);
        assert!(diags.iter().any(|d| d.code == "out_of_memory"
            && d.suggested_action == Some(DiagnosisAction::IncreaseRam)));
        let java_diag = diags
            .iter()
            .find(|d| d.code == "java_version_mismatch")
            .expect("expected java_version_mismatch");
        assert!(java_diag
            .detail
            .as_deref()
            .unwrap_or("")
            .contains("Java 21+"));
    }

    #[test]
    fn diagnoses_fabric_missing_dependency_and_mixin_conflict() {
        let log = r#"
net.fabricmc.loader.impl.FormattedException: Mod resolution encountered an incompatible mod set!
	- Mod 'Iris' (iris) 1.8.0 requires version 0.6.0 or later of mod 'sodium', which is missing!
org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: An unexpected critical error was encountered in sodium.mixins.json from mod sodium
"#;
        let diags = analyze_log_text(log);
        let dep = diags
            .iter()
            .find(|d| d.code == "missing_dependency")
            .expect("missing dependency");
        assert!(dep.suspects.iter().any(|s| s.eq_ignore_ascii_case("sodium")));

        let conflict = diags
            .iter()
            .find(|d| d.code == "mod_conflict")
            .expect("mod conflict");
        assert!(conflict.suspects.iter().any(|s| s.eq_ignore_ascii_case("sodium")));
    }

    #[test]
    fn diagnoses_windows_gpu_driver_and_corrupted_zip() {
        let log = r#"
# Problematic frame:
# C  [nvoglv64.dll+0x123456]
java.util.zip.ZipException: invalid CEN header (bad signature)
"#;
        let diags = analyze_log_text(log);
        let gpu = diags
            .iter()
            .find(|d| d.code == "graphics_driver")
            .expect("gpu diagnosis");
        assert!(gpu.suspects.contains(&"nvoglv64.dll".to_string()));
        assert!(diags.iter().any(|d| d.code == "corrupted_files"
            && d.suggested_action == Some(DiagnosisAction::RepairInstance)));
    }

    #[test]
    fn lists_and_reads_plain_and_gzipped_logs_with_traversal_guard() {
        let root = std::env::temp_dir().join(format!("rift-diag-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).unwrap();
        let inst_dir = paths.instance_dir("inst-1");
        std::fs::create_dir_all(inst_dir.join("logs")).unwrap();
        std::fs::create_dir_all(inst_dir.join("crash-reports")).unwrap();

        std::fs::write(
            inst_dir.join("logs/latest.log"),
            "[10:00:00] [main/INFO]: starting\n[10:00:01] [main/ERROR]: Unrecognized VM option 'BadFlag'\n",
        )
        .unwrap();
        std::fs::write(
            inst_dir.join("crash-reports/crash-2026-01-01.txt"),
            "---- Minecraft Crash Report ----\njava.lang.OutOfMemoryError: Java heap space\n",
        )
        .unwrap();

        let gz_file = File::create(inst_dir.join("logs/2026-01-01-1.log.gz")).unwrap();
        let mut enc = GzEncoder::new(gz_file, Compression::default());
        enc.write_all(b"[09:00:00] [main/INFO]: archived line\n")
            .unwrap();
        enc.finish().unwrap();

        let files = list_instance_log_files(&paths, "inst-1").unwrap();
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].kind, LogFileKind::Latest);
        assert_eq!(files[1].kind, LogFileKind::Crash);
        assert_eq!(files[2].kind, LogFileKind::Archived);

        let latest = read_instance_log_file(&paths, "inst-1", "logs/latest.log", None).unwrap();
        assert_eq!(latest.lines.len(), 2);
        assert!(latest.diagnostics.iter().any(|d| d.code == "invalid_jvm_args"));

        let archived =
            read_instance_log_file(&paths, "inst-1", "logs/2026-01-01-1.log.gz", None).unwrap();
        assert_eq!(archived.lines, vec!["[09:00:00] [main/INFO]: archived line"]);

        assert!(read_instance_log_file(&paths, "inst-1", "../rift.db", None).is_err());
        assert!(read_instance_log_file(&paths, "inst-1", "logs/../options.txt", None).is_err());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_tail_of_large_logs_and_beginning_of_large_crash_reports() {
        let root = std::env::temp_dir().join(format!("rift-large-diag-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).unwrap();
        let inst_dir = paths.instance_dir("inst-1");
        std::fs::create_dir_all(inst_dir.join("logs")).unwrap();
        std::fs::create_dir_all(inst_dir.join("crash-reports")).unwrap();

        let old_log_content = "old log line\n".repeat(MAX_READ_BYTES / 13 + 1);
        std::fs::write(
            inst_dir.join("logs/latest.log"),
            format!("{old_log_content}[main/ERROR]: java.lang.OutOfMemoryError: Java heap space\n"),
        )
        .unwrap();
        let boundary_prefix = "p".repeat(64);
        let boundary_first_line = "BOUNDARY_LINE\n";
        let boundary_tail = format!(
            "{boundary_first_line}{}",
            "x".repeat(MAX_READ_BYTES - boundary_first_line.len())
        );
        std::fs::write(
            inst_dir.join("logs/boundary.log"),
            format!("{boundary_prefix}\n{boundary_tail}"),
        )
        .unwrap();
        let oversized_line = format!("{}SINGLE_LINE_END\n", "x".repeat(MAX_READ_BYTES + 50));
        std::fs::write(inst_dir.join("logs/single-line.log"), &oversized_line).unwrap();

        let crash_padding = "crash detail\n".repeat(MAX_READ_BYTES / 13 + 1);
        std::fs::write(
            inst_dir.join("crash-reports/crash-large.txt"),
            format!("CRASH REPORT HEADER\n{crash_padding}CRASH REPORT FOOTER\n"),
        )
        .unwrap();

        let latest = read_instance_log_file(&paths, "inst-1", "logs/latest.log", None).unwrap();
        assert!(latest.truncated);
        assert!(latest.lines.last().unwrap().contains("OutOfMemoryError"));
        assert!(latest.diagnostics.iter().any(|d| d.code == "out_of_memory"));

        let boundary =
            read_instance_log_file(&paths, "inst-1", "logs/boundary.log", None).unwrap();
        assert_eq!(boundary.lines.first().unwrap(), "BOUNDARY_LINE");

        let single_line =
            read_instance_log_file(&paths, "inst-1", "logs/single-line.log", None).unwrap();
        assert_eq!(single_line.lines.len(), 1);
        assert!(single_line.lines[0].ends_with("SINGLE_LINE_END"));

        let crash = read_instance_log_file(
            &paths,
            "inst-1",
            "crash-reports/crash-large.txt",
            None,
        )
        .unwrap();
        assert!(crash.truncated);
        assert_eq!(crash.lines.first().unwrap(), "CRASH REPORT HEADER");
        assert!(!crash.lines.iter().any(|line| line.contains("CRASH REPORT FOOTER")));

        let _ = std::fs::remove_dir_all(&root);
    }
}
