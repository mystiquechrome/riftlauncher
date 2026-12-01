use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::accounts::{self, Account, AccountKind};
use crate::error::{RiftError, RiftResult};
use crate::storage::{AppPaths, Database};

const MAX_SKIN_BYTES: usize = 256 * 1024;
const MOJANG_MAX_SKIN_BYTES: usize = 24 * 1024;
const PNG_MAGIC: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SkinVariant {
    Classic,
    Slim,
}

impl SkinVariant {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Classic => "classic",
            Self::Slim => "slim",
        }
    }

    pub fn parse(value: &str) -> Self {
        if value.eq_ignore_ascii_case("slim") {
            Self::Slim
        } else {
            Self::Classic
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinEntry {
    pub id: String,
    pub account_id: String,
    pub name: String,
    pub variant: SkinVariant,
    pub sha256: String,
    pub source: String,
    pub remote_url: Option<String>,
    pub texture_data: String,
    pub is_active: bool,
    pub is_favorite: bool,
    pub used_count: i64,
    pub created_at: String,
    pub last_used_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftCape {
    pub id: String,
    pub alias: String,
    pub url: String,
    pub is_active: bool,
    pub texture_data: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinProfileState {
    pub account: Account,
    pub skins: Vec<SkinEntry>,
    pub capes: Vec<MinecraftCape>,
    pub synced_from_mojang: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadSkinInput {
    pub account_id: String,
    pub name: Option<String>,
    pub variant: SkinVariant,
    pub file_path: Option<String>,
    pub png_base64: Option<String>,
    pub apply_now: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSkinInput {
    pub skin_id: String,
    pub name: Option<String>,
    pub variant: Option<SkinVariant>,
    pub is_favorite: Option<bool>,
}

// ---------------------------------------------------------------------------
// Mojang API DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct MojangProfileResponse {
    #[serde(default)]
    skins: Vec<MojangSkinEntry>,
    #[serde(default)]
    capes: Vec<MojangCapeEntry>,
}

#[derive(Debug, Deserialize)]
struct MojangSkinEntry {
    #[serde(default)]
    state: String,
    url: String,
    #[serde(default)]
    variant: String,
}

#[derive(Debug, Deserialize)]
struct MojangCapeEntry {
    id: String,
    #[serde(default)]
    state: String,
    url: String,
    #[serde(default)]
    alias: String,
}

#[derive(Debug, Deserialize)]
struct MojangUsernameLookup {
    id: String,
    name: String,
}

#[derive(Debug, Deserialize)]
struct SessionProfileResponse {
    #[serde(default)]
    properties: Vec<SessionProperty>,
}

#[derive(Debug, Deserialize)]
struct SessionProperty {
    name: String,
    value: String,
}

#[derive(Debug, Deserialize)]
struct DecodedTexturesPayload {
    #[serde(default)]
    textures: DecodedTexturesMap,
}

#[derive(Debug, Default, Deserialize)]
struct DecodedTexturesMap {
    #[serde(rename = "SKIN")]
    skin: Option<DecodedSkinTexture>,
}

#[derive(Debug, Deserialize)]
struct DecodedSkinTexture {
    url: String,
    #[serde(default)]
    metadata: Option<DecodedSkinMetadata>,
}

#[derive(Debug, Deserialize)]
struct DecodedSkinMetadata {
    #[serde(default)]
    model: Option<String>,
}

// ---------------------------------------------------------------------------
// Validation, hashing, disk & multipart helpers
// ---------------------------------------------------------------------------

fn skin_http_client() -> RiftResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(25))
        .build()?)
}

fn normalize_texture_url(url: &str) -> String {
    if let Some(rest) = url.strip_prefix("http://textures.minecraft.net/") {
        format!("https://textures.minecraft.net/{rest}")
    } else {
        url.to_string()
    }
}

pub fn validate_skin_png(bytes: &[u8]) -> RiftResult<(u32, u32)> {
    if bytes.len() < 24 {
        return Err(RiftError::Validation(
            "Invalid skin file: PNG header is incomplete".to_string(),
        ));
    }
    if bytes.len() > MAX_SKIN_BYTES {
        return Err(RiftError::Validation(
            "Skin PNG file is too large (maximum 256 KB)".to_string(),
        ));
    }
    if bytes[..8] != PNG_MAGIC {
        return Err(RiftError::Validation(
            "Invalid skin file: expected a PNG image".to_string(),
        ));
    }
    if &bytes[12..16] != b"IHDR" {
        return Err(RiftError::Validation(
            "Invalid skin PNG: missing IHDR chunk".to_string(),
        ));
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);

    if !((width == 64 && height == 64) || (width == 64 && height == 32)) {
        return Err(RiftError::Validation(format!(
            "Unsupported skin dimensions {width}×{height} — Minecraft skins must be 64×64 or 64×32 PNG"
        )));
    }
    Ok((width, height))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn skin_file_path(paths: &AppPaths, sha256: &str) -> PathBuf {
    paths.skins_dir.join(format!("{sha256}.png"))
}

fn cape_file_path(paths: &AppPaths, cape_id: &str) -> PathBuf {
    let safe_id: String = cape_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    paths.skins_dir.join("capes").join(format!("{safe_id}.png"))
}

fn to_png_data_url(bytes: &[u8]) -> String {
    format!("data:image/png;base64,{}", BASE64.encode(bytes))
}

fn store_skin_bytes(paths: &AppPaths, bytes: &[u8]) -> RiftResult<String> {
    validate_skin_png(bytes)?;
    let hash = sha256_hex(bytes);
    let target = skin_file_path(paths, &hash);
    if !target.exists() {
        std::fs::create_dir_all(&paths.skins_dir)?;
        std::fs::write(&target, bytes)?;
    }
    Ok(hash)
}

fn read_skin_bytes(paths: &AppPaths, sha256: &str) -> RiftResult<Vec<u8>> {
    let target = skin_file_path(paths, sha256);
    std::fs::read(&target).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RiftError::NotFound("Skin PNG file is missing from local storage".to_string())
        } else {
            RiftError::Io(e)
        }
    })
}

