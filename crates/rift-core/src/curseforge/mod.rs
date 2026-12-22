pub mod modpack;

pub use modpack::{
    import_curseforge_zip, inspect_curseforge_zip, inspect_modpack_archive,
    install_curseforge_modpack, ImportCurseForgeZipInput, InstallCurseForgeModpackInput,
};

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Write;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use reqwest::header::{HeaderMap, HeaderValue, ACCEPT};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha1::{Digest as Sha1Digest, Sha1};
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::error::{RiftError, RiftResult};
use crate::instances::{self, Instance, ModLoader, ModSourceRecord};
use crate::modrinth::{
    available_mod_filename, clean_opt_url, download_client, hex_encode,
    is_project_already_installed, mod_install_lock, pick_best_version, read_pack_sources,
    replace_file, sanitize_jar_filename, write_pack_sources, ContentInstallResult,
    ContentPackKind, ModInstallProgress, ModInstallProgressSink, ModUpdateInfo, ModpackUpdateInfo,
    ModrinthDependency, ModrinthGalleryImage, ModrinthInstallResult, ModrinthProjectDetails,
    ModrinthSearchHit, ModrinthSearchParams, ModrinthSearchResult, ModrinthVersion,
    ModrinthVersionFile, USER_AGENT,
};
use crate::storage::{AppPaths, Database};

pub(crate) const CURSEFORGE_API_BASE: &str = "https://api.curseforge.com/v1";
pub(crate) const MC_GAME_ID: u32 = 432;
pub(crate) const CLASS_MODS: u32 = 6;
pub(crate) const CLASS_RESOURCEPACKS: u32 = 12;
pub(crate) const CLASS_MODPACKS: u32 = 4471;
pub(crate) const CLASS_SHADERS: u32 = 6552;

const CURSEFORGE_API_KEY_SETTING_KEY: &str = "curseforge_api_key";
const MAX_DEPENDENCY_INSTALLS: usize = 16;
const CURSEFORGE_MAX_PAGINATION_WINDOW: u32 = 10_000;

static CATEGORY_CACHE: OnceLock<RwLock<HashMap<u32, Vec<RawCfCategory>>>> = OnceLock::new();

fn category_cache() -> &'static RwLock<HashMap<u32, Vec<RawCfCategory>>> {
    CATEGORY_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

// ---------------------------------------------------------------------------
// API Key Configuration
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurseForgeApiKeyStatus {
    pub configured: bool,
    pub source: String,
    pub has_saved_key: bool,
}

pub fn load_saved_api_key(db: &Database) -> Option<String> {
    db.with_conn(|conn| {
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![CURSEFORGE_API_KEY_SETTING_KEY],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
    })
    .ok()
    .flatten()
}

