use std::collections::HashSet;
use std::fs::File;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use chrono::{DateTime, Local, NaiveDateTime, TimeZone, Utc};
use flate2::read::GzDecoder;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::error::{RiftError, RiftResult};
use crate::instances::{self, ModLoader};
use crate::modrinth::{
    read_pack_sources, write_pack_sources, RESOURCEPACK_SOURCES_MANIFEST,
    SHADERPACK_SOURCES_MANIFEST,
};
use crate::storage::{AppPaths, Database};

mod world_download;
pub use world_download::download_instance_world;

const MAX_PACK_ICON_BYTES: usize = 512 * 1024;
const MAX_SCREENSHOT_BYTES: usize = 32 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Shared file helpers
// ---------------------------------------------------------------------------

fn validate_single_segment(name: &str, label: &str) -> RiftResult<()> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || name.contains('\0')
    {
        return Err(RiftError::Validation(format!("invalid {label} name")));
    }
    Ok(())
}

fn dir_size_bytes(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        match entry.file_type() {
            Ok(ft) if ft.is_dir() => total = total.saturating_add(dir_size_bytes(&entry.path())),
            Ok(ft) if ft.is_file() => {
                if let Ok(meta) = entry.metadata() {
                    total = total.saturating_add(meta.len());
                }
            }
            _ => {}
        }
    }
    total
}

fn encode_png_or_image_data_url(path_hint: &str, bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return None;
    }
    let mime = if bytes.len() >= 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        "image/jpeg"
    } else {
        let lower = path_hint.to_lowercase();
        if lower.ends_with(".png") {
            "image/png"
        } else if lower.ends_with(".webp") {
            "image/webp"
        } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
            "image/jpeg"
        } else {
            return None;
        }
    };
    Some(format!("data:{mime};base64,{}", BASE64_STANDARD.encode(bytes)))
}

/// Strips Minecraft legacy `§` formatting codes (e.g. `§a`, `§l`, `§r`).
pub fn strip_mc_formatting(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '§' {
            let _ = chars.next();
        } else {
            out.push(ch);
        }
    }
    out
}

fn extract_mc_text_raw(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(s) => strip_mc_formatting(s),
        serde_json::Value::Array(arr) => arr
            .iter()
            .map(extract_mc_text_raw)
            .collect::<Vec<_>>()
            .join(""),
        serde_json::Value::Object(map) => {
            let mut out = String::new();
            if let Some(text) = map.get("text").and_then(|v| v.as_str()) {
                out.push_str(&strip_mc_formatting(text));
            }
            if let Some(extra) = map.get("extra") {
                out.push_str(&extract_mc_text_raw(extra));
            }
            out
        }
        _ => String::new(),
    }
}

/// Extracts plain readable text from a Minecraft JSON text component (string, object, or array).
pub fn extract_mc_text_component(value: &serde_json::Value) -> String {
    extract_mc_text_raw(value).trim().to_string()
}

// ---------------------------------------------------------------------------
// Resource Packs (`resourcepacks/`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledResourcePack {
    pub file_name: String,
    pub display_name: String,
    pub description: Option<String>,
    pub pack_format: Option<i64>,
    pub icon_data: Option<String>,
    pub icon_url: Option<String>,
    pub source: Option<String>,
    pub project_id: Option<String>,
    pub version_id: Option<String>,
    pub enabled: bool,
    pub is_directory: bool,
    pub size_bytes: u64,
}

struct ParsedPackMcmeta {
    description: Option<String>,
    pack_format: Option<i64>,
    icon_data: Option<String>,
}

fn parse_pack_mcmeta_json(bytes: &[u8]) -> (Option<String>, Option<i64>) {
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return (None, None);
    };
    let Some(pack) = val.get("pack") else {
        return (None, None);
    };
    let description = pack
        .get("description")
        .map(extract_mc_text_component)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let pack_format = pack.get("pack_format").and_then(|v| v.as_i64());
    (description, pack_format)
}

fn read_resourcepack_meta(path: &Path, is_dir: bool) -> ParsedPackMcmeta {
    if is_dir {
        let mcmeta_bytes = std::fs::read(path.join("pack.mcmeta")).ok();
        let (description, pack_format) = mcmeta_bytes
            .as_deref()
            .map(parse_pack_mcmeta_json)
            .unwrap_or((None, None));
        let icon_data = std::fs::read(path.join("pack.png"))
            .ok()
            .filter(|b| b.len() <= MAX_PACK_ICON_BYTES)
            .and_then(|b| encode_png_or_image_data_url("pack.png", &b));
        return ParsedPackMcmeta {
            description,
            pack_format,
            icon_data,
        };
    }

    let Ok(file) = File::open(path) else {
        return ParsedPackMcmeta {
            description: None,
            pack_format: None,
            icon_data: None,
        };
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return ParsedPackMcmeta {
            description: None,
            pack_format: None,
            icon_data: None,
        };
    };

    let (description, pack_format) = archive
        .by_name("pack.mcmeta")
        .ok()
        .and_then(|entry| {
            let mut buf = Vec::new();
            entry.take(256 * 1024).read_to_end(&mut buf).ok()?;
            Some(parse_pack_mcmeta_json(&buf))
        })
        .unwrap_or((None, None));

    let icon_data = archive.by_name("pack.png").ok().and_then(|entry| {
        if entry.size() > MAX_PACK_ICON_BYTES as u64 {
            return None;
        }
        let mut buf = Vec::new();
        entry
            .take((MAX_PACK_ICON_BYTES + 1) as u64)
            .read_to_end(&mut buf)
            .ok()?;
        encode_png_or_image_data_url("pack.png", &buf)
    });

    ParsedPackMcmeta {
        description,
        pack_format,
        icon_data,
    }
}