fn read_skin_data_url(paths: &AppPaths, sha256: &str) -> String {
    read_skin_bytes(paths, sha256)
        .map(|bytes| to_png_data_url(&bytes))
        .unwrap_or_default()
}

fn decode_png_base64(input: &str) -> RiftResult<Vec<u8>> {
    let trimmed = input.trim();
    let b64 = if let Some((_, payload)) = trimmed.split_once("base64,") {
        payload.trim()
    } else {
        trimmed
    };
    BASE64
        .decode(b64)
        .map_err(|_| RiftError::Validation("Invalid base64 PNG skin data".to_string()))
}

fn build_mojang_skin_multipart(variant: SkinVariant, png_bytes: &[u8]) -> (String, Vec<u8>) {
    let boundary = format!("----RiftSkinBoundary{}", Uuid::new_v4().simple());
    let mut body = Vec::with_capacity(png_bytes.len() + 256);

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(b"Content-Disposition: form-data; name=\"variant\"\r\n\r\n");
    body.extend_from_slice(variant.as_str().as_bytes());
    body.extend_from_slice(b"\r\n");

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"file\"; filename=\"skin.png\"\r\n",
    );
    body.extend_from_slice(b"Content-Type: image/png\r\n\r\n");
    body.extend_from_slice(png_bytes);
    body.extend_from_slice(b"\r\n");

    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());

    (format!("multipart/form-data; boundary={boundary}"), body)
}

fn default_name_from_path(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("custom skin")
        .to_string()
}

fn sanitize_skin_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        "custom skin".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

// ---------------------------------------------------------------------------
// SQLite skin history persistence
// ---------------------------------------------------------------------------

struct RawSkinRow {
    id: String,
    account_id: String,
    name: String,
    variant: String,
    sha256: String,
    source: String,
    remote_url: Option<String>,
    is_active: i64,
    is_favorite: i64,
    used_count: i64,
    created_at: String,
    last_used_at: String,
}

fn row_to_raw_skin(row: &rusqlite::Row<'_>) -> rusqlite::Result<RawSkinRow> {
    Ok(RawSkinRow {
        id: row.get(0)?,
        account_id: row.get(1)?,
        name: row.get(2)?,
        variant: row.get(3)?,
        sha256: row.get(4)?,
        source: row.get(5)?,
        remote_url: row.get(6)?,
        is_active: row.get(7)?,
        is_favorite: row.get(8)?,
        used_count: row.get(9)?,
        created_at: row.get(10)?,
        last_used_at: row.get(11)?,
    })
}

const SKIN_SELECT: &str = "SELECT id, account_id, name, variant, sha256, source, remote_url, is_active, is_favorite, used_count, created_at, last_used_at FROM skin_history";

fn hydrate_skin(paths: &AppPaths, raw: RawSkinRow) -> SkinEntry {
    let texture_data = read_skin_data_url(paths, &raw.sha256);
    SkinEntry {
        id: raw.id,
        account_id: raw.account_id,
        name: raw.name,
        variant: SkinVariant::parse(&raw.variant),
        sha256: raw.sha256,
        source: raw.source,
        remote_url: raw.remote_url,
        texture_data,
        is_active: raw.is_active != 0,
        is_favorite: raw.is_favorite != 0,
        used_count: raw.used_count,
        created_at: raw.created_at,
        last_used_at: raw.last_used_at,
    }
}

