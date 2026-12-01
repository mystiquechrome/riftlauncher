use serde::{Deserialize, Serialize};

use crate::instances::ModLoader;
use crate::storage::AppPaths;

const MOJANG_MANIFEST_URL: &str =
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftVersionSummary {
    pub id: String,
    /// One of: "release", "snapshot", "old_beta", "old_alpha"
    pub release_type: String,
    pub release_time: String,
    pub is_latest_release: bool,
    pub changelog: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MojangManifest {
    latest: MojangLatest,
    versions: Vec<MojangVersionEntry>,
}

#[derive(Debug, Deserialize)]
struct MojangLatest {
    release: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MojangVersionEntry {
    id: String,
    #[serde(rename = "type")]
    version_type: String,
    release_time: String,
}

fn parse_manifest(raw: &str) -> Result<Vec<MinecraftVersionSummary>, serde_json::Error> {
    let manifest: MojangManifest = serde_json::from_str(raw)?;
    let latest_release = manifest.latest.release;

    Ok(manifest
        .versions
        .into_iter()
        .map(|entry| {
            let is_latest = entry.id == latest_release;
            let changelog = known_changelog(&entry.id).map(|s| s.to_string());
            MinecraftVersionSummary {
                id: entry.id,
                release_type: entry.version_type,
                release_time: entry.release_time,
                is_latest_release: is_latest,
                changelog,
            }
        })
        .collect())
}

/// Fetches the live Mojang version manifest with local disk caching and offline fallback.
pub async fn fetch_version_manifest(
    paths: &AppPaths,
    force_refresh: bool,
) -> Vec<MinecraftVersionSummary> {
    let cache_file = paths.cache_dir.join("version_manifest_v2.json");

    if !force_refresh {
        if let Ok(meta) = std::fs::metadata(&cache_file) {
            if let Ok(modified) = meta.modified() {
                if let Ok(age) = modified.elapsed() {
                    // Use fresh cache (< 30 min) for instant UI responsiveness.
                    if age.as_secs() < 1800 {
                        if let Ok(raw) = std::fs::read_to_string(&cache_file) {
                            if let Ok(parsed) = parse_manifest(&raw) {
                                return parsed;
                            }
                        }
                    }
                }
            }
        }
    }

    let client = reqwest::Client::builder()
        .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(10))
        .build();

    if let Ok(client) = client {
        if let Ok(resp) = client.get(MOJANG_MANIFEST_URL).send().await {
            if resp.status().is_success() {
                if let Ok(text) = resp.text().await {
                    if let Ok(parsed) = parse_manifest(&text) {
                        let _ = std::fs::write(&cache_file, &text);
                        return parsed;
                    }
                }
            }
        }
    }

    // Fallback to stale local cache if offline.
    if let Ok(raw) = std::fs::read_to_string(&cache_file) {
        if let Ok(parsed) = parse_manifest(&raw) {
            return parsed;
        }
    }

    suggested_versions()
}

fn known_changelog(id: &str) -> Option<&'static str> {
    match id {
        "26.3" => Some("Minecraft 26.3\n\n• Rendering and chunk generation performance improvements.\n• Multiplayer and local server stability fixes."),
        "1.21.4" => Some("Minecraft 1.21.4 — The Garden Awakens\n\n• New Pale Garden biome and Creaking mob.\n• Resin blocks and pale oak.\n• Resource pack engine optimizations."),
        "1.21.1" => Some("Minecraft 1.21.1 — Tricky Trials\n\n• Trial Chambers, Breeze, Mace, and Crafter.\n• Stable base for Fabric and NeoForge modpacks."),
        "1.20.1" => Some("Minecraft 1.20.1 — Trails & Tales\n\n• Archaeology, cherry grove, camels, and sniffer.\n• Largest modpack ecosystem."),
        _ => None,
    }
}

