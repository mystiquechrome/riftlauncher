use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::error::{RiftError, RiftResult};

const BOOTSTRAP_FILE_NAME: &str = "data_dir.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DataDirBootstrap {
    custom_data_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirInfo {
    pub active_dir: String,
    pub default_dir: String,
    pub configured_dir: String,
    pub is_custom: bool,
    pub restart_required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirChangeResult {
    pub info: DataDirInfo,
    pub migrated_files: usize,
    pub restart_required: bool,
}

fn read_bootstrap_custom_dir(default_dir: &Path) -> Option<PathBuf> {
    let bootstrap_path = default_dir.join(BOOTSTRAP_FILE_NAME);
    let raw = std::fs::read_to_string(bootstrap_path).ok()?;
    let parsed: DataDirBootstrap = serde_json::from_str(&raw).ok()?;
    parsed
        .custom_data_dir
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
}

/// Resolves the effective Rift data directory on startup by checking `data_dir.json`
/// inside the OS-standard Tauri `app_data_dir`.
pub fn resolve_data_dir(default_dir: &Path) -> PathBuf {
    if let Some(custom) = read_bootstrap_custom_dir(default_dir) {
        if std::fs::create_dir_all(&custom).is_ok() {
            return custom;
        }
    }
    default_dir.to_path_buf()
}

pub fn get_data_dir_info(default_dir: &Path, active_dir: &Path) -> DataDirInfo {
    let configured = read_bootstrap_custom_dir(default_dir)
        .unwrap_or_else(|| default_dir.to_path_buf());
    let active_canon = active_dir
        .canonicalize()
        .unwrap_or_else(|_| active_dir.to_path_buf());
    let default_canon = default_dir
        .canonicalize()
        .unwrap_or_else(|_| default_dir.to_path_buf());
    let configured_canon = configured
        .canonicalize()
        .unwrap_or_else(|_| configured.clone());

    DataDirInfo {
        active_dir: active_dir.to_string_lossy().to_string(),
        default_dir: default_dir.to_string_lossy().to_string(),
        configured_dir: configured.to_string_lossy().to_string(),
        is_custom: configured_canon != default_canon,
        restart_required: configured_canon != active_canon,
    }
}

fn copy_dir_recursive_skipping_temp(src: &Path, dst: &Path) -> RiftResult<usize> {
    if !src.is_dir() {
        return Ok(0);
    }
    std::fs::create_dir_all(dst)?;
    let mut copied = 0usize;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".part") || name == ".DS_Store" {
            continue;
        }
        let src_path = entry.path();
        let dst_path = dst.join(&name);
        let ft = entry.file_type()?;
        if ft.is_dir() {
            copied += copy_dir_recursive_skipping_temp(&src_path, &dst_path)?;
        } else if ft.is_file() {
            std::fs::copy(&src_path, &dst_path)?;
            copied += 1;
        }
    }
    Ok(copied)
}