pub fn list_skin_history(
    db: &Database,
    paths: &AppPaths,
    account_id: &str,
) -> RiftResult<Vec<SkinEntry>> {
    let rows = db.with_conn(|conn| {
        let mut stmt = conn.prepare(&format!(
            "{SKIN_SELECT} WHERE account_id = ?1 ORDER BY is_active DESC, is_favorite DESC, last_used_at DESC"
        ))?;
        let mapped = stmt.query_map(params![account_id], row_to_raw_skin)?;
        let mut out = Vec::new();
        for item in mapped {
            out.push(item?);
        }
        Ok(out)
    })?;

    Ok(rows
        .into_iter()
        .map(|r| hydrate_skin(paths, r))
        .filter(|e| !e.texture_data.is_empty())
        .collect())
}

fn get_skin_row(db: &Database, skin_id: &str) -> RiftResult<RawSkinRow> {
    db.with_conn(|conn| {
        conn.query_row(
            &format!("{SKIN_SELECT} WHERE id = ?1"),
            params![skin_id],
            row_to_raw_skin,
        )
        .optional()?
        .ok_or_else(|| RiftError::NotFound(format!("Skin '{skin_id}' not found")))
    })
}

#[allow(clippy::too_many_arguments)]
fn upsert_skin_history_entry(
    db: &Database,
    account_id: &str,
    name: &str,
    variant: SkinVariant,
    sha256: &str,
    source: &str,
    remote_url: Option<&str>,
    mark_active: bool,
    bump_usage: bool,
) -> RiftResult<String> {
    let now = Utc::now().to_rfc3339();
    let clean_name = sanitize_skin_name(name);

    db.with_conn(|conn| {
        if mark_active {
            conn.execute(
                "UPDATE skin_history SET is_active = 0 WHERE account_id = ?1",
                params![account_id],
            )?;
        }

        let existing: Option<(String, i64, String)> = conn
            .query_row(
                "SELECT id, is_active, name FROM skin_history WHERE account_id = ?1 AND sha256 = ?2 LIMIT 1",
                params![account_id, sha256],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;

        if let Some((existing_id, _was_active, existing_name)) = existing {
            let next_name = if source == "mojang" && !existing_name.trim().is_empty() {
                existing_name
            } else {
                clean_name
            };
            if bump_usage {
                conn.execute(
                    "UPDATE skin_history
                     SET name = ?1,
                         variant = ?2,
                         remote_url = COALESCE(?3, remote_url),
                         is_active = CASE WHEN ?4 = 1 THEN 1 ELSE is_active END,
                         used_count = used_count + 1,
                         last_used_at = ?5
                     WHERE id = ?6",
                    params![
                        next_name,
                        variant.as_str(),
                        remote_url,
                        if mark_active { 1 } else { 0 },
                        now,
                        existing_id
                    ],
                )?;
            } else {
                conn.execute(
                    "UPDATE skin_history
                     SET name = ?1,
                         variant = ?2,
                         remote_url = COALESCE(?3, remote_url),
                         is_active = CASE WHEN ?4 = 1 THEN 1 ELSE is_active END
                     WHERE id = ?5",
                    params![
                        next_name,
                        variant.as_str(),
                        remote_url,
                        if mark_active { 1 } else { 0 },
                        existing_id
                    ],
                )?;
            }
            Ok(existing_id)
        } else {
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO skin_history
                 (id, account_id, name, variant, sha256, source, remote_url, is_active, is_favorite, used_count, created_at, last_used_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 1, ?9, ?9)",
                params![
                    id,
                    account_id,
                    clean_name,
                    variant.as_str(),
                    sha256,
                    source,
                    remote_url,
                    if mark_active { 1 } else { 0 },
                    now
                ],
            )?;
            Ok(id)
        }
    })
}

fn cleanup_orphan_skin_file(db: &Database, paths: &AppPaths, sha256: &str) {
    let remaining: i64 = db
        .with_conn(|conn| {
            conn.query_row(
                "SELECT COUNT(*) FROM skin_history WHERE sha256 = ?1",
                params![sha256],
                |row| row.get(0),
            )
            .map_err(RiftError::from)
        })
        .unwrap_or(1);
    if remaining == 0 {
        let _ = std::fs::remove_file(skin_file_path(paths, sha256));
    }
}

// ---------------------------------------------------------------------------
// Mojang Minecraft Services HTTP operations
// ---------------------------------------------------------------------------

