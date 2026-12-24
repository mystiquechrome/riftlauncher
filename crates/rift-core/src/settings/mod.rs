use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::RiftResult;
use crate::storage::{AppPaths, Database};

pub const MIN_UI_SCALE: f64 = 0.85;
pub const MAX_UI_SCALE: f64 = 1.25;
pub const DEFAULT_UI_SCALE: f64 = 1.1;
pub const DEFAULT_THEME: &str = "dark";
pub const DEFAULT_WINDOW_TRANSPARENCY: bool = true;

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
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_window_transparency")]
    pub window_transparency: bool,
    pub data_dir: String,
}

fn default_language() -> String {
    "en".to_string()
}

fn default_ui_scale() -> f64 {
    DEFAULT_UI_SCALE
}

fn default_theme() -> String {
    DEFAULT_THEME.to_owned()
}

fn default_window_transparency() -> bool {
    DEFAULT_WINDOW_TRANSPARENCY
}

pub fn normalize_theme(theme: &str) -> Option<String> {
    match theme.trim().to_ascii_lowercase().as_str() {
        "dark" => Some("dark".to_owned()),
        "light" => Some("light".to_owned()),
        "system" => Some("system".to_owned()),
        _ => None,
    }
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
            theme: default_theme(),
            window_transparency: default_window_transparency(),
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
    pub theme: Option<String>,
    #[serde(default)]
    pub window_transparency: Option<bool>,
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
        if let Some(theme) = input.theme.as_deref().and_then(normalize_theme) {
            settings.theme = theme;
        }
        if let Some(window_transparency) = input.window_transparency {
            settings.window_transparency = window_transparency;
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
        assert_eq!(parsed.theme, DEFAULT_THEME);
        assert_eq!(parsed.window_transparency, DEFAULT_WINDOW_TRANSPARENCY);
        assert_eq!(parsed.language, "ru");
    }

    #[test]
    fn ignores_obsolete_accent_and_preserves_other_preferences_on_save() {
        let temp_dir =
            std::env::temp_dir().join(format!("rift-settings-test-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(temp_dir.clone()).expect("init paths");
        let db = Database::open(&paths.db_path).expect("open db");

        let legacy_json = r##"{
            "defaultMemoryMb": 4096,
            "maxConcurrentDownloads": 8,
            "closeOnLaunch": false,
            "customJavaPath": null,
            "language": "ru",
            "uiScale": 1.1,
            "accentColor": "#72a9f0",
            "theme": "light",
            "windowTransparency": false,
            "dataDir": "/tmp/rift"
        }"##;
        db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)",
                params![SETTINGS_KEY, legacy_json],
            )?;
            Ok(())
        })
        .expect("seed legacy settings");

        save_ui_scale(&db, &paths, 1.2).expect("save scale");
        let reloaded = load_settings(&db, &paths).expect("reload");
        assert_eq!(reloaded.ui_scale, 1.2);
        assert_eq!(reloaded.language, "ru");
        assert_eq!(reloaded.theme, "light");
        assert!(!reloaded.window_transparency);
        let stored: String = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT value FROM settings WHERE key = ?1",
                    params![SETTINGS_KEY],
                    |row| row.get(0),
                )?)
            })
            .expect("read saved settings");
        assert!(!stored.contains("accentColor"));

        drop(db);
        let _ = std::fs::remove_dir_all(temp_dir);
    }
}
