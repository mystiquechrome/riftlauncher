use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{RiftError, RiftResult};
use crate::instances::{self, Instance};
use crate::storage::{AppPaths, Database};

const GLOBAL_MC_OPTIONS_KEY: &str = "mc_options_preset";

/// Keys that are machine-, version-, or instance-specific and should not be pulled
/// into a shared global preset when importing an existing `options.txt`.
const VOLATILE_IMPORT_KEYS: &[&str] = &[
    "version",
    "lastServer",
    "resourcePacks",
    "incompatibleResourcePacks",
    "tutorialStep",
    "onboardAccessibility",
    "telemetryOptInExtra",
    "joinedFirstServer",
    "syncChunkWrites",
    "fullscreenResolution",
    "overrideWidth",
    "overrideHeight",
];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum McOptionsMode {
    Sync,
    Once,
    Off,
}

impl McOptionsMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Sync => "sync",
            Self::Once => "once",
            Self::Off => "off",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value.trim().to_ascii_lowercase().as_str() {
            "sync" => Self::Sync,
            "once" => Self::Once,
            _ => Self::Off,
        }
    }
}

fn default_preset_mode() -> McOptionsMode {
    McOptionsMode::Once
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalMcOptionsPreset {
    #[serde(default = "default_preset_mode")]
    pub default_mode: McOptionsMode,
    #[serde(default)]
    pub options: BTreeMap<String, String>,
    #[serde(default)]
    pub updated_at: Option<String>,
}

impl Default for GlobalMcOptionsPreset {
    fn default() -> Self {
        Self {
            default_mode: McOptionsMode::Once,
            options: BTreeMap::new(),
            updated_at: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveGlobalMcOptionsInput {
    pub default_mode: McOptionsMode,
    pub options: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceMcOptionsState {
    pub instance_id: String,
    pub mode: McOptionsMode,
    pub applied_once: bool,
    pub file_exists: bool,
    pub options: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstanceMcOptionsInput {
    pub instance_id: String,
    #[serde(default)]
    pub updates: BTreeMap<String, String>,
    #[serde(default)]
    pub removals: Vec<String>,
    #[serde(default)]
    pub switch_mode: Option<McOptionsMode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyPresetSummary {
    pub affected_instances: usize,
    pub keys_written: usize,
}

fn sanitize_key(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains(':')
        || trimmed.contains('\n')
        || trimmed.contains('\r')
    {
        return None;
    }
    Some(trimmed.to_string())
}

fn sanitize_value(raw: &str) -> String {
    raw.replace(['\r', '\n'], "")
}

fn sanitize_options_map(input: BTreeMap<String, String>) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for (k, v) in input {
        if let Some(clean_key) = sanitize_key(&k) {
            out.insert(clean_key, sanitize_value(&v));
        }
    }
    out
}

pub fn parse_options_txt(content: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for line in content.lines() {
        let trimmed = line.trim_end_matches('\r');
        if trimmed.trim().is_empty() {
            continue;
        }
        if let Some((key, val)) = trimmed.split_once(':') {
            if let Some(clean_key) = sanitize_key(key) {
                map.insert(clean_key, val.to_string());
            }
        }
    }
    map
}

pub fn read_instance_options_file(instance_dir: &Path) -> RiftResult<(bool, BTreeMap<String, String>)> {
    let path = instance_dir.join("options.txt");
    if !path.is_file() {
        return Ok((false, BTreeMap::new()));
    }
    let raw = std::fs::read_to_string(&path)?;
    Ok((true, parse_options_txt(&raw)))
}

/// Merges `overrides` into `<instance_dir>/options.txt` in-place while preserving
/// existing key order and all untouched/modded keys. Keys listed in `removals`
/// are omitted from the resulting file.
pub fn merge_options_into_file(
    instance_dir: &Path,
    overrides: &BTreeMap<String, String>,
    removals: &[String],
) -> RiftResult<usize> {
    std::fs::create_dir_all(instance_dir)?;
    let path = instance_dir.join("options.txt");

    let remove_set: HashSet<&str> = removals.iter().map(|s| s.trim()).collect();
    let existing_raw = if path.is_file() {
        std::fs::read_to_string(&path)?
    } else {
        String::new()
    };

    let mut seen: HashSet<String> = HashSet::new();
    let mut out_lines: Vec<String> = Vec::new();
    let mut keys_written = 0usize;

    for line in existing_raw.lines() {
        let stripped = line.trim_end_matches('\r');
        if let Some((raw_key, _)) = stripped.split_once(':') {
            let key = raw_key.trim();
            if remove_set.contains(key) {
                seen.insert(key.to_string());
                continue;
            }
            if let Some(next_val) = overrides.get(key) {
                if seen.insert(key.to_string()) {
                    out_lines.push(format!("{key}:{}", sanitize_value(next_val)));
                    keys_written += 1;
                }
                continue;
            }
            if seen.insert(key.to_string()) {
                out_lines.push(stripped.to_string());
            }
        } else if !stripped.trim().is_empty() {
            out_lines.push(stripped.to_string());
        }
    }

    for (key, val) in overrides {
        if let Some(clean_key) = sanitize_key(key) {
            if !remove_set.contains(clean_key.as_str()) && seen.insert(clean_key.clone()) {
                out_lines.push(format!("{clean_key}:{}", sanitize_value(val)));
                keys_written += 1;
            }
        }
    }

    let mut rendered = out_lines.join("\n");
    if !rendered.is_empty() {
        rendered.push('\n');
    }

    std::fs::write(&path, rendered)?;
    Ok(keys_written)
}

fn read_global_preset_conn(conn: &Connection) -> RiftResult<GlobalMcOptionsPreset> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![GLOBAL_MC_OPTIONS_KEY],
            |row| row.get(0),
        )
        .optional()?;

    if let Some(raw) = stored {
        if let Ok(mut parsed) = serde_json::from_str::<GlobalMcOptionsPreset>(&raw) {
            parsed.options = sanitize_options_map(parsed.options);
            return Ok(parsed);
        }
    }

    Ok(GlobalMcOptionsPreset::default())
}

fn persist_global_preset_conn(
    conn: &Connection,
    preset: &GlobalMcOptionsPreset,
) -> RiftResult<()> {
    let serialized = serde_json::to_string(preset)?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![GLOBAL_MC_OPTIONS_KEY, serialized],
    )?;
    Ok(())
}

pub fn load_global_preset(db: &Database) -> RiftResult<GlobalMcOptionsPreset> {
    db.with_conn(read_global_preset_conn)
}

pub fn save_global_preset(
    db: &Database,
    input: SaveGlobalMcOptionsInput,
) -> RiftResult<GlobalMcOptionsPreset> {
    let preset = GlobalMcOptionsPreset {
        default_mode: input.default_mode,
        options: sanitize_options_map(input.options),
        updated_at: Some(Utc::now().to_rfc3339()),
    };
    db.with_conn(|conn| {
        persist_global_preset_conn(conn, &preset)?;
        Ok(preset)
    })
}

pub fn get_instance_mc_options(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
) -> RiftResult<InstanceMcOptionsState> {
    let inst = instances::get_instance(db, paths, instance_id)?;
    let instance_dir = paths.instance_dir(&inst.id);
    let (file_exists, options) = read_instance_options_file(&instance_dir)?;

    Ok(InstanceMcOptionsState {
        instance_id: inst.id,
        mode: inst.mc_options_mode,
        applied_once: inst.mc_options_applied,
        file_exists,
        options,
    })
}

fn update_instance_mode_columns(
    db: &Database,
    instance_id: &str,
    mode: McOptionsMode,
    applied_once: Option<bool>,
) -> RiftResult<()> {
    let now = Utc::now().to_rfc3339();
    let updated = db.with_conn(|conn| {
        let count = if let Some(applied) = applied_once {
            conn.execute(
                "UPDATE instances
                 SET mc_options_mode = ?1, mc_options_applied = ?2, updated_at = ?3
                 WHERE id = ?4",
                params![mode.as_str(), if applied { 1 } else { 0 }, now, instance_id],
            )?
        } else {
            conn.execute(
                "UPDATE instances
                 SET mc_options_mode = ?1, updated_at = ?2
                 WHERE id = ?3",
                params![mode.as_str(), now, instance_id],
            )?
        };
        Ok(count)
    })?;

    if updated == 0 {
        return Err(RiftError::NotFound(format!(
            "Instance '{instance_id}' not found"
        )));
    }
    Ok(())
}

pub fn set_instance_mc_options_mode(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    mode: McOptionsMode,
    apply_now: bool,
) -> RiftResult<InstanceMcOptionsState> {
    let inst = instances::get_instance(db, paths, instance_id)?;
    let preset = load_global_preset(db)?;
    let instance_dir = paths.instance_dir(&inst.id);

    let should_apply = !preset.options.is_empty()
        && (mode == McOptionsMode::Sync || (mode == McOptionsMode::Once && apply_now));

    let next_applied = if should_apply {
        merge_options_into_file(&instance_dir, &preset.options, &[])?;
        Some(true)
    } else if mode == McOptionsMode::Off {
        Some(inst.mc_options_applied)
    } else {
        None
    };

    update_instance_mode_columns(db, &inst.id, mode, next_applied)?;
    get_instance_mc_options(db, paths, &inst.id)
}

pub fn update_instance_mc_options(
    db: &Database,
    paths: &AppPaths,
    input: UpdateInstanceMcOptionsInput,
) -> RiftResult<InstanceMcOptionsState> {
    let inst = instances::get_instance(db, paths, &input.instance_id)?;
    let instance_dir = paths.instance_dir(&inst.id);

    let clean_updates = sanitize_options_map(input.updates);
    if !clean_updates.is_empty() || !input.removals.is_empty() {
        merge_options_into_file(&instance_dir, &clean_updates, &input.removals)?;
    }

    if let Some(next_mode) = input.switch_mode {
        let mark_applied = if next_mode == McOptionsMode::Once {
            Some(true)
        } else {
            None
        };
        update_instance_mode_columns(db, &inst.id, next_mode, mark_applied)?;
    }

    get_instance_mc_options(db, paths, &inst.id)
}

pub fn apply_global_preset_to_instance(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
) -> RiftResult<InstanceMcOptionsState> {
    let inst = instances::get_instance(db, paths, instance_id)?;
    let preset = load_global_preset(db)?;
    let instance_dir = paths.instance_dir(&inst.id);

    if !preset.options.is_empty() {
        merge_options_into_file(&instance_dir, &preset.options, &[])?;
        update_instance_mode_columns(db, &inst.id, inst.mc_options_mode, Some(true))?;
    }

    get_instance_mc_options(db, paths, &inst.id)
}

pub fn apply_global_preset_to_instances(
    db: &Database,
    paths: &AppPaths,
    instance_ids: Option<Vec<String>>,
) -> RiftResult<ApplyPresetSummary> {
    let preset = load_global_preset(db)?;
    if preset.options.is_empty() {
        return Ok(ApplyPresetSummary {
            affected_instances: 0,
            keys_written: 0,
        });
    }

    let all_instances = instances::list_instances(db, paths)?;
    let targets: Vec<Instance> = match instance_ids {
        Some(ids) => {
            let set: HashSet<String> = ids.into_iter().collect();
            all_instances
                .into_iter()
                .filter(|i| set.contains(&i.id))
                .collect()
        }
        None => all_instances
            .into_iter()
            .filter(|i| i.mc_options_mode == McOptionsMode::Sync)
            .collect(),
    };

    let mut affected = 0usize;
    let mut keys_written = 0usize;
    for inst in targets {
        let dir = paths.instance_dir(&inst.id);
        let written = merge_options_into_file(&dir, &preset.options, &[])?;
        update_instance_mode_columns(db, &inst.id, inst.mc_options_mode, Some(true))?;
        affected += 1;
        keys_written += written;
    }

    Ok(ApplyPresetSummary {
        affected_instances: affected,
        keys_written,
    })
}

fn filter_imported_options(
    raw: BTreeMap<String, String>,
    include_mod_keys: bool,
) -> BTreeMap<String, String> {
    let volatile: HashSet<&str> = VOLATILE_IMPORT_KEYS.iter().copied().collect();
    raw.into_iter()
        .filter(|(k, _)| {
            if volatile.contains(k.as_str()) {
                return false;
            }
            if !include_mod_keys && k.starts_with("key_") && !k.starts_with("key_key.") {
                return false;
            }
            true
        })
        .collect()
}

pub fn import_preset_from_instance(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    include_mod_keys: bool,
) -> RiftResult<GlobalMcOptionsPreset> {
    let inst = instances::get_instance(db, paths, instance_id)?;
    let instance_dir = paths.instance_dir(&inst.id);
    let (exists, parsed) = read_instance_options_file(&instance_dir)?;
    if !exists || parsed.is_empty() {
        return Err(RiftError::Validation(format!(
            "Instance '{}' does not have an options.txt file yet",
            inst.name
        )));
    }

    let imported = filter_imported_options(parsed, include_mod_keys);
    let mut preset = load_global_preset(db)?;
    for (k, v) in imported {
        preset.options.insert(k, v);
    }
    preset.updated_at = Some(Utc::now().to_rfc3339());

    db.with_conn(|conn| {
        persist_global_preset_conn(conn, &preset)?;
        Ok(preset)
    })
}

pub fn import_preset_from_file(
    db: &Database,
    file_path: &Path,
    include_mod_keys: bool,
) -> RiftResult<GlobalMcOptionsPreset> {
    if !file_path.is_file() {
        return Err(RiftError::NotFound(format!(
            "File '{}' not found",
            file_path.display()
        )));
    }
    let raw = std::fs::read_to_string(file_path)?;
    let parsed = parse_options_txt(&raw);
    if parsed.is_empty() {
        return Err(RiftError::Validation(
            "Selected file does not contain valid Minecraft options.txt entries".to_string(),
        ));
    }

    let imported = filter_imported_options(parsed, include_mod_keys);
    let mut preset = load_global_preset(db)?;
    for (k, v) in imported {
        preset.options.insert(k, v);
    }
    preset.updated_at = Some(Utc::now().to_rfc3339());

    db.with_conn(|conn| {
        persist_global_preset_conn(conn, &preset)?;
        Ok(preset)
    })
}

/// Applies the global Minecraft preset to a newly created instance when its mode
/// is `Sync` or `Once` and the preset is non-empty. Returns whether options were written.
pub fn apply_preset_on_instance_created(
    db: &Database,
    instance_dir: &Path,
    mode: McOptionsMode,
) -> RiftResult<bool> {
    if mode == McOptionsMode::Off {
        return Ok(false);
    }
    let preset = load_global_preset(db)?;
    if preset.options.is_empty() {
        return Ok(false);
    }
    merge_options_into_file(instance_dir, &preset.options, &[])?;
    Ok(true)
}

/// Called right before launching Minecraft so `Sync` instances stay up-to-date and
/// pending `Once` instances get their initial preset applied.
pub fn sync_before_launch(
    db: &Database,
    paths: &AppPaths,
    instance: &Instance,
) -> RiftResult<usize> {
    let should_apply = match instance.mc_options_mode {
        McOptionsMode::Sync => true,
        McOptionsMode::Once => !instance.mc_options_applied,
        McOptionsMode::Off => false,
    };

    if !should_apply {
        return Ok(0);
    }

    let preset = load_global_preset(db)?;
    if preset.options.is_empty() {
        return Ok(0);
    }

    let instance_dir = paths.instance_dir(&instance.id);
    let written = merge_options_into_file(&instance_dir, &preset.options, &[])?;
    if !instance.mc_options_applied {
        let _ = update_instance_mode_columns(db, &instance.id, instance.mc_options_mode, Some(true));
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instances::{CreateInstanceInput, ModLoader};
    use crate::RiftCore;

    #[test]
    fn merges_options_preserving_unknown_and_mod_keys() {
        let temp_dir = std::env::temp_dir().join(format!("rift-mc-opts-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();

        std::fs::write(
            temp_dir.join("options.txt"),
            "version:4189\nfov:0.0\nrenderDistance:8\nkey_key.iris.toggleShaders:key.keyboard.k\nlastServer:play.example.com\n",
        )
        .unwrap();

        let mut overrides = BTreeMap::new();
        overrides.insert("fov".to_string(), "0.5".to_string());
        overrides.insert("autoJump".to_string(), "false".to_string());
        overrides.insert("key_key.sprint".to_string(), "key.keyboard.r".to_string());

        let written = merge_options_into_file(&temp_dir, &overrides, &[]).unwrap();
        assert_eq!(written, 3);

        let content = std::fs::read_to_string(temp_dir.join("options.txt")).unwrap();
        let parsed = parse_options_txt(&content);
        assert_eq!(parsed.get("version").map(String::as_str), Some("4189"));
        assert_eq!(parsed.get("fov").map(String::as_str), Some("0.5"));
        assert_eq!(parsed.get("renderDistance").map(String::as_str), Some("8"));
        assert_eq!(parsed.get("autoJump").map(String::as_str), Some("false"));
        assert_eq!(
            parsed.get("key_key.sprint").map(String::as_str),
            Some("key.keyboard.r")
        );
        assert_eq!(
            parsed.get("key_key.iris.toggleShaders").map(String::as_str),
            Some("key.keyboard.k")
        );
        assert_eq!(
            parsed.get("lastServer").map(String::as_str),
            Some("play.example.com")
        );

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn global_preset_sync_once_and_off_modes_work() {
        let temp_dir = std::env::temp_dir().join(format!("rift-mc-modes-{}", uuid::Uuid::new_v4()));
        let core = RiftCore::init(temp_dir.clone()).expect("init core");

        let mut preset_opts = BTreeMap::new();
        preset_opts.insert("fov".to_string(), "0.5".to_string());
        preset_opts.insert("soundCategory_music".to_string(), "0.0".to_string());

        save_global_preset(
            &core.db,
            SaveGlobalMcOptionsInput {
                default_mode: McOptionsMode::Once,
                options: preset_opts,
            },
        )
        .expect("save preset");

        // 1. New instance with default (Once) applies immediately on creation
        let inst_once = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "Once Pack".to_string(),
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
        .expect("create once instance");

        assert_eq!(inst_once.mc_options_mode, McOptionsMode::Once);
        assert!(inst_once.mc_options_applied);
        let state_once = get_instance_mc_options(&core.db, &core.paths, &inst_once.id).unwrap();
        assert_eq!(state_once.options.get("fov").map(String::as_str), Some("0.5"));

        // Customize FOV locally on the Once instance
        let mut local_edit = BTreeMap::new();
        local_edit.insert("fov".to_string(), "1.0".to_string());
        update_instance_mc_options(
            &core.db,
            &core.paths,
            UpdateInstanceMcOptionsInput {
                instance_id: inst_once.id.clone(),
                updates: local_edit,
                removals: vec![],
                switch_mode: None,
            },
        )
        .unwrap();

        // Sync before launch should NOT overwrite Once instance after already applied
        let synced_once = sync_before_launch(&core.db, &core.paths, &inst_once).unwrap();
        assert_eq!(synced_once, 0);
        let after_launch_once = get_instance_mc_options(&core.db, &core.paths, &inst_once.id).unwrap();
        assert_eq!(after_launch_once.options.get("fov").map(String::as_str), Some("1.0"));

        // 2. Sync instance DOES re-apply updated global preset before launch
        let inst_sync = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "Sync Pack".to_string(),
                mc_version: "1.21.4".to_string(),
                loader: ModLoader::Fabric,
                loader_version: None,
                memory_mb: None,
                icon_accent: None,
                icon_data: None,
                description: None,
                companion_enabled: None,
                mc_options_mode: Some(McOptionsMode::Sync),
            },
        )
        .expect("create sync instance");

        let mut next_preset = BTreeMap::new();
        next_preset.insert("fov".to_string(), "0.75".to_string());
        save_global_preset(
            &core.db,
            SaveGlobalMcOptionsInput {
                default_mode: McOptionsMode::Once,
                options: next_preset,
            },
        )
        .unwrap();

        let synced = sync_before_launch(&core.db, &core.paths, &inst_sync).unwrap();
        assert_eq!(synced, 1);
        let after_sync = get_instance_mc_options(&core.db, &core.paths, &inst_sync.id).unwrap();
        assert_eq!(after_sync.options.get("fov").map(String::as_str), Some("0.75"));
        // Preserves earlier non-overridden key
        assert_eq!(
            after_sync.options.get("soundCategory_music").map(String::as_str),
            Some("0.0")
        );

        // 3. Off instance does NOT create options.txt on creation
        let inst_off = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "Off Pack".to_string(),
                mc_version: "1.21.4".to_string(),
                loader: ModLoader::Vanilla,
                loader_version: None,
                memory_mb: None,
                icon_accent: None,
                icon_data: None,
                description: None,
                companion_enabled: None,
                mc_options_mode: Some(McOptionsMode::Off),
            },
        )
        .expect("create off instance");
        let state_off = get_instance_mc_options(&core.db, &core.paths, &inst_off.id).unwrap();
        assert!(!state_off.file_exists);
        assert_eq!(sync_before_launch(&core.db, &core.paths, &inst_off).unwrap(), 0);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