async fn mojang_get_profile(
    client: reqwest::Client,
    access_token: String,
) -> Result<MojangProfileResponse, (Option<reqwest::StatusCode>, String)> {
    let resp = client
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| (None, e.to_string()))?;

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err((
            Some(status),
            format!("Mojang profile error ({status}): {body}"),
        ));
    }

    resp.json::<MojangProfileResponse>()
        .await
        .map_err(|e| (Some(status), format!("Invalid Mojang profile JSON: {e}")))
}

async fn mojang_upload_skin(
    client: reqwest::Client,
    access_token: String,
    variant: SkinVariant,
    png_bytes: Vec<u8>,
) -> Result<MojangProfileResponse, (Option<reqwest::StatusCode>, String)> {
    let (content_type, body) = build_mojang_skin_multipart(variant, &png_bytes);
    let resp = client
        .post("https://api.minecraftservices.com/minecraft/profile/skins")
        .bearer_auth(&access_token)
        .header(reqwest::header::CONTENT_TYPE, content_type)
        .body(body)
        .send()
        .await
        .map_err(|e| (None, e.to_string()))?;

    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err((
            Some(status),
            format!("Mojang rejected skin upload ({status}): {err_body}"),
        ));
    }

    resp.json::<MojangProfileResponse>()
        .await
        .map_err(|e| (Some(status), format!("Invalid Mojang upload response: {e}")))
}

async fn mojang_reset_skin(
    client: reqwest::Client,
    access_token: String,
) -> Result<(), (Option<reqwest::StatusCode>, String)> {
    let resp = client
        .delete("https://api.minecraftservices.com/minecraft/profile/skins/active")
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| (None, e.to_string()))?;

    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err((
            Some(status),
            format!("Failed to reset skin on Mojang ({status}): {err_body}"),
        ));
    }
    Ok(())
}

async fn mojang_set_cape(
    client: reqwest::Client,
    access_token: String,
    cape_id: Option<String>,
) -> Result<(), (Option<reqwest::StatusCode>, String)> {
    let resp = if let Some(id) = cape_id {
        client
            .put("https://api.minecraftservices.com/minecraft/profile/capes/active")
            .bearer_auth(&access_token)
            .json(&serde_json::json!({ "capeId": id }))
            .send()
            .await
            .map_err(|e| (None, e.to_string()))?
    } else {
        client
            .delete("https://api.minecraftservices.com/minecraft/profile/capes/active")
            .bearer_auth(&access_token)
            .send()
            .await
            .map_err(|e| (None, e.to_string()))?
    };

    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err((
            Some(status),
            format!("Failed to update cape on Mojang ({status}): {err_body}"),
        ));
    }
    Ok(())
}

async fn download_bytes(client: &reqwest::Client, url: &str) -> RiftResult<Vec<u8>> {
    let resp = client.get(url).send().await?;
    if !resp.status().is_success() {
        return Err(RiftError::Validation(format!(
            "Failed to download texture ({})",
            resp.status()
        )));
    }
    Ok(resp.bytes().await?.to_vec())
}

async fn hydrate_capes(
    client: &reqwest::Client,
    paths: &AppPaths,
    raw_capes: Vec<MojangCapeEntry>,
) -> Vec<MinecraftCape> {
    let capes_dir = paths.skins_dir.join("capes");
    let _ = std::fs::create_dir_all(&capes_dir);

    let mut out = Vec::with_capacity(raw_capes.len());
    for cape in raw_capes {
        let normalized_url = normalize_texture_url(&cape.url);
        let cache_path = cape_file_path(paths, &cape.id);
        let texture_data = if let Ok(bytes) = std::fs::read(&cache_path) {
            Some(to_png_data_url(&bytes))
        } else if let Ok(bytes) = download_bytes(client, &normalized_url).await {
            let _ = std::fs::write(&cache_path, &bytes);
            Some(to_png_data_url(&bytes))
        } else {
            None
        };

        out.push(MinecraftCape {
            id: cape.id,
            alias: if cape.alias.trim().is_empty() {
                "Cape".to_string()
            } else {
                cape.alias
            },
            url: normalized_url,
            is_active: cape.state.eq_ignore_ascii_case("ACTIVE"),
            texture_data,
        });
    }
    out
}

async fn with_mojang_retry<T, F, Fut>(
    db: &Database,
    account_id: &str,
    mut op: F,
) -> RiftResult<(Account, T)>
where
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Result<T, (Option<reqwest::StatusCode>, String)>>,
{
    let creds = accounts::ensure_fresh_account_credentials(db, account_id, false).await?;
    let token = creds
        .access_token
        .ok_or_else(|| RiftError::Auth("Account is not signed in with Microsoft".to_string()))?;

    match op(token).await {
        Ok(value) => Ok((creds.account, value)),
        Err((Some(reqwest::StatusCode::UNAUTHORIZED), _)) if !creds.refreshed => {
            let refreshed = accounts::ensure_fresh_account_credentials(db, account_id, true).await?;
            let fresh_token = refreshed
                .access_token
                .ok_or_else(|| RiftError::Auth("Microsoft session expired".to_string()))?;
            let value = op(fresh_token)
                .await
                .map_err(|(_, msg)| RiftError::Auth(msg))?;
            Ok((refreshed.account, value))
        }
        Err((_, msg)) => Err(RiftError::Auth(msg)),
    }
}