pub fn list_instance_resourcepacks(
    paths: &AppPaths,
    instance_id: &str,
) -> RiftResult<Vec<InstalledResourcePack>> {
    let dir = paths.instance_dir(instance_id).join("resourcepacks");
    if !dir.is_dir() {
        return Ok(Vec::new());
    }

    let sources = read_pack_sources(&dir, RESOURCEPACK_SOURCES_MANIFEST);
    let mut list = Vec::new();

    for entry in std::fs::read_dir(&dir)? {
        let entry = entry?;
        let path = entry.path();
        let Some(file_name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if file_name.starts_with('.') || file_name.ends_with(".part") {
            continue;
        }

        let is_dir = path.is_dir();
        let lower = file_name.to_lowercase();
        let (enabled, base_name, canonical_name) = if is_dir {
            if let Some(stripped) = file_name.strip_suffix(".disabled") {
                (false, stripped.to_string(), stripped.to_string())
            } else {
                (true, file_name.clone(), file_name.clone())
            }
        } else if lower.ends_with(".zip.disabled") {
            let stripped = &file_name[..file_name.len() - ".disabled".len()];
            let stem = &stripped[..stripped.len() - 4];
            (false, stem.to_string(), stripped.to_string())
        } else if lower.ends_with(".zip") {
            let stem = &file_name[..file_name.len() - 4];
            (true, stem.to_string(), file_name.clone())
        } else {
            continue;
        };

        let size_bytes = if is_dir {
            dir_size_bytes(&path)
        } else {
            entry.metadata().map(|m| m.len()).unwrap_or(0)
        };
        let meta = read_resourcepack_meta(&path, is_dir);
        let source_meta = sources.get(&canonical_name);
        let fallback_name = base_name.replace(['_', '-'], " ");

        list.push(InstalledResourcePack {
            file_name,
            display_name: source_meta
                .and_then(|s| s.title.clone())
                .unwrap_or(fallback_name),
            description: meta.description,
            pack_format: meta.pack_format,
            icon_data: meta.icon_data,
            icon_url: source_meta.and_then(|s| s.icon_url.clone()),
            source: source_meta.map(|s| s.source.clone()),
            project_id: source_meta.map(|s| s.project_id.clone()),
            version_id: source_meta.map(|s| s.version_id.clone()),
            enabled,
            is_directory: is_dir,
            size_bytes,
        });
    }

    list.sort_by(|a, b| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()));
    Ok(list)
}

