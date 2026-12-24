pub mod modpack;

pub use modpack::{
    check_modpack_update, export_instance_mrpack, import_mrpack_file, inspect_mrpack,
    install_modrinth_modpack, prepare_instance_drag_export, ExportMrpackInput, ExportMrpackResult,
    ImportMrpackInput, InstallModrinthModpackInput, ModpackImportManager, ModpackImportProgress,
    ModpackProgressSink, ModpackUpdateInfo, MrpackInspectInfo, PreparedDragExport,
};

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha1::{Digest as Sha1Digest, Sha1};
use sha2::Sha512;
use uuid::Uuid;

use crate::error::{RiftError, RiftResult};
use crate::instances::{self, InstalledMod, ModLoader, ModSourceRecord};
use crate::storage::AppPaths;

pub const RESOURCEPACK_SOURCES_MANIFEST: &str = ".rift-resourcepacks.json";
pub const SHADERPACK_SOURCES_MANIFEST: &str = ".rift-shaderpacks.json";

pub fn read_pack_sources(dir: &Path, manifest_name: &str) -> HashMap<String, ModSourceRecord> {
    let path = dir.join(manifest_name);
    let Ok(raw) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn write_pack_sources(
    dir: &Path,
    manifest_name: &str,
    sources: &HashMap<String, ModSourceRecord>,
) -> RiftResult<()> {
    let path = dir.join(manifest_name);
    let raw = serde_json::to_string_pretty(sources)?;
    std::fs::write(path, raw)?;
    Ok(())
}

pub(crate) const MODRINTH_API_BASE: &str = "https://api.modrinth.com/v2";
pub(crate) const USER_AGENT: &str =
    concat!("RiftLauncher/", env!("CARGO_PKG_VERSION"), " (rift-launcher)");
const MAX_DEPENDENCY_INSTALLS: usize = 16;

static MOD_INSTALL_LOCKS: OnceLock<
    std::sync::Mutex<HashMap<PathBuf, Weak<tokio::sync::Mutex<()>>>>,
> = OnceLock::new();

pub(crate) fn mod_install_lock(mods_dir: &Path) -> RiftResult<Arc<tokio::sync::Mutex<()>>> {
    let locks = MOD_INSTALL_LOCKS.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    let mut locks = locks.lock().map_err(|_| RiftError::LockPoisoned)?;
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(mods_dir).and_then(Weak::upgrade) {
        return Ok(lock);
    }

    let lock = Arc::new(tokio::sync::Mutex::new(()));
    locks.insert(mods_dir.to_path_buf(), Arc::downgrade(&lock));
    Ok(lock)
}

pub(crate) fn try_local_install_lock(dir: &Path) -> RiftResult<tokio::sync::OwnedMutexGuard<()>> {
    mod_install_lock(dir)?.try_lock_owned().map_err(|_| {
        RiftError::Validation(format!("Another installation is in progress in {}", dir.display()))
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthSearchParams {
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub mc_version: Option<String>,
    #[serde(default)]
    pub loader: Option<ModLoader>,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub offset: u32,
    #[serde(default = "default_search_limit")]
    pub limit: u32,
}

fn default_search_limit() -> u32 {
    20
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthSearchHit {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub author: String,
    pub icon_url: Option<String>,
    pub color: Option<u32>,
    pub featured_gallery: Option<String>,
    pub gallery: Vec<String>,
    pub downloads: u64,
    pub follows: u64,
    pub categories: Vec<String>,
    pub display_categories: Vec<String>,
    pub client_side: String,
    pub server_side: String,
    pub versions: Vec<String>,
    pub date_modified: String,
    pub latest_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthSearchResult {
    pub hits: Vec<ModrinthSearchHit>,
    pub offset: u32,
    pub limit: u32,
    pub total_hits: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthGalleryImage {
    pub url: String,
    pub raw_url: Option<String>,
    pub featured: bool,
    pub title: Option<String>,
    pub description: Option<String>,
    pub created: String,
    pub ordering: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthProjectDetails {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub body: String,
    pub categories: Vec<String>,
    pub loaders: Vec<String>,
    pub game_versions: Vec<String>,
    pub downloads: u64,
    pub followers: u64,
    pub icon_url: Option<String>,
    pub color: Option<u32>,
    pub gallery: Vec<ModrinthGalleryImage>,
    pub source_url: Option<String>,
    pub issues_url: Option<String>,
    pub wiki_url: Option<String>,
    pub discord_url: Option<String>,
    #[serde(default)]
    pub website_url: Option<String>,
    pub client_side: String,
    pub server_side: String,
    pub license_id: Option<String>,
    pub published: String,
    pub updated: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthVersionFile {
    pub url: String,
    pub filename: String,
    pub primary: bool,
    pub size: u64,
    pub sha1: Option<String>,
    pub sha512: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthDependency {
    pub version_id: Option<String>,
    pub project_id: Option<String>,
    pub file_name: Option<String>,
    pub dependency_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthVersion {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub version_number: String,
    pub version_type: String,
    pub changelog: Option<String>,
    pub date_published: String,
    pub downloads: u64,
    pub loaders: Vec<String>,
    pub game_versions: Vec<String>,
    pub files: Vec<ModrinthVersionFile>,
    pub dependencies: Vec<ModrinthDependency>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthInstallResult {
    pub installed_file: String,
    pub project_id: String,
    pub version_id: String,
    pub installed_dependencies: Vec<String>,
    pub mods: Vec<InstalledMod>,
}

// ---------------------------------------------------------------------------
// Raw Modrinth v2 API response structs (snake_case from API)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct RawSearchResponse {
    #[serde(default)]
    hits: Vec<RawSearchHit>,
    #[serde(default)]
    offset: u32,
    #[serde(default)]
    limit: u32,
    #[serde(default)]
    total_hits: u32,
}

#[derive(Debug, Deserialize)]
struct RawSearchHit {
    project_id: String,
    slug: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    icon_url: Option<String>,
    #[serde(default)]
    color: Option<u32>,
    #[serde(default)]
    featured_gallery: Option<String>,
    #[serde(default)]
    gallery: Vec<String>,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    follows: u64,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    display_categories: Vec<String>,
    #[serde(default)]
    client_side: String,
    #[serde(default)]
    server_side: String,
    #[serde(default)]
    versions: Vec<String>,
    #[serde(default)]
    date_modified: String,
    #[serde(default)]
    latest_version: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawGalleryImage {
    #[serde(default)]
    url: String,
    #[serde(default)]
    raw_url: Option<String>,
    #[serde(default)]
    featured: bool,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    created: String,
    #[serde(default)]
    ordering: i64,
}

#[derive(Debug, Deserialize)]
struct RawProject {
    id: String,
    slug: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    additional_categories: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    followers: u64,
    #[serde(default)]
    icon_url: Option<String>,
    #[serde(default)]
    color: Option<u32>,
    #[serde(default)]
    gallery: Vec<RawGalleryImage>,
    #[serde(default)]
    source_url: Option<String>,
    #[serde(default)]
    issues_url: Option<String>,
    #[serde(default)]
    wiki_url: Option<String>,
    #[serde(default)]
    discord_url: Option<String>,
    #[serde(default)]
    client_side: String,
    #[serde(default)]
    server_side: String,
    #[serde(default)]
    license: Option<RawLicense>,
    #[serde(default)]
    published: String,
    #[serde(default)]
    updated: String,
}

#[derive(Debug, Deserialize)]
struct RawLicense {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawVersion {
    id: String,
    project_id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    version_number: String,
    #[serde(default)]
    version_type: String,
    #[serde(default)]
    changelog: Option<String>,
    #[serde(default)]
    date_published: String,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    files: Vec<RawVersionFile>,
    #[serde(default)]
    dependencies: Vec<RawDependency>,
}

#[derive(Debug, Deserialize)]
struct RawVersionFile {
    url: String,
    filename: String,
    #[serde(default)]
    primary: bool,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    hashes: HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct RawDependency {
    #[serde(default)]
    version_id: Option<String>,
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    file_name: Option<String>,
    #[serde(default)]
    dependency_type: String,
}

impl From<RawVersion> for ModrinthVersion {
    fn from(v: RawVersion) -> Self {
        Self {
            id: v.id,
            project_id: v.project_id,
            name: v.name,
            version_number: v.version_number,
            version_type: v.version_type,
            changelog: v.changelog,
            date_published: v.date_published,
            downloads: v.downloads,
            loaders: v.loaders,
            game_versions: v.game_versions,
            files: v
                .files
                .into_iter()
                .map(|mut f| {
                    let sha1 = f.hashes.remove("sha1");
                    let sha512 = f.hashes.remove("sha512");
                    ModrinthVersionFile {
                        url: f.url,
                        filename: f.filename,
                        primary: f.primary,
                        size: f.size,
                        sha1,
                        sha512,
                    }
                })
                .collect(),
            dependencies: v
                .dependencies
                .into_iter()
                .map(|d| ModrinthDependency {
                    version_id: d.version_id,
                    project_id: d.project_id,
                    file_name: d.file_name,
                    dependency_type: d.dependency_type,
                })
                .collect(),
        }
    }
}

pub(crate) fn api_client() -> RiftResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()?)
}

pub(crate) fn download_client() -> RiftResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(crate::http_retry::DOWNLOAD_CONNECT_TIMEOUT)
        .read_timeout(crate::http_retry::DOWNLOAD_IDLE_TIMEOUT)
        .build()?)
}

fn loader_filter_values(
    loader: Option<&ModLoader>,
    include_fabric_for_quilt: bool,
) -> Option<Vec<&'static str>> {
    match loader {
        Some(ModLoader::Fabric) => Some(vec!["fabric"]),
        Some(ModLoader::NeoForge) => Some(vec!["neoforge"]),
        Some(ModLoader::Forge) => Some(vec!["forge"]),
        Some(ModLoader::Quilt) => Some(if include_fabric_for_quilt {
            vec!["quilt", "fabric"]
        } else {
            vec!["quilt"]
        }),
        Some(ModLoader::Vanilla) | None => None,
    }
}

#[cfg(test)]
fn build_search_facets(params: &ModrinthSearchParams) -> String {
    build_search_facets_for_type(params, "mod")
}

pub(crate) fn build_search_facets_for_type(
    params: &ModrinthSearchParams,
    project_type: &str,
) -> String {
    let mut facets: Vec<Vec<String>> = vec![vec![format!("project_type:{project_type}")]];

    if let Some(mc_ver) = params.mc_version.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        facets.push(vec![format!("versions:{mc_ver}")]);
    }

    let include_fabric_for_quilt = project_type == "mod";
    if let Some(loaders) = loader_filter_values(params.loader.as_ref(), include_fabric_for_quilt) {
        facets.push(
            loaders
                .into_iter()
                .map(|l| format!("categories:{l}"))
                .collect(),
        );
    }

    for cat in &params.categories {
        let trimmed = cat.trim();
        if !trimmed.is_empty() {
            facets.push(vec![format!("categories:{trimmed}")]);
        }
    }

    serde_json::to_string(&facets)
        .unwrap_or_else(|_| format!(r#"[["project_type:{project_type}"]]"#))
}

pub(crate) fn clean_opt_url(url: Option<String>) -> Option<String> {
    url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

pub(crate) fn sanitize_jar_filename(raw: &str) -> RiftResult<String> {
    if raw.contains('/') || raw.contains('\\') || raw.contains("..") {
        return Err(RiftError::Validation(format!(
            "invalid mod filename from Modrinth: '{raw}'"
        )));
    }
    let base = raw.trim();
    if base.is_empty() || base == "." || base == ".." {
        return Err(RiftError::Validation(format!(
            "invalid mod filename from Modrinth: '{raw}'"
        )));
    }
    Ok(base.to_string())
}

pub(crate) fn available_mod_filename(
    mods_dir: &Path,
    sources: &HashMap<String, ModSourceRecord>,
    requested: &str,
    project_id: &str,
) -> String {
    let conflicts = |candidate: &str| {
        let same_project = sources
            .get(candidate)
            .is_some_and(|record| record.project_id == project_id);
        let owned_by_other_project = sources
            .get(candidate)
            .is_some_and(|record| record.project_id != project_id);
        owned_by_other_project
            || (!same_project
                && (mods_dir.join(candidate).exists()
                    || mods_dir.join(format!("{candidate}.disabled")).exists()))
    };

    if !conflicts(requested) {
        return requested.to_string();
    }

    let path = Path::new(requested);
    let stem = path.file_stem().and_then(|value| value.to_str()).unwrap_or("mod");
    let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("jar");
    let mut suffix = 2usize;
    loop {
        let candidate = format!("{stem} ({suffix}).{extension}");
        if !conflicts(&candidate) {
            return candidate;
        }
        suffix += 1;
    }
}

pub(crate) fn replace_file(staged_path: &Path, destination: &Path) -> RiftResult<()> {
    if !destination.exists() {
        std::fs::rename(staged_path, destination)?;
        return Ok(());
    }

    let backup_path = destination.with_file_name(format!(
        ".{}.{}.bak",
        destination
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("mod"),
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::rename(destination, &backup_path)?;
    if let Err(error) = std::fs::rename(staged_path, destination) {
        let _ = std::fs::rename(&backup_path, destination);
        return Err(error.into());
    }
    let _ = std::fs::remove_file(backup_path);
    Ok(())
}

async fn search_projects(
    params: ModrinthSearchParams,
    project_type: &str,
) -> RiftResult<ModrinthSearchResult> {
    let client = api_client()?;
    let facets = build_search_facets_for_type(&params, project_type);
    let query_trimmed = params.query.trim();
    let index = match params.sort.as_deref() {
        Some(s @ ("relevance" | "downloads" | "follows" | "newest" | "updated")) => s,
        _ if query_trimmed.is_empty() => "downloads",
        _ => "relevance",
    };
    let limit = params.limit.clamp(1, 50);

    let url = format!("{MODRINTH_API_BASE}/search");
    let resp = client
        .get(&url)
        .query(&[
            ("query", query_trimmed),
            ("facets", facets.as_str()),
            ("index", index),
            ("offset", &params.offset.to_string()),
            ("limit", &limit.to_string()),
        ])
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(RiftError::Validation(format!(
            "Modrinth search failed ({status}): {}",
            text.chars().take(180).collect::<String>()
        )));
    }

    let raw: RawSearchResponse = resp.json().await?;
    Ok(ModrinthSearchResult {
        hits: raw
            .hits
            .into_iter()
            .map(|h| ModrinthSearchHit {
                project_id: h.project_id,
                slug: h.slug,
                title: h.title,
                description: h.description,
                author: h.author,
                icon_url: clean_opt_url(h.icon_url),
                color: h.color,
                featured_gallery: clean_opt_url(h.featured_gallery),
                gallery: h
                    .gallery
                    .into_iter()
                    .filter_map(|u| clean_opt_url(Some(u)))
                    .collect(),
                downloads: h.downloads,
                follows: h.follows,
                categories: h.categories,
                display_categories: h.display_categories,
                client_side: h.client_side,
                server_side: h.server_side,
                versions: h.versions,
                date_modified: h.date_modified,
                latest_version: h.latest_version,
            })
            .collect(),
        offset: raw.offset,
        limit: raw.limit,
        total_hits: raw.total_hits,
    })
}

pub async fn search_mods(params: ModrinthSearchParams) -> RiftResult<ModrinthSearchResult> {
    search_projects(params, "mod").await
}

pub async fn search_modpacks(params: ModrinthSearchParams) -> RiftResult<ModrinthSearchResult> {
    search_projects(params, "modpack").await
}

pub async fn search_resourcepacks(
    params: ModrinthSearchParams,
) -> RiftResult<ModrinthSearchResult> {
    let mut cleaned = params;
    cleaned.loader = None;
    search_projects(cleaned, "resourcepack").await
}

pub async fn search_shaders(params: ModrinthSearchParams) -> RiftResult<ModrinthSearchResult> {
    let mut cleaned = params;
    cleaned.loader = None;
    search_projects(cleaned, "shader").await
}

#[derive(Debug, Clone)]
pub(crate) struct ModrinthProjectBrief {
    pub slug: String,
    pub title: String,
    pub icon_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawProjectBrief {
    id: String,
    slug: String,
    title: String,
    #[serde(default)]
    icon_url: Option<String>,
}

pub(crate) async fn get_projects_batch(
    client: &reqwest::Client,
    ids: &[String],
) -> HashMap<String, ModrinthProjectBrief> {
    let mut map = HashMap::new();
    if ids.is_empty() {
        return map;
    }

    let unique: Vec<&String> = {
        let mut seen = HashSet::new();
        ids.iter().filter(|id| seen.insert(id.as_str())).collect()
    };

    for chunk in unique.chunks(100) {
        let Ok(ids_json) = serde_json::to_string(&chunk) else {
            continue;
        };
        let url = format!("{MODRINTH_API_BASE}/projects");
        let Ok(resp) = client
            .get(&url)
            .query(&[("ids", ids_json.as_str())])
            .timeout(Duration::from_secs(12))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(list) = resp.json::<Vec<RawProjectBrief>>().await else {
            continue;
        };
        for item in list {
            let brief = ModrinthProjectBrief {
                slug: item.slug,
                title: item.title,
                icon_url: clean_opt_url(item.icon_url),
            };
            map.insert(item.id, brief);
        }
    }

    map
}

pub async fn get_project(project_id: &str) -> RiftResult<ModrinthProjectDetails> {
    let id = project_id.trim();
    if id.is_empty() || id.contains('/') || id.contains("..") {
        return Err(RiftError::Validation("invalid Modrinth project id".to_string()));
    }

    let client = api_client()?;
    let url = format!("{MODRINTH_API_BASE}/project/{id}");
    let resp = client.get(&url).send().await?;

    if !resp.status().is_success() {
        let status = resp.status();
        return Err(RiftError::NotFound(format!(
            "Modrinth project '{id}' unavailable ({status})"
        )));
    }

    let raw: RawProject = resp.json().await?;
    let license_id = raw
        .license
        .and_then(|l| l.id.or(l.name))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut categories = raw.categories;
    for cat in raw.additional_categories {
        if !categories.iter().any(|existing| existing == &cat) {
            categories.push(cat);
        }
    }

    let mut gallery: Vec<ModrinthGalleryImage> = raw
        .gallery
        .into_iter()
        .filter_map(|g| {
            let url = clean_opt_url(Some(g.url))?;
            Some(ModrinthGalleryImage {
                url,
                raw_url: clean_opt_url(g.raw_url),
                featured: g.featured,
                title: clean_opt_url(g.title),
                description: clean_opt_url(g.description),
                created: g.created,
                ordering: g.ordering,
            })
        })
        .collect();
    gallery.sort_by_key(|g| g.ordering);

    Ok(ModrinthProjectDetails {
        id: raw.id,
        slug: raw.slug,
        title: raw.title,
        description: raw.description,
        body: raw.body,
        categories,
        loaders: raw.loaders,
        game_versions: raw.game_versions,
        downloads: raw.downloads,
        followers: raw.followers,
        icon_url: clean_opt_url(raw.icon_url),
        color: raw.color,
        gallery,
        source_url: clean_opt_url(raw.source_url),
        issues_url: clean_opt_url(raw.issues_url),
        wiki_url: clean_opt_url(raw.wiki_url),
        discord_url: clean_opt_url(raw.discord_url),
        website_url: None,
        client_side: raw.client_side,
        server_side: raw.server_side,
        license_id,
        published: raw.published,
        updated: raw.updated,
    })
}

async fn get_project_versions_inner(
    project_id: &str,
    mc_version: Option<&str>,
    loader: Option<&ModLoader>,
    include_fabric_for_quilt: bool,
) -> RiftResult<Vec<ModrinthVersion>> {
    let id = project_id.trim();
    if id.is_empty() || id.contains('/') || id.contains("..") {
        return Err(RiftError::Validation("invalid Modrinth project id".to_string()));
    }

    let client = api_client()?;
    let url = format!("{MODRINTH_API_BASE}/project/{id}/version");

    let mut query_pairs: Vec<(&str, String)> = Vec::new();
    if let Some(loaders) = loader_filter_values(loader, include_fabric_for_quilt) {
        if let Ok(json) = serde_json::to_string(&loaders) {
            query_pairs.push(("loaders", json));
        }
    }
    if let Some(ver) = mc_version.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(json) = serde_json::to_string(&[ver]) {
            query_pairs.push(("game_versions", json));
        }
    }

    let resp = client.get(&url).query(&query_pairs).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        return Err(RiftError::NotFound(format!(
            "Modrinth versions for '{id}' unavailable ({status})"
        )));
    }

    let raw: Vec<RawVersion> = resp.json().await?;
    Ok(raw.into_iter().map(ModrinthVersion::from).collect())
}

pub async fn get_project_versions(
    project_id: &str,
    mc_version: Option<&str>,
    loader: Option<&ModLoader>,
) -> RiftResult<Vec<ModrinthVersion>> {
    get_project_versions_inner(project_id, mc_version, loader, true).await
}

pub async fn get_modpack_versions(
    project_id: &str,
    mc_version: Option<&str>,
    loader: Option<&ModLoader>,
) -> RiftResult<Vec<ModrinthVersion>> {
    get_project_versions_inner(project_id, mc_version, loader, false).await
}

pub async fn get_content_versions(
    project_id: &str,
    mc_version: Option<&str>,
) -> RiftResult<Vec<ModrinthVersion>> {
    get_project_versions_inner(project_id, mc_version, None, false).await
}

pub(crate) async fn get_version_by_id(
    client: &reqwest::Client,
    version_id: &str,
) -> RiftResult<ModrinthVersion> {
    let vid = version_id.trim();
    if vid.is_empty() || vid.contains('/') || vid.contains("..") {
        return Err(RiftError::Validation("invalid Modrinth version id".to_string()));
    }
    let url = format!("{MODRINTH_API_BASE}/version/{vid}");
    let resp = client.get(&url).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        return Err(RiftError::NotFound(format!(
            "Modrinth version '{vid}' unavailable ({status})"
        )));
    }
    let raw: RawVersion = resp.json().await?;
    Ok(ModrinthVersion::from(raw))
}

pub(crate) fn pick_best_version(versions: &[ModrinthVersion]) -> Option<ModrinthVersion> {
    if versions.is_empty() {
        return None;
    }
    if let Some(rel) = versions.iter().find(|v| v.version_type == "release") {
        return Some(rel.clone());
    }
    if let Some(beta) = versions.iter().find(|v| v.version_type == "beta") {
        return Some(beta.clone());
    }
    versions.first().cloned()
}

fn pick_primary_file(version: &ModrinthVersion) -> Option<&ModrinthVersionFile> {
    version
        .files
        .iter()
        .find(|f| f.primary && f.filename.to_lowercase().ends_with(".jar"))
        .or_else(|| {
            version
                .files
                .iter()
                .find(|f| f.filename.to_lowercase().ends_with(".jar"))
        })
        .or_else(|| version.files.iter().find(|f| f.primary))
        .or_else(|| version.files.first())
}

pub(crate) fn verify_hash_hex(
    bytes: &[u8],
    expected_sha512: Option<&str>,
    expected_sha1: Option<&str>,
) -> RiftResult<()> {
    if let Some(expected) = expected_sha512.filter(|s| !s.is_empty()) {
        let digest = Sha512::digest(bytes);
        let actual = hex_encode(&digest);
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(RiftError::Validation(
                "downloaded file failed SHA-512 verification".to_string(),
            ));
        }
        return Ok(());
    }

    if let Some(expected) = expected_sha1.filter(|s| !s.is_empty()) {
        let digest = Sha1::digest(bytes);
        let actual = hex_encode(&digest);
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(RiftError::Validation(
                "downloaded file failed SHA-1 verification".to_string(),
            ));
        }
    }

    Ok(())
}

pub(crate) fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

#[derive(Debug, Serialize)]
pub struct ModInstallProgress {
    pub progress: u8,
    pub dependency: Option<String>,
}

pub type ModInstallProgressSink = Arc<dyn Fn(ModInstallProgress) + Send + Sync>;

async fn download_version_jar(
    dl_client: &reqwest::Client,
    mods_dir: &Path,
    version: &ModrinthVersion,
    sources: &mut HashMap<String, ModSourceRecord>,
    slug: Option<String>,
    title: Option<String>,
    icon_url: Option<String>,
    on_download_pct: &(dyn Fn(u8, &str) + Send + Sync),
) -> RiftResult<String> {
    let file = pick_primary_file(version).ok_or_else(|| {
        RiftError::NotFound(format!(
            "Modrinth version '{}' has no downloadable files",
            version.version_number
        ))
    })?;

    let requested_filename = sanitize_jar_filename(&file.filename)?;
    let filename = available_mod_filename(
        mods_dir,
        sources,
        &requested_filename,
        &version.project_id,
    );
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
        &file.url,
        (file.size > 0).then_some(file.size),
        None,
        &filename,
        false,
        Some(&on_progress),
    )
    .await?;

    verify_hash_hex(&bytes, file.sha512.as_deref(), file.sha1.as_deref())?;

    // Stage to a unique path so simultaneous installs cannot share a partial file.
    let part_path = mods_dir.join(format!(".{filename}.{}.part", Uuid::new_v4().simple()));
    let staged = (|| -> RiftResult<()> {
        let mut out = std::fs::File::create(&part_path)?;
        out.write_all(&bytes)?;
        out.flush()?;
        Ok(())
    })();
    if let Err(error) = staged {
        let _ = std::fs::remove_file(&part_path);
        return Err(error);
    }

    let dest_path = mods_dir.join(&filename);
    if let Err(error) = replace_file(&part_path, &dest_path) {
        let _ = std::fs::remove_file(&part_path);
        return Err(error);
    }

    // Remove older file(s) belonging to the same project after the replacement succeeds.
    let stale_keys: Vec<String> = sources
        .iter()
        .filter(|(existing_name, rec)| {
            rec.project_id == version.project_id && existing_name.as_str() != filename.as_str()
        })
        .map(|(k, _)| k.clone())
        .collect();

    for old_name in stale_keys {
        let old_enabled = mods_dir.join(&old_name);
        let old_disabled = mods_dir.join(format!("{old_name}.disabled"));
        let _ = std::fs::remove_file(old_enabled);
        let _ = std::fs::remove_file(old_disabled);
        sources.remove(&old_name);
    }

    // If a disabled copy with the same filename existed, remove it so the new version is active.
    let disabled_copy = mods_dir.join(format!("{filename}.disabled"));
    let _ = std::fs::remove_file(disabled_copy);

    sources.insert(
        filename.clone(),
        ModSourceRecord {
            source: "modrinth".to_string(),
            project_id: version.project_id.clone(),
            version_id: version.id.clone(),
            slug,
            title,
            icon_url,
        },
    );

    Ok(filename)
}

pub(crate) fn is_project_already_installed(
    mods_dir: &Path,
    sources: &HashMap<String, ModSourceRecord>,
    project_id: &str,
) -> bool {
    sources.iter().any(|(file_name, rec)| {
        rec.project_id == project_id
            && (mods_dir.join(file_name).exists()
                || mods_dir.join(format!("{file_name}.disabled")).exists())
    })
}

pub async fn install_mod(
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
    let emit_progress = |progress, dependency: Option<&str>| {
        if let Some(sink) = &progress_sink {
            sink(ModInstallProgress {
                progress,
                dependency: dependency.map(str::to_owned),
            });
        }
    };

    emit_progress(5, None);
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    std::fs::create_dir_all(&mods_dir)?;

    let api = api_client()?;
    let dl = download_client()?;

    // Resolve the target version either explicitly or by picking the best compatible build.
    let target_version = if let Some(vid) = version_id.map(str::trim).filter(|s| !s.is_empty()) {
        get_version_by_id(&api, vid).await?
    } else {
        let loader_opt = if matches!(loader, ModLoader::Vanilla) {
            None
        } else {
            Some(loader)
        };
        let versions = get_project_versions(project_id, Some(mc_version), loader_opt).await?;
        pick_best_version(&versions).ok_or_else(|| {
            RiftError::NotFound(format!(
                "no compatible Modrinth build found for Minecraft {mc_version} ({})",
                loader.as_str()
            ))
        })?
    };

    let mut dep_queue: VecDeque<ModrinthDependency> = target_version
        .dependencies
        .iter()
        .filter(|d| d.dependency_type == "required")
        .cloned()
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

    let installed_file = download_version_jar(
        &dl,
        &mods_dir,
        &target_version,
        &mut sources,
        slug,
        title,
        icon_url,
        &main_cb,
    )
    .await?;

    // Resolve and install required dependencies breadth-first.
    let mut visited_projects: HashSet<String> = HashSet::new();
    visited_projects.insert(target_version.project_id.clone());

    let mut progress = main_end;
    let mut installed_dependencies: Vec<String> = Vec::new();
    let loader_opt = if matches!(loader, ModLoader::Vanilla) {
        None
    } else {
        Some(loader)
    };

    while let Some(dep) = dep_queue.pop_front() {
        if installed_dependencies.len() >= MAX_DEPENDENCY_INSTALLS {
            break;
        }

        if let Some(pid) = dep.project_id.as_deref() {
            if visited_projects.contains(pid) || is_project_already_installed(&mods_dir, &sources, pid) {
                continue;
            }
        }

        let resolved_ver = if let Some(vid) = dep.version_id.as_deref().filter(|s| !s.is_empty()) {
            get_version_by_id(&api, vid).await.ok()
        } else if let Some(pid) = dep.project_id.as_deref().filter(|s| !s.is_empty()) {
            get_project_versions(pid, Some(mc_version), loader_opt)
                .await
                .ok()
                .and_then(|list| pick_best_version(&list))
        } else {
            None
        };

        let Some(dep_ver) = resolved_ver else {
            continue;
        };

        if visited_projects.contains(&dep_ver.project_id)
            || is_project_already_installed(&mods_dir, &sources, &dep_ver.project_id)
        {
            visited_projects.insert(dep_ver.project_id);
            continue;
        }
        visited_projects.insert(dep_ver.project_id.clone());

        let dep_project = get_project(&dep_ver.project_id).await.ok();
        let dep_title = dep_project
            .as_ref()
            .map(|p| p.title.as_str())
            .filter(|title| !title.trim().is_empty())
            .map(str::to_owned);
        let dep_slug = dep_project.as_ref().map(|p| p.slug.clone());
        let dep_icon = dep_project.as_ref().and_then(|p| p.icon_url.clone());
        let transitive = dep_ver
            .dependencies
            .iter()
            .filter(|d| d.dependency_type == "required");
        // Allocate only the remaining progress so newly discovered dependencies cannot move it backward.
        let remaining = 1 + dep_queue.len() + transitive.clone().count();
        let share = usize::from(DOWNLOADS_COMPLETE - progress).div_ceil(remaining) as u8;
        let dep_cb = |pct: u8, filename: &str| {
            let mapped = progress + ((pct as u16 * share as u16) / 100) as u8;
            emit_progress(mapped, Some(dep_title.as_deref().unwrap_or(filename)));
        };

        if let Ok(dep_file) = download_version_jar(
            &dl,
            &mods_dir,
            &dep_ver,
            &mut sources,
            dep_slug,
            dep_title.clone(),
            dep_icon,
            &dep_cb,
        )
        .await
        {
            installed_dependencies.push(dep_title.unwrap_or(dep_file));
            dep_queue.extend(transitive.cloned());
        }
        progress += share;
    }

    instances::write_mod_sources(&mods_dir, &sources)?;
    let mods = instances::list_instance_mods(paths, instance_id)?;
    emit_progress(100, None);

    Ok(ModrinthInstallResult {
        installed_file,
        project_id: target_version.project_id,
        version_id: target_version.id,
        installed_dependencies,
        mods,
    })
}

// ---------------------------------------------------------------------------
// Mod Updates (Modrinth Batch Hash API) & Resource/Shader Pack Installation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModUpdateInfo {
    #[serde(default = "default_modrinth_source")]
    pub source: String,
    pub file_name: String,
    pub display_name: String,
    pub project_id: String,
    pub current_version_id: Option<String>,
    pub latest_version_id: String,
    pub latest_version_number: String,
    pub latest_version_name: String,
    pub date_published: String,
    pub file_size: u64,
    pub enabled: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModUpdateTarget {
    #[serde(default = "default_modrinth_source")]
    pub source: String,
    pub file_name: String,
    pub project_id: String,
    pub version_id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_modrinth_source() -> String {
    "modrinth".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchModUpdateResult {
    pub updated_count: usize,
    pub failed: Vec<String>,
    pub mods: Vec<InstalledMod>,
}

pub(crate) fn compute_file_sha1_and_sha512(path: &Path) -> RiftResult<(String, String)> {
    let mut file = std::fs::File::open(path)?;
    let mut sha1 = Sha1::new();
    let mut sha512 = Sha512::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        sha1.update(&buf[..n]);
        sha512.update(&buf[..n]);
    }
    Ok((hex_encode(&sha1.finalize()), hex_encode(&sha512.finalize())))
}

pub(crate) async fn lookup_version_files_by_sha1(
    client: &reqwest::Client,
    hashes: &[String],
) -> HashMap<String, ModrinthVersion> {
    let mut out = HashMap::new();
    if hashes.is_empty() {
        return out;
    }

    let url = format!("{MODRINTH_API_BASE}/version_files");
    for chunk in hashes.chunks(100) {
        let payload = serde_json::json!({
            "hashes": chunk,
            "algorithm": "sha1"
        });
        let Ok(resp) = client
            .post(&url)
            .json(&payload)
            .timeout(Duration::from_secs(15))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(map) = resp.json::<HashMap<String, RawVersion>>().await else {
            continue;
        };
        for (hash, raw) in map {
            out.insert(hash.to_lowercase(), ModrinthVersion::from(raw));
        }
    }
    out
}

pub async fn check_instance_mod_updates(
    paths: &AppPaths,
    instance_id: &str,
    mc_version: &str,
    loader: &ModLoader,
) -> RiftResult<Vec<ModUpdateInfo>> {
    if matches!(loader, ModLoader::Vanilla) {
        return Ok(Vec::new());
    }

    let mods_dir = paths.instance_dir(instance_id).join("mods");
    if !mods_dir.is_dir() {
        return Ok(Vec::new());
    }

    let installed = instances::list_instance_mods(paths, instance_id)?;
    if installed.is_empty() {
        return Ok(Vec::new());
    }

    let mods_dir_clone = mods_dir.clone();
    let installed_for_hash = installed.clone();
    let hashed: Vec<(InstalledMod, String)> = tokio::task::spawn_blocking(move || {
        let mut list = Vec::with_capacity(installed_for_hash.len());
        for m in installed_for_hash {
            let p = mods_dir_clone.join(&m.file_name);
            if let Ok((sha1, _)) = compute_file_sha1_and_sha512(&p) {
                list.push((m, sha1.to_lowercase()));
            }
        }
        list
    })
    .await
    .map_err(|e| RiftError::Validation(format!("Failed hashing mods: {e}")))?;

    if hashed.is_empty() {
        return Ok(Vec::new());
    }

    let loaders: Vec<&'static str> = loader_filter_values(Some(loader), true).unwrap_or_default();
    let hashes: Vec<String> = hashed.iter().map(|(_, h)| h.clone()).collect();
    let api = api_client()?;
    let url = format!("{MODRINTH_API_BASE}/version_files/update");

    let mut latest_by_hash: HashMap<String, ModrinthVersion> = HashMap::new();
    for chunk in hashes.chunks(100) {
        let payload = serde_json::json!({
            "hashes": chunk,
            "algorithm": "sha1",
            "loaders": loaders,
            "game_versions": [mc_version],
        });
        let resp = api.post(&url).json(&payload).send().await?;
        if !resp.status().is_success() {
            let status = resp.status();
            return Err(RiftError::Validation(format!(
                "Modrinth update check failed ({status})"
            )));
        }
        let map: HashMap<String, RawVersion> = resp.json().await?;
        for (h, raw) in map {
            latest_by_hash.insert(h.to_lowercase(), ModrinthVersion::from(raw));
        }
    }

    let mut updates = Vec::new();
    for (m, local_sha1) in hashed {
        let Some(latest) = latest_by_hash.get(&local_sha1) else {
            continue;
        };
        let matches_current_file = latest.files.iter().any(|f| {
            f.sha1
                .as_deref()
                .is_some_and(|s| s.eq_ignore_ascii_case(&local_sha1))
        });
        if matches_current_file {
            continue;
        }
        if m.version_id.as_deref() == Some(latest.id.as_str()) {
            continue;
        }
        let file_size = pick_primary_file(latest).map(|f| f.size).unwrap_or(0);
        updates.push(ModUpdateInfo {
            source: "modrinth".to_string(),
            file_name: m.file_name,
            display_name: m.display_name,
            project_id: latest.project_id.clone(),
            current_version_id: m.version_id,
            latest_version_id: latest.id.clone(),
            latest_version_number: latest.version_number.clone(),
            latest_version_name: latest.name.clone(),
            date_published: latest.date_published.clone(),
            file_size,
            enabled: m.enabled,
        });
    }

    updates.sort_by(|a, b| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()));
    Ok(updates)
}

pub async fn update_instance_mods(
    paths: &AppPaths,
    instance_id: &str,
    mc_version: &str,
    loader: &ModLoader,
    targets: Vec<ModUpdateTarget>,
) -> RiftResult<BatchModUpdateResult> {
    let mods_dir = paths.instance_dir(instance_id).join("mods");
    let mut updated_count = 0usize;
    let mut failed = Vec::new();

    for target in targets {
        let existing_sources = instances::read_mod_sources(&mods_dir);
        let canonical = target
            .file_name
            .strip_suffix(".disabled")
            .unwrap_or(&target.file_name);
        let prev_meta = existing_sources.get(canonical).cloned();

        // Remove unmanaged old file if it has a different filename and wasn't tracked under this project yet
        let was_tracked = prev_meta
            .as_ref()
            .is_some_and(|s| s.project_id == target.project_id);

        match install_mod(
            paths,
            instance_id,
            mc_version,
            loader,
            &target.project_id,
            Some(&target.version_id),
            prev_meta.as_ref().and_then(|s| s.slug.clone()),
            prev_meta.as_ref().and_then(|s| s.title.clone()),
            prev_meta.as_ref().and_then(|s| s.icon_url.clone()),
            None,
        )
        .await
        {
            Ok(res) => {
                if !was_tracked && res.installed_file != target.file_name {
                    let old_path = mods_dir.join(&target.file_name);
                    if old_path.is_file() {
                        let _ = std::fs::remove_file(old_path);
                    }
                }
                if !target.enabled {
                    let _ = instances::toggle_instance_mod(paths, instance_id, &res.installed_file);
                }
                updated_count += 1;
            }
            Err(err) => {
                failed.push(format!("{}: {err}", target.file_name));
            }
        }
    }

    let mods = instances::list_instance_mods(paths, instance_id)?;
    Ok(BatchModUpdateResult {
        updated_count,
        failed,
        mods,
    })
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ContentPackKind {
    ResourcePack,
    Shader,
}

impl ContentPackKind {
    pub fn folder_name(&self) -> &'static str {
        match self {
            Self::ResourcePack => "resourcepacks",
            Self::Shader => "shaderpacks",
        }
    }

    pub fn manifest_name(&self) -> &'static str {
        match self {
            Self::ResourcePack => RESOURCEPACK_SOURCES_MANIFEST,
            Self::Shader => SHADERPACK_SOURCES_MANIFEST,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentInstallResult {
    pub installed_file: String,
    pub project_id: String,
    pub version_id: String,
}

fn pick_primary_zip_file(version: &ModrinthVersion) -> Option<&ModrinthVersionFile> {
    version
        .files
        .iter()
        .find(|f| f.primary && f.filename.to_lowercase().ends_with(".zip"))
        .or_else(|| {
            version
                .files
                .iter()
                .find(|f| f.filename.to_lowercase().ends_with(".zip"))
        })
        .or_else(|| version.files.iter().find(|f| f.primary))
        .or_else(|| version.files.first())
}

#[allow(clippy::too_many_arguments)]
pub async fn install_content_pack(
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
    let target_dir = paths.instance_dir(instance_id).join(kind.folder_name());
    std::fs::create_dir_all(&target_dir)?;

    let api = api_client()?;
    let dl = download_client()?;

    let target_version = if let Some(vid) = version_id.map(str::trim).filter(|s| !s.is_empty()) {
        get_version_by_id(&api, vid).await?
    } else {
        let versions = get_content_versions(project_id, Some(mc_version)).await?;
        let chosen = pick_best_version(&versions);
        match chosen {
            Some(v) => v,
            None => {
                // Resource packs and shaders are often version-agnostic across minor updates — fallback to unfiltered latest
                let all_versions = get_content_versions(project_id, None).await?;
                pick_best_version(&all_versions).ok_or_else(|| {
                    RiftError::NotFound(format!(
                        "no downloadable Modrinth build found for '{project_id}'"
                    ))
                })?
            }
        }
    };

    let file = pick_primary_zip_file(&target_version).ok_or_else(|| {
        RiftError::NotFound(format!(
            "Modrinth version '{}' has no downloadable files",
            target_version.version_number
        ))
    })?;

    let install_lock = mod_install_lock(&target_dir)?;
    let _guard = install_lock.lock().await;
    let mut sources = read_pack_sources(&target_dir, kind.manifest_name());

    let requested_filename = sanitize_jar_filename(&file.filename)?;
    let filename = available_mod_filename(
        &target_dir,
        &sources,
        &requested_filename,
        &target_version.project_id,
    );

    emit(14);
    let progress_state = std::sync::Mutex::new((14u8, Instant::now()));
    let on_progress = |p: crate::http_retry::DownloadProgress| {
        if let Some(total) = p.total_bytes {
            if total > 0 {
                let pct = (14 + (((p.downloaded_bytes as f64 / total as f64) * 80.0).round() as u8))
                    .min(94);
                if let Ok(mut guard) = progress_state.lock() {
                    if p.reset {
                        *guard = (pct, Instant::now());
                        emit(pct);
                    } else if (pct >= guard.0.saturating_add(2)
                        && guard.1.elapsed() >= Duration::from_millis(45))
                        || (pct >= 94 && guard.0 < 94)
                    {
                        *guard = (pct, Instant::now());
                        emit(pct);
                    }
                }
            }
        }
    };
    let bytes = crate::http_retry::download_bytes_resumable(
        &dl,
        &file.url,
        (file.size > 0).then_some(file.size),
        None,
        &filename,
        false,
        Some(&on_progress),
    )
    .await?;

    verify_hash_hex(&bytes, file.sha512.as_deref(), file.sha1.as_deref())?;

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
            rec.project_id == target_version.project_id && existing_name.as_str() != filename.as_str()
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
            source: "modrinth".to_string(),
            project_id: target_version.project_id.clone(),
            version_id: target_version.id.clone(),
            slug,
            title,
            icon_url,
        },
    );
    write_pack_sources(&target_dir, kind.manifest_name(), &sources)?;
    emit(100);

    Ok(ContentInstallResult {
        installed_file: filename,
        project_id: target_version.project_id,
        version_id: target_version.id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn facets_include_version_loader_and_categories() {
        let params = ModrinthSearchParams {
            query: "sodium".to_string(),
            mc_version: Some("1.21.4".to_string()),
            loader: Some(ModLoader::Fabric),
            categories: vec!["optimization".to_string()],
            sort: None,
            offset: 0,
            limit: 20,
        };
        let facets = build_search_facets(&params);
        assert_eq!(
            facets,
            r#"[["project_type:mod"],["versions:1.21.4"],["categories:fabric"],["categories:optimization"]]"#
        );
    }

    #[test]
    fn quilt_facets_include_fabric_compat() {
        let params = ModrinthSearchParams {
            query: "".to_string(),
            mc_version: Some("1.21.1".to_string()),
            loader: Some(ModLoader::Quilt),
            categories: vec![],
            sort: None,
            offset: 0,
            limit: 20,
        };
        let facets = build_search_facets(&params);
        assert_eq!(
            facets,
            r#"[["project_type:mod"],["versions:1.21.1"],["categories:quilt","categories:fabric"]]"#
        );
    }

    #[test]
    fn pick_best_prefers_release_over_beta() {
        let mk = |id: &str, vtype: &str| ModrinthVersion {
            id: id.to_string(),
            project_id: "proj".to_string(),
            name: id.to_string(),
            version_number: id.to_string(),
            version_type: vtype.to_string(),
            changelog: None,
            date_published: "2025-01-01T00:00:00Z".to_string(),
            downloads: 10,
            loaders: vec!["fabric".to_string()],
            game_versions: vec!["1.21.4".to_string()],
            files: vec![],
            dependencies: vec![],
        };
        let list = vec![mk("v-beta", "beta"), mk("v-rel", "release")];
        assert_eq!(pick_best_version(&list).unwrap().id, "v-rel");
    }

    #[test]
    fn sanitize_rejects_path_traversal() {
        assert_eq!(sanitize_jar_filename("sodium-0.6.jar").unwrap(), "sodium-0.6.jar");
        assert!(sanitize_jar_filename("../evil.jar").is_err());
        assert!(sanitize_jar_filename("dir/evil.jar").is_err());
        assert!(sanitize_jar_filename("..").is_err());
    }

    #[test]
    fn replace_file_keeps_the_new_file_and_removes_backup() {
        let dir = std::env::temp_dir().join(format!("rift-mod-replace-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let staged = dir.join("staged.jar");
        let destination = dir.join("mod.jar");
        std::fs::write(&staged, b"new").unwrap();
        std::fs::write(&destination, b"old").unwrap();

        replace_file(&staged, &destination).unwrap();

        assert_eq!(std::fs::read(destination).unwrap(), b"new");
        assert!(!staged.exists());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn project_filename_collision_gets_a_distinct_name() {
        let dir = std::env::temp_dir().join(format!("rift-mod-name-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut sources = HashMap::new();
        sources.insert(
            "shared.jar".to_string(),
            ModSourceRecord {
                source: "modrinth".to_string(),
                project_id: "first-project".to_string(),
                version_id: "version".to_string(),
                slug: None,
                title: None,
                icon_url: None,
            },
        );

        assert_eq!(
            available_mod_filename(&dir, &sources, "shared.jar", "second-project"),
            "shared (2).jar"
        );
        assert_eq!(
            available_mod_filename(&dir, &sources, "shared.jar", "first-project"),
            "shared.jar"
        );

        std::fs::write(dir.join("unmanaged.jar"), b"user mod").unwrap();
        assert_eq!(
            available_mod_filename(&dir, &sources, "unmanaged.jar", "third-project"),
            "unmanaged (2).jar"
        );

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn raw_project_deserializes_gallery_and_color() {
        let json = r###"{
            "id": "1KVo5zza",
            "slug": "fabulously-optimized",
            "title": "Fabulously Optimized",
            "description": "Fast modpack",
            "body": "## Hello",
            "categories": ["optimization"],
            "additional_categories": ["lightweight", "optimization"],
            "loaders": ["fabric"],
            "game_versions": ["1.21.4"],
            "downloads": 1000,
            "followers": 200,
            "icon_url": "https://cdn.modrinth.com/icon.png",
            "color": 3447003,
            "gallery": [
                {
                    "url": "https://cdn.modrinth.com/img2.png",
                    "raw_url": "https://cdn.modrinth.com/img2-raw.png",
                    "featured": false,
                    "title": "Second",
                    "description": null,
                    "created": "2025-01-01T00:00:00Z",
                    "ordering": 2
                },
                {
                    "url": "https://cdn.modrinth.com/img1.png",
                    "featured": true,
                    "title": "Hero",
                    "description": "Main banner",
                    "created": "2025-01-01T00:00:00Z",
                    "ordering": 0
                }
            ],
            "published": "2022-01-01T00:00:00Z",
            "updated": "2025-01-02T00:00:00Z"
        }"###;
        let raw: RawProject = serde_json::from_str(json).expect("valid raw project");
        assert_eq!(raw.color, Some(3447003));
        assert_eq!(raw.gallery.len(), 2);
        assert!(raw.gallery[1].featured);
        assert_eq!(raw.loaders, vec!["fabric"]);
    }
}