// ---------------------------------------------------------------------------
// Public Skin Commands / Services
// ---------------------------------------------------------------------------

/// Syncs the active Mojang skin & capes for a Microsoft account, or returns local history for Offline accounts.
pub async fn sync_account_skins(
    db: &Database,
    paths: &AppPaths,
    account_id: &str,
) -> RiftResult<SkinProfileState> {
    let account = accounts::get_account(db, account_id)?;
    if account.kind == AccountKind::Offline {
        let skins = list_skin_history(db, paths, account_id)?;
        return Ok(SkinProfileState {
            account,
            skins,
            capes: Vec::new(),
            synced_from_mojang: false,
        });
    }

    let client = skin_http_client()?;
    let (mut account, profile) =
        with_mojang_retry(db, account_id, |tok| mojang_get_profile(client.clone(), tok)).await?;

    let active_skin = profile
        .skins
        .iter()
        .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
        .or_else(|| profile.skins.first());

    if let Some(skin) = active_skin {
        let normalized_url = normalize_texture_url(&skin.url);
        let variant = SkinVariant::parse(&skin.variant);

        if let Ok(bytes) = download_bytes(&client, &normalized_url).await {
            if let Ok(hash) = store_skin_bytes(paths, &bytes) {
                let _ = upsert_skin_history_entry(
                    db,
                    account_id,
                    &account.username,
                    variant,
                    &hash,
                    "mojang",
                    Some(&normalized_url),
                    true,
                    false,
                );
            }
        }
        account = accounts::update_account_skin_url(db, account_id, Some(&normalized_url))?;
    }

    let capes = hydrate_capes(&client, paths, profile.capes).await;
    let skins = list_skin_history(db, paths, account_id)?;

    Ok(SkinProfileState {
        account,
        skins,
        capes,
        synced_from_mojang: true,
    })
}

/// Uploads a PNG skin (from local file path or base64 data), adds it to skin history, and optionally applies it.
pub async fn upload_skin(
    db: &Database,
    paths: &AppPaths,
    input: UploadSkinInput,
) -> RiftResult<SkinProfileState> {
    let (png_bytes, derived_name) = if let Some(ref b64) = input.png_base64 {
        let bytes = decode_png_base64(b64)?;
        let fallback = input
            .file_path
            .as_deref()
            .map(default_name_from_path)
            .unwrap_or_else(|| "custom skin".to_string());
        (bytes, fallback)
    } else if let Some(ref path_str) = input.file_path {
        let bytes = std::fs::read(path_str).map_err(|e| {
            RiftError::Validation(format!("Failed to read skin PNG file: {e}"))
        })?;
        (bytes, default_name_from_path(path_str))
    } else {
        return Err(RiftError::Validation(
            "Provide either a skin PNG file path or PNG data".to_string(),
        ));
    };

    let name = input
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or(derived_name);

    let sha256 = store_skin_bytes(paths, &png_bytes)?;
    let skin_id = upsert_skin_history_entry(
        db,
        &input.account_id,
        &name,
        input.variant,
        &sha256,
        "upload",
        None,
        false,
        true,
    )?;

    if input.apply_now {
        apply_skin(db, paths, &input.account_id, &skin_id, Some(input.variant)).await
    } else {
        let account = accounts::get_account(db, &input.account_id)?;
        let skins = list_skin_history(db, paths, &input.account_id)?;
        Ok(SkinProfileState {
            account,
            skins,
            capes: Vec::new(),
            synced_from_mojang: false,
        })
    }
}