pub fn toggle_instance_resourcepack(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<Vec<InstalledResourcePack>> {
    validate_single_segment(file_name, "resource pack")?;
    let dir = paths.instance_dir(instance_id).join("resourcepacks");
    let source = dir.join(file_name);
    if !source.exists() {
        return Err(RiftError::NotFound(format!(
            "Resource pack '{file_name}' not found"
        )));
    }
    let target_name = if let Some(stripped) = file_name.strip_suffix(".disabled") {
        stripped.to_string()
    } else {
        format!("{file_name}.disabled")
    };
    let target = dir.join(&target_name);
    if target.exists() {
        return Err(RiftError::Validation(format!(
            "cannot toggle '{file_name}' because '{target_name}' already exists"
        )));
    }
    std::fs::rename(&source, &target)?;
    list_instance_resourcepacks(paths, instance_id)
}

pub fn install_local_resourcepacks(
    paths: &AppPaths,
    instance_id: &str,
    file_paths: Vec<String>,
) -> RiftResult<Vec<InstalledResourcePack>> {
    let dir = paths.instance_dir(instance_id).join("resourcepacks");
    std::fs::create_dir_all(&dir)?;

    let mut installed = false;
    let _install_guard = crate::modrinth::try_local_install_lock(&dir)?;
    let mut sources = read_pack_sources(&dir, RESOURCEPACK_SOURCES_MANIFEST);
    for raw in file_paths {
        let src = Path::new(&raw);
        if !src.is_file() {
            continue;
        }
        let Some(fname) = src.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let lower = fname.to_lowercase();
        if !lower.ends_with(".zip") && !lower.ends_with(".zip.disabled") {
            continue;
        }
        if instances::copy_local_content_file(src, &dir, fname)? {
            let canonical_name = fname.strip_suffix(".disabled").unwrap_or(fname);
            if sources.remove(canonical_name).is_some() {
                write_pack_sources(&dir, RESOURCEPACK_SOURCES_MANIFEST, &sources)?;
            }
        }
        installed = true;
    }

    if !installed {
        return Err(RiftError::Validation(
            "drop or select valid .zip resource pack files".to_string(),
        ));
    }

    list_instance_resourcepacks(paths, instance_id)
}

pub fn delete_instance_resourcepack(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<Vec<InstalledResourcePack>> {
    validate_single_segment(file_name, "resource pack")?;
    let dir = paths.instance_dir(instance_id).join("resourcepacks");
    let target = dir.join(file_name);
    if !target.exists() {
        return Err(RiftError::NotFound(format!(
            "Resource pack '{file_name}' not found"
        )));
    }
    if target.is_dir() {
        std::fs::remove_dir_all(&target)?;
    } else {
        std::fs::remove_file(&target)?;
    }

    let canonical = file_name.strip_suffix(".disabled").unwrap_or(file_name);
    let mut sources = read_pack_sources(&dir, RESOURCEPACK_SOURCES_MANIFEST);
    if sources.remove(canonical).is_some() {
        let _ = write_pack_sources(&dir, RESOURCEPACK_SOURCES_MANIFEST, &sources);
    }

    list_instance_resourcepacks(paths, instance_id)
}

// ---------------------------------------------------------------------------
// Shader Packs (`shaderpacks/`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledShaderPack {
    pub file_name: String,
    pub display_name: String,
    pub icon_url: Option<String>,
    pub source: Option<String>,
    pub project_id: Option<String>,
    pub version_id: Option<String>,
    pub enabled: bool,
    pub is_directory: bool,
    pub has_config: bool,
    pub size_bytes: u64,
}

pub fn list_instance_shaderpacks(
    paths: &AppPaths,
    instance_id: &str,
) -> RiftResult<Vec<InstalledShaderPack>> {
    let dir = paths.instance_dir(instance_id).join("shaderpacks");
    if !dir.is_dir() {
        return Ok(Vec::new());
    }

    let sources = read_pack_sources(&dir, SHADERPACK_SOURCES_MANIFEST);
    let mut list = Vec::new();

    for entry in std::fs::read_dir(&dir)? {
        let entry = entry?;
        let path = entry.path();
        let Some(file_name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if file_name.starts_with('.') || file_name.ends_with(".part") {
            continue;
        }

        let is_dir = path.is_dir();
        let lower = file_name.to_lowercase();
        // Skip Iris/OptiFine shader config `.txt` sidecar files
        if !is_dir && lower.ends_with(".txt") {
            continue;
        }

        let (enabled, base_name, canonical_name) = if is_dir {
            if let Some(stripped) = file_name.strip_suffix(".disabled") {
                (false, stripped.to_string(), stripped.to_string())
            } else {
                (true, file_name.clone(), file_name.clone())
            }
        } else if lower.ends_with(".zip.disabled") {
            let stripped = &file_name[..file_name.len() - ".disabled".len()];
            let stem = &stripped[..stripped.len() - 4];
            (false, stem.to_string(), stripped.to_string())
        } else if lower.ends_with(".zip") {
            let stem = &file_name[..file_name.len() - 4];
            (true, stem.to_string(), file_name.clone())
        } else {
            continue;
        };

        let size_bytes = if is_dir {
            dir_size_bytes(&path)
        } else {
            entry.metadata().map(|m| m.len()).unwrap_or(0)
        };
        let has_config = dir.join(format!("{canonical_name}.txt")).is_file();
        let source_meta = sources.get(&canonical_name);
        let fallback_name = base_name.replace(['_', '-'], " ");

        list.push(InstalledShaderPack {
            file_name,
            display_name: source_meta
                .and_then(|s| s.title.clone())
                .unwrap_or(fallback_name),
            icon_url: source_meta.and_then(|s| s.icon_url.clone()),
            source: source_meta.map(|s| s.source.clone()),
            project_id: source_meta.map(|s| s.project_id.clone()),
            version_id: source_meta.map(|s| s.version_id.clone()),
            enabled,
            is_directory: is_dir,
            has_config,
            size_bytes,
        });
    }

    list.sort_by(|a, b| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()));
    Ok(list)
}

pub fn toggle_instance_shaderpack(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<Vec<InstalledShaderPack>> {
    validate_single_segment(file_name, "shader pack")?;
    let dir = paths.instance_dir(instance_id).join("shaderpacks");
    let source = dir.join(file_name);
    if !source.exists() {
        return Err(RiftError::NotFound(format!(
            "Shader pack '{file_name}' not found"
        )));
    }
    let target_name = if let Some(stripped) = file_name.strip_suffix(".disabled") {
        stripped.to_string()
    } else {
        format!("{file_name}.disabled")
    };
    let target = dir.join(&target_name);
    if target.exists() {
        return Err(RiftError::Validation(format!(
            "cannot toggle '{file_name}' because '{target_name}' already exists"
        )));
    }
    std::fs::rename(&source, &target)?;
    list_instance_shaderpacks(paths, instance_id)
}

pub fn install_local_shaderpacks(
    paths: &AppPaths,
    instance_id: &str,
    file_paths: Vec<String>,
) -> RiftResult<Vec<InstalledShaderPack>> {
    let dir = paths.instance_dir(instance_id).join("shaderpacks");
    std::fs::create_dir_all(&dir)?;

    let mut installed = false;
    let _install_guard = crate::modrinth::try_local_install_lock(&dir)?;
    let mut sources = read_pack_sources(&dir, SHADERPACK_SOURCES_MANIFEST);
    for raw in file_paths {
        let src = Path::new(&raw);
        if !src.is_file() {
            continue;
        }
        let Some(fname) = src.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let lower = fname.to_lowercase();
        if !lower.ends_with(".zip") && !lower.ends_with(".zip.disabled") {
            continue;
        }
        if instances::copy_local_content_file(src, &dir, fname)? {
            let canonical_name = fname.strip_suffix(".disabled").unwrap_or(fname);
            if sources.remove(canonical_name).is_some() {
                write_pack_sources(&dir, SHADERPACK_SOURCES_MANIFEST, &sources)?;
            }
        }
        installed = true;
    }

    if !installed {
        return Err(RiftError::Validation(
            "drop or select valid .zip shader pack files".to_string(),
        ));
    }

    list_instance_shaderpacks(paths, instance_id)
}

pub fn delete_instance_shaderpack(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<Vec<InstalledShaderPack>> {
    validate_single_segment(file_name, "shader pack")?;
    let dir = paths.instance_dir(instance_id).join("shaderpacks");
    let target = dir.join(file_name);
    if !target.exists() {
        return Err(RiftError::NotFound(format!(
            "Shader pack '{file_name}' not found"
        )));
    }
    if target.is_dir() {
        std::fs::remove_dir_all(&target)?;
    } else {
        std::fs::remove_file(&target)?;
    }

    let canonical = file_name.strip_suffix(".disabled").unwrap_or(file_name);
    let mut sources = read_pack_sources(&dir, SHADERPACK_SOURCES_MANIFEST);
    if sources.remove(canonical).is_some() {
        let _ = write_pack_sources(&dir, SHADERPACK_SOURCES_MANIFEST, &sources);
    }

    list_instance_shaderpacks(paths, instance_id)
}

// ---------------------------------------------------------------------------
// Worlds (`saves/`) + Minimal Minecraft `level.dat` NBT Reader
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldSummary {
    pub folder_name: String,
    pub catalog_id: Option<String>,
    pub display_name: String,
    pub icon_data: Option<String>,
    pub game_type: String,
    pub hardcore: bool,
    pub cheats_enabled: bool,
    pub difficulty: Option<String>,
    pub version_name: Option<String>,
    pub seed: Option<String>,
    pub last_played_ms: Option<i64>,
    pub size_bytes: u64,
    pub datapack_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldBackupResult {
    pub backup_path: String,
    pub file_name: String,
    pub size_bytes: u64,
}

#[derive(Default)]
struct LevelDatMeta {
    level_name: Option<String>,
    game_type: Option<i32>,
    hardcore: bool,
    allow_commands: bool,
    difficulty: Option<i8>,
    last_played_ms: Option<i64>,
    version_name: Option<String>,
    seed: Option<i64>,
}

struct NbtReader<'a> {
    cur: Cursor<&'a [u8]>,
}

impl<'a> NbtReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            cur: Cursor::new(data),
        }
    }

    fn read_u8(&mut self) -> Option<u8> {
        let mut b = [0u8; 1];
        self.cur.read_exact(&mut b).ok()?;
        Some(b[0])
    }

    fn read_i8(&mut self) -> Option<i8> {
        self.read_u8().map(|v| v as i8)
    }

    fn read_u16(&mut self) -> Option<u16> {
        let mut b = [0u8; 2];
        self.cur.read_exact(&mut b).ok()?;
        Some(u16::from_be_bytes(b))
    }

    fn read_i32(&mut self) -> Option<i32> {
        let mut b = [0u8; 4];
        self.cur.read_exact(&mut b).ok()?;
        Some(i32::from_be_bytes(b))
    }

    fn read_i64(&mut self) -> Option<i64> {
        let mut b = [0u8; 8];
        self.cur.read_exact(&mut b).ok()?;
        Some(i64::from_be_bytes(b))
    }

    fn read_string(&mut self) -> Option<String> {
        let len = self.read_u16()? as usize;
        let mut buf = vec![0u8; len];
        self.cur.read_exact(&mut buf).ok()?;
        Some(String::from_utf8_lossy(&buf).to_string())
    }

    fn skip(&mut self, n: usize) -> Option<()> {
        let pos = self.cur.position() as usize;
        let end = pos.checked_add(n)?;
        if end > self.cur.get_ref().len() {
            return None;
        }
        self.cur.set_position(end as u64);
        Some(())
    }

    fn skip_payload(&mut self, tag_type: u8, depth: usize) -> Option<()> {
        if depth > 64 {
            return None;
        }
        match tag_type {
            0 => Some(()),
            1 => self.skip(1),
            2 => self.skip(2),
            3 | 5 => self.skip(4),
            4 | 6 => self.skip(8),
            7 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return None;
                }
                self.skip(len as usize)
            }
            8 => {
                let len = self.read_u16()? as usize;
                self.skip(len)
            }
            9 => {
                let elem_type = self.read_u8()?;
                let len = self.read_i32()?;
                if len < 0 {
                    return None;
                }
                for _ in 0..len {
                    self.skip_payload(elem_type, depth + 1)?;
                }
                Some(())
            }
            10 => {
                loop {
                    let t = self.read_u8()?;
                    if t == 0 {
                        break;
                    }
                    let _name = self.read_string()?;
                    self.skip_payload(t, depth + 1)?;
                }
                Some(())
            }
            11 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return None;
                }
                self.skip((len as usize).checked_mul(4)?)
            }
            12 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return None;
                }
                self.skip((len as usize).checked_mul(8)?)
            }
            _ => None,
        }
    }

    fn parse_version_compound(&mut self, meta: &mut LevelDatMeta) -> Option<()> {
        loop {
            let t = self.read_u8()?;
            if t == 0 {
                break;
            }
            let name = self.read_string()?;
            if t == 8 && name == "Name" {
                meta.version_name = self.read_string();
            } else {
                self.skip_payload(t, 3)?;
            }
        }
        Some(())
    }

    fn parse_world_gen_compound(&mut self, meta: &mut LevelDatMeta) -> Option<()> {
        loop {
            let t = self.read_u8()?;
            if t == 0 {
                break;
            }
            let name = self.read_string()?;
            if t == 4 && name == "seed" {
                meta.seed = self.read_i64();
            } else {
                self.skip_payload(t, 3)?;
            }
        }
        Some(())
    }

    fn parse_data_compound(&mut self, meta: &mut LevelDatMeta) -> Option<()> {
        loop {
            let t = self.read_u8()?;
            if t == 0 {
                break;
            }
            let name = self.read_string()?;
            match (t, name.as_str()) {
                (8, "LevelName") => meta.level_name = self.read_string(),
                (3, "GameType") => meta.game_type = self.read_i32(),
                (1, "hardcore") => meta.hardcore = self.read_i8().unwrap_or(0) != 0,
                (1, "allowCommands") => meta.allow_commands = self.read_i8().unwrap_or(0) != 0,
                (1, "Difficulty") => meta.difficulty = self.read_i8(),
                (4, "LastPlayed") => meta.last_played_ms = self.read_i64(),
                (4, "RandomSeed") if meta.seed.is_none() => meta.seed = self.read_i64(),
                (10, "Version") => self.parse_version_compound(meta)?,
                (10, "WorldGenSettings") => self.parse_world_gen_compound(meta)?,
                _ => self.skip_payload(t, 2)?,
            }
        }
        Some(())
    }
}

