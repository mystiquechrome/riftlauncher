pub mod accounts;
pub mod asr;
pub mod companion;
pub mod content;
pub mod curseforge;
pub mod diagnostics;
pub mod error;
pub mod http_retry;
pub mod instances;
pub mod ipc;
pub mod launcher;
pub mod mc_options;
pub mod minecraft;
pub mod modrinth;
pub mod platform;
pub mod settings;
pub mod skins;
pub mod storage;

use std::path::PathBuf;
use std::sync::Arc;

use asr::AsrManager;
use error::RiftResult;
use ipc::CompanionIpcServer;
use launcher::LaunchManager;
use modrinth::ModpackImportManager;
use platform::PlatformInfo;
use storage::{AppPaths, Database};

pub struct RiftCore {
    pub default_data_dir: PathBuf,
    pub paths: AppPaths,
    pub db: Arc<Database>,
    pub platform: PlatformInfo,
    pub launcher: Arc<LaunchManager>,
    pub modpack_imports: Arc<ModpackImportManager>,
    pub ipc: Arc<CompanionIpcServer>,
    pub asr: Arc<AsrManager>,
}

impl RiftCore {
    pub fn init(data_dir: PathBuf) -> RiftResult<Self> {
        Self::init_with_default(data_dir.clone(), data_dir)
    }

    pub fn init_with_default(default_data_dir: PathBuf, active_data_dir: PathBuf) -> RiftResult<Self> {
        let paths = AppPaths::new(active_data_dir)?;
        let db = Arc::new(Database::open(&paths.db_path)?);
        let platform = PlatformInfo::current();
        let launcher = Arc::new(LaunchManager::new());
        let modpack_imports = Arc::new(ModpackImportManager::new());
        let ipc = Arc::new(CompanionIpcServer::new());
        let asr = Arc::new(AsrManager::new(paths.asr_dir.clone()));

        Ok(Self {
            default_data_dir,
            paths,
            db,
            platform,
            launcher,
            modpack_imports,
            ipc,
            asr,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instances::{CreateInstanceInput, ModLoader};
    use crate::settings::UpdateSettingsInput;

    #[test]
    fn core_crud_roundtrip() {
        let temp_dir = std::env::temp_dir().join(format!("rift-test-{}", uuid::Uuid::new_v4()));
        let core = RiftCore::init(temp_dir.clone()).expect("init rift core");

        // Offline account + Minecraft UUID check
        let acc = accounts::create_offline_account(&core.db, "Notch").expect("create account");
        assert!(acc.is_active);
        assert_eq!(acc.uuid, "b50ad385-829d-3141-a216-7e7d7539ba7f");

        // Instance CRUD
        let inst = instances::create_instance(
            &core.db,
            &core.paths,
            CreateInstanceInput {
                name: "26.3".to_string(),
                mc_version: "26.3".to_string(),
                loader: ModLoader::Fabric,
                loader_version: None,
                memory_mb: Some(4096),
                icon_accent: None,
                icon_data: None,
                description: Some("My survival pack".to_string()),
                companion_enabled: Some(true),
                mc_options_mode: None,
            },
        )
        .expect("create instance");
        assert!(std::path::Path::new(&inst.path).join("mods").exists());

        // Toggle favorite
        let fav = instances::toggle_favorite(&core.db, &core.paths, &inst.id).expect("favorite");
        assert!(fav.is_favorite);

        // Mods folder scan & toggle
        let fake_mod = std::path::Path::new(&inst.path)
            .join("mods")
            .join("sodium-0.6.jar");
        std::fs::write(&fake_mod, b"jar").expect("write fake mod");
        let mods = instances::list_instance_mods(&core.paths, &inst.id).expect("list mods");
        assert_eq!(mods.len(), 1);
        assert!(mods[0].enabled);
        let toggled =
            instances::toggle_instance_mod(&core.paths, &inst.id, "sodium-0.6.jar").expect("toggle");
        assert!(!toggled[0].enabled);

        // Duplicate instance (copies mods, sets "(copy)", resets favorite)
        let dup = instances::duplicate_instance(&core.db, &core.paths, &inst.id)
            .expect("duplicate instance");
        assert_eq!(dup.name, "26.3 (copy)");
        assert!(!dup.is_favorite);
        let dup_mods = instances::list_instance_mods(&core.paths, &dup.id).expect("dup mods");
        assert_eq!(dup_mods.len(), 1);

        // Delete mod
        let after_del =
            instances::delete_instance_mod(&core.paths, &dup.id, &dup_mods[0].file_name)
                .expect("delete mod");
        assert!(after_del.is_empty());

        assert_eq!(
            instances::list_instances(&core.db, &core.paths)
                .expect("list")
                .len(),
            2
        );

        // Settings save/load + ui_scale persistence
        let saved = settings::save_settings(
            &core.db,
            &core.paths,
            UpdateSettingsInput {
                default_memory_mb: 6144,
                max_concurrent_downloads: 12,
                close_on_launch: true,
                custom_java_path: None,
                language: Some("ru".to_string()),
                ui_scale: None,
                theme: Some("light".to_string()),
                window_transparency: Some(false),
            },
        )
        .expect("save settings");
        assert_eq!(saved.default_memory_mb, 6144);
        assert!(saved.close_on_launch);
        assert_eq!(saved.ui_scale, settings::DEFAULT_UI_SCALE);
        assert_eq!(saved.theme, "light");
        assert!(!saved.window_transparency);

        let updated_scale =
            settings::save_ui_scale(&core.db, &core.paths, 1.2).expect("save ui scale");
        assert_eq!(updated_scale, 1.2);
        let after_scale = settings::load_settings(&core.db, &core.paths).expect("load settings");
        assert_eq!(after_scale.ui_scale, 1.2);
        assert_eq!(after_scale.default_memory_mb, 6144);

        let saved_again = settings::save_settings(
            &core.db,
            &core.paths,
            UpdateSettingsInput {
                default_memory_mb: 8192,
                max_concurrent_downloads: 12,
                close_on_launch: true,
                custom_java_path: None,
                language: None,
                ui_scale: None,
                theme: None,
                window_transparency: None,
            },
        )
        .expect("save settings preserving ui scale");
        assert_eq!(saved_again.ui_scale, 1.2);
        assert_eq!(saved_again.theme, "light");
        assert!(!saved_again.window_transparency);
        assert_eq!(saved_again.language, "ru");

        // Cleanup instance + temp dir
        instances::delete_instance(&core.db, &core.paths, &inst.id).expect("delete instance");
        assert!(!std::path::Path::new(&inst.path).exists());
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