/// Imports a player's skin by Minecraft username via Mojang's public API.
pub async fn import_skin_by_username(
    db: &Database,
    paths: &AppPaths,
    account_id: &str,
    username: &str,
    apply_now: bool,
) -> RiftResult<SkinProfileState> {
    let trimmed = username.trim();
    if trimmed.len() < 3 || trimmed.len() > 16 {
        return Err(RiftError::Validation(
            "Minecraft username must be between 3 and 16 characters".to_string(),
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return Err(RiftError::Validation(
            "Username may only contain Latin letters, digits, and _".to_string(),
        ));
    }

    let client = skin_http_client()?;
    let lookup_resp = client
        .get(format!(
            "https://api.mojang.com/users/profiles/minecraft/{trimmed}"
        ))
        .send()
        .await?;

    if lookup_resp.status() == reqwest::StatusCode::NOT_FOUND
        || lookup_resp.status() == reqwest::StatusCode::NO_CONTENT
    {
        return Err(RiftError::NotFound(format!(
            "Player '{trimmed}' was not found on Mojang"
        )));
    }
    if !lookup_resp.status().is_success() {
        return Err(RiftError::Validation(format!(
            "Mojang username lookup failed ({})",
            lookup_resp.status()
        )));
    }

    let player: MojangUsernameLookup = lookup_resp.json().await?;
    let session_resp = client
        .get(format!(
            "https://sessionserver.mojang.com/session/minecraft/profile/{}",
            player.id
        ))
        .send()
        .await?;

    if !session_resp.status().is_success() {
        return Err(RiftError::Validation(format!(
            "Failed to load skin profile for '{}' ({})",
            player.name,
            session_resp.status()
        )));
    }

    let session: SessionProfileResponse = session_resp.json().await?;
    let tex_prop = session
        .properties
        .into_iter()
        .find(|p| p.name == "textures")
        .ok_or_else(|| {
            RiftError::NotFound(format!("Player '{}' has no custom skin texture", player.name))
        })?;

    let decoded_json = BASE64
        .decode(tex_prop.value.trim())
        .map_err(|_| RiftError::Validation("Invalid Mojang textures payload".to_string()))?;
    let parsed: DecodedTexturesPayload = serde_json::from_slice(&decoded_json)?;
    let skin_tex = parsed.textures.skin.ok_or_else(|| {
        RiftError::NotFound(format!("Player '{}' is using a default skin", player.name))
    })?;

    let variant = skin_tex
        .metadata
        .as_ref()
        .and_then(|m| m.model.as_deref())
        .map(SkinVariant::parse)
        .unwrap_or(SkinVariant::Classic);
    let normalized_url = normalize_texture_url(&skin_tex.url);
    let png_bytes = download_bytes(&client, &normalized_url).await?;
    let sha256 = store_skin_bytes(paths, &png_bytes)?;

    let skin_id = upsert_skin_history_entry(
        db,
        account_id,
        &player.name,
        variant,
        &sha256,
        "username",
        Some(&normalized_url),
        false,
        true,
    )?;

    if apply_now {
        apply_skin(db, paths, account_id, &skin_id, Some(variant)).await
    } else {
        let account = accounts::get_account(db, account_id)?;
        let skins = list_skin_history(db, paths, account_id)?;
        Ok(SkinProfileState {
            account,
            skins,
            capes: Vec::new(),
            synced_from_mojang: false,
        })
    }
}

/// Applies a skin from history to the account (uploads to Mojang for Microsoft accounts, sets locally for Offline accounts).
pub async fn apply_skin(
    db: &Database,
    paths: &AppPaths,
    account_id: &str,
    skin_id: &str,
    variant_override: Option<SkinVariant>,
) -> RiftResult<SkinProfileState> {
    let account = accounts::get_account(db, account_id)?;
    let raw = get_skin_row(db, skin_id)?;
    if raw.account_id != account_id {
        return Err(RiftError::Validation(
            "Skin does not belong to this account".to_string(),
        ));
    }

    let variant = variant_override.unwrap_or_else(|| SkinVariant::parse(&raw.variant));
    let png_bytes = read_skin_bytes(paths, &raw.sha256)?;
    let now = Utc::now().to_rfc3339();

    if account.kind == AccountKind::Microsoft {
        if png_bytes.len() > MOJANG_MAX_SKIN_BYTES {
            return Err(RiftError::Validation(
                "Mojang accepts skin PNG files up to 24 KB — please compress this PNG".to_string(),
            ));
        }
        let client = skin_http_client()?;
        let (_, profile) = with_mojang_retry(db, account_id, |tok| {
            mojang_upload_skin(client.clone(), tok, variant, png_bytes.clone())
        })
        .await?;

        let new_remote_url = profile
            .skins
            .iter()
            .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
            .or_else(|| profile.skins.first())
            .map(|s| normalize_texture_url(&s.url));

        db.with_conn(|conn| {
            conn.execute(
                "UPDATE skin_history SET is_active = 0 WHERE account_id = ?1",
                params![account_id],
            )?;
            conn.execute(
                "UPDATE skin_history
                 SET is_active = 1,
                     variant = ?1,
                     remote_url = COALESCE(?2, remote_url),
                     used_count = used_count + 1,
                     last_used_at = ?3
                 WHERE id = ?4",
                params![variant.as_str(), new_remote_url.as_deref(), now, skin_id],
            )?;
            Ok(())
        })?;

        let updated_account =
            accounts::update_account_skin_url(db, account_id, new_remote_url.as_deref())?;
        let capes = hydrate_capes(&client, paths, profile.capes).await;
        let skins = list_skin_history(db, paths, account_id)?;

        return Ok(SkinProfileState {
            account: updated_account,
            skins,
            capes,
            synced_from_mojang: true,
        });
    }

    // Offline account: activate locally and store data URL on account for launcher avatar & UI
    let data_url = to_png_data_url(&png_bytes);
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE skin_history SET is_active = 0 WHERE account_id = ?1",
            params![account_id],
        )?;
        conn.execute(
            "UPDATE skin_history
             SET is_active = 1,
                 variant = ?1,
                 used_count = used_count + 1,
                 last_used_at = ?2
             WHERE id = ?3",
            params![variant.as_str(), now, skin_id],
        )?;
        Ok(())
    })?;

    let updated_account = accounts::update_account_skin_url(db, account_id, Some(&data_url))?;
    let skins = list_skin_history(db, paths, account_id)?;
    Ok(SkinProfileState {
        account: updated_account,
        skins,
        capes: Vec::new(),
        synced_from_mojang: false,
    })
}