fn parse_level_dat_bytes(raw: &[u8]) -> Option<LevelDatMeta> {
    let decompressed: Vec<u8> = if raw.len() >= 2 && raw[0] == 0x1f && raw[1] == 0x8b {
        let decoder = GzDecoder::new(raw);
        let mut out = Vec::new();
        decoder.take(16 * 1024 * 1024).read_to_end(&mut out).ok()?;
        out
    } else {
        raw.to_vec()
    };

    let mut reader = NbtReader::new(&decompressed);
    let root_tag = reader.read_u8()?;
    if root_tag != 10 {
        return None;
    }
    let _root_name = reader.read_string()?;

    let mut meta = LevelDatMeta::default();
    loop {
        let t = reader.read_u8()?;
        if t == 0 {
            break;
        }
        let name = reader.read_string()?;
        if t == 10 && name == "Data" {
            reader.parse_data_compound(&mut meta)?;
            break;
        } else {
            reader.skip_payload(t, 1)?;
        }
    }
    Some(meta)
}

fn game_type_label(code: Option<i32>, hardcore: bool) -> String {
    if hardcore {
        return "hardcore".to_string();
    }
    match code {
        Some(0) => "survival".to_string(),
        Some(1) => "creative".to_string(),
        Some(2) => "adventure".to_string(),
        Some(3) => "spectator".to_string(),
        _ => "survival".to_string(),
    }
}

