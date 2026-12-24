use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use chrono::Utc;
use flate2::read::DeflateDecoder;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{RiftError, RiftResult};
use crate::mc_options::{self, McOptionsMode};
use crate::storage::{AppPaths, Database};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ModLoader {
    Vanilla,
    Fabric,
    NeoForge,
    Forge,
    Quilt,
}

impl ModLoader {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Vanilla => "vanilla",
            Self::Fabric => "fabric",
            Self::NeoForge => "neoforge",
            Self::Forge => "forge",
            Self::Quilt => "quilt",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value.to_lowercase().as_str() {
            "fabric" => Self::Fabric,
            "neoforge" => Self::NeoForge,
            "forge" => Self::Forge,
            "quilt" => Self::Quilt,
            _ => Self::Vanilla,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub name: String,
    pub mc_version: String,
    pub loader: ModLoader,
    pub loader_version: Option<String>,
    pub memory_mb: Option<u32>,
    pub jvm_args: Option<String>,
    pub java_path: Option<String>,
    pub window_width: Option<u32>,
    pub window_height: Option<u32>,
    pub fullscreen: bool,
    pub pre_launch_hook: Option<String>,
    pub post_exit_hook: Option<String>,
    pub env_vars: Option<String>,
    pub quick_play_server: Option<String>,
    pub close_on_launch: Option<bool>,
    pub icon_accent: String,
    pub icon_data: Option<String>,
    pub banner_preset: Option<String>,
    pub banner_data: Option<String>,
    pub description: Option<String>,
    pub description_html: Option<String>,
    pub is_favorite: bool,
    pub sort_order: Option<i64>,
    /// Reserved for the upcoming Rift Companion Mod integration.
    pub companion_enabled: bool,
    pub mc_options_mode: McOptionsMode,
    pub mc_options_applied: bool,
    pub modpack_source: Option<String>,
    pub modpack_project_id: Option<String>,
    pub modpack_version_id: Option<String>,
    pub modpack_version_name: Option<String>,
    pub playtime_seconds: i64,
    pub last_played_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInstanceInput {
    pub name: String,
    pub mc_version: String,
    pub loader: ModLoader,
    pub loader_version: Option<String>,
    pub memory_mb: Option<u32>,
    pub icon_accent: Option<String>,
    pub icon_data: Option<String>,
    pub description: Option<String>,
    pub companion_enabled: Option<bool>,
    #[serde(default)]
    pub mc_options_mode: Option<McOptionsMode>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstanceInput {
    pub id: String,
    pub name: String,
    pub mc_version: String,
    pub loader: ModLoader,
    #[serde(default)]
    pub loader_version: Option<String>,
    pub memory_mb: Option<u32>,
    pub jvm_args: Option<String>,
    #[serde(default)]
    pub java_path: Option<String>,
    #[serde(default)]
    pub window_width: Option<u32>,
    #[serde(default)]
    pub window_height: Option<u32>,
    #[serde(default)]
    pub fullscreen: Option<bool>,
    #[serde(default)]
    pub pre_launch_hook: Option<String>,
    #[serde(default)]
    pub post_exit_hook: Option<String>,
    #[serde(default)]
    pub env_vars: Option<String>,
    #[serde(default)]
    pub quick_play_server: Option<String>,
    #[serde(default)]
    pub close_on_launch: Option<bool>,
    pub icon_accent: String,
    pub icon_data: Option<String>,
    #[serde(default)]
    pub banner_preset: Option<String>,
    #[serde(default)]
    pub banner_data: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub description_html: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModSourceRecord {
    pub source: String,
    pub project_id: String,
    pub version_id: String,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub icon_url: Option<String>,
}

const MOD_SOURCES_MANIFEST: &str = ".rift-mods.json";

pub fn read_mod_sources(mods_dir: &Path) -> HashMap<String, ModSourceRecord> {
    let manifest_path = mods_dir.join(MOD_SOURCES_MANIFEST);
    let Ok(raw) = std::fs::read_to_string(manifest_path) else {
        return HashMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn write_mod_sources(
    mods_dir: &Path,
    sources: &HashMap<String, ModSourceRecord>,
) -> RiftResult<()> {
    let manifest_path = mods_dir.join(MOD_SOURCES_MANIFEST);
    let raw = serde_json::to_string_pretty(sources)?;
    std::fs::write(manifest_path, raw)?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledMod {
    pub file_name: String,
    pub display_name: String,
    pub mod_id: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub icon_data: Option<String>,
    pub icon_url: Option<String>,
    pub source: Option<String>,
    pub project_id: Option<String>,
    pub version_id: Option<String>,
    pub enabled: bool,
    pub size_bytes: u64,
}

const ACCENT_PALETTE: &[&str] = &[
    "#4ade80", "#60a5fa", "#f59e0b", "#f472b6", "#2dd4bf", "#e2e8f0",
];

fn row_to_instance(row: &rusqlite::Row<'_>, paths: &AppPaths) -> rusqlite::Result<Instance> {
    let id: String = row.get(0)?;
    let loader_str: String = row.get(3)?;
    let fullscreen_int: i64 = row.get(10)?;
    let is_favorite_int: i64 = row.get(17)?;
    let companion_int: i64 = row.get(18)?;
    let mc_options_mode_str: String = row.get(23)?;
    let mc_options_applied_int: i64 = row.get(24)?;
    let close_on_launch = row.get::<_, Option<i64>>(33)?.map(|v| v != 0);
    let sort_order: Option<i64> = row.get(34)?;
    let instance_path = paths.instance_dir(&id).to_string_lossy().to_string();

    Ok(Instance {
        id,
        name: row.get(1)?,
        mc_version: row.get(2)?,
        loader: ModLoader::parse(&loader_str),
        loader_version: row.get(4)?,
        memory_mb: row.get::<_, Option<i64>>(5)?.map(|v| v as u32),
        jvm_args: row.get(6)?,
        java_path: row.get(7)?,
        window_width: row.get::<_, Option<i64>>(8)?.map(|v| v as u32),
        window_height: row.get::<_, Option<i64>>(9)?.map(|v| v as u32),
        fullscreen: fullscreen_int != 0,
        pre_launch_hook: row.get(11)?,
        post_exit_hook: row.get(12)?,
        env_vars: row.get(13)?,
        quick_play_server: row.get(32)?,
        close_on_launch,
        icon_accent: row.get(14)?,
        icon_data: row.get(15)?,
        banner_preset: row.get(29)?,
        banner_data: row.get(30)?,
        description: row.get(16)?,
        description_html: row.get(31)?,
        is_favorite: is_favorite_int != 0,
        sort_order,
        companion_enabled: companion_int != 0,
        mc_options_mode: McOptionsMode::parse(&mc_options_mode_str),
        mc_options_applied: mc_options_applied_int != 0,
        modpack_project_id: row.get(25)?,
        modpack_version_id: row.get(26)?,
        modpack_version_name: row.get(27)?,
        modpack_source: row.get(28)?,
        playtime_seconds: row.get(19)?,
        last_played_at: row.get(20)?,
        created_at: row.get(21)?,
        updated_at: row.get(22)?,
        path: instance_path,
    })
}

const INSTANCE_SELECT: &str = "SELECT id, name, mc_version, loader, loader_version, memory_mb, jvm_args,
        java_path, window_width, window_height, fullscreen, pre_launch_hook, post_exit_hook, env_vars,
        icon_accent, icon_data, description, is_favorite, companion_enabled, playtime_seconds,
        last_played_at, created_at, updated_at, mc_options_mode, mc_options_applied,
        modpack_project_id, modpack_version_id, modpack_version_name, modpack_source,
        banner_preset, banner_data, description_html, quick_play_server, close_on_launch, sort_order
 FROM instances";

pub fn list_instances(db: &Database, paths: &AppPaths) -> RiftResult<Vec<Instance>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(&format!(
            "{INSTANCE_SELECT} ORDER BY CASE WHEN sort_order IS NOT NULL THEN 0 ELSE 1 END, sort_order ASC, is_favorite DESC, COALESCE(last_played_at, created_at) DESC"
        ))?;

        let rows = stmt.query_map([], |row| row_to_instance(row, paths))?;
        let mut result = Vec::new();
        for item in rows {
            result.push(item?);
        }
        Ok(result)
    })
}

pub fn get_instance(db: &Database, paths: &AppPaths, id: &str) -> RiftResult<Instance> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(&format!("{INSTANCE_SELECT} WHERE id = ?1"))?;

        stmt.query_row(params![id], |row| row_to_instance(row, paths))
            .optional()?
            .ok_or_else(|| RiftError::NotFound(format!("Instance '{id}' not found")))
    })
}

pub(crate) fn ensure_instance_dirs(dir: &Path) -> RiftResult<()> {
    for sub in [
        "mods",
        "saves",
        "resourcepacks",
        "shaderpacks",
        "screenshots",
        "config",
        "logs",
    ] {
        std::fs::create_dir_all(dir.join(sub))?;
    }
    Ok(())
}

pub fn set_instance_modpack_meta(
    db: &Database,
    paths: &AppPaths,
    id: &str,
    source: Option<&str>,
    project_id: Option<&str>,
    version_id: Option<&str>,
    version_name: Option<&str>,
) -> RiftResult<Instance> {
    let now = Utc::now().to_rfc3339();
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE instances
             SET modpack_source = ?1, modpack_project_id = ?2, modpack_version_id = ?3, modpack_version_name = ?4, updated_at = ?5
             WHERE id = ?6",
            params![source, project_id, version_id, version_name, now, id],
        )?;
        Ok(())
    })?;
    get_instance(db, paths, id)
}