/// Renames a skin entry, toggles its favorite status, or updates its stored model variant.
pub fn update_skin(
    db: &Database,
    paths: &AppPaths,
    input: UpdateSkinInput,
) -> RiftResult<Vec<SkinEntry>> {
    let raw = get_skin_row(db, &input.skin_id)?;
    let next_name = input
        .name
        .as_deref()
        .map(sanitize_skin_name)
        .unwrap_or(raw.name);
    let next_variant = input
        .variant
        .map(|v| v.as_str().to_string())
        .unwrap_or(raw.variant);
    let next_fav = input
        .is_favorite
        .map(|b| if b { 1i64 } else { 0i64 })
        .unwrap_or(raw.is_favorite);

    db.with_conn(|conn| {
        conn.execute(
            "UPDATE skin_history SET name = ?1, variant = ?2, is_favorite = ?3 WHERE id = ?4",
            params![next_name, next_variant, next_fav, input.skin_id],
        )?;
        Ok(())
    })?;

    list_skin_history(db, paths, &raw.account_id)
}

/// Deletes a skin entry from history and removes the cached PNG if no other entries reference it.
pub fn delete_skin(
    db: &Database,
    paths: &AppPaths,
    account_id: &str,
    skin_id: &str,
) -> RiftResult<Vec<SkinEntry>> {
    let raw = get_skin_row(db, skin_id)?;
    if raw.account_id != account_id {
        return Err(RiftError::Validation(
            "Skin does not belong to this account".to_string(),
        ));
    }

    db.with_conn(|conn| {
        conn.execute("DELETE FROM skin_history WHERE id = ?1", params![skin_id])?;
        Ok(())
    })?;

    cleanup_orphan_skin_file(db, paths, &raw.sha256);
    list_skin_history(db, paths, account_id)
}

/// Resets the active skin to Minecraft default.
pub async fn reset_active_skin(
    db: &Database,
    paths: &AppPaths,
    account_id: &str,
) -> RiftResult<SkinProfileState> {
    let account = accounts::get_account(db, account_id)?;
    let mut capes = Vec::new();
    let mut synced = false;

    if account.kind == AccountKind::Microsoft {
        let client = skin_http_client()?;
        let _ =
            with_mojang_retry(db, account_id, |tok| mojang_reset_skin(client.clone(), tok)).await?;
        if let Ok((_, profile)) =
            with_mojang_retry(db, account_id, |tok| mojang_get_profile(client.clone(), tok)).await
        {
            capes = hydrate_capes(&client, paths, profile.capes).await;
        }
        synced = true;
    }

    db.with_conn(|conn| {
        conn.execute(
            "UPDATE skin_history SET is_active = 0 WHERE account_id = ?1",
            params![account_id],
        )?;
        Ok(())
    })?;

    let updated_account = accounts::update_account_skin_url(db, account_id, None)?;
    let skins = list_skin_history(db, paths, account_id)?;
    Ok(SkinProfileState {
        account: updated_account,
        skins,
        capes,
        synced_from_mojang: synced,
    })
}