pub fn suggested_versions() -> Vec<MinecraftVersionSummary> {
    [
        ("1.21.4", "release", "2024-12-03T10:12:57+00:00", true),
        ("1.21.3", "release", "2024-10-23T11:30:00+00:00", false),
        ("1.21.1", "release", "2024-08-08T12:24:45+00:00", false),
        ("1.20.6", "release", "2024-04-29T10:25:00+00:00", false),
        ("1.20.4", "release", "2023-12-07T12:56:20+00:00", false),
        ("1.20.1", "release", "2023-06-12T13:25:51+00:00", false),
        ("1.19.4", "release", "2023-03-14T12:56:18+00:00", false),
        ("1.19.2", "release", "2022-08-05T11:57:05+00:00", false),
        ("1.18.2", "release", "2022-02-28T10:42:45+00:00", false),
        ("1.16.5", "release", "2021-01-14T16:05:32+00:00", false),
        ("1.12.2", "release", "2017-09-18T08:39:46+00:00", false),
        ("25w10a", "snapshot", "2025-03-05T14:20:00+00:00", false),
        ("b1.7.3", "old_beta", "2011-07-08T00:00:00+00:00", false),
        ("a1.2.6", "old_alpha", "2010-12-03T00:00:00+00:00", false),
    ]
    .into_iter()
    .map(
        |(id, release_type, release_time, is_latest_release)| MinecraftVersionSummary {
            id: id.to_string(),
            release_type: release_type.to_string(),
            release_time: release_time.to_string(),
            is_latest_release,
            changelog: known_changelog(id).map(|s| s.to_string()),
        },
    )
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoaderVersionSummary {
    pub version: String,
    pub stable: bool,
}

#[derive(Deserialize)]
struct FabricLoaderEntry {
    loader: FabricLoaderMeta,
}

#[derive(Deserialize)]
struct FabricLoaderMeta {
    version: String,
    #[serde(default)]
    stable: bool,
}

#[derive(Deserialize)]
struct NeoForgeVersionsResponse {
    versions: Vec<String>,
}

#[derive(Deserialize)]
struct ForgePromotionsResponse {
    promos: std::collections::HashMap<String, String>,
}

pub async fn fetch_loader_versions(
    paths: &AppPaths,
    loader: &ModLoader,
    mc_version: &str,
) -> Vec<LoaderVersionSummary> {
    if matches!(loader, ModLoader::Vanilla) {
        return Vec::new();
    }

    let safe_ver: String = mc_version
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' })
        .collect();
    let cache_file = paths
        .cache_dir
        .join(format!("loader_{}_{}.json", loader.as_str(), safe_ver));

    if let Ok(meta) = std::fs::metadata(&cache_file) {
        if let Ok(modified) = meta.modified() {
            if let Ok(age) = modified.elapsed() {
                if age.as_secs() < 1800 {
                    if let Ok(raw) = std::fs::read_to_string(&cache_file) {
                        if let Ok(parsed) = serde_json::from_str::<Vec<LoaderVersionSummary>>(&raw) {
                            return parsed;
                        }
                    }
                }
            }
        }
    }

    let client = reqwest::Client::builder()
        .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .ok();

    let fetched: Option<Vec<LoaderVersionSummary>> = if let Some(client) = client {
        match loader {
            ModLoader::Fabric => {
                let url = format!("https://meta.fabricmc.net/v2/versions/loader/{mc_version}");
                if let Ok(resp) = client.get(&url).send().await {
                    if resp.status().is_success() {
                        if let Ok(list) = resp.json::<Vec<FabricLoaderEntry>>().await {
                            Some(
                                list.into_iter()
                                    .take(25)
                                    .map(|e| LoaderVersionSummary {
                                        version: e.loader.version,
                                        stable: e.loader.stable,
                                    })
                                    .collect(),
                            )
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            ModLoader::Quilt => {
                let url = format!("https://meta.quiltmc.org/v3/versions/loader/{mc_version}");
                if let Ok(resp) = client.get(&url).send().await {
                    if resp.status().is_success() {
                        if let Ok(list) = resp.json::<Vec<FabricLoaderEntry>>().await {
                            Some(
                                list.into_iter()
                                    .take(25)
                                    .map(|e| LoaderVersionSummary {
                                        stable: !e.loader.version.contains("beta"),
                                        version: e.loader.version,
                                    })
                                    .collect(),
                            )
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            ModLoader::NeoForge => {
                // NeoForge uses <minor>.<patch>.<build> matching Minecraft 1.<minor>.<patch>
                let prefix = neoforge_prefix_for_mc(mc_version);
                if let Some(prefix) = prefix {
                    let url = "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
                    if let Ok(resp) = client.get(url).send().await {
                        if resp.status().is_success() {
                            if let Ok(payload) = resp.json::<NeoForgeVersionsResponse>().await {
                                let matched: Vec<LoaderVersionSummary> = payload
                                    .versions
                                    .into_iter()
                                    .filter(|v| v.starts_with(&prefix))
                                    .rev()
                                    .take(25)
                                    .map(|v| LoaderVersionSummary {
                                        stable: !v.contains("beta") && !v.contains("alpha"),
                                        version: v,
                                    })
                                    .collect();
                                if !matched.is_empty() {
                                    Some(matched)
                                } else {
                                    let _ = matched.len();
                                    None
                                }
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            ModLoader::Forge => {
                let url = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json";
                if let Ok(resp) = client.get(url).send().await {
                    if resp.status().is_success() {
                        if let Ok(payload) = resp.json::<ForgePromotionsResponse>().await {
                            let mut out = Vec::new();
                            if let Some(rec) = payload.promos.get(&format!("{mc_version}-recommended")) {
                                out.push(LoaderVersionSummary {
                                    version: rec.clone(),
                                    stable: true,
                                });
                            }
                            if let Some(lat) = payload.promos.get(&format!("{mc_version}-latest")) {
                                if !out.iter().any(|x| x.version == *lat) {
                                    out.push(LoaderVersionSummary {
                                        version: lat.clone(),
                                        stable: out.is_empty(),
                                    });
                                }
                            }
                            if out.is_empty() { None } else { Some(out) }
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            ModLoader::Vanilla => None,
        }
    } else {
        None
    };

    if let Some(list) = fetched {
        if let Ok(raw) = serde_json::to_string(&list) {
            let _ = std::fs::write(&cache_file, raw);
        }
        return list;
    }

    if let Ok(raw) = std::fs::read_to_string(&cache_file) {
        if let Ok(parsed) = serde_json::from_str::<Vec<LoaderVersionSummary>>(&raw) {
            return parsed;
        }
    }

    Vec::new()
}

fn neoforge_prefix_for_mc(mc_version: &str) -> Option<String> {
    let parts: Vec<&str> = mc_version.split('.').collect();
    if parts.len() >= 2 && parts[0] == "1" {
        let minor = parts[1];
        let patch = parts.get(2).copied().unwrap_or("0");
        Some(format!("{minor}.{patch}."))
    } else if parts.len() >= 2 && parts[0].parse::<u32>().map(|v| v >= 26).unwrap_or(false) {
        Some(format!("{}.{}.", parts[0], parts[1]))
    } else {
        None
    }
}