pub fn resolve_api_key(db: &Database) -> Option<String> {
    if let Some(saved) = load_saved_api_key(db) {
        return Some(saved);
    }
    if let Ok(env_val) = std::env::var("RIFT_CURSEFORGE_API_KEY") {
        let trimmed = env_val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(builtin) = option_env!("RIFT_CURSEFORGE_API_KEY") {
        let trimmed = builtin.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

pub fn get_api_key_status(db: &Database) -> CurseForgeApiKeyStatus {
    if load_saved_api_key(db).is_some() {
        return CurseForgeApiKeyStatus {
            configured: true,
            source: "saved".to_string(),
            has_saved_key: true,
        };
    }
    if std::env::var("RIFT_CURSEFORGE_API_KEY")
        .ok()
        .is_some_and(|v| !v.trim().is_empty())
    {
        return CurseForgeApiKeyStatus {
            configured: true,
            source: "env".to_string(),
            has_saved_key: false,
        };
    }
    if option_env!("RIFT_CURSEFORGE_API_KEY").is_some_and(|v| !v.trim().is_empty()) {
        return CurseForgeApiKeyStatus {
            configured: true,
            source: "builtin".to_string(),
            has_saved_key: false,
        };
    }
    CurseForgeApiKeyStatus {
        configured: false,
        source: "none".to_string(),
        has_saved_key: false,
    }
}

pub fn save_api_key(db: &Database, api_key: Option<&str>) -> RiftResult<CurseForgeApiKeyStatus> {
    let cleaned = api_key.map(str::trim).filter(|s| !s.is_empty());
    db.with_conn(|conn| {
        if let Some(key) = cleaned {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![CURSEFORGE_API_KEY_SETTING_KEY, key],
            )?;
        } else {
            conn.execute(
                "DELETE FROM settings WHERE key = ?1",
                params![CURSEFORGE_API_KEY_SETTING_KEY],
            )?;
        }
        Ok(())
    })?;
    Ok(get_api_key_status(db))
}

pub(crate) fn require_api_key(db: &Database) -> RiftResult<String> {
    resolve_api_key(db).ok_or_else(|| {
        RiftError::Auth(
            "CurseForge API key is not configured (set RIFT_CURSEFORGE_API_KEY or enter it in settings)"
                .to_string(),
        )
    })
}

pub(crate) fn cf_api_client(api_key: &str) -> RiftResult<reqwest::Client> {
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    let key_val = HeaderValue::from_str(api_key.trim())
        .map_err(|_| RiftError::Validation("invalid characters in CurseForge API key".to_string()))?;
    headers.insert("x-api-key", key_val);

    Ok(reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .default_headers(headers)
        .timeout(Duration::from_secs(25))
        .build()?)
}

pub(crate) fn check_cf_status(status: reqwest::StatusCode, context: &str, body: &str) -> RiftError {
    if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::UNAUTHORIZED {
        return RiftError::Auth(
            "CurseForge API key was rejected (HTTP 403). Check your API key in settings."
                .to_string(),
        );
    }
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return RiftError::Validation(
            "CurseForge API rate limit exceeded. Please try again in a moment.".to_string(),
        );
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return RiftError::NotFound(format!("{context} not found on CurseForge (404)"));
    }
    RiftError::Validation(format!(
        "{context} failed ({status}): {}",
        body.chars().take(180).collect::<String>()
    ))
}

// ---------------------------------------------------------------------------
// Raw CurseForge API v1 Response Structs
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct CfEnvelope<T> {
    data: T,
}

#[derive(Debug, Deserialize)]
struct CfSearchEnvelope {
    #[serde(default)]
    data: Vec<RawCfMod>,
    #[serde(default)]
    pagination: RawCfPagination,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCfPagination {
    #[serde(default)]
    index: u32,
    #[serde(default)]
    page_size: u32,
    #[serde(default)]
    total_count: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfCategory {
    pub id: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub is_class: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfLinks {
    #[serde(default)]
    pub website_url: Option<String>,
    #[serde(default)]
    pub wiki_url: Option<String>,
    #[serde(default)]
    pub issues_url: Option<String>,
    #[serde(default)]
    pub source_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfAuthor {
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfAsset {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfFileIndex {
    #[serde(default)]
    pub game_version: String,
    #[serde(default)]
    pub file_id: u64,
    #[serde(default)]
    pub mod_loader: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfFileHash {
    #[serde(default)]
    pub value: String,
    /// 1 = Sha1, 2 = Md5
    #[serde(default)]
    pub algo: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfDependency {
    pub mod_id: u64,
    /// 1 = EmbeddedLibrary, 2 = OptionalDependency, 3 = RequiredDependency, 4 = Tool, 5 = Incompatible, 6 = Included
    #[serde(default)]
    pub relation_type: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfFile {
    pub id: u64,
    pub mod_id: u64,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub file_name: String,
    /// 1 = Release, 2 = Beta, 3 = Alpha
    #[serde(default = "default_release_type")]
    pub release_type: u32,
    #[serde(default)]
    pub file_date: String,
    #[serde(default)]
    pub file_length: u64,
    #[serde(default)]
    pub download_count: u64,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub game_versions: Vec<String>,
    #[serde(default)]
    pub hashes: Vec<RawCfFileHash>,
    #[serde(default)]
    pub dependencies: Vec<RawCfDependency>,
    #[serde(default)]
    pub is_available: Option<bool>,
}

fn default_release_type() -> u32 {
    1
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawCfMod {
    pub id: u64,
    #[serde(default)]
    pub class_id: Option<u32>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub links: Option<RawCfLinks>,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub download_count: u64,
    #[serde(default)]
    pub thumbs_up_count: u64,
    #[serde(default)]
    pub categories: Vec<RawCfCategory>,
    #[serde(default)]
    pub authors: Vec<RawCfAuthor>,
    #[serde(default)]
    pub logo: Option<RawCfAsset>,
    #[serde(default)]
    pub screenshots: Vec<RawCfAsset>,
    #[serde(default)]
    pub latest_files: Vec<RawCfFile>,
    #[serde(default)]
    pub latest_files_indexes: Vec<RawCfFileIndex>,
    #[serde(default)]
    pub date_created: String,
    #[serde(default)]
    pub date_modified: String,
    #[serde(default)]
    pub date_released: String,
}

// ---------------------------------------------------------------------------
// Conversion Helpers
// ---------------------------------------------------------------------------

pub(crate) fn mod_loader_to_cf_id(loader: Option<&ModLoader>) -> Option<u32> {
    match loader {
        Some(ModLoader::Forge) => Some(1),
        Some(ModLoader::Fabric) => Some(4),
        Some(ModLoader::Quilt) => Some(5),
        Some(ModLoader::NeoForge) => Some(6),
        Some(ModLoader::Vanilla) | None => None,
    }
}

pub(crate) fn cf_loader_id_to_name(id: Option<u32>) -> Option<&'static str> {
    match id {
        Some(1) => Some("forge"),
        Some(4) => Some("fabric"),
        Some(5) => Some("quilt"),
        Some(6) => Some("neoforge"),
        _ => None,
    }
}

fn sort_to_cf_field(sort: Option<&str>, query_empty: bool) -> u32 {
    match sort {
        Some("downloads") => 6,  // TotalDownloads
        Some("updated") => 3,    // LastUpdated
        Some("newest") => 11,    // ReleasedDate
        Some("follows") => 2,    // Popularity
        Some("relevance") => {
            if query_empty {
                1 // Featured
            } else {
                2 // Popularity (matches best with searchFilter)
            }
        }
        _ => {
            if query_empty {
                6
            } else {
                2
            }
        }
    }
}

fn cf_release_type_str(rt: u32) -> &'static str {
    match rt {
        1 => "release",
        2 => "beta",
        3 => "alpha",
        _ => "release",
    }
}

fn cf_relation_type_str(rt: u32) -> &'static str {
    match rt {
        1 => "embedded",
        2 => "optional",
        3 => "required",
        5 => "incompatible",
        _ => "optional",
    }
}

pub(crate) fn split_cf_game_versions(raw: &[String]) -> (Vec<String>, Vec<String>) {
    let mut loaders = Vec::new();
    let mut versions = Vec::new();
    let mut seen_loaders = HashSet::new();
    let mut seen_versions = HashSet::new();

    for entry in raw {
        let trimmed = entry.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        match lower.as_str() {
            "forge" | "fabric" | "neoforge" | "quilt" => {
                if seen_loaders.insert(lower.clone()) {
                    loaders.push(lower);
                }
            }
            "client" | "server" => {}
            _ => {
                if seen_versions.insert(trimmed.to_string()) {
                    versions.push(trimmed.to_string());
                }
            }
        }
    }

    (loaders, versions)
}

fn extract_cf_mod_loaders_and_versions(m: &RawCfMod) -> (Vec<String>, Vec<String>) {
    let mut loaders = Vec::new();
    let mut seen_loaders = HashSet::new();
    let mut versions = Vec::new();
    let mut seen_versions = HashSet::new();

    for idx in &m.latest_files_indexes {
        if let Some(name) = cf_loader_id_to_name(idx.mod_loader) {
            if seen_loaders.insert(name.to_string()) {
                loaders.push(name.to_string());
            }
        }
        let gv = idx.game_version.trim();
        if !gv.is_empty() && seen_versions.insert(gv.to_string()) {
            versions.push(gv.to_string());
        }
    }

    for f in &m.latest_files {
        let (fl, fv) = split_cf_game_versions(&f.game_versions);
        for l in fl {
            if seen_loaders.insert(l.clone()) {
                loaders.push(l);
            }
        }
        for v in fv {
            if seen_versions.insert(v.clone()) {
                versions.push(v);
            }
        }
    }

    // Reverse versions so oldest -> newest matches Modrinth's `versions` ordering (where `pickLatestMcVersion` reads from the end).
    versions.reverse();
    (loaders, versions)
}

fn extract_cf_client_server_sides(files: &[RawCfFile]) -> (String, String) {
    let mut has_client = false;
    let mut has_server = false;
    for f in files {
        for gv in &f.game_versions {
            if gv.eq_ignore_ascii_case("client") {
                has_client = true;
            } else if gv.eq_ignore_ascii_case("server") {
                has_server = true;
            }
        }
    }
    if has_client && has_server {
        ("optional".to_string(), "optional".to_string())
    } else if has_client {
        ("required".to_string(), "unsupported".to_string())
    } else if has_server {
        ("unsupported".to_string(), "required".to_string())
    } else {
        (String::new(), String::new())
    }
}

fn raw_mod_to_search_hit(m: RawCfMod) -> ModrinthSearchHit {
    let (loaders, versions) = extract_cf_mod_loaders_and_versions(&m);
    let (client_side, server_side) = extract_cf_client_server_sides(&m.latest_files);
    let author = m
        .authors
        .first()
        .map(|a| a.name.trim().to_string())
        .unwrap_or_default();
    let icon_url = m
        .logo
        .as_ref()
        .and_then(|l| clean_opt_url(l.thumbnail_url.clone()).or_else(|| clean_opt_url(l.url.clone())));
    let gallery: Vec<String> = m
        .screenshots
        .iter()
        .filter_map(|s| {
            clean_opt_url(s.thumbnail_url.clone()).or_else(|| clean_opt_url(s.url.clone()))
        })
        .collect();
    let featured_gallery = gallery.first().cloned();

    let display_categories: Vec<String> = m
        .categories
        .iter()
        .filter(|c| !c.is_class.unwrap_or(false))
        .map(|c| c.name.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let mut categories = loaders;
    for cat in &m.categories {
        if !cat.is_class.unwrap_or(false) && !cat.slug.trim().is_empty() {
            let slug = cat.slug.trim().to_lowercase();
            if !categories.iter().any(|c| c == &slug) {
                categories.push(slug);
            }
        }
    }

    let latest_version = m
        .latest_files_indexes
        .first()
        .map(|idx| idx.file_id.to_string())
        .or_else(|| m.latest_files.first().map(|f| f.id.to_string()));

    let date_modified = if !m.date_modified.trim().is_empty() {
        m.date_modified
    } else {
        m.date_released
    };

    ModrinthSearchHit {
        project_id: m.id.to_string(),
        slug: m.slug,
        title: m.name,
        description: m.summary,
        author,
        icon_url,
        color: None,
        featured_gallery,
        gallery,
        downloads: m.download_count,
        follows: m.thumbs_up_count,
        categories,
        display_categories,
        client_side,
        server_side,
        versions,
        date_modified,
        latest_version,
    }
}

pub(crate) fn raw_file_to_version(f: RawCfFile) -> ModrinthVersion {
    let (loaders, game_versions) = split_cf_game_versions(&f.game_versions);
    let sha1 = f
        .hashes
        .iter()
        .find(|h| h.algo == 1 && !h.value.trim().is_empty())
        .map(|h| h.value.trim().to_lowercase());
    let filename = if !f.file_name.trim().is_empty() {
        f.file_name.clone()
    } else {
        format!("{}-{}.jar", f.mod_id, f.id)
    };
    let version_number = filename
        .strip_suffix(".jar")
        .or_else(|| filename.strip_suffix(".zip"))
        .unwrap_or(&filename)
        .to_string();

    let files = vec![ModrinthVersionFile {
        url: f.download_url.unwrap_or_default(),
        filename,
        primary: true,
        size: f.file_length,
        sha1,
        sha512: None,
    }];

    let dependencies = f
        .dependencies
        .into_iter()
        .map(|d| ModrinthDependency {
            version_id: None,
            project_id: Some(d.mod_id.to_string()),
            file_name: None,
            dependency_type: cf_relation_type_str(d.relation_type).to_string(),
        })
        .collect();

    ModrinthVersion {
        id: f.id.to_string(),
        project_id: f.mod_id.to_string(),
        name: if f.display_name.trim().is_empty() {
            version_number.clone()
        } else {
            f.display_name
        },
        version_number,
        version_type: cf_release_type_str(f.release_type).to_string(),
        changelog: None,
        date_published: f.file_date,
        downloads: f.download_count,
        loaders,
        game_versions,
        files,
        dependencies,
    }
}

pub(crate) fn verify_cf_hashes(bytes: &[u8], hashes: &[RawCfFileHash]) -> RiftResult<()> {
    if let Some(sha1_hash) = hashes
        .iter()
        .find(|h| h.algo == 1 && !h.value.trim().is_empty())
    {
        let digest = Sha1::digest(bytes);
        let actual = hex_encode(&digest);
        if !actual.eq_ignore_ascii_case(sha1_hash.value.trim()) {
            return Err(RiftError::Validation(
                "downloaded file failed SHA-1 verification".to_string(),
            ));
        }
        return Ok(());
    }

    if let Some(md5_hash) = hashes
        .iter()
        .find(|h| h.algo == 2 && !h.value.trim().is_empty())
    {
        let digest = md5::compute(bytes);
        let actual = hex_encode(&digest.0);
        if !actual.eq_ignore_ascii_case(md5_hash.value.trim()) {
            return Err(RiftError::Validation(
                "downloaded file failed MD5 verification".to_string(),
            ));
        }
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// Category Mapping (Dynamic with Alias Matching)
// ---------------------------------------------------------------------------

fn category_aliases(ui_slug: &str) -> &'static [&'static str] {
    match ui_slug {
        // Mods
        "optimization" => &["performance", "optimization", "mc-miscellaneous"],
        "utility" => &["utility-qol", "utility", "qol", "map-information", "server-utility"],
        "decoration" => &["cosmetic", "decoration", "building-gadgets"],
        "technology" => &["technology", "tech", "technology-automation", "technology-energy"],
        "magic" => &["magic"],
        "adventure" => &["adventure-rpg", "adventure", "rpg"],
        "worldgen" => &["world-gen", "worldgen", "world-biomes", "world-structures"],
        "storage" => &["storage", "technology-item-fluid-energy-transport"],
        "library" => &["library-api", "api-and-library", "library"],
        // Modpacks
        "lightweight" => &["small-light", "lightweight", "vanilla-plus"],
        "quests" => &["quests"],
        "challenging" => &["hardcore", "challenging", "combat-pvp"],
        "multiplayer" => &["multiplayer"],
        "kitchen-sink" => &["extra-large", "kitchen-sink", "exploration"],
        // Resource packs
        "16x" => &["sixteen-x", "16x"],
        "32x" => &["thirty-two-x", "32x"],
        "64x" => &["sixty-four-x", "64x"],
        "simplistic" => &["traditional", "simplistic", "cartoon"],
        "realistic" => &["photo-realistic", "realistic"],
        "tweaks" => &["mod-support", "tweaks", "data-packs"],
        "gui" => &["gui", "fonts"],
        "audio" => &["audio", "sound"],
        "vanilla-like" => &["vanilla", "vanilla-like", "traditional"],
        // Shaders
        "atmospheric" => &["atmospheric", "realistic"],
        "semi-realistic" => &["semi-realistic", "realistic"],
        "fantasy" => &["fantasy"],
        "cartoon" => &["cartoon", "stylized"],
        "shadows" => &["vanilla", "realistic"],
        "reflections" => &["realistic", "atmospheric"],
        _ => &[],
    }
}

fn match_cf_category_id(categories: &[RawCfCategory], ui_slug: &str) -> Option<u32> {
    let trimmed = ui_slug.trim().to_lowercase();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(numeric) = trimmed.parse::<u32>() {
        return Some(numeric);
    }

    let mut candidates: Vec<&str> = vec![trimmed.as_str()];
    candidates.extend_from_slice(category_aliases(&trimmed));

    // Exact slug match first
    for alias in &candidates {
        if let Some(cat) = categories
            .iter()
            .find(|c| !c.is_class.unwrap_or(false) && c.slug.eq_ignore_ascii_case(alias))
        {
            return Some(cat.id);
        }
    }

    // Substring match against slug or name
    for alias in &candidates {
        if let Some(cat) = categories.iter().find(|c| {
            !c.is_class.unwrap_or(false)
                && (c.slug.to_lowercase().contains(alias) || c.name.to_lowercase().contains(alias))
        }) {
            return Some(cat.id);
        }
    }

    None
}

async fn load_class_categories(
    client: &reqwest::Client,
    class_id: u32,
) -> Vec<RawCfCategory> {
    {
        let cache = category_cache().read().await;
        if let Some(existing) = cache.get(&class_id) {
            return existing.clone();
        }
    }

    let url = format!("{CURSEFORGE_API_BASE}/categories");
    let Ok(resp) = client
        .get(&url)
        .query(&[
            ("gameId", MC_GAME_ID.to_string()),
            ("classId", class_id.to_string()),
        ])
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(env) = resp.json::<CfEnvelope<Vec<RawCfCategory>>>().await else {
        return Vec::new();
    };

    let mut cache = category_cache().write().await;
    cache.insert(class_id, env.data.clone());
    env.data
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

async fn search_projects(
    db: &Database,
    params: ModrinthSearchParams,
    class_id: u32,
) -> RiftResult<ModrinthSearchResult> {
    let api_key = require_api_key(db)?;
    let client = cf_api_client(&api_key)?;

    let query_trimmed = params.query.trim();
    let limit = params.limit.clamp(1, 50);
    let max_offset = CURSEFORGE_MAX_PAGINATION_WINDOW.saturating_sub(limit);
    let offset = params.offset.min(max_offset);
    let sort_field = sort_to_cf_field(params.sort.as_deref(), query_trimmed.is_empty());

    let mut query_pairs: Vec<(&str, String)> = vec![
        ("gameId", MC_GAME_ID.to_string()),
        ("classId", class_id.to_string()),
        ("sortField", sort_field.to_string()),
        ("sortOrder", "desc".to_string()),
        ("index", offset.to_string()),
        ("pageSize", limit.to_string()),
    ];

    if !query_trimmed.is_empty() {
        query_pairs.push(("searchFilter", query_trimmed.to_string()));
    }

    if let Some(mc_ver) = params.mc_version.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        query_pairs.push(("gameVersion", mc_ver.to_string()));
    }

    if class_id == CLASS_MODS || class_id == CLASS_MODPACKS {
        match params.loader.as_ref() {
            Some(ModLoader::Quilt) if class_id == CLASS_MODS => {
                // Quilt runs Fabric mods as well
                query_pairs.push(("modLoaderTypes", "[5,4]".to_string()));
            }
            other => {
                if let Some(loader_id) = mod_loader_to_cf_id(other) {
                    query_pairs.push(("modLoaderType", loader_id.to_string()));
                }
            }
        }
    }

    if let Some(first_cat) = params
        .categories
        .iter()
        .map(|s| s.trim())
        .find(|s| !s.is_empty())
    {
        let class_cats = load_class_categories(&client, class_id).await;
        if let Some(cat_id) = match_cf_category_id(&class_cats, first_cat) {
            query_pairs.push(("categoryId", cat_id.to_string()));
        }
    }

    let url = format!("{CURSEFORGE_API_BASE}/mods/search");
    let resp = client.get(&url).query(&query_pairs).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(check_cf_status(status, "CurseForge search", &text));
    }

    let raw: CfSearchEnvelope = resp.json().await?;
    let total_hits = raw
        .pagination
        .total_count
        .min(CURSEFORGE_MAX_PAGINATION_WINDOW as u64) as u32;

    Ok(ModrinthSearchResult {
        hits: raw.data.into_iter().map(raw_mod_to_search_hit).collect(),
        offset: raw.pagination.index,
        limit: if raw.pagination.page_size > 0 {
            raw.pagination.page_size
        } else {
            limit
        },
        total_hits,
    })
}

pub async fn search_mods(
    db: &Database,
    params: ModrinthSearchParams,
) -> RiftResult<ModrinthSearchResult> {
    search_projects(db, params, CLASS_MODS).await
}

pub async fn search_modpacks(
    db: &Database,
    params: ModrinthSearchParams,
) -> RiftResult<ModrinthSearchResult> {
    search_projects(db, params, CLASS_MODPACKS).await
}

pub async fn search_resourcepacks(
    db: &Database,
    params: ModrinthSearchParams,
) -> RiftResult<ModrinthSearchResult> {
    let mut cleaned = params;
    cleaned.loader = None;
    search_projects(db, cleaned, CLASS_RESOURCEPACKS).await
}

pub async fn search_shaders(
    db: &Database,
    params: ModrinthSearchParams,
) -> RiftResult<ModrinthSearchResult> {
    let mut cleaned = params;
    cleaned.loader = None;
    search_projects(db, cleaned, CLASS_SHADERS).await
}

// ---------------------------------------------------------------------------
// Project Details & Versions
// ---------------------------------------------------------------------------

pub(crate) async fn get_raw_mod(client: &reqwest::Client, mod_id: u64) -> RiftResult<RawCfMod> {
    let url = format!("{CURSEFORGE_API_BASE}/mods/{mod_id}");
    let resp = client.get(&url).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(check_cf_status(
            status,
            &format!("CurseForge project '{mod_id}'"),
            &text,
        ));
    }
    let env: CfEnvelope<RawCfMod> = resp.json().await?;
    Ok(env.data)
}

async fn resolve_mod_by_slug(
    client: &reqwest::Client,
    slug: &str,
    class_id_hint: Option<u32>,
) -> RiftResult<RawCfMod> {
    let url = format!("{CURSEFORGE_API_BASE}/mods/search");
    let mut pairs = vec![
        ("gameId", MC_GAME_ID.to_string()),
        ("slug", slug.to_string()),
    ];
    if let Some(cid) = class_id_hint {
        pairs.push(("classId", cid.to_string()));
    }
    let resp = client.get(&url).query(&pairs).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(check_cf_status(
            status,
            &format!("CurseForge project '{slug}'"),
            &text,
        ));
    }
    let env: CfSearchEnvelope = resp.json().await?;
    env.data
        .into_iter()
        .find(|m| m.slug.eq_ignore_ascii_case(slug))
        .ok_or_else(|| RiftError::NotFound(format!("CurseForge project '{slug}' not found")))
}

async fn get_mod_description(client: &reqwest::Client, mod_id: u64) -> String {
    let url = format!("{CURSEFORGE_API_BASE}/mods/{mod_id}/description");
    let Ok(resp) = client.get(&url).send().await else {
        return String::new();
    };
    if !resp.status().is_success() {
        return String::new();
    }
    resp.json::<CfEnvelope<String>>()
        .await
        .map(|e| e.data)
        .unwrap_or_default()
}

pub async fn get_project(
    db: &Database,
    project_id_or_slug: &str,
) -> RiftResult<ModrinthProjectDetails> {
    let trimmed = project_id_or_slug.trim();
    if trimmed.is_empty() || trimmed.contains('/') || trimmed.contains("..") {
        return Err(RiftError::Validation(
            "invalid CurseForge project id".to_string(),
        ));
    }

    let api_key = require_api_key(db)?;
    let client = cf_api_client(&api_key)?;

    let (raw, body) = if let Ok(mod_id) = trimmed.parse::<u64>() {
        let (mod_res, desc) = tokio::join!(
            get_raw_mod(&client, mod_id),
            get_mod_description(&client, mod_id)
        );
        (mod_res?, desc)
    } else {
        let found = match resolve_mod_by_slug(&client, trimmed, None).await {
            Ok(m) => m,
            Err(_) => resolve_mod_by_slug(&client, trimmed, Some(CLASS_MODPACKS)).await?,
        };
        let desc = get_mod_description(&client, found.id).await;
        (found, desc)
    };

    let (loaders, game_versions) = extract_cf_mod_loaders_and_versions(&raw);
    let (client_side, server_side) = extract_cf_client_server_sides(&raw.latest_files);
    let icon_url = raw
        .logo
        .as_ref()
        .and_then(|l| clean_opt_url(l.url.clone()).or_else(|| clean_opt_url(l.thumbnail_url.clone())));

    let gallery: Vec<ModrinthGalleryImage> = raw
        .screenshots
        .iter()
        .enumerate()
        .filter_map(|(idx, s)| {
            let url = clean_opt_url(s.url.clone()).or_else(|| clean_opt_url(s.thumbnail_url.clone()))?;
            Some(ModrinthGalleryImage {
                url: url.clone(),
                raw_url: clean_opt_url(s.url.clone()),
                featured: idx == 0,
                title: clean_opt_url(s.title.clone()),
                description: clean_opt_url(s.description.clone()),
                created: String::new(),
                ordering: idx as i64,
            })
        })
        .collect();

    let categories: Vec<String> = raw
        .categories
        .iter()
        .filter(|c| !c.is_class.unwrap_or(false))
        .map(|c| c.name.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let links = raw.links.as_ref();
    Ok(ModrinthProjectDetails {
        id: raw.id.to_string(),
        slug: raw.slug,
        title: raw.name,
        description: raw.summary,
        body,
        categories,
        loaders,
        game_versions,
        downloads: raw.download_count,
        followers: raw.thumbs_up_count,
        icon_url,
        color: None,
        gallery,
        source_url: links.and_then(|l| clean_opt_url(l.source_url.clone())),
        issues_url: links.and_then(|l| clean_opt_url(l.issues_url.clone())),
        wiki_url: links.and_then(|l| clean_opt_url(l.wiki_url.clone())),
        discord_url: None,
        website_url: links.and_then(|l| clean_opt_url(l.website_url.clone())),
        client_side,
        server_side,
        license_id: None,
        published: raw.date_created,
        updated: if !raw.date_modified.trim().is_empty() {
            raw.date_modified
        } else {
            raw.date_released
        },
    })
}

async fn fetch_cf_files(
    client: &reqwest::Client,
    mod_id: u64,
    mc_version: Option<&str>,
    loader_id: Option<u32>,
) -> RiftResult<Vec<RawCfFile>> {
    let url = format!("{CURSEFORGE_API_BASE}/mods/{mod_id}/files");
    let mut query_pairs: Vec<(&str, String)> = vec![("pageSize", "50".to_string())];
    if let Some(ver) = mc_version.map(str::trim).filter(|s| !s.is_empty()) {
        query_pairs.push(("gameVersion", ver.to_string()));
    }
    if let Some(lid) = loader_id {
        query_pairs.push(("modLoaderType", lid.to_string()));
    }

    let resp = client.get(&url).query(&query_pairs).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(check_cf_status(
            status,
            &format!("CurseForge files for '{mod_id}'"),
            &text,
        ));
    }

    let env: CfEnvelope<Vec<RawCfFile>> = resp.json().await?;
    Ok(env
        .data
        .into_iter()
        .filter(|f| f.is_available.unwrap_or(true))
        .collect())
}

pub(crate) async fn get_raw_file(
    client: &reqwest::Client,
    mod_id: u64,
    file_id: u64,
) -> RiftResult<RawCfFile> {
    let url = format!("{CURSEFORGE_API_BASE}/mods/{mod_id}/files/{file_id}");
    let resp = client.get(&url).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(check_cf_status(
            status,
            &format!("CurseForge file '{mod_id}/{file_id}'"),
            &text,
        ));
    }
    let env: CfEnvelope<RawCfFile> = resp.json().await?;
    Ok(env.data)
}

pub(crate) async fn get_files_batch(
    client: &reqwest::Client,
    file_ids: &[u64],
) -> RiftResult<HashMap<u64, RawCfFile>> {
    let mut map = HashMap::new();
    if file_ids.is_empty() {
        return Ok(map);
    }

    let unique: Vec<u64> = {
        let mut seen = HashSet::new();
        file_ids
            .iter()
            .copied()
            .filter(|id| seen.insert(*id))
            .collect()
    };

    let url = format!("{CURSEFORGE_API_BASE}/mods/files");
    for chunk in unique.chunks(100) {
        let payload = serde_json::json!({ "fileIds": chunk });
        let resp = client.post(&url).json(&payload).send().await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(check_cf_status(status, "CurseForge batch files lookup", &text));
        }
        let env: CfEnvelope<Vec<RawCfFile>> = resp.json().await?;
        for f in env.data {
            map.insert(f.id, f);
        }
    }

    Ok(map)
}

pub(crate) async fn get_mods_batch(
    client: &reqwest::Client,
    mod_ids: &[u64],
) -> HashMap<u64, RawCfMod> {
    let mut map = HashMap::new();
    if mod_ids.is_empty() {
        return map;
    }

    let unique: Vec<u64> = {
        let mut seen = HashSet::new();
        mod_ids
            .iter()
            .copied()
            .filter(|id| seen.insert(*id))
            .collect()
    };

    let url = format!("{CURSEFORGE_API_BASE}/mods");
    for chunk in unique.chunks(100) {
        let payload = serde_json::json!({ "modIds": chunk });
        let Ok(resp) = client
            .post(&url)
            .json(&payload)
            .timeout(Duration::from_secs(20))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(env) = resp.json::<CfEnvelope<Vec<RawCfMod>>>().await else {
            continue;
        };
        for m in env.data {
            map.insert(m.id, m);
        }
    }

    map
}

pub(crate) async fn resolve_file_download_url(
    client: &reqwest::Client,
    file: &RawCfFile,
) -> Option<String> {
    if let Some(url) = file
        .download_url
        .as_deref()
        .map(str::trim)
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
    {
        return Some(url.to_string());
    }

    let endpoint = format!(
        "{CURSEFORGE_API_BASE}/mods/{}/files/{}/download-url",
        file.mod_id, file.id
    );
    let resp = client.get(&endpoint).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let env: CfEnvelope<Option<String>> = resp.json().await.ok()?;
    env.data
        .map(|s| s.trim().to_string())
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
}

fn parse_cf_mod_id(raw: &str) -> RiftResult<u64> {
    raw.trim()
        .parse::<u64>()
        .map_err(|_| RiftError::Validation(format!("invalid CurseForge project id '{raw}'")))
}

async fn get_project_versions_inner(
    db: &Database,
    project_id: &str,
    mc_version: Option<&str>,
    loader: Option<&ModLoader>,
    include_fabric_for_quilt: bool,
) -> RiftResult<Vec<ModrinthVersion>> {
    let mod_id = parse_cf_mod_id(project_id)?;
    let api_key = require_api_key(db)?;
    let client = cf_api_client(&api_key)?;

    let mut files = if include_fabric_for_quilt && matches!(loader, Some(ModLoader::Quilt)) {
        let (quilt_res, fabric_res) = tokio::join!(
            fetch_cf_files(&client, mod_id, mc_version, Some(5)),
            fetch_cf_files(&client, mod_id, mc_version, Some(4))
        );
        let mut combined = quilt_res.unwrap_or_default();
        let mut seen: HashSet<u64> = combined.iter().map(|f| f.id).collect();
        for f in fabric_res.unwrap_or_default() {
            if seen.insert(f.id) {
                combined.push(f);
            }
        }
        combined.sort_by(|a, b| b.file_date.cmp(&a.file_date));
        combined
    } else {
        fetch_cf_files(&client, mod_id, mc_version, mod_loader_to_cf_id(loader)).await?
    };

    // Modpacks on CurseForge sometimes omit the modLoader tag on individual files; if filtered list is empty and loader was set, fall back to mc_version-only.
    if files.is_empty() && loader.is_some() && !include_fabric_for_quilt {
        files = fetch_cf_files(&client, mod_id, mc_version, None).await?;
    }

    Ok(files.into_iter().map(raw_file_to_version).collect())
}

pub async fn get_project_versions(
    db: &Database,
    project_id: &str,
    mc_version: Option<&str>,
    loader: Option<&ModLoader>,
) -> RiftResult<Vec<ModrinthVersion>> {
    get_project_versions_inner(db, project_id, mc_version, loader, true).await
}

pub async fn get_modpack_versions(
    db: &Database,
    project_id: &str,
    mc_version: Option<&str>,
    loader: Option<&ModLoader>,
) -> RiftResult<Vec<ModrinthVersion>> {
    get_project_versions_inner(db, project_id, mc_version, loader, false).await
}

pub async fn get_content_versions(
    db: &Database,
    project_id: &str,
    mc_version: Option<&str>,
) -> RiftResult<Vec<ModrinthVersion>> {
    get_project_versions_inner(db, project_id, mc_version, None, false).await
}

// ---------------------------------------------------------------------------
// Mod & Content Pack Installation
// ---------------------------------------------------------------------------

async fn download_cf_file_to_dir(
    api_client: &reqwest::Client,
    dl_client: &reqwest::Client,
    target_dir: &Path,
    file: &RawCfFile,
    sources: &mut HashMap<String, ModSourceRecord>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    on_download_pct: &(dyn Fn(u8, &str) + Send + Sync),
) -> RiftResult<String> {
    let download_url = resolve_file_download_url(api_client, file)
        .await
        .ok_or_else(|| {
            let label = title
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&file.file_name);
            RiftError::Validation(format!(
                "'{label}' has third-party downloads disabled by its author on CurseForge. Download it manually from CurseForge and drag the file into this instance."
            ))
        })?;

    let raw_name = if !file.file_name.trim().is_empty() {
        file.file_name.as_str()
    } else {
        "mod.jar"
    };
    let requested_filename = sanitize_jar_filename(raw_name)?;
    let project_id = file.mod_id.to_string();
    let filename = available_mod_filename(target_dir, sources, &requested_filename, &project_id);

    on_download_pct(0, &filename);
    let progress_state = std::sync::Mutex::new((0u8, Instant::now()));
    let on_progress = |p: crate::http_retry::DownloadProgress| {
        if let Some(total) = p.total_bytes {
            if total > 0 {
                let pct = ((p.downloaded_bytes as f64 / total as f64) * 100.0)
                    .round()
                    .clamp(0.0, 100.0) as u8;
                if let Ok(mut guard) = progress_state.lock() {
                    if p.reset {
                        *guard = (pct, Instant::now());
                        on_download_pct(pct, &filename);
                    } else if (pct >= guard.0.saturating_add(2)
                        && guard.1.elapsed() >= Duration::from_millis(45))
                        || (pct == 100 && guard.0 != 100)
                    {
                        *guard = (pct, Instant::now());
                        on_download_pct(pct, &filename);
                    }
                }
            }
        }
    };
    let bytes = crate::http_retry::download_bytes_resumable(
        dl_client,
        &download_url,
        (file.file_length > 0).then_some(file.file_length),
        None,
        &filename,
        false,
        Some(&on_progress),
    )
    .await?;

    verify_cf_hashes(&bytes, &file.hashes)?;

    let part_path = target_dir.join(format!(".{filename}.{}.part", Uuid::new_v4().simple()));
    let staged = (|| -> RiftResult<()> {
        let mut out = std::fs::File::create(&part_path)?;
        out.write_all(&bytes)?;
        out.flush()?;
        Ok(())
    })();
    if let Err(err) = staged {
        let _ = std::fs::remove_file(&part_path);
        return Err(err);
    }

    let dest_path = target_dir.join(&filename);
    if let Err(err) = replace_file(&part_path, &dest_path) {
        let _ = std::fs::remove_file(&part_path);
        return Err(err);
    }

    let stale_keys: Vec<String> = sources
        .iter()
        .filter(|(existing_name, rec)| {
            rec.source == "curseforge"
                && rec.project_id == project_id
                && existing_name.as_str() != filename.as_str()
        })
        .map(|(k, _)| k.clone())
        .collect();
    for old_name in stale_keys {
        let _ = std::fs::remove_file(target_dir.join(&old_name));
        let _ = std::fs::remove_file(target_dir.join(format!("{old_name}.disabled")));
        sources.remove(&old_name);
    }

    let _ = std::fs::remove_file(target_dir.join(format!("{filename}.disabled")));

    sources.insert(
        filename.clone(),
        ModSourceRecord {
            source: "curseforge".to_string(),
            project_id,
            version_id: file.id.to_string(),
            slug,
            title,
            icon_url,
        },
    );

    Ok(filename)
}

fn pick_best_cf_file(files: &[RawCfFile]) -> Option<RawCfFile> {
    if files.is_empty() {
        return None;
    }
    if let Some(rel) = files.iter().find(|f| f.release_type == 1) {
        return Some(rel.clone());
    }
    if let Some(beta) = files.iter().find(|f| f.release_type == 2) {
        return Some(beta.clone());
    }
    files.first().cloned()
}

#[allow(clippy::too_many_arguments)]
pub async fn install_mod(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    mc_version: &str,
    loader: &ModLoader,
    project_id: &str,
    version_id: Option<&str>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    progress_sink: Option<ModInstallProgressSink>,
) -> RiftResult<ModrinthInstallResult> {
    let emit_progress = |progress: u8, dependency: Option<&str>| {
        if let Some(sink) = &progress_sink {
            sink(ModInstallProgress {
                progress,
                dependency: dependency.map(str::to_owned),
            });
        }
    };

    emit_progress(5, None);
    let mod_id = parse_cf_mod_id(project_id)?;
    let api_key = require_api_key(db)?;
    let api = cf_api_client(&api_key)?;
    let dl = download_client()?;

    let mods_dir = paths.instance_dir(instance_id).join("mods");
    std::fs::create_dir_all(&mods_dir)?;

    let loader_opt = if matches!(loader, ModLoader::Vanilla) {
        None
    } else {
        Some(loader)
    };

    let target_file = if let Some(vid) = version_id.map(str::trim).filter(|s| !s.is_empty()) {
        let file_id = vid
            .parse::<u64>()
            .map_err(|_| RiftError::Validation(format!("invalid CurseForge file id '{vid}'")))?;
        get_raw_file(&api, mod_id, file_id).await?
    } else {
        let candidates = if matches!(loader, ModLoader::Quilt) {
            let mut q = fetch_cf_files(&api, mod_id, Some(mc_version), Some(5))
                .await
                .unwrap_or_default();
            if q.is_empty() {
                q = fetch_cf_files(&api, mod_id, Some(mc_version), Some(4))
                    .await
                    .unwrap_or_default();
            }
            q
        } else {
            fetch_cf_files(&api, mod_id, Some(mc_version), mod_loader_to_cf_id(loader_opt)).await?
        };
        pick_best_cf_file(&candidates).ok_or_else(|| {
            RiftError::NotFound(format!(
                "no compatible CurseForge build found for Minecraft {mc_version} ({})",
                loader.as_str()
            ))
        })?
    };

    let mut dep_queue: VecDeque<u64> = target_file
        .dependencies
        .iter()
        .filter(|d| d.relation_type == 3) // RequiredDependency
        .map(|d| d.mod_id)
        .collect();

    const DOWNLOADS_COMPLETE: u8 = 98;
    let main_end = if dep_queue.is_empty() {
        DOWNLOADS_COMPLETE
    } else {
        78
    };

    let install_lock = mod_install_lock(&mods_dir)?;
    let _install_guard = install_lock.lock().await;
    let mut sources = instances::read_mod_sources(&mods_dir);

    let main_cb = |pct: u8, _: &str| {
        let mapped = 12 + ((pct as u16 * (main_end - 12) as u16) / 100) as u8;
        emit_progress(mapped, None);
    };

    let installed_file = download_cf_file_to_dir(
        &api,
        &dl,
        &mods_dir,
        &target_file,
        &mut sources,
        slug,
        title,
        icon_url,
        &main_cb,
    )
    .await?;

    let mut visited_mods: HashSet<u64> = HashSet::new();
    visited_mods.insert(mod_id);

    let mut progress = main_end;
    let mut installed_dependencies: Vec<String> = Vec::new();

    while let Some(dep_mod_id) = dep_queue.pop_front() {
        if installed_dependencies.len() >= MAX_DEPENDENCY_INSTALLS {
            break;
        }
        let dep_id_str = dep_mod_id.to_string();
        if visited_mods.contains(&dep_mod_id)
            || is_project_already_installed(&mods_dir, &sources, &dep_id_str)
        {
            continue;
        }
        visited_mods.insert(dep_mod_id);

        let dep_candidates = if matches!(loader, ModLoader::Quilt) {
            let mut q = fetch_cf_files(&api, dep_mod_id, Some(mc_version), Some(5))
                .await
                .unwrap_or_default();
            if q.is_empty() {
                q = fetch_cf_files(&api, dep_mod_id, Some(mc_version), Some(4))
                    .await
                    .unwrap_or_default();
            }
            q
        } else {
            fetch_cf_files(
                &api,
                dep_mod_id,
                Some(mc_version),
                mod_loader_to_cf_id(loader_opt),
            )
            .await
            .unwrap_or_default()
        };

        let Some(dep_file) = pick_best_cf_file(&dep_candidates) else {
            continue;
        };

        let dep_meta = get_raw_mod(&api, dep_mod_id).await.ok();
        let dep_title = dep_meta
            .as_ref()
            .map(|m| m.name.trim().to_string())
            .filter(|s| !s.is_empty());
        let dep_slug = dep_meta.as_ref().map(|m| m.slug.clone());
        let dep_icon = dep_meta
            .as_ref()
            .and_then(|m| m.logo.as_ref())
            .and_then(|l| clean_opt_url(l.thumbnail_url.clone()).or_else(|| clean_opt_url(l.url.clone())));

        let transitive: Vec<u64> = dep_file
            .dependencies
            .iter()
            .filter(|d| d.relation_type == 3)
            .map(|d| d.mod_id)
            .collect();

        let remaining = 1 + dep_queue.len() + transitive.len();
        let share = usize::from(DOWNLOADS_COMPLETE.saturating_sub(progress)).div_ceil(remaining) as u8;
        let dep_cb = |pct: u8, filename: &str| {
            let mapped = progress + ((pct as u16 * share as u16) / 100) as u8;
            emit_progress(mapped, Some(dep_title.as_deref().unwrap_or(filename)));
        };

        if let Ok(dep_filename) = download_cf_file_to_dir(
            &api,
            &dl,
            &mods_dir,
            &dep_file,
            &mut sources,
            dep_slug,
            dep_title.clone(),
            dep_icon,
            &dep_cb,
        )
        .await
        {
            installed_dependencies.push(dep_title.unwrap_or(dep_filename));
            dep_queue.extend(transitive);
        }
        progress = progress.saturating_add(share).min(DOWNLOADS_COMPLETE);
    }

    instances::write_mod_sources(&mods_dir, &sources)?;
    let mods = instances::list_instance_mods(paths, instance_id)?;
    emit_progress(100, None);

    Ok(ModrinthInstallResult {
        installed_file,
        project_id: mod_id.to_string(),
        version_id: target_file.id.to_string(),
        installed_dependencies,
        mods,
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn install_content_pack(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    mc_version: &str,
    kind: ContentPackKind,
    project_id: &str,
    version_id: Option<&str>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    progress_sink: Option<ModInstallProgressSink>,
) -> RiftResult<ContentInstallResult> {
    let emit = |progress: u8| {
        if let Some(sink) = &progress_sink {
            sink(ModInstallProgress {
                progress,
                dependency: None,
            });
        }
    };

    emit(6);
    let mod_id = parse_cf_mod_id(project_id)?;
    let api_key = require_api_key(db)?;
    let api = cf_api_client(&api_key)?;
    let dl = download_client()?;

    let target_dir = paths.instance_dir(instance_id).join(kind.folder_name());
    std::fs::create_dir_all(&target_dir)?;

    let target_file = if let Some(vid) = version_id.map(str::trim).filter(|s| !s.is_empty()) {
        let file_id = vid
            .parse::<u64>()
            .map_err(|_| RiftError::Validation(format!("invalid CurseForge file id '{vid}'")))?;
        get_raw_file(&api, mod_id, file_id).await?
    } else {
        let filtered = fetch_cf_files(&api, mod_id, Some(mc_version), None).await?;
        match pick_best_cf_file(&filtered) {
            Some(f) => f,
            None => {
                let all = fetch_cf_files(&api, mod_id, None, None).await?;
                pick_best_cf_file(&all).ok_or_else(|| {
                    RiftError::NotFound(format!(
                        "no downloadable CurseForge build found for '{project_id}'"
                    ))
                })?
            }
        }
    };

    let install_lock = mod_install_lock(&target_dir)?;
    let _guard = install_lock.lock().await;
    let mut sources = read_pack_sources(&target_dir, kind.manifest_name());

    let dl_cb = |pct: u8, _: &str| {
        let mapped = 14 + ((pct as u16 * 80) / 100) as u8;
        emit(mapped.min(94));
    };

    let filename = download_cf_file_to_dir(
        &api,
        &dl,
        &target_dir,
        &target_file,
        &mut sources,
        slug,
        title,
        icon_url,
        &dl_cb,
    )
    .await?;

    write_pack_sources(&target_dir, kind.manifest_name(), &sources)?;
    emit(100);

    Ok(ContentInstallResult {
        installed_file: filename,
        project_id: mod_id.to_string(),
        version_id: target_file.id.to_string(),
    })
}

// ---------------------------------------------------------------------------
// Updates for CurseForge Mods & Modpacks
// ---------------------------------------------------------------------------

pub async fn check_instance_mod_updates(
    db: &Database,
    paths: &AppPaths,
    instance_id: &str,
    mc_version: &str,
    loader: &ModLoader,
) -> Vec<ModUpdateInfo> {
    if matches!(loader, ModLoader::Vanilla) {
        return Vec::new();
    }
    let Some(api_key) = resolve_api_key(db) else {
        return Vec::new();
    };
    let Ok(api) = cf_api_client(&api_key) else {
        return Vec::new();
    };
    let Ok(installed) = instances::list_instance_mods(paths, instance_id) else {
        return Vec::new();
    };

    let cf_mods: Vec<_> = installed
        .into_iter()
        .filter(|m| m.source.as_deref() == Some("curseforge"))
        .filter_map(|m| {
            let mod_id = m.project_id.as_deref()?.parse::<u64>().ok()?;
            Some((m, mod_id))
        })
        .collect();

    if cf_mods.is_empty() {
        return Vec::new();
    }

    let loader_id = mod_loader_to_cf_id(Some(loader));
    let mut updates = Vec::new();

    for (m, mod_id) in cf_mods {
        let files = match fetch_cf_files(&api, mod_id, Some(mc_version), loader_id).await {
            Ok(list) => list,
            Err(_) => continue,
        };
        let Some(latest) = pick_best_cf_file(&files) else {
            continue;
        };
        let latest_id = latest.id.to_string();
        if m.version_id.as_deref() == Some(latest_id.as_str()) {
            continue;
        }
        // Only treat newer numeric file IDs as updates
        if let Some(cur_id) = m.version_id.as_deref().and_then(|s| s.parse::<u64>().ok()) {
            if latest.id <= cur_id {
                continue;
            }
        }
        let ver = raw_file_to_version(latest);
        let file_size = ver.files.first().map(|f| f.size).unwrap_or(0);
        updates.push(ModUpdateInfo {
            source: "curseforge".to_string(),
            file_name: m.file_name,
            display_name: m.display_name,
            project_id: mod_id.to_string(),
            current_version_id: m.version_id,
            latest_version_id: ver.id,
            latest_version_number: ver.version_number,
            latest_version_name: ver.name,
            date_published: ver.date_published,
            file_size,
            enabled: m.enabled,
        });
    }

    updates
}

pub async fn check_modpack_update(
    db: &Database,
    instance: &Instance,
) -> RiftResult<Option<ModpackUpdateInfo>> {
    let Some(project_id) = instance.modpack_project_id.as_deref() else {
        return Ok(None);
    };
    let Some(api_key) = resolve_api_key(db) else {
        return Ok(None);
    };
    let Ok(mod_id) = project_id.parse::<u64>() else {
        return Ok(None);
    };
    let api = cf_api_client(&api_key)?;
    let loader_opt = match instance.loader {
        ModLoader::Vanilla => None,
        ref other => Some(other),
    };
    let versions = get_modpack_versions(db, project_id, None, loader_opt).await?;
    let Some(latest) = pick_best_version(&versions) else {
        return Ok(None);
    };
    if instance.modpack_version_id.as_deref() == Some(latest.id.as_str()) {
        return Ok(None);
    }
    if let (Some(cur_id), Ok(lat_id)) = (
        instance
            .modpack_version_id
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok()),
        latest.id.parse::<u64>(),
    ) {
        if lat_id <= cur_id {
            return Ok(None);
        }
    }

    let website_url = get_raw_mod(&api, mod_id)
        .await
        .ok()
        .and_then(|m| m.links.and_then(|l| clean_opt_url(l.website_url)));

    Ok(Some(ModpackUpdateInfo {
        source: "curseforge".to_string(),
        project_id: project_id.to_string(),
        current_version_id: instance.modpack_version_id.clone(),
        current_version_name: instance.modpack_version_name.clone(),
        latest_version_id: latest.id,
        latest_version_number: latest.version_number,
        latest_version_name: latest.name,
        date_published: latest.date_published,
        changelog: latest.changelog,
        website_url,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_curseforge_game_versions_and_loaders() {
        let raw = vec![
            "1.21.1".to_string(),
            "NeoForge".to_string(),
            "Client".to_string(),
            "Fabric".to_string(),
            "1.21".to_string(),
            "Server".to_string(),
        ];
        let (loaders, versions) = split_cf_game_versions(&raw);
        assert_eq!(loaders, vec!["neoforge", "fabric"]);
        assert_eq!(versions, vec!["1.21.1", "1.21"]);
    }

    #[test]
    fn verifies_sha1_and_md5_hashes() {
        let data = b"hello curseforge";
        let sha1 = hex_encode(&Sha1::digest(data));
        let md5 = hex_encode(&md5::compute(data).0);

        verify_cf_hashes(
            data,
            &[RawCfFileHash {
                value: sha1,
                algo: 1,
            }],
        )
        .expect("valid sha1");

        verify_cf_hashes(
            data,
            &[RawCfFileHash {
                value: md5,
                algo: 2,
            }],
        )
        .expect("valid md5");

        assert!(verify_cf_hashes(
            data,
            &[RawCfFileHash {
                value: "0000000000000000000000000000000000000000".to_string(),
                algo: 1,
            }],
        )
        .is_err());
    }

    #[test]
    fn matches_category_aliases_dynamically() {
        let cats = vec![
            RawCfCategory {
                id: 412,
                name: "Technology".to_string(),
                slug: "technology".to_string(),
                is_class: Some(false),
            },
            RawCfCategory {
                id: 421,
                name: "API and Library".to_string(),
                slug: "library-api".to_string(),
                is_class: Some(false),
            },
            RawCfCategory {
                id: 5191,
                name: "Performance".to_string(),
                slug: "performance".to_string(),
                is_class: Some(false),
            },
        ];
        assert_eq!(match_cf_category_id(&cats, "technology"), Some(412));
        assert_eq!(match_cf_category_id(&cats, "library"), Some(421));
        assert_eq!(match_cf_category_id(&cats, "optimization"), Some(5191));
    }

    #[test]
    fn api_key_save_and_clear_roundtrip() {
        let db = Database::open(Path::new(":memory:")).unwrap();
        let saved = save_api_key(&db, Some("  test-key-123  ")).unwrap();
        assert!(saved.configured);
        assert!(saved.has_saved_key);
        assert_eq!(saved.source, "saved");
        assert_eq!(load_saved_api_key(&db).as_deref(), Some("test-key-123"));

        let cleared = save_api_key(&db, None).unwrap();
        assert!(!cleared.has_saved_key);
        assert_eq!(load_saved_api_key(&db), None);
    }
}