/// Updates the configured data directory (`None` resets to OS default) and optionally
/// migrates existing database, instances, metadata, runtimes, and skins into it.
pub fn set_custom_data_dir(
    default_dir: &Path,
    active_paths: &AppPaths,
    db: &Database,
    target_dir: Option<&Path>,
    migrate_data: bool,
) -> RiftResult<DataDirChangeResult> {
    let target = match target_dir {
        Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
        _ => default_dir.to_path_buf(),
    };

    std::fs::create_dir_all(&target)?;

    // Verify target is writable before changing bootstrap pointer
    let probe = target.join(format!(".rift-write-probe-{}", uuid::Uuid::new_v4()));
    std::fs::write(&probe, b"ok").map_err(|e| {
        RiftError::Validation(format!(
            "Target directory is not writable ({}): {e}",
            target.display()
        ))
    })?;
    let _ = std::fs::remove_file(&probe);

    let active_canon = active_paths
        .root
        .canonicalize()
        .unwrap_or_else(|_| active_paths.root.clone());
    let default_canon = default_dir
        .canonicalize()
        .unwrap_or_else(|_| default_dir.to_path_buf());
    let target_canon = target.canonicalize().unwrap_or_else(|_| target.clone());

    if migrate_data && target_canon != active_canon {
        if target_canon.starts_with(&active_canon) || active_canon.starts_with(&target_canon) {
            return Err(RiftError::Validation(
                "Target folder cannot be inside or contain the current data folder when migrating"
                    .to_string(),
            ));
        }
    }

    let mut migrated_files = 0usize;
    if migrate_data && target_canon != active_canon {
        // Flush SQLite WAL so rift.db is self-contained on disk before copying
        let _ = db.with_conn(|conn| {
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            Ok(())
        });

        if active_paths.db_path.is_file() {
            std::fs::copy(&active_paths.db_path, target.join("rift.db"))?;
            migrated_files += 1;
        }
        for sub in ["instances", "meta", "runtime", "skins"] {
            let src_sub = active_paths.root.join(sub);
            if src_sub.is_dir() {
                migrated_files += copy_dir_recursive_skipping_temp(&src_sub, &target.join(sub))?;
            }
        }
    }

    std::fs::create_dir_all(default_dir)?;
    let bootstrap_path = default_dir.join(BOOTSTRAP_FILE_NAME);
    if target_canon == default_canon {
        if bootstrap_path.exists() {
            let _ = std::fs::remove_file(&bootstrap_path);
        }
    } else {
        let payload = serde_json::to_string_pretty(&DataDirBootstrap {
            custom_data_dir: Some(target.to_string_lossy().to_string()),
        })?;
        std::fs::write(&bootstrap_path, payload)?;
    }

    let info = get_data_dir_info(default_dir, &active_paths.root);
    let restart_required = info.restart_required;
    Ok(DataDirChangeResult {
        info,
        migrated_files,
        restart_required,
    })
}

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub root: PathBuf,
    pub db_path: PathBuf,
    pub instances_dir: PathBuf,
    pub java_dir: PathBuf,
    pub versions_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub libraries_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub skins_dir: PathBuf,
    pub asr_dir: PathBuf,
}

impl AppPaths {
    pub fn new(root: PathBuf) -> RiftResult<Self> {
        let paths = Self {
            db_path: root.join("rift.db"),
            instances_dir: root.join("instances"),
            java_dir: root.join("runtime").join("java"),
            versions_dir: root.join("meta").join("versions"),
            assets_dir: root.join("meta").join("assets"),
            libraries_dir: root.join("meta").join("libraries"),
            cache_dir: root.join("cache"),
            skins_dir: root.join("skins"),
            asr_dir: root.join("models").join("tinyasr"),
            root,
        };

        paths.ensure_dirs()?;
        Ok(paths)
    }

    fn ensure_dirs(&self) -> RiftResult<()> {
        for dir in [
            &self.root,
            &self.instances_dir,
            &self.java_dir,
            &self.versions_dir,
            &self.assets_dir,
            &self.libraries_dir,
            &self.cache_dir,
            &self.skins_dir,
            &self.asr_dir,
        ] {
            std::fs::create_dir_all(dir)?;
        }
        Ok(())
    }