/// Equips or hides a Mojang cape for a Microsoft account.
pub async fn set_active_cape(
    db: &Database,
    paths: &AppPaths,
    account_id: &str,
    cape_id: Option<&str>,
) -> RiftResult<SkinProfileState> {
    let account = accounts::get_account(db, account_id)?;
    if account.kind != AccountKind::Microsoft {
        return Err(RiftError::Validation(
            "Capes are only available for licensed Microsoft accounts".to_string(),
        ));
    }

    let client = skin_http_client()?;
    let cape_owned = cape_id.map(str::to_string);
    let _ = with_mojang_retry(db, account_id, |tok| {
        mojang_set_cape(client.clone(), tok, cape_owned.clone())
    })
    .await?;

    sync_account_skins(db, paths, account_id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::RiftCore;

    fn sample_png_64x64(seed: u8) -> Vec<u8> {
        let mut png = Vec::new();
        png.extend_from_slice(&PNG_MAGIC);
        // IHDR chunk: length = 13
        png.extend_from_slice(&13u32.to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&64u32.to_be_bytes());
        png.extend_from_slice(&64u32.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0]);
        png.extend_from_slice(&[seed, 0, 0, 0]); // dummy crc
        png
    }

    #[test]
    fn validates_skin_png_dimensions() {
        let ok = sample_png_64x64(1);
        assert_eq!(validate_skin_png(&ok).unwrap(), (64, 64));

        let mut bad = sample_png_64x64(2);
        bad[16..20].copy_from_slice(&128u32.to_be_bytes());
        assert!(validate_skin_png(&bad).is_err());

        assert!(validate_skin_png(b"not a png").is_err());
    }

    #[test]
    fn builds_multipart_body_for_mojang() {
        let png = sample_png_64x64(7);
        let (ct, body) = build_mojang_skin_multipart(SkinVariant::Slim, &png);
        assert!(ct.starts_with("multipart/form-data; boundary=----RiftSkinBoundary"));
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"variant\"\r\n\r\nslim\r\n"));
        assert!(text.contains("filename=\"skin.png\""));
    }

    #[tokio::test]
    async fn offline_skin_upload_history_dedup_and_delete() {
        let temp_dir = std::env::temp_dir().join(format!("rift-skins-test-{}", Uuid::new_v4()));
        let core = RiftCore::init(temp_dir.clone()).expect("init core");
        let acc = accounts::create_offline_account(&core.db, "SteveTest").expect("account");

        let png1 = sample_png_64x64(11);
        let png2 = sample_png_64x64(22);

        let state1 = upload_skin(
            &core.db,
            &core.paths,
            UploadSkinInput {
                account_id: acc.id.clone(),
                name: Some("Cyber Steve".to_string()),
                variant: SkinVariant::Classic,
                file_path: None,
                png_base64: Some(to_png_data_url(&png1)),
                apply_now: true,
            },
        )
        .await
        .expect("upload 1");
        assert_eq!(state1.skins.len(), 1);
        assert!(state1.skins[0].is_active);
        assert!(state1.account.skin_url.as_deref().unwrap().starts_with("data:image/png;base64,"));

        let state2 = upload_skin(
            &core.db,
            &core.paths,
            UploadSkinInput {
                account_id: acc.id.clone(),
                name: Some("Alex Knight".to_string()),
                variant: SkinVariant::Slim,
                file_path: None,
                png_base64: Some(to_png_data_url(&png2)),
                apply_now: false,
            },
        )
        .await
        .expect("upload 2");
        assert_eq!(state2.skins.len(), 2);
        let alex_id = state2
            .skins
            .iter()
            .find(|s| s.name == "Alex Knight")
            .unwrap()
            .id
            .clone();

        // Deduplicating exact same PNG updates existing row instead of duplicating
        let state_dup = upload_skin(
            &core.db,
            &core.paths,
            UploadSkinInput {
                account_id: acc.id.clone(),
                name: Some("Alex Knight v2".to_string()),
                variant: SkinVariant::Slim,
                file_path: None,
                png_base64: Some(to_png_data_url(&png2)),
                apply_now: true,
            },
        )
        .await
        .expect("upload dup");
        assert_eq!(state_dup.skins.len(), 2);
        assert_eq!(state_dup.skins[0].id, alex_id);
        assert!(state_dup.skins[0].is_active);

        // Favorite + rename
        let updated = update_skin(
            &core.db,
            &core.paths,
            UpdateSkinInput {
                skin_id: alex_id.clone(),
                name: Some("Main Knight".to_string()),
                variant: None,
                is_favorite: Some(true),
            },
        )
        .expect("update skin");
        assert!(updated.iter().any(|s| s.name == "Main Knight" && s.is_favorite));

        // Delete removes entry & orphan file
        let sha_to_delete = updated.iter().find(|s| s.id == alex_id).unwrap().sha256.clone();
        let after_del = delete_skin(&core.db, &core.paths, &acc.id, &alex_id).expect("delete");
        assert_eq!(after_del.len(), 1);
        assert!(!skin_file_path(&core.paths, &sha_to_delete).exists());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