fn difficulty_label(code: Option<i8>) -> Option<String> {
    match code {
        Some(0) => Some("peaceful".to_string()),
        Some(1) => Some("easy".to_string()),
        Some(2) => Some("normal".to_string()),
        Some(3) => Some("hard".to_string()),
        _ => None,
    }
}

pub fn list_instance_worlds(paths: &AppPaths, instance_id: &str) -> RiftResult<Vec<WorldSummary>> {
    let saves_dir = paths.instance_dir(instance_id).join("saves");
    if !saves_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut worlds = Vec::new();
    for entry in std::fs::read_dir(&saves_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(folder_name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if folder_name.starts_with('.') {
            continue;
        }

        let level_dat = path.join("level.dat");
        if !level_dat.is_file() {
            continue;
        }

        let meta = std::fs::read(&level_dat)
            .ok()
            .and_then(|bytes| parse_level_dat_bytes(&bytes))
            .unwrap_or_default();

        let icon_data = std::fs::read(path.join("icon.png"))
            .ok()
            .filter(|b| b.len() <= MAX_PACK_ICON_BYTES)
            .and_then(|b| encode_png_or_image_data_url("icon.png", &b));

        let datapacks_dir = path.join("datapacks");
        let datapack_count = std::fs::read_dir(&datapacks_dir)
            .map(|rd| {
                rd.flatten()
                    .filter(|e| {
                        let name = e.file_name().to_string_lossy().to_string();
                        !name.starts_with('.')
                            && (e.path().is_dir() || name.to_lowercase().ends_with(".zip"))
                    })
                    .count()
            })
            .unwrap_or(0);

        let fallback_mtime_ms = level_dat
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64);

        let catalog_source = world_download::read_catalog_source(&path);
        let display_name = meta
            .level_name
            .map(|s| strip_mc_formatting(&s))
            .filter(|name| {
                !name.is_empty()
                    && catalog_source
                        .as_ref()
                        .is_none_or(|source| source.level_name != *name)
            })
            .unwrap_or_else(|| folder_name.clone());

        worlds.push(WorldSummary {
            folder_name,
            catalog_id: catalog_source.map(|source| source.id),
            display_name,
            icon_data,
            game_type: game_type_label(meta.game_type, meta.hardcore),
            hardcore: meta.hardcore,
            cheats_enabled: meta.allow_commands,
            difficulty: difficulty_label(meta.difficulty),
            version_name: meta.version_name,
            seed: meta.seed.map(|s| s.to_string()),
            last_played_ms: meta.last_played_ms.filter(|&v| v > 0).or(fallback_mtime_ms),
            size_bytes: dir_size_bytes(&path),
            datapack_count,
        });
    }

    worlds.sort_by(|a, b| {
        b.last_played_ms
            .unwrap_or(0)
            .cmp(&a.last_played_ms.unwrap_or(0))
            .then_with(|| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()))
    });

    Ok(worlds)
}

fn add_dir_to_zip(
    zip: &mut ZipWriter<File>,
    root: &Path,
    rel_prefix: &str,
    opts: SimpleFileOptions,
) -> RiftResult<()> {
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str == "session.lock" || name_str == ".DS_Store" {
            continue;
        }
        let path = entry.path();
        let rel = if rel_prefix.is_empty() {
            name_str.to_string()
        } else {
            format!("{rel_prefix}/{name_str}")
        };
        if path.is_dir() {
            add_dir_to_zip(zip, &path, &rel, opts)?;
        } else if path.is_file() {
            zip.start_file(&rel, opts)
                .map_err(|e| RiftError::Validation(format!("Failed writing backup entry: {e}")))?;
            let mut f = File::open(&path)?;
            std::io::copy(&mut f, zip)?;
        }
    }
    Ok(())
}

pub fn backup_instance_world(
    paths: &AppPaths,
    instance_id: &str,
    folder_name: &str,
) -> RiftResult<WorldBackupResult> {
    validate_single_segment(folder_name, "world")?;
    let instance_dir = paths.instance_dir(instance_id);
    let world_dir = instance_dir.join("saves").join(folder_name);
    if !world_dir.is_dir() {
        return Err(RiftError::NotFound(format!("World '{folder_name}' not found")));
    }

    let backups_dir = instance_dir.join("backups");
    std::fs::create_dir_all(&backups_dir)?;

    let safe_world: String = folder_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let stamp = Local::now().format("%Y%m%d-%H%M%S");
    let file_name = format!("{safe_world}-{stamp}.zip");
    let backup_path = backups_dir.join(&file_name);

    let file = File::create(&backup_path)?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    add_dir_to_zip(&mut zip, &world_dir, folder_name, opts)?;
    zip.finish()
        .map_err(|e| RiftError::Validation(format!("Failed finalizing world backup: {e}")))?;

    let size_bytes = std::fs::metadata(&backup_path)?.len();
    Ok(WorldBackupResult {
        backup_path: backup_path.to_string_lossy().to_string(),
        file_name,
        size_bytes,
    })
}

pub fn delete_instance_world(
    paths: &AppPaths,
    instance_id: &str,
    folder_name: &str,
) -> RiftResult<Vec<WorldSummary>> {
    validate_single_segment(folder_name, "world")?;
    let world_dir = paths
        .instance_dir(instance_id)
        .join("saves")
        .join(folder_name);
    if !world_dir.is_dir() {
        return Err(RiftError::NotFound(format!("World '{folder_name}' not found")));
    }
    std::fs::remove_dir_all(&world_dir)?;
    list_instance_worlds(paths, instance_id)
}

// ---------------------------------------------------------------------------
// Global Screenshots Gallery (across all instances)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotItem {
    pub id: String,
    pub instance_id: String,
    pub instance_name: String,
    pub instance_accent: String,
    pub instance_loader: ModLoader,
    pub mc_version: String,
    pub file_name: String,
    pub full_path: String,
    pub taken_at: String,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub is_favorite: bool,
}

