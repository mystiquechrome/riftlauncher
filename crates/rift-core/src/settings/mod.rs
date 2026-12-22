use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::RiftResult;
use crate::storage::{AppPaths, Database};

pub const MIN_UI_SCALE: f64 = 0.85;
pub const MAX_UI_SCALE: f64 = 1.25;
pub const DEFAULT_UI_SCALE: f64 = 1.1;
pub const DEFAULT_ACCENT_COLOR: &str = "#cfe391";
pub const DEFAULT_THEME: &str = "dark";

pub fn clamp_ui_scale(scale: f64) -> f64 {
    if !scale.is_finite() {
        return DEFAULT_UI_SCALE;
    }
    let clamped = scale.clamp(MIN_UI_SCALE, MAX_UI_SCALE);
    (clamped * 100.0).round() / 100.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub default_memory_mb: u32,
    pub max_concurrent_downloads: u8,
    pub close_on_launch: bool,
    pub custom_java_path: Option<String>,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_ui_scale")]
    pub ui_scale: f64,
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    pub data_dir: String,
}

fn default_language() -> String {
    "en".to_string()
}

fn default_ui_scale() -> f64 {
    DEFAULT_UI_SCALE
}

fn default_accent_color() -> String {
    DEFAULT_ACCENT_COLOR.to_owned()
}

fn default_theme() -> String {
    DEFAULT_THEME.to_owned()
}

pub fn normalize_theme(theme: &str) -> Option<String> {
    match theme.trim().to_ascii_lowercase().as_str() {
        "dark" => Some("dark".to_owned()),
        "light" => Some("light".to_owned()),
        "system" => Some("system".to_owned()),
        _ => None,
    }
}

fn normalize_accent_color(color: &str) -> Option<String> {
    let hex = color.trim().strip_prefix('#')?;
    (hex.len() == 6 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| format!("#{}", hex.to_ascii_lowercase()))
}

impl AppSettings {
    pub fn defaults(paths: &AppPaths) -> Self {
        Self {
            default_memory_mb: 4096,
            max_concurrent_downloads: 8,
            close_on_launch: false,
            custom_java_path: None,
            language: default_language(),
            ui_scale: default_ui_scale(),
            accent_color: default_accent_color(),
            theme: default_theme(),
            data_dir: paths.root.to_string_lossy().to_string(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettingsInput {
    pub default_memory_mb: u32,
    pub max_concurrent_downloads: u8,
    pub close_on_launch: bool,
    pub custom_java_path: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub ui_scale: Option<f64>,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
}

const SETTINGS_KEY: &str = "app_settings";

pub fn load_settings(db: &Database, paths: &AppPaths) -> RiftResult<AppSettings> {
    db.with_conn(|conn| read_settings(conn, paths))
}

fn read_settings(conn: &Connection, paths: &AppPaths) -> RiftResult<AppSettings> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![SETTINGS_KEY],
            |row| row.get(0),
        )
        .optional()?;

    if let Some(raw) = stored {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            parsed.ui_scale = clamp_ui_scale(parsed.ui_scale);
            parsed.accent_color =
                normalize_accent_color(&parsed.accent_color).unwrap_or_else(default_accent_color);
            parsed.theme = normalize_theme(&parsed.theme).unwrap_or_else(default_theme);
            parsed.data_dir = paths.root.to_string_lossy().to_string();
            return Ok(parsed);
        }
    }

    Ok(AppSettings::defaults(paths))
}

fn persist_settings(conn: &Connection, settings: &AppSettings) -> RiftResult<()> {
    let serialized = serde_json::to_string(settings)?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![SETTINGS_KEY, serialized],
    )?;
    Ok(())
}

pub fn save_settings(
    db: &Database,
    paths: &AppPaths,
    input: UpdateSettingsInput,
) -> RiftResult<AppSettings> {
    let clamped_memory = input.default_memory_mb.clamp(1024, 131072);
    let clamped_downloads = input.max_concurrent_downloads.clamp(1, 32);
    let custom_java_path = input
        .custom_java_path
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty());
    db.with_conn(|conn| {
        let mut settings = read_settings(conn, paths)?;
        settings.default_memory_mb = clamped_memory;
        settings.max_concurrent_downloads = clamped_downloads;
        settings.close_on_launch = input.close_on_launch;
        settings.custom_java_path = custom_java_path;
        if let Some(language) = input.language.filter(|lang| matches!(lang.as_str(), "ru" | "en")) {
            settings.language = language;
        }
        if let Some(scale) = input.ui_scale {
            settings.ui_scale = clamp_ui_scale(scale);
        }
        if let Some(color) = input.accent_color.as_deref().and_then(normalize_accent_color) {
            settings.accent_color = color;
        }
        if let Some(theme) = input.theme.as_deref().and_then(normalize_theme) {
            settings.theme = theme;
        }
        persist_settings(conn, &settings)?;
        Ok(settings)
    })
}

pub fn save_ui_scale(db: &Database, paths: &AppPaths, scale: f64) -> RiftResult<f64> {
    db.with_conn(|conn| {
        let mut settings = read_settings(conn, paths)?;
        settings.ui_scale = clamp_ui_scale(scale);
        persist_settings(conn, &settings)?;
        Ok(settings.ui_scale)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_and_rounds_ui_scale() {
        assert_eq!(clamp_ui_scale(0.1), MIN_UI_SCALE);
        assert_eq!(clamp_ui_scale(0.8), MIN_UI_SCALE);
        assert_eq!(clamp_ui_scale(1.3), MAX_UI_SCALE);
        assert_eq!(clamp_ui_scale(3.0), MAX_UI_SCALE);
        assert_eq!(clamp_ui_scale(f64::NAN), DEFAULT_UI_SCALE);
        assert_eq!(clamp_ui_scale(f64::INFINITY), DEFAULT_UI_SCALE);
        assert_eq!(clamp_ui_scale(1.1000000000000001), 1.1);
        assert_eq!(clamp_ui_scale(1.1500000000000001), 1.15);
        assert_eq!(clamp_ui_scale(0.9), 0.9);
    }

    #[test]
    fn deserializes_legacy_settings_without_appearance_preferences() {
        let legacy = r#"{
            "defaultMemoryMb": 4096,
            "maxConcurrentDownloads": 8,
            "closeOnLaunch": false,
            "customJavaPath": null,
            "language": "ru",
            "dataDir": "/tmp/rift"
        }"#;
        let parsed: AppSettings = serde_json::from_str(legacy).expect("valid legacy settings");
        assert_eq!(parsed.ui_scale, DEFAULT_UI_SCALE);
        assert_eq!(parsed.accent_color, DEFAULT_ACCENT_COLOR);
        assert_eq!(parsed.theme, DEFAULT_THEME);
        assert_eq!(parsed.language, "ru");
    }
}