    pub fn instance_dir(&self, instance_id: &str) -> PathBuf {
        self.instances_dir.join(instance_id)
    }
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> RiftResult<Self> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;

        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        restrict_db_file_permissions(path);
        Ok(db)
    }

    pub fn with_conn<F, T>(&self, f: F) -> RiftResult<T>
    where
        F: FnOnce(&Connection) -> RiftResult<T>,
    {
        let guard = self.conn.lock().map_err(|_| RiftError::LockPoisoned)?;
        f(&guard)
    }

    fn migrate(&self) -> RiftResult<()> {
        self.with_conn(|conn| {
            conn.execute_batch(
                r#"
                CREATE TABLE IF NOT EXISTS instances (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    mc_version TEXT NOT NULL,
                    loader TEXT NOT NULL,
                    loader_version TEXT,
                    memory_mb INTEGER,
                    jvm_args TEXT,
                    java_path TEXT,
                    window_width INTEGER,
                    window_height INTEGER,
                    fullscreen INTEGER NOT NULL DEFAULT 0,
                    pre_launch_hook TEXT,
                    post_exit_hook TEXT,
                    env_vars TEXT,
                    quick_play_server TEXT,
                    close_on_launch INTEGER,
                    icon_accent TEXT NOT NULL DEFAULT '#4ade80',
                    icon_data TEXT,
                    banner_preset TEXT,
                    banner_data TEXT,
                    description TEXT,
                    description_html TEXT,
                    is_favorite INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER,
                    companion_enabled INTEGER NOT NULL DEFAULT 0,
                    mc_options_mode TEXT NOT NULL DEFAULT 'off',
                    mc_options_applied INTEGER NOT NULL DEFAULT 0,
                    modpack_source TEXT,
                    modpack_project_id TEXT,
                    modpack_version_id TEXT,
                    modpack_version_name TEXT,
                    playtime_seconds INTEGER NOT NULL DEFAULT 0,
                    last_played_at TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS accounts (
                    id TEXT PRIMARY KEY,
                    username TEXT NOT NULL,
                    uuid TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    is_active INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    last_used_at TEXT
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS skin_history (
                    id TEXT PRIMARY KEY,
                    account_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    variant TEXT NOT NULL DEFAULT 'classic',
                    sha256 TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'upload',
                    remote_url TEXT,
                    is_active INTEGER NOT NULL DEFAULT 0,
                    is_favorite INTEGER NOT NULL DEFAULT 0,
                    used_count INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    last_used_at TEXT NOT NULL,
                    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_skin_history_account
                    ON skin_history(account_id, is_active DESC, is_favorite DESC, last_used_at DESC);

                CREATE TABLE IF NOT EXISTS screenshot_favorites (
                    instance_id TEXT NOT NULL,
                    file_name TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (instance_id, file_name)
                );
                "#,
            )?;

            // Forward-compatible column additions for existing local databases.
            let existing_cols = table_columns(conn, "instances")?;
            if !existing_cols.iter().any(|c| c == "icon_data") {
                conn.execute("ALTER TABLE instances ADD COLUMN icon_data TEXT", [])?;
            }
            if !existing_cols.iter().any(|c| c == "description") {
                conn.execute("ALTER TABLE instances ADD COLUMN description TEXT", [])?;
            }
            if !existing_cols.iter().any(|c| c == "is_favorite") {
                conn.execute(
                    "ALTER TABLE instances ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0",
                    [],
                )?;
            }
            for (col, ddl) in [
                ("java_path", "ALTER TABLE instances ADD COLUMN java_path TEXT"),
                ("window_width", "ALTER TABLE instances ADD COLUMN window_width INTEGER"),
                ("window_height", "ALTER TABLE instances ADD COLUMN window_height INTEGER"),
                ("fullscreen", "ALTER TABLE instances ADD COLUMN fullscreen INTEGER NOT NULL DEFAULT 0"),
                ("pre_launch_hook", "ALTER TABLE instances ADD COLUMN pre_launch_hook TEXT"),
                ("post_exit_hook", "ALTER TABLE instances ADD COLUMN post_exit_hook TEXT"),
                ("env_vars", "ALTER TABLE instances ADD COLUMN env_vars TEXT"),
                ("mc_options_mode", "ALTER TABLE instances ADD COLUMN mc_options_mode TEXT NOT NULL DEFAULT 'off'"),
                ("mc_options_applied", "ALTER TABLE instances ADD COLUMN mc_options_applied INTEGER NOT NULL DEFAULT 0"),
                ("modpack_source", "ALTER TABLE instances ADD COLUMN modpack_source TEXT"),
                ("modpack_project_id", "ALTER TABLE instances ADD COLUMN modpack_project_id TEXT"),
                ("modpack_version_id", "ALTER TABLE instances ADD COLUMN modpack_version_id TEXT"),
                ("modpack_version_name", "ALTER TABLE instances ADD COLUMN modpack_version_name TEXT"),
                ("banner_preset", "ALTER TABLE instances ADD COLUMN banner_preset TEXT"),
                ("banner_data", "ALTER TABLE instances ADD COLUMN banner_data TEXT"),
                ("description_html", "ALTER TABLE instances ADD COLUMN description_html TEXT"),
                ("quick_play_server", "ALTER TABLE instances ADD COLUMN quick_play_server TEXT"),
                ("close_on_launch", "ALTER TABLE instances ADD COLUMN close_on_launch INTEGER"),
                ("sort_order", "ALTER TABLE instances ADD COLUMN sort_order INTEGER"),
            ] {
                if !existing_cols.iter().any(|c| c == col) {
                    conn.execute(ddl, [])?;
                }
            }

            let account_cols = table_columns(conn, "accounts")?;
            for (col, ddl) in [
                ("access_token", "ALTER TABLE accounts ADD COLUMN access_token TEXT"),
                ("skin_url", "ALTER TABLE accounts ADD COLUMN skin_url TEXT"),
                ("mc_expires_at", "ALTER TABLE accounts ADD COLUMN mc_expires_at INTEGER"),
                ("secret_fallback", "ALTER TABLE accounts ADD COLUMN secret_fallback TEXT"),
            ] {
                if !account_cols.iter().any(|c| c == col) {
                    conn.execute(ddl, [])?;
                }
            }

            // Older Microsoft refreshes could clear every active flag. Match the launcher's
            // existing fallback selection when repairing such a database.
            conn.execute(
                "UPDATE accounts SET is_active = 1
                 WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE is_active = 1)
                   AND id = (SELECT id FROM accounts ORDER BY created_at ASC LIMIT 1)",
                [],
            )?;

            Ok(())
        })
    }
}

fn table_columns(conn: &Connection, table: &str) -> RiftResult<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut cols = Vec::new();
    for col in rows {
        cols.push(col?);
    }
    Ok(cols)
}