/// Reads width and height quickly from PNG IHDR header (first 24 bytes).
fn read_png_dimensions(path: &Path) -> Option<(u32, u32)> {
    let mut file = File::open(path).ok()?;
    let mut header = [0u8; 24];
    file.read_exact(&mut header).ok()?;
    if &header[0..8] != b"\x89PNG\r\n\x1a\n" || &header[12..16] != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes([header[16], header[17], header[18], header[19]]);
    let height = u32::from_be_bytes([header[20], header[21], header[22], header[23]]);
    Some((width, height))
}

/// Parses Minecraft's default screenshot timestamp `YYYY-MM-DD_HH.MM.SS*.png` into RFC 3339.
pub fn parse_screenshot_timestamp(file_name: &str, fallback_mtime: Option<std::time::SystemTime>) -> String {
    if file_name.len() >= 19 {
        let prefix = &file_name[..19];
        if let Ok(naive) = NaiveDateTime::parse_from_str(prefix, "%Y-%m-%d_%H.%M.%S") {
            if let Some(local_dt) = Local.from_local_datetime(&naive).earliest() {
                return local_dt.with_timezone(&Utc).to_rfc3339();
            }
        }
    }
    if let Some(mtime) = fallback_mtime {
        let dt: DateTime<Utc> = mtime.into();
        return dt.to_rfc3339();
    }
    Utc::now().to_rfc3339()
}

pub fn list_all_screenshots(db: &Database, paths: &AppPaths) -> RiftResult<Vec<ScreenshotItem>> {
    let all_instances = instances::list_instances(db, paths)?;
    let favorites: HashSet<(String, String)> = db.with_conn(|conn| {
        let mut stmt = conn.prepare("SELECT instance_id, file_name FROM screenshot_favorites")?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        let mut set = HashSet::new();
        for item in rows {
            set.insert(item?);
        }
        Ok(set)
    })?;

    let mut items = Vec::new();
    for inst in all_instances {
        let shots_dir = paths.instance_dir(&inst.id).join("screenshots");
        if !shots_dir.is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&shots_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(file_name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if file_name.starts_with('.') {
                continue;
            }
            let lower = file_name.to_lowercase();
            if !(lower.ends_with(".png")
                || lower.ends_with(".jpg")
                || lower.ends_with(".jpeg")
                || lower.ends_with(".webp"))
            {
                continue;
            }

            let meta = entry.metadata().ok();
            let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let mtime = meta.and_then(|m| m.modified().ok());
            let taken_at = parse_screenshot_timestamp(&file_name, mtime);
            let (width, height) = if lower.ends_with(".png") {
                read_png_dimensions(&path)
                    .map(|(w, h)| (Some(w), Some(h)))
                    .unwrap_or((None, None))
            } else {
                (None, None)
            };
            let is_favorite = favorites.contains(&(inst.id.clone(), file_name.clone()));

            items.push(ScreenshotItem {
                id: format!("{}::{}", inst.id, file_name),
                instance_id: inst.id.clone(),
                instance_name: inst.name.clone(),
                instance_accent: inst.icon_accent.clone(),
                instance_loader: inst.loader.clone(),
                mc_version: inst.mc_version.clone(),
                file_name,
                full_path: path.to_string_lossy().to_string(),
                taken_at,
                size_bytes,
                width,
                height,
                is_favorite,
            });
        }
    }

    items.sort_by(|a, b| b.taken_at.cmp(&a.taken_at));
    Ok(items)
}