pub fn create_instance(
    db: &Database,
    paths: &AppPaths,
    input: CreateInstanceInput,
) -> RiftResult<Instance> {
    create_instance_with_id(db, paths, Uuid::new_v4().to_string(), input)
}

pub fn create_instance_with_id(
    db: &Database,
    paths: &AppPaths,
    id: String,
    input: CreateInstanceInput,
) -> RiftResult<Instance> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(RiftError::Validation(
            "instance name cannot be empty".to_string(),
        ));
    }

    let mc_version = input.mc_version.trim().to_string();
    if mc_version.is_empty() {
        return Err(RiftError::Validation(
            "specify a Minecraft version".to_string(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    let accent = input.icon_accent.unwrap_or_else(|| {
        let idx = (name.bytes().fold(0usize, |acc, b| acc.wrapping_add(b as usize)))
            % ACCENT_PALETTE.len();
        ACCENT_PALETTE[idx].to_string()
    });
    let loader_version = input
        .loader_version
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let icon_data = input.icon_data.filter(|s| !s.trim().is_empty());
    let description = input
        .description
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let companion_enabled = input.companion_enabled.unwrap_or(false);
    let mc_options_mode = match input.mc_options_mode {
        Some(mode) => mode,
        None => mc_options::load_global_preset(db)
            .map(|p| p.default_mode)
            .unwrap_or(McOptionsMode::Once),
    };

    let dir = paths.instance_dir(&id);
    ensure_instance_dirs(&dir)?;

    let mc_options_applied =
        mc_options::apply_preset_on_instance_created(db, &dir, mc_options_mode)?;

    db.with_conn(|conn| {
        let next_sort_order: Option<i64> = conn.query_row(
            "SELECT CASE WHEN EXISTS (SELECT 1 FROM instances WHERE sort_order IS NOT NULL)
                    THEN COALESCE(MIN(sort_order), 0) - 1
                    ELSE NULL
             END FROM instances",
            [],
            |row| row.get(0),
        )?;
        conn.execute(
            "INSERT INTO instances (
                id, name, mc_version, loader, loader_version, memory_mb, jvm_args,
                java_path, window_width, window_height, fullscreen, pre_launch_hook, post_exit_hook, env_vars,
                icon_accent, icon_data, description, is_favorite, sort_order, companion_enabled,
                mc_options_mode, mc_options_applied,
                playtime_seconds, last_played_at, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, ?7, ?8, ?9, 0, ?10, ?11, ?12, ?13, 0, NULL, ?14, ?15)",
            params![
                id,
                name,
                mc_version,
                input.loader.as_str(),
                loader_version,
                input.memory_mb.map(i64::from),
                accent,
                icon_data,
                description,
                next_sort_order,
                if companion_enabled { 1 } else { 0 },
                mc_options_mode.as_str(),
                if mc_options_applied { 1 } else { 0 },
                now,
                now
            ],
        )?;
        Ok(())
    })?;

    get_instance(db, paths, &id)
}

fn opt_trimmed(val: Option<String>) -> Option<String> {
    val.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

pub fn update_instance(
    db: &Database,
    paths: &AppPaths,
    input: UpdateInstanceInput,
) -> RiftResult<Instance> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(RiftError::Validation(
            "instance name cannot be empty".to_string(),
        ));
    }

    let mc_version = input.mc_version.trim().to_string();
    if mc_version.is_empty() {
        return Err(RiftError::Validation(
            "specify a Minecraft version".to_string(),
        ));
    }

    let existing = get_instance(db, paths, &input.id)?;
    let loader_version = match input.loader_version {
        Some(v) => opt_trimmed(Some(v)),
        None if existing.loader == input.loader && existing.mc_version == mc_version => {
            existing.loader_version
        }
        None => None,
    };

    let jvm_args = opt_trimmed(input.jvm_args);
    let java_path = opt_trimmed(input.java_path);
    let pre_launch_hook = opt_trimmed(input.pre_launch_hook);
    let post_exit_hook = opt_trimmed(input.post_exit_hook);
    let env_vars = opt_trimmed(input.env_vars);
    let quick_play_server = opt_trimmed(input.quick_play_server);
    let close_on_launch = input.close_on_launch.map(|v| if v { 1i64 } else { 0i64 });
    let icon_data = input.icon_data.filter(|s| !s.trim().is_empty());
    let banner_preset = opt_trimmed(input.banner_preset);
    let banner_data = input.banner_data.filter(|s| !s.trim().is_empty());
    let description = opt_trimmed(input.description);
    let description_html = if description.is_some() {
        opt_trimmed(input.description_html)
    } else {
        None
    };
    let fullscreen = input.fullscreen.unwrap_or(existing.fullscreen);
    let window_width = input.window_width.filter(|&v| v >= 320 && v <= 7680);
    let window_height = input.window_height.filter(|&v| v >= 240 && v <= 4320);
    let now = Utc::now().to_rfc3339();

    let updated = db.with_conn(|conn| {
        let count = conn.execute(
            "UPDATE instances
             SET name = ?1, mc_version = ?2, loader = ?3, loader_version = ?4, memory_mb = ?5,
                 jvm_args = ?6, java_path = ?7, window_width = ?8, window_height = ?9, fullscreen = ?10,
                 pre_launch_hook = ?11, post_exit_hook = ?12, env_vars = ?13,
                 quick_play_server = ?14, close_on_launch = ?15,
                 icon_accent = ?16, icon_data = ?17, banner_preset = ?18, banner_data = ?19,
                 description = ?20, description_html = ?21, updated_at = ?22
             WHERE id = ?23",
            params![
                name,
                mc_version,
                input.loader.as_str(),
                loader_version,
                input.memory_mb.map(|v| i64::from(v.clamp(512, 131072))),
                jvm_args,
                java_path,
                window_width.map(i64::from),
                window_height.map(i64::from),
                if fullscreen { 1 } else { 0 },
                pre_launch_hook,
                post_exit_hook,
                env_vars,
                quick_play_server,
                close_on_launch,
                input.icon_accent,
                icon_data,
                banner_preset,
                banner_data,
                description,
                description_html,
                now,
                input.id
            ],
        )?;
        Ok(count)
    })?;

    if updated == 0 {
        return Err(RiftError::NotFound(format!(
            "Instance '{}' not found",
            input.id
        )));
    }

    get_instance(db, paths, &input.id)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    if !src.exists() {
        return Ok(());
    }
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        // Skip runtime logs/crash-reports when duplicating an instance
        if name_str == "logs" || name_str == "crash-reports" {
            continue;
        }
        let src_path = entry.path();
        let dst_path = dst.join(&name);
        if src_path.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if src_path.is_file() {
            std::fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

pub fn duplicate_instance(
    db: &Database,
    paths: &AppPaths,
    source_id: &str,
) -> RiftResult<Instance> {
    let source = get_instance(db, paths, source_id)?;
    let existing = list_instances(db, paths)?;

    let base_copy = format!("{} (copy)", source.name);
    let mut candidate = base_copy.clone();
    let mut counter = 2usize;
    while existing.iter().any(|i| i.name == candidate) {
        candidate = format!("{} (copy {})", source.name, counter);
        counter += 1;
    }

    let new_id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let src_dir = paths.instance_dir(source_id);
    let dst_dir = paths.instance_dir(&new_id);
    copy_dir_recursive(&src_dir, &dst_dir)?;
    ensure_instance_dirs(&dst_dir)?;

    db.with_conn(|conn| {
        let next_sort_order: Option<i64> = conn.query_row(
            "SELECT CASE WHEN EXISTS (SELECT 1 FROM instances WHERE sort_order IS NOT NULL)
                    THEN COALESCE(MIN(sort_order), 0) - 1
                    ELSE NULL
             END FROM instances",
            [],
            |row| row.get(0),
        )?;
        conn.execute(
            "INSERT INTO instances (
                id, name, mc_version, loader, loader_version, memory_mb, jvm_args,
                java_path, window_width, window_height, fullscreen, pre_launch_hook, post_exit_hook, env_vars,
                quick_play_server, close_on_launch,
                icon_accent, icon_data, banner_preset, banner_data, description, description_html,
                is_favorite, sort_order, companion_enabled,
                mc_options_mode, mc_options_applied,
                modpack_source, modpack_project_id, modpack_version_id, modpack_version_name,
                playtime_seconds, last_played_at, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 0, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, 0, NULL, ?31, ?32)",
            params![
                new_id,
                candidate,
                source.mc_version,
                source.loader.as_str(),
                source.loader_version,
                source.memory_mb.map(i64::from),
                source.jvm_args,
                source.java_path,
                source.window_width.map(i64::from),
                source.window_height.map(i64::from),
                if source.fullscreen { 1 } else { 0 },
                source.pre_launch_hook,
                source.post_exit_hook,
                source.env_vars,
                source.quick_play_server,
                source.close_on_launch.map(|v| if v { 1i64 } else { 0i64 }),
                source.icon_accent,
                source.icon_data,
                source.banner_preset,
                source.banner_data,
                source.description,
                source.description_html,
                next_sort_order,
                if source.companion_enabled { 1 } else { 0 },
                source.mc_options_mode.as_str(),
                if source.mc_options_applied { 1 } else { 0 },
                source.modpack_source,
                source.modpack_project_id,
                source.modpack_version_id,
                source.modpack_version_name,
                now,
                now
            ],
        )?;
        Ok(())
    })?;

    get_instance(db, paths, &new_id)
}

pub fn toggle_favorite(db: &Database, paths: &AppPaths, id: &str) -> RiftResult<Instance> {
    let now = Utc::now().to_rfc3339();
    let updated = db.with_conn(|conn| {
        let count = conn.execute(
            "UPDATE instances
             SET is_favorite = CASE WHEN is_favorite = 0 THEN 1 ELSE 0 END,
                 updated_at = ?1
             WHERE id = ?2",
            params![now, id],
        )?;
        Ok(count)
    })?;

    if updated == 0 {
        return Err(RiftError::NotFound(format!("Instance '{id}' not found")));
    }

    get_instance(db, paths, id)
}

pub fn reorder_instances(
    db: &Database,
    paths: &AppPaths,
    ordered_ids: &[String],
) -> RiftResult<Vec<Instance>> {
    if ordered_ids.is_empty() {
        return list_instances(db, paths);
    }

    let current = list_instances(db, paths)?;
    let existing_ids: HashSet<String> = current.iter().map(|i| i.id.clone()).collect();
    let mut final_order: Vec<String> = Vec::with_capacity(current.len());
    let mut seen: HashSet<String> = HashSet::with_capacity(current.len());

    for id in ordered_ids {
        if existing_ids.contains(id) && seen.insert(id.clone()) {
            final_order.push(id.clone());
        }
    }
    for inst in &current {
        if seen.insert(inst.id.clone()) {
            final_order.push(inst.id.clone());
        }
    }

    db.with_conn(|conn| {
        let tx = conn.unchecked_transaction()?;
        {
            let mut stmt = tx.prepare("UPDATE instances SET sort_order = ?1 WHERE id = ?2")?;
            for (idx, id) in final_order.iter().enumerate() {
                stmt.execute(params![idx as i64, id])?;
            }
        }
        tx.commit()?;
        Ok(())
    })?;

    list_instances(db, paths)
}

pub fn delete_instance(db: &Database, paths: &AppPaths, id: &str) -> RiftResult<()> {
    let deleted = db.with_conn(|conn| {
        let count = conn.execute("DELETE FROM instances WHERE id = ?1", params![id])?;
        Ok(count)
    })?;

    if deleted == 0 {
        return Err(RiftError::NotFound(format!("Instance '{id}' not found")));
    }

    let dir = paths.instance_dir(id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// Minimal ZIP central-directory reader for .jar mod metadata & icon extraction
// ---------------------------------------------------------------------------

struct ZipEntryMeta {
    name: String,
    compression_method: u16,
    compressed_size: u32,
    uncompressed_size: u32,
    local_header_offset: u32,
}

fn read_le_u16(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

fn read_le_u32(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

fn read_zip_directory(file: &mut File) -> Option<Vec<ZipEntryMeta>> {
    let file_len = file.metadata().ok()?.len();
    if file_len < 22 {
        return None;
    }

    let tail_len = file_len.min(65_557) as usize;
    file.seek(SeekFrom::End(-(tail_len as i64))).ok()?;
    let mut tail = vec![0u8; tail_len];
    file.read_exact(&mut tail).ok()?;

    // Locate End of Central Directory signature 0x06054b50 from the end
    let mut eocd_pos = None;
    for i in (0..=tail_len.saturating_sub(22)).rev() {
        if tail[i] == 0x50 && tail[i + 1] == 0x4b && tail[i + 2] == 0x05 && tail[i + 3] == 0x06 {
            eocd_pos = Some(i);
            break;
        }
    }
    let eocd_idx = eocd_pos?;
    let total_entries = read_le_u16(&tail, eocd_idx + 10) as usize;
    let cd_size = read_le_u32(&tail, eocd_idx + 12) as usize;
    let cd_offset = read_le_u32(&tail, eocd_idx + 16) as u64;

    if cd_offset + (cd_size as u64) > file_len || cd_size > 8 * 1024 * 1024 {
        return None;
    }

    file.seek(SeekFrom::Start(cd_offset)).ok()?;
    let mut cd = vec![0u8; cd_size];
    file.read_exact(&mut cd).ok()?;

    let mut entries = Vec::with_capacity(total_entries.min(4096));
    let mut cursor = 0usize;
    while cursor + 46 <= cd.len() {
        if cd[cursor] != 0x50
            || cd[cursor + 1] != 0x4b
            || cd[cursor + 2] != 0x01
            || cd[cursor + 3] != 0x02
        {
            break;
        }
        let compression_method = read_le_u16(&cd, cursor + 10);
        let compressed_size = read_le_u32(&cd, cursor + 20);
        let uncompressed_size = read_le_u32(&cd, cursor + 24);
        let name_len = read_le_u16(&cd, cursor + 28) as usize;
        let extra_len = read_le_u16(&cd, cursor + 30) as usize;
        let comment_len = read_le_u16(&cd, cursor + 32) as usize;
        let local_header_offset = read_le_u32(&cd, cursor + 42);

        let name_start = cursor + 46;
        let name_end = name_start + name_len;
        if name_end > cd.len() {
            break;
        }
        let name = String::from_utf8_lossy(&cd[name_start..name_end]).to_string();
        entries.push(ZipEntryMeta {
            name,
            compression_method,
            compressed_size,
            uncompressed_size,
            local_header_offset,
        });

        cursor = name_end + extra_len + comment_len;
    }

    Some(entries)
}

fn read_zip_entry(file: &mut File, entry: &ZipEntryMeta, max_bytes: usize) -> Option<Vec<u8>> {
    if entry.uncompressed_size as usize > max_bytes || entry.compressed_size as usize > max_bytes {
        return None;
    }
    file.seek(SeekFrom::Start(entry.local_header_offset as u64)).ok()?;
    let mut lfh = [0u8; 30];
    file.read_exact(&mut lfh).ok()?;
    if lfh[0] != 0x50 || lfh[1] != 0x4b || lfh[2] != 0x03 || lfh[3] != 0x04 {
        return None;
    }
    let name_len = read_le_u16(&lfh, 26) as u64;
    let extra_len = read_le_u16(&lfh, 28) as u64;
    file.seek(SeekFrom::Current((name_len + extra_len) as i64)).ok()?;

    let mut compressed = vec![0u8; entry.compressed_size as usize];
    file.read_exact(&mut compressed).ok()?;

    match entry.compression_method {
        0 => Some(compressed),
        8 => {
            let mut decoder = DeflateDecoder::new(&compressed[..]);
            let mut out = Vec::with_capacity(entry.uncompressed_size.min(max_bytes as u32) as usize);
            let mut limited = (&mut decoder).take(max_bytes as u64);
            limited.read_to_end(&mut out).ok()?;
            Some(out)
        }
        _ => None,
    }
}

struct ParsedModMeta {
    display_name: Option<String>,
    mod_id: Option<String>,
    version: Option<String>,
    description: Option<String>,
    icon_data: Option<String>,
}

fn encode_icon_data_url(path_in_jar: &str, bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return None;
    }
    let lower = path_in_jar.to_lowercase();
    let mime = if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else {
        return None;
    };
    Some(format!("data:{mime};base64,{}", BASE64_STANDARD.encode(bytes)))
}

fn read_icon_from_jar(
    file: &mut File,
    entries: &[ZipEntryMeta],
    icon_path: &str,
) -> Option<String> {
    let clean = icon_path.trim().trim_start_matches("./").trim_start_matches('/');
    if clean.is_empty() {
        return None;
    }
    let entry = entries
        .iter()
        .find(|e| e.name == clean || e.name.eq_ignore_ascii_case(clean))?;
    let bytes = read_zip_entry(file, entry, 512 * 1024)?;
    encode_icon_data_url(&entry.name, &bytes)
}

fn parse_manifest_impl_version(manifest_text: &str) -> Option<String> {
    for line in manifest_text.lines() {
        if let Some(rest) = line.strip_prefix("Implementation-Version:") {
            let val = rest.trim();
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn extract_jar_metadata(jar_path: &Path) -> ParsedModMeta {
    let empty = ParsedModMeta {
        display_name: None,
        mod_id: None,
        version: None,
        description: None,
        icon_data: None,
    };

    let Ok(mut file) = File::open(jar_path) else {
        return empty;
    };
    let Some(entries) = read_zip_directory(&mut file) else {
        return empty;
    };

    // 1. Fabric: fabric.mod.json
    if let Some(entry) = entries.iter().find(|e| e.name == "fabric.mod.json") {
        if let Some(raw) = read_zip_entry(&mut file, entry, 512 * 1024) {
            if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&raw) {
                let display_name = json
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let mod_id = json
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let version = json
                    .get("version")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let description = json
                    .get("description")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());

                let icon_path = match json.get("icon") {
                    Some(serde_json::Value::String(s)) => Some(s.clone()),
                    Some(serde_json::Value::Object(map)) => map
                        .iter()
                        .filter_map(|(k, v)| Some((k.parse::<u32>().unwrap_or(0), v.as_str()?)))
                        .max_by_key(|(k, _)| *k)
                        .map(|(_, p)| p.to_string()),
                    _ => None,
                };
                let icon_data = icon_path
                    .as_deref()
                    .and_then(|p| read_icon_from_jar(&mut file, &entries, p));

                return ParsedModMeta {
                    display_name,
                    mod_id,
                    version,
                    description,
                    icon_data,
                };
            }
        }
    }

    // 2. Quilt: quilt.mod.json
    if let Some(entry) = entries.iter().find(|e| e.name == "quilt.mod.json") {
        if let Some(raw) = read_zip_entry(&mut file, entry, 512 * 1024) {
            if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&raw) {
                if let Some(ql) = json.get("quilt_loader") {
                    let meta = ql.get("metadata");
                    let display_name = meta
                        .and_then(|m| m.get("name"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    let mod_id = ql
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    let version = ql
                        .get("version")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    let description = meta
                        .and_then(|m| m.get("description"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    let icon_path = meta.and_then(|m| m.get("icon")).and_then(|v| v.as_str());
                    let icon_data =
                        icon_path.and_then(|p| read_icon_from_jar(&mut file, &entries, p));

                    return ParsedModMeta {
                        display_name,
                        mod_id,
                        version,
                        description,
                        icon_data,
                    };
                }
            }
        }
    }

    // 3. NeoForge / Forge: META-INF/neoforge.mods.toml or META-INF/mods.toml
    for toml_name in ["META-INF/neoforge.mods.toml", "META-INF/mods.toml"] {
        if let Some(entry) = entries.iter().find(|e| e.name == toml_name) {
            if let Some(raw) = read_zip_entry(&mut file, entry, 512 * 1024) {
                if let Ok(text) = std::str::from_utf8(&raw) {
                    if let Ok(parsed) = toml::from_str::<toml::Value>(text) {
                        let root_logo = parsed
                            .get("logoFile")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string());
                        if let Some(first_mod) = parsed
                            .get("mods")
                            .and_then(|v| v.as_array())
                            .and_then(|arr| arr.first())
                        {
                            let display_name = first_mod
                                .get("displayName")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty());
                            let mod_id = first_mod
                                .get("modId")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty());
                            let mut version = first_mod
                                .get("version")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty());
                            if version.as_deref() == Some("${file.jarVersion}") {
                                version = entries
                                    .iter()
                                    .find(|e| e.name == "META-INF/MANIFEST.MF")
                                    .and_then(|m| read_zip_entry(&mut file, m, 64 * 1024))
                                    .and_then(|b| String::from_utf8(b).ok())
                                    .and_then(|s| parse_manifest_impl_version(&s));
                            }
                            let description = first_mod
                                .get("description")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty());
                            let logo = first_mod
                                .get("logoFile")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                                .or(root_logo);
                            let icon_data = logo
                                .as_deref()
                                .and_then(|p| read_icon_from_jar(&mut file, &entries, p));

                            return ParsedModMeta {
                                display_name,
                                mod_id,
                                version,
                                description,
                                icon_data,
                            };
                        }
                    }
                }
            }
        }
    }

    empty
}

pub fn list_instance_mods(paths: &AppPaths, instance_id: &str) -> RiftResult<Vec<InstalledMod>> {
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    if !mods_dir.exists() {
        return Ok(Vec::new());
    }

    let sources = read_mod_sources(&mods_dir);
    let mut mods = Vec::new();
    for entry in std::fs::read_dir(&mods_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };

        let (enabled, base_name, canonical_name) =
            if let Some(stripped) = file_name.strip_suffix(".jar.disabled") {
                (false, stripped, format!("{stripped}.jar"))
            } else if let Some(stripped) = file_name.strip_suffix(".jar") {
                (true, stripped, file_name.clone())
            } else {
                continue;
            };

        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let fallback_name = base_name.replace(['_', '-'], " ");
        let parsed = extract_jar_metadata(&path);
        let source_meta = sources.get(&canonical_name);

        mods.push(InstalledMod {
            file_name,
            display_name: parsed
                .display_name
                .or_else(|| source_meta.and_then(|s| s.title.clone()))
                .unwrap_or(fallback_name),
            mod_id: parsed.mod_id,
            version: parsed.version,
            description: parsed.description,
            icon_data: parsed.icon_data,
            icon_url: source_meta.and_then(|s| s.icon_url.clone()),
            source: source_meta.map(|s| s.source.clone()),
            project_id: source_meta.map(|s| s.project_id.clone()),
            version_id: source_meta.map(|s| s.version_id.clone()),
            enabled,
            size_bytes,
        });
    }

    mods.sort_by(|a, b| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()));
    Ok(mods)
}

fn validate_mod_file_name(file_name: &str) -> RiftResult<()> {
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains("..")
    {
        return Err(RiftError::Validation("invalid mod file name".to_string()));
    }
    Ok(())
}

pub fn toggle_instance_mod(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<Vec<InstalledMod>> {
    validate_mod_file_name(file_name)?;

    let mods_dir = paths.instance_dir(instance_id).join("mods");
    let source = mods_dir.join(file_name);
    if !source.exists() {
        return Err(RiftError::NotFound(format!("Mod '{file_name}' not found")));
    }

    let target_name = if let Some(stripped) = file_name.strip_suffix(".jar.disabled") {
        format!("{stripped}.jar")
    } else if file_name.ends_with(".jar") {
        format!("{file_name}.disabled")
    } else {
        return Err(RiftError::Validation("expected a .jar file".to_string()));
    };

    let target = mods_dir.join(target_name);
    if target.exists() {
        return Err(RiftError::Validation(format!(
            "cannot toggle mod '{file_name}' because its counterpart already exists"
        )));
    }

    std::fs::rename(&source, target)?;
    list_instance_mods(paths, instance_id)
}

pub fn set_instance_mods_enabled(
    paths: &AppPaths,
    instance_id: &str,
    file_names: Vec<String>,
    enabled: bool,
) -> RiftResult<Vec<InstalledMod>> {
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    let mut renames = Vec::new();
    let mut seen_names = HashSet::new();
    for file_name in file_names {
        validate_mod_file_name(&file_name)?;
        if !seen_names.insert(file_name.clone()) {
            continue;
        }
        let source = mods_dir.join(&file_name);
        if !source.exists() {
            continue;
        }
        let target_name = if enabled {
            file_name
                .strip_suffix(".jar.disabled")
                .map(|stripped| format!("{stripped}.jar"))
        } else if file_name.ends_with(".jar") {
            Some(format!("{file_name}.disabled"))
        } else {
            None
        };
        if let Some(target) = target_name {
            if target != file_name {
                let target_path = mods_dir.join(&target);
                if target_path.exists() {
                    return Err(RiftError::Validation(format!(
                        "cannot toggle mod '{file_name}' because its counterpart already exists"
                    )));
                }
                renames.push((source, target_path));
            }
        }
    }

    for (source, target) in renames {
        std::fs::rename(source, target)?;
    }

    list_instance_mods(paths, instance_id)
}

/// Returns false when the selected file is already installed at the destination.
pub(crate) fn copy_local_content_file(src: &Path, dir: &Path, name: &str) -> RiftResult<bool> {
    let dest = dir.join(name);
    if dest.exists() && src.canonicalize()? == dest.canonicalize()? {
        return Ok(false);
    }

    let counterpart = match name.strip_suffix(".disabled") {
        Some(enabled) => dir.join(enabled),
        None => dir.join(format!("{name}.disabled")),
    };
    if counterpart.exists() {
        return Err(RiftError::Validation(format!(
            "cannot install '{name}' because its enabled or disabled counterpart already exists"
        )));
    }

    // Only replace the installed file after the entire copy succeeds.
    let staged = dir.join(format!(".rift-{}.part", Uuid::new_v4()));
    let result = std::fs::copy(src, &staged).and_then(|_| std::fs::rename(&staged, &dest));
    if let Err(error) = result {
        let _ = std::fs::remove_file(&staged);
        return Err(error.into());
    }
    Ok(true)
}

pub fn install_instance_mods(
    paths: &AppPaths,
    instance_id: &str,
    file_paths: Vec<String>,
) -> RiftResult<Vec<InstalledMod>> {
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    std::fs::create_dir_all(&mods_dir)?;

    let mut installed_any = false;
    let _install_guard = crate::modrinth::try_local_install_lock(&mods_dir)?;
    let mut sources = read_mod_sources(&mods_dir);
    for raw in file_paths {
        let src = Path::new(&raw);
        if !src.is_file() {
            continue;
        }
        let Some(file_name) = src.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let lower = file_name.to_lowercase();
        if !lower.ends_with(".jar") && !lower.ends_with(".jar.disabled") {
            continue;
        }
        if copy_local_content_file(src, &mods_dir, file_name)? {
            let canonical_name = file_name.strip_suffix(".disabled").unwrap_or(file_name);
            if sources.remove(canonical_name).is_some() {
                write_mod_sources(&mods_dir, &sources)?;
            }
        }
        installed_any = true;
    }

    if !installed_any {
        return Err(RiftError::Validation(
            "drop or select valid .jar mod files".to_string(),
        ));
    }

    list_instance_mods(paths, instance_id)
}

pub fn delete_instance_mod(
    paths: &AppPaths,
    instance_id: &str,
    file_name: &str,
) -> RiftResult<Vec<InstalledMod>> {
    validate_mod_file_name(file_name)?;
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    let target = mods_dir.join(file_name);
    if !target.exists() {
        return Err(RiftError::NotFound(format!("Mod '{file_name}' not found")));
    }
    std::fs::remove_file(target)?;

    let canonical = file_name.strip_suffix(".disabled").unwrap_or(file_name);
    let mut sources = read_mod_sources(&mods_dir);
    if sources.remove(canonical).is_some() {
        let _ = write_mod_sources(&mods_dir, &sources);
    }

    list_instance_mods(paths, instance_id)
}

pub fn delete_instance_mods(
    paths: &AppPaths,
    instance_id: &str,
    file_names: Vec<String>,
) -> RiftResult<Vec<InstalledMod>> {
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    let mut sources = read_mod_sources(&mods_dir);
    let mut sources_changed = false;

    for file_name in file_names {
        validate_mod_file_name(&file_name)?;
        let target = mods_dir.join(&file_name);
        if target.exists() {
            std::fs::remove_file(target)?;
        }
        let canonical = file_name.strip_suffix(".disabled").unwrap_or(&file_name);
        if sources.remove(canonical).is_some() {
            sources_changed = true;
        }
    }

    if sources_changed {
        let _ = write_mod_sources(&mods_dir, &sources);
    }

    list_instance_mods(paths, instance_id)
}

pub fn record_instance_launch(db: &Database, id: &str) -> RiftResult<()> {
    let now = Utc::now().to_rfc3339();
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE instances SET last_played_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    })
}

pub fn record_instance_playtime(db: &Database, id: &str, delta_seconds: i64) -> RiftResult<()> {
    if delta_seconds <= 0 {
        return Ok(());
    }
    let now = Utc::now().to_rfc3339();
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE instances
             SET playtime_seconds = playtime_seconds + ?1,
                 last_played_at = ?2,
                 updated_at = ?2
             WHERE id = ?3",
            params![delta_seconds, now, id],
        )?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mod_toggle_preserves_files_when_counterpart_exists() {
        let root = std::env::temp_dir().join(format!("rift-mod-toggle-{}", Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).expect("create app paths");
        let mods_dir = paths.instance_dir("test").join("mods");
        std::fs::create_dir_all(&mods_dir).expect("create mods directory");
        std::fs::write(mods_dir.join("a.jar"), b"active a").expect("write active a");
        std::fs::write(mods_dir.join("b.jar"), b"active b").expect("write active b");
        std::fs::write(mods_dir.join("b.jar.disabled"), b"disabled b")
            .expect("write disabled b");

        let result = set_instance_mods_enabled(
            &paths,
            "test",
            vec!["a.jar".to_string(), "b.jar".to_string()],
            false,
        );

        assert!(matches!(result, Err(RiftError::Validation(_))));
        assert_eq!(std::fs::read(mods_dir.join("a.jar")).unwrap(), b"active a");
        assert!(!mods_dir.join("a.jar.disabled").exists());
        assert_eq!(std::fs::read(mods_dir.join("b.jar")).unwrap(), b"active b");
        assert_eq!(
            std::fs::read(mods_dir.join("b.jar.disabled")).unwrap(),
            b"disabled b"
        );

        std::fs::remove_file(mods_dir.join("b.jar.disabled")).unwrap();
        set_instance_mods_enabled(
            &paths,
            "test",
            vec!["a.jar".to_string(), "a.jar".to_string()],
            false,
        )
        .expect("duplicate names should be applied once");
        assert!(!mods_dir.join("a.jar").exists());
        assert_eq!(
            std::fs::read(mods_dir.join("a.jar.disabled")).unwrap(),
            b"active a"
        );

        std::fs::remove_dir_all(root).expect("clean up test files");
    }

    #[test]
    fn local_mod_replacement_clears_stale_modrinth_source() {
        let root = std::env::temp_dir().join(format!("rift-local-mod-{}", Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).expect("create app paths");
        let mods_dir = paths.instance_dir("test").join("mods");
        std::fs::create_dir_all(&mods_dir).expect("create mods directory");
        std::fs::write(mods_dir.join("managed.jar"), b"modrinth version")
            .expect("write existing mod");
        std::fs::write(mods_dir.join("blocked.jar.disabled"), b"disabled version")
            .expect("write disabled mod");

        let mut sources = HashMap::new();
        for file_name in ["managed.jar", "blocked.jar"] {
            sources.insert(
                file_name.to_string(),
                ModSourceRecord {
                    source: "modrinth".to_string(),
                    project_id: "old-project".to_string(),
                    version_id: "old-version".to_string(),
                    slug: None,
                    title: None,
                    icon_url: None,
                },
            );
        }
        write_mod_sources(&mods_dir, &sources).expect("write source manifest");

        let local_file = root.join("managed.jar");
        let blocked_file = root.join("blocked.jar");
        std::fs::write(&local_file, b"local replacement").expect("write local mod");
        std::fs::write(&blocked_file, b"blocked replacement").expect("write blocked mod");
        let installed_file = mods_dir.join("managed.jar");
        install_instance_mods(
            &paths,
            "test",
            vec![installed_file.to_string_lossy().into_owned()],
        )
        .unwrap();
        assert!(read_mod_sources(&mods_dir).contains_key("managed.jar"));
        let active_install = crate::modrinth::try_local_install_lock(&mods_dir).unwrap();
        assert!(install_instance_mods(
            &paths,
            "test",
            vec![local_file.to_string_lossy().into_owned()],
        )
        .is_err());
        assert_eq!(std::fs::read(installed_file).unwrap(), b"modrinth version");
        drop(active_install);

        let result = install_instance_mods(
            &paths,
            "test",
            vec![
                local_file.to_string_lossy().to_string(),
                blocked_file.to_string_lossy().to_string(),
            ],
        );
        assert!(matches!(result, Err(RiftError::Validation(_))));

        assert_eq!(
            std::fs::read(mods_dir.join("managed.jar")).unwrap(),
            b"local replacement"
        );
        let remaining_sources = read_mod_sources(&mods_dir);
        assert!(!remaining_sources.contains_key("managed.jar"));
        assert!(remaining_sources.contains_key("blocked.jar"));
        assert!(!mods_dir.join("blocked.jar").exists());
        assert_eq!(
            std::fs::read(mods_dir.join("blocked.jar.disabled")).unwrap(),
            b"disabled version"
        );

        std::fs::remove_dir_all(root).expect("clean up test files");
    }

    #[test]
    fn instance_banner_and_formatted_description_persist_and_duplicate() {
        let root = std::env::temp_dir().join(format!("rift-inst-banner-{}", Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).expect("create app paths");
        let db = Database::open(&paths.db_path).expect("open db");

        let created = create_instance(
            &db,
            &paths,
            CreateInstanceInput {
                name: "Cozyland".to_string(),
                mc_version: "1.21.4".to_string(),
                loader: ModLoader::Fabric,
                loader_version: Some("0.16.10".to_string()),
                memory_mb: Some(4096),
                icon_accent: Some("#46c97f".to_string()),
                icon_data: None,
                description: None,
                companion_enabled: Some(false),
                mc_options_mode: None,
            },
        )
        .expect("create instance");
        assert_eq!(created.banner_preset, None);
        assert_eq!(created.banner_data, None);
        assert_eq!(created.description_html, None);

        let updated = update_instance(
            &db,
            &paths,
            UpdateInstanceInput {
                id: created.id.clone(),
                name: "Cozyland".to_string(),
                mc_version: "1.21.4".to_string(),
                loader: ModLoader::Fabric,
                loader_version: Some("0.16.10".to_string()),
                memory_mb: Some(6144),
                jvm_args: None,
                java_path: None,
                window_width: None,
                window_height: None,
                fullscreen: Some(false),
                pre_launch_hook: None,
                post_exit_hook: None,
                env_vars: None,
                quick_play_server: Some("play.example.net:25565".to_string()),
                close_on_launch: Some(true),
                icon_accent: "#5b9cf5".to_string(),
                icon_data: None,
                banner_preset: Some("none".to_string()),
                banner_data: None,
                description: Some("Hello world".to_string()),
                description_html: Some("<b>Hello</b> world".to_string()),
            },
        )
        .expect("update instance");

        assert_eq!(updated.banner_preset.as_deref(), Some("none"));
        assert_eq!(updated.description.as_deref(), Some("Hello world"));
        assert_eq!(
            updated.description_html.as_deref(),
            Some("<b>Hello</b> world")
        );
        assert_eq!(
            updated.quick_play_server.as_deref(),
            Some("play.example.net:25565")
        );
        assert_eq!(updated.close_on_launch, Some(true));

        let copy = duplicate_instance(&db, &paths, &created.id).expect("duplicate instance");
        assert_eq!(copy.banner_preset.as_deref(), Some("none"));
        assert_eq!(copy.description_html.as_deref(), Some("<b>Hello</b> world"));
        assert_eq!(
            copy.quick_play_server.as_deref(),
            Some("play.example.net:25565")
        );
        assert_eq!(copy.close_on_launch, Some(true));

        let cleared = update_instance(
            &db,
            &paths,
            UpdateInstanceInput {
                id: created.id.clone(),
                name: "Cozyland".to_string(),
                mc_version: "1.21.4".to_string(),
                loader: ModLoader::Fabric,
                loader_version: Some("0.16.10".to_string()),
                memory_mb: None,
                jvm_args: None,
                java_path: None,
                window_width: None,
                window_height: None,
                fullscreen: Some(false),
                pre_launch_hook: None,
                post_exit_hook: None,
                env_vars: None,
                quick_play_server: None,
                close_on_launch: None,
                icon_accent: "#5b9cf5".to_string(),
                icon_data: None,
                banner_preset: None,
                banner_data: Some("data:image/jpeg;base64,abc".to_string()),
                description: None,
                description_html: Some("<b>orphaned</b>".to_string()),
            },
        )
        .expect("clear description and set banner_data");
        assert_eq!(cleared.banner_preset, None);
        assert_eq!(
            cleared.banner_data.as_deref(),
            Some("data:image/jpeg;base64,abc")
        );
        assert_eq!(cleared.description, None);
        assert_eq!(cleared.description_html, None);
        assert_eq!(cleared.quick_play_server, None);
        assert_eq!(cleared.close_on_launch, None);

        drop(db);
        std::fs::remove_dir_all(root).expect("clean up test files");
    }

    #[test]
    fn reorder_instances_persists_custom_order_and_places_new_on_top() {
        let root = std::env::temp_dir().join(format!("rift-reorder-test-{}", Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).expect("init test app paths");
        let db = Database::open(&paths.db_path).expect("open test db");

        let make = |name: &str| CreateInstanceInput {
            name: name.to_string(),
            mc_version: "1.21.4".to_string(),
            loader: ModLoader::Fabric,
            loader_version: None,
            memory_mb: None,
            icon_accent: None,
            icon_data: None,
            description: None,
            companion_enabled: None,
            mc_options_mode: Some(McOptionsMode::Off),
        };

        let a = create_instance(&db, &paths, make("Alpha")).expect("create alpha");
        let b = create_instance(&db, &paths, make("Beta")).expect("create beta");
        let c = create_instance(&db, &paths, make("Gamma")).expect("create gamma");

        // Star Alpha so it would normally be forced first without custom sort_order
        toggle_favorite(&db, &paths, &a.id).expect("favorite alpha");

        let reordered =
            reorder_instances(&db, &paths, &[c.id.clone(), b.id.clone(), a.id.clone()])
                .expect("reorder");
        let ids: Vec<&str> = reordered.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, vec![c.id.as_str(), b.id.as_str(), a.id.as_str()]);
        assert_eq!(reordered[0].sort_order, Some(0));
        assert_eq!(reordered[1].sort_order, Some(1));
        assert_eq!(reordered[2].sort_order, Some(2));

        // Creating a new instance after reordering places it at the top
        let d = create_instance(&db, &paths, make("Delta")).expect("create delta");
        let listed = list_instances(&db, &paths).expect("list");
        let listed_ids: Vec<&str> = listed.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(
            listed_ids,
            vec![d.id.as_str(), c.id.as_str(), b.id.as_str(), a.id.as_str()]
        );

        drop(db);
        std::fs::remove_dir_all(root).expect("clean up test files");
    }
}