#[cfg(unix)]
fn restrict_db_file_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;

    if path == Path::new(":memory:") {
        return;
    }

    let sidecar_path = |suffix: &str| {
        let mut os = path.as_os_str().to_os_string();
        os.push(suffix);
        PathBuf::from(os)
    };

    for candidate in [
        path.to_path_buf(),
        sidecar_path("-wal"),
        sidecar_path("-shm"),
    ] {
        if candidate.exists() {
            let _ = std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o600));
        }
    }
}

#[cfg(not(unix))]
fn restrict_db_file_permissions(_path: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_restores_the_existing_fallback_profile_if_selection_was_lost() {
        use crate::accounts::{create_offline_account, get_account, set_active_account};

        let db = Database::open(Path::new(":memory:")).unwrap();
        let first = create_offline_account(&db, "FirstPlayer").unwrap();
        let second = create_offline_account(&db, "SecondPlayer").unwrap();
        db.with_conn(|conn| {
            conn.execute("UPDATE accounts SET is_active = 0", [])?;
            Ok(())
        })
        .unwrap();
        db.migrate().unwrap();
        assert!(get_account(&db, &first.id).unwrap().is_active);

        set_active_account(&db, &second.id).unwrap();
        db.migrate().unwrap();
        assert!(get_account(&db, &second.id).unwrap().is_active);
        assert!(!get_account(&db, &first.id).unwrap().is_active);
    }

    #[test]
    fn custom_data_dir_bootstrap_and_migration_roundtrip() {
        let base = std::env::temp_dir().join(format!("rift-datadir-{}", uuid::Uuid::new_v4()));
        let default_dir = base.join("default");
        let custom_dir = base.join("custom");

        let paths = AppPaths::new(default_dir.clone()).unwrap();
        let db = Database::open(&paths.db_path).unwrap();
        std::fs::write(paths.instances_dir.join("hello.txt"), b"world").unwrap();

        assert_eq!(resolve_data_dir(&default_dir), default_dir);

        // Nested migration must be rejected
        let nested = default_dir.join("nested");
        assert!(set_custom_data_dir(&default_dir, &paths, &db, Some(&nested), true).is_err());

        let changed =
            set_custom_data_dir(&default_dir, &paths, &db, Some(&custom_dir), true).unwrap();
        assert!(changed.info.is_custom);
        assert!(changed.restart_required);
        assert!(changed.migrated_files >= 2);
        assert!(custom_dir.join("rift.db").is_file());
        assert_eq!(
            std::fs::read_to_string(custom_dir.join("instances/hello.txt")).unwrap(),
            "world"
        );
        assert_eq!(resolve_data_dir(&default_dir), custom_dir);

        // Resetting back to default removes bootstrap file
        let reset = set_custom_data_dir(&default_dir, &paths, &db, None, false).unwrap();
        assert!(!reset.info.is_custom);
        assert_eq!(resolve_data_dir(&default_dir), default_dir);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn restricts_sqlite_file_permissions_to_owner_only() {
        use std::os::unix::fs::PermissionsExt;

        let base = std::env::temp_dir().join(format!("rift-dbperms-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).unwrap();
        let db_path = base.join("app.rift.db");

        let db = Database::open(&db_path).unwrap();
        drop(db);

        let mode = std::fs::metadata(&db_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);

        let _ = std::fs::remove_dir_all(&base);
    }
}