fn resolve_screenshot_path(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<PathBuf> {
    validate_single_segment(instance_id, "instance")?;
    validate_single_segment(file_name, "screenshot")?;
    Ok(paths
        .instance_dir(instance_id)
        .join("screenshots")
        .join(file_name))
}

pub fn read_screenshot_image(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<String> {
    let path = resolve_screenshot_path(paths, instance_id, file_name)?;
    if !path.is_file() {
        return Err(RiftError::NotFound(format!(
            "Screenshot '{file_name}' not found"
        )));
    }
    let meta = std::fs::metadata(&path)?;
    if meta.len() as usize > MAX_SCREENSHOT_BYTES {
        return Err(RiftError::Validation(
            "Screenshot file exceeds maximum preview size".to_string(),
        ));
    }
    let bytes = std::fs::read(&path)?;
    encode_png_or_image_data_url(file_name, &bytes).ok_or_else(|| {
        RiftError::Validation(format!("Unsupported screenshot image format '{file_name}'"))
    })
}

pub fn toggle_screenshot_favorite(
    db: &Database,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<bool> {
    validate_single_segment(instance_id, "instance")?;
    validate_single_segment(file_name, "screenshot")?;

    let now = Utc::now().to_rfc3339();
    db.with_conn(|conn| {
        let existing: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM screenshot_favorites WHERE instance_id = ?1 AND file_name = ?2",
                params![instance_id, file_name],
                |row| row.get(0),
            )
            .optional()?;
        if existing.is_some() {
            conn.execute(
                "DELETE FROM screenshot_favorites WHERE instance_id = ?1 AND file_name = ?2",
                params![instance_id, file_name],
            )?;
            Ok(false)
        } else {
            conn.execute(
                "INSERT INTO screenshot_favorites (instance_id, file_name, created_at) VALUES (?1, ?2, ?3)",
                params![instance_id, file_name, now],
            )?;
            Ok(true)
        }
    })
}

pub fn delete_screenshot(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<()> {
    let path = resolve_screenshot_path(paths, instance_id, file_name)?;
    if path.is_file() {
        std::fs::remove_file(&path)?;
    }
    db.with_conn(|conn| {
        conn.execute(
            "DELETE FROM screenshot_favorites WHERE instance_id = ?1 AND file_name = ?2",
            params![instance_id, file_name],
        )?;
        Ok(())
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instances::{CreateInstanceInput, ModLoader};
    use crate::RiftCore;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    pub(super) fn build_sample_level_dat() -> Vec<u8> {
        let mut nbt: Vec<u8> = Vec::new();
        let write_str = |buf: &mut Vec<u8>, s: &str| {
            buf.extend_from_slice(&(s.len() as u16).to_be_bytes());
            buf.extend_from_slice(s.as_bytes());
        };

        // Root Compound ""
        nbt.push(10);
        write_str(&mut nbt, "");
        // Data Compound
        nbt.push(10);
        write_str(&mut nbt, "Data");

        // LevelName
        nbt.push(8);
        write_str(&mut nbt, "LevelName");
        write_str(&mut nbt, "§aPine Survival");

        // GameType = 0 (survival)
        nbt.push(3);
        write_str(&mut nbt, "GameType");
        nbt.extend_from_slice(&0i32.to_be_bytes());

        // hardcore = 1
        nbt.push(1);
        write_str(&mut nbt, "hardcore");
        nbt.push(1);

        // allowCommands = 0
        nbt.push(1);
        write_str(&mut nbt, "allowCommands");
        nbt.push(0);

        // Difficulty = 3 (hard)
        nbt.push(1);
        write_str(&mut nbt, "Difficulty");
        nbt.push(3);

        // LastPlayed
        nbt.push(4);
        write_str(&mut nbt, "LastPlayed");
        nbt.extend_from_slice(&1_735_000_000_000i64.to_be_bytes());

        // Version Compound
        nbt.push(10);
        write_str(&mut nbt, "Version");
        nbt.push(8);
        write_str(&mut nbt, "Name");
        write_str(&mut nbt, "1.21.4");
        nbt.push(0); // end Version

        // WorldGenSettings Compound -> seed
        nbt.push(10);
        write_str(&mut nbt, "WorldGenSettings");
        nbt.push(4);
        write_str(&mut nbt, "seed");
        nbt.extend_from_slice(&42424242i64.to_be_bytes());
        nbt.push(0); // end WorldGenSettings

        nbt.push(0); // end Data
        nbt.push(0); // end Root

        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&nbt).unwrap();
        encoder.finish().unwrap()
    }

    fn minimal_png_bytes(width: u32, height: u32) -> Vec<u8> {
        let mut png = Vec::new();
        png.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        png.extend_from_slice(&13u32.to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&width.to_be_bytes());
        png.extend_from_slice(&height.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        png
    }

    #[test]
    fn strips_mc_formatting_and_reads_json_components() {
        assert_eq!(strip_mc_formatting("§bFaithful §l32x§r"), "Faithful 32x");
        let comp = serde_json::json!([
            { "text": "§6Clean " },
            { "text": "Textures", "extra": [{ "text": " v2" }] }
        ]);
        assert_eq!(extract_mc_text_component(&comp), "Clean Textures v2");
    }

    #[test]
    fn lists_worlds_parses_nbt_and_creates_backup_zip() {
        let root = std::env::temp_dir().join(format!("rift-worlds-test-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).unwrap();
        let world_dir = paths.instance_dir("inst1").join("saves").join("MyWorld");
        std::fs::create_dir_all(world_dir.join("datapacks")).unwrap();
        std::fs::write(world_dir.join("level.dat"), build_sample_level_dat()).unwrap();
        std::fs::write(world_dir.join("icon.png"), minimal_png_bytes(64, 64)).unwrap();
        std::fs::write(world_dir.join("datapacks").join("terralith.zip"), b"dp").unwrap();

        let worlds = list_instance_worlds(&paths, "inst1").unwrap();
        assert_eq!(worlds.len(), 1);
        let w = &worlds[0];
        assert_eq!(w.display_name, "Pine Survival");
        assert_eq!(w.game_type, "hardcore");
        assert!(w.hardcore);
        assert_eq!(w.difficulty.as_deref(), Some("hard"));
        assert_eq!(w.version_name.as_deref(), Some("1.21.4"));
        assert_eq!(w.seed.as_deref(), Some("42424242"));
        assert_eq!(w.datapack_count, 1);
        assert!(w.icon_data.as_deref().unwrap().starts_with("data:image/png;base64,"));

        let backup = backup_instance_world(&paths, "inst1", "MyWorld").unwrap();
        assert!(Path::new(&backup.backup_path).is_file());
        assert!(backup.size_bytes > 0);

        let after_del = delete_instance_world(&paths, "inst1", "MyWorld").unwrap();
        assert!(after_del.is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn manages_resourcepacks_shaderpacks_and_global_screenshots() {
        let root = std::env::temp_dir().join(format!("rift-content-test-{}", uuid::Uuid::new_v4()));
        let core = RiftCore::init(root.clone()).unwrap();
        let inst = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "Showcase Pack".to_string(),
                mc_version: "1.21.4".to_string(),
                loader: ModLoader::Fabric,
                loader_version: None,
                memory_mb: None,
                icon_accent: None,
                icon_data: None,
                description: None,
                companion_enabled: None,
                mc_options_mode: None,
            },
        )
        .unwrap();

        // Resource pack zip with pack.mcmeta & pack.png
        let rp_path = Path::new(&inst.path).join("resourcepacks").join("CozyUI.zip");
        {
            let file = File::create(&rp_path).unwrap();
            let mut zip = ZipWriter::new(file);
            let opts = SimpleFileOptions::default();
            zip.start_file("pack.mcmeta", opts).unwrap();
            zip.write_all(r#"{"pack":{"pack_format":46,"description":"§aWarm minimal UI"}}"#.as_bytes())
                .unwrap();
            zip.start_file("pack.png", opts).unwrap();
            zip.write_all(&minimal_png_bytes(64, 64)).unwrap();
            zip.finish().unwrap();
        }
        let rps = list_instance_resourcepacks(&core.paths, &inst.id).unwrap();
        assert_eq!(rps.len(), 1);
        assert_eq!(rps[0].description.as_deref(), Some("Warm minimal UI"));
        assert_eq!(rps[0].pack_format, Some(46));
        assert!(rps[0].icon_data.is_some());
        let rps_toggled = toggle_instance_resourcepack(&core.paths, &inst.id, "CozyUI.zip").unwrap();
        assert!(!rps_toggled[0].enabled);

        // Shader pack zip + sidecar config .txt
        let sp_dir = Path::new(&inst.path).join("shaderpacks");
        std::fs::write(sp_dir.join("ComplementaryUnbound.zip"), b"PK\x05\x06").unwrap();
        std::fs::write(sp_dir.join("ComplementaryUnbound.zip.txt"), b"SHADOW_QUALITY=2\n").unwrap();
        let sps = list_instance_shaderpacks(&core.paths, &inst.id).unwrap();
        assert_eq!(sps.len(), 1);
        assert!(sps[0].has_config);

        // Screenshots
        let shot_path = Path::new(&inst.path)
            .join("screenshots")
            .join("2026-11-29_18.45.10.png");
        std::fs::write(&shot_path, minimal_png_bytes(1920, 1080)).unwrap();

        let shots = list_all_screenshots(&core.db, &core.paths).unwrap();
        assert_eq!(shots.len(), 1);
        assert_eq!(shots[0].width, Some(1920));
        assert_eq!(shots[0].height, Some(1080));
        assert!(!shots[0].is_favorite);

        let fav = toggle_screenshot_favorite(&core.db, &inst.id, "2026-11-29_18.45.10.png").unwrap();
        assert!(fav);
        let data_url = read_screenshot_image(&core.paths, &inst.id, "2026-11-29_18.45.10.png").unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));

        delete_screenshot(&core.db, &core.paths, &inst.id, "2026-11-29_18.45.10.png").unwrap();
        assert!(list_all_screenshots(&core.db, &core.paths).unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn local_pack_replacements_clear_stale_modrinth_sources() {
        let root = std::env::temp_dir().join(format!("rift-local-packs-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).unwrap();
        let instance_dir = paths.instance_dir("test");
        let resourcepacks_dir = instance_dir.join("resourcepacks");
        let shaderpacks_dir = instance_dir.join("shaderpacks");
        std::fs::create_dir_all(&resourcepacks_dir).unwrap();
        std::fs::create_dir_all(&shaderpacks_dir).unwrap();

        for (dir, manifest_name, file_name) in [
            (
                &resourcepacks_dir,
                RESOURCEPACK_SOURCES_MANIFEST,
                "local-resource.zip",
            ),
            (
                &shaderpacks_dir,
                SHADERPACK_SOURCES_MANIFEST,
                "local-shader.zip",
            ),
        ] {
            std::fs::write(dir.join(file_name), b"old content").unwrap();
            let mut sources = std::collections::HashMap::new();
            sources.insert(
                file_name.to_string(),
                instances::ModSourceRecord {
                    source: "modrinth".to_string(),
                    project_id: "old-project".to_string(),
                    version_id: "old-version".to_string(),
                    slug: None,
                    title: Some("Old online pack".to_string()),
                    icon_url: None,
                },
            );
            write_pack_sources(dir, manifest_name, &sources).unwrap();
        }

        let local_resource = root.join("local-resource.zip");
        let local_shader = root.join("local-shader.zip");
        std::fs::write(&local_resource, b"local resource pack").unwrap();
        std::fs::write(&local_shader, b"local shader pack").unwrap();
        install_local_resourcepacks(
            &paths,
            "test",
            vec![local_resource.to_string_lossy().to_string()],
        )
        .unwrap();
        install_local_shaderpacks(
            &paths,
            "test",
            vec![local_shader.to_string_lossy().to_string()],
        )
        .unwrap();

        assert!(read_pack_sources(&resourcepacks_dir, RESOURCEPACK_SOURCES_MANIFEST).is_empty());
        assert!(read_pack_sources(&shaderpacks_dir, SHADERPACK_SOURCES_MANIFEST).is_empty());
        assert_eq!(std::fs::read(resourcepacks_dir.join("local-resource.zip")).unwrap(), b"local resource pack");
        assert_eq!(std::fs::read(shaderpacks_dir.join("local-shader.zip")).unwrap(), b"local shader pack");

        install_local_resourcepacks(
            &paths,
            "test",
            vec![resourcepacks_dir
                .join("local-resource.zip")
                .to_string_lossy()
                .to_string()],
        )
        .expect("selecting an installed resource pack should be a no-op");

        std::fs::write(resourcepacks_dir.join("blocked.zip.disabled"), b"disabled pack")
            .unwrap();
        let mut sources = std::collections::HashMap::new();
        sources.insert(
            "managed.zip".to_string(),
            instances::ModSourceRecord {
                source: "modrinth".to_string(),
                project_id: "managed-project".to_string(),
                version_id: "managed-version".to_string(),
                slug: None,
                title: None,
                icon_url: None,
            },
        );
        sources.insert(
            "blocked.zip".to_string(),
            instances::ModSourceRecord {
                source: "modrinth".to_string(),
                project_id: "blocked-project".to_string(),
                version_id: "blocked-version".to_string(),
                slug: None,
                title: None,
                icon_url: None,
            },
        );
        write_pack_sources(&resourcepacks_dir, RESOURCEPACK_SOURCES_MANIFEST, &sources).unwrap();
        let managed_local = root.join("managed.zip");
        let blocked_local = root.join("blocked.zip");
        std::fs::write(&managed_local, b"new local pack").unwrap();
        std::fs::write(&blocked_local, b"blocked local pack").unwrap();
        let partial_result = install_local_resourcepacks(
            &paths,
            "test",
            vec![
                managed_local.to_string_lossy().to_string(),
                blocked_local.to_string_lossy().to_string(),
            ],
        );
        assert!(matches!(partial_result, Err(RiftError::Validation(_))));
        assert_eq!(std::fs::read(resourcepacks_dir.join("managed.zip")).unwrap(), b"new local pack");
        let remaining_sources = read_pack_sources(&resourcepacks_dir, RESOURCEPACK_SOURCES_MANIFEST);
        assert!(!remaining_sources.contains_key("managed.zip"));
        assert!(remaining_sources.contains_key("blocked.zip"));
        assert_eq!(
            std::fs::read(resourcepacks_dir.join("blocked.zip.disabled")).unwrap(),
            b"disabled pack"
        );

        std::fs::remove_dir_all(root).unwrap();
    }
}
