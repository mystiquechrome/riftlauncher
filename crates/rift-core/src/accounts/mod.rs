pub mod secret;

use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::accounts::secret::StoredMicrosoftTokens;
use crate::error::{RiftError, RiftResult};
use crate::storage::Database;

const MS_CLIENT_ID_SETTING_KEY: &str = "ms_client_id";
const MS_OAUTH_SCOPE: &str = "XboxLive.signin offline_access";

static BROWSER_AUTH_CANCEL: OnceLock<Mutex<Option<oneshot::Sender<()>>>> = OnceLock::new();

fn browser_auth_slot() -> &'static Mutex<Option<oneshot::Sender<()>>> {
    BROWSER_AUTH_CANCEL.get_or_init(|| Mutex::new(None))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AccountKind {
    Offline,
    Microsoft,
}

impl AccountKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Offline => "offline",
            Self::Microsoft => "microsoft",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value.to_lowercase().as_str() {
            "microsoft" => Self::Microsoft,
            _ => Self::Offline,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub username: String,
    pub uuid: String,
    pub kind: AccountKind,
    pub is_active: bool,
    pub skin_url: Option<String>,
    pub token_expires_at: Option<i64>,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResolvedLaunchCredentials {
    pub account: Account,
    pub access_token: Option<String>,
    pub xuid: Option<String>,
    pub refreshed: bool,
    pub offline_fallback: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MicrosoftClientIdStatus {
    pub configured: bool,
    pub source: String,
    pub saved_client_id: Option<String>,
}

/// Generates a Minecraft-compatible offline player UUID (`UUID.nameUUIDFromBytes("OfflinePlayer:<name>")`).
pub fn offline_player_uuid(username: &str) -> String {
    let digest = md5::compute(format!("OfflinePlayer:{username}"));
    let mut bytes = digest.0;
    // Set RFC 4122 version 3 (MD5) and variant bits just like Java's UUID.nameUUIDFromBytes.
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes).to_string()
}

fn row_to_account(row: &rusqlite::Row<'_>) -> rusqlite::Result<Account> {
    let kind_str: String = row.get(3)?;
    let active_int: i64 = row.get(4)?;
    Ok(Account {
        id: row.get(0)?,
        username: row.get(1)?,
        uuid: row.get(2)?,
        kind: AccountKind::parse(&kind_str),
        is_active: active_int != 0,
        skin_url: row.get(5)?,
        token_expires_at: row.get(6)?,
        created_at: row.get(7)?,
        last_used_at: row.get(8)?,
    })
}

const ACCOUNT_SELECT: &str =
    "SELECT id, username, uuid, kind, is_active, skin_url, mc_expires_at, created_at, last_used_at FROM accounts";

pub fn list_accounts(db: &Database) -> RiftResult<Vec<Account>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(&format!(
            "{ACCOUNT_SELECT} ORDER BY is_active DESC, created_at ASC"
        ))?;

        let rows = stmt.query_map([], row_to_account)?;
        let mut accounts = Vec::new();
        for item in rows {
            accounts.push(item?);
        }
        Ok(accounts)
    })
}

pub fn get_account(db: &Database, account_id: &str) -> RiftResult<Account> {
    db.with_conn(|conn| {
        conn.query_row(
            &format!("{ACCOUNT_SELECT} WHERE id = ?1"),
            params![account_id],
            row_to_account,
        )
        .optional()?
        .ok_or_else(|| RiftError::NotFound(format!("Account '{account_id}' not found")))
    })
}

pub fn get_active_account(db: &Database) -> RiftResult<Option<Account>> {
    db.with_conn(|conn| {
        conn.query_row(
            &format!("{ACCOUNT_SELECT} ORDER BY is_active DESC, created_at ASC LIMIT 1"),
            [],
            row_to_account,
        )
        .optional()
        .map_err(RiftError::from)
    })
}

pub fn create_offline_account(db: &Database, username: &str) -> RiftResult<Account> {
    let trimmed = username.trim();
    if trimmed.len() < 3 || trimmed.len() > 16 {
        return Err(RiftError::Validation(
            "username must be between 3 and 16 characters".to_string(),
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return Err(RiftError::Validation(
            "only Latin letters, digits, and _ are allowed".to_string(),
        ));
    }

    let id = Uuid::new_v4().to_string();
    let mc_uuid = offline_player_uuid(trimmed);
    let now = Utc::now().to_rfc3339();

    db.with_conn(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("UPDATE accounts SET is_active = 0", [])?;

        tx.execute(
            "INSERT INTO accounts (id, username, uuid, kind, is_active, created_at, last_used_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)",
            params![
                id,
                trimmed,
                mc_uuid,
                AccountKind::Offline.as_str(),
                now
            ],
        )?;
        tx.commit()?;

        Ok(Account {
            id,
            username: trimmed.to_string(),
            uuid: mc_uuid,
            kind: AccountKind::Offline,
            is_active: true,
            skin_url: None,
            token_expires_at: None,
            created_at: now.clone(),
            last_used_at: Some(now),
        })
    })
}

pub fn set_active_account(db: &Database, account_id: &str) -> RiftResult<Vec<Account>> {
    let now = Utc::now().to_rfc3339();
    db.with_conn(|conn| {
        let tx = conn.unchecked_transaction()?;
        tx.execute("UPDATE accounts SET is_active = 0", [])?;
        let updated = tx.execute(
            "UPDATE accounts SET is_active = 1, last_used_at = ?1 WHERE id = ?2",
            params![now, account_id],
        )?;
        if updated == 0 {
            return Err(RiftError::NotFound(format!(
                "Account '{account_id}' not found"
            )));
        }
        tx.commit()?;
        Ok(())
    })?;

    list_accounts(db)
}

pub fn delete_account(db: &Database, account_id: &str) -> RiftResult<Vec<Account>> {
    db.with_conn(|conn| {
        let tx = conn.unchecked_transaction()?;
        let deleted = tx.execute("DELETE FROM accounts WHERE id = ?1", params![account_id])?;
        if deleted == 0 {
            return Err(RiftError::NotFound(format!(
                "Account '{account_id}' not found"
            )));
        }

        // Ensure there is still an active account if any remain.
        let active_count: i64 = tx.query_row(
            "SELECT COUNT(*) FROM accounts WHERE is_active = 1",
            [],
            |row| row.get(0),
        )?;
        if active_count == 0 {
            tx.execute(
                "UPDATE accounts SET is_active = 1
                 WHERE id = (SELECT id FROM accounts ORDER BY created_at ASC LIMIT 1)",
                [],
            )?;
        }
        tx.commit()?;
        Ok(())
    })?;

    secret::delete_tokens(account_id);
    list_accounts(db)
}

// ---------------------------------------------------------------------------
// Microsoft Client ID configuration
// ---------------------------------------------------------------------------

pub fn load_saved_microsoft_client_id(db: &Database) -> Option<String> {
    db.with_conn(|conn| {
        let val: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![MS_CLIENT_ID_SETTING_KEY],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
    })
    .ok()
    .flatten()
}

pub fn save_microsoft_client_id(db: &Database, client_id: Option<&str>) -> RiftResult<()> {
    let cleaned = client_id.map(str::trim).filter(|s| !s.is_empty());
    db.with_conn(|conn| {
        if let Some(id) = cleaned {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![MS_CLIENT_ID_SETTING_KEY, id],
            )?;
        } else {
            conn.execute(
                "DELETE FROM settings WHERE key = ?1",
                params![MS_CLIENT_ID_SETTING_KEY],
            )?;
        }
        Ok(())
    })
}

pub fn resolve_microsoft_client_id(
    db: Option<&Database>,
    override_id: Option<&str>,
) -> Option<String> {
    if let Some(id) = override_id.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(id.to_string());
    }
    if let Some(database) = db {
        if let Some(saved) = load_saved_microsoft_client_id(database) {
            return Some(saved);
        }
    }
    if let Ok(env_id) = std::env::var("RIFT_MS_CLIENT_ID") {
        let trimmed = env_id.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(compile_id) = option_env!("RIFT_MS_CLIENT_ID") {
        let trimmed = compile_id.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

pub fn get_microsoft_client_id_status(db: &Database) -> MicrosoftClientIdStatus {
    let saved = load_saved_microsoft_client_id(db);
    if let Some(id) = saved {
        return MicrosoftClientIdStatus {
            configured: true,
            source: "saved".to_string(),
            saved_client_id: Some(id),
        };
    }
    if let Ok(env_id) = std::env::var("RIFT_MS_CLIENT_ID") {
        if !env_id.trim().is_empty() {
            return MicrosoftClientIdStatus {
                configured: true,
                source: "env".to_string(),
                saved_client_id: None,
            };
        }
    }
    if let Some(compile_id) = option_env!("RIFT_MS_CLIENT_ID") {
        if !compile_id.trim().is_empty() {
            return MicrosoftClientIdStatus {
                configured: true,
                source: "builtin".to_string(),
                saved_client_id: None,
            };
        }
    }
    MicrosoftClientIdStatus {
        configured: false,
        source: "none".to_string(),
        saved_client_id: None,
    }
}

// ---------------------------------------------------------------------------
// Microsoft OAuth DTOs & HTTP client
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MicrosoftDeviceCode {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum MicrosoftAuthPollResult {
    Pending,
    SlowDown,
    Expired,
    Declined,
    Authorized { account: Account },
}

#[derive(Deserialize)]
struct DeviceCodeResponse {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    #[serde(default = "default_poll_interval")]
    interval: u64,
}

fn default_poll_interval() -> u64 {
    5
}

#[derive(Deserialize)]
struct TokenErrorResponse {
    error: String,
    #[serde(default)]
    error_description: Option<String>,
}

#[derive(Deserialize)]
struct MsTokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
}

#[derive(Deserialize)]
struct XblResponse {
    #[serde(rename = "Token")]
    token: String,
    #[serde(rename = "DisplayClaims")]
    display_claims: XblDisplayClaims,
}

#[derive(Deserialize)]
struct XblDisplayClaims {
    xui: Vec<XblXui>,
}

#[derive(Deserialize)]
struct XblXui {
    uhs: String,
    #[serde(default)]
    xid: Option<String>,
}

#[derive(Deserialize)]
struct XstsErrorResponse {
    #[serde(rename = "XErr")]
    xerr: Option<u64>,
}

#[derive(Deserialize)]
struct McLoginResponse {
    access_token: String,
    #[serde(default = "default_mc_expires_in")]
    expires_in: i64,
}

fn default_mc_expires_in() -> i64 {
    86_400
}

#[derive(Deserialize)]
struct McProfileResponse {
    id: String,
    name: String,
    #[serde(default)]
    skins: Vec<McSkinEntry>,
}

#[derive(Deserialize)]
struct McSkinEntry {
    #[serde(default)]
    state: String,
    url: String,
}

fn oauth_http_client() -> RiftResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("RiftLauncher/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(25))
        .build()?)
}

fn extract_xuid_from_jwt(jwt: &str) -> Option<String> {
    let payload_b64 = jwt.split('.').nth(1)?;
    let decoded = URL_SAFE_NO_PAD.decode(payload_b64).ok()?;
    let json: serde_json::Value = serde_json::from_slice(&decoded).ok()?;
    json.get("xuid")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
}

async fn exchange_ms_token_for_minecraft(
    client: &reqwest::Client,
    db: &Database,
    client_id: &str,
    ms_access_token: &str,
    ms_refresh_token: &str,
    refresh_account_id: Option<&str>,
) -> RiftResult<(Account, StoredMicrosoftTokens)> {
    // 1. Authenticate with Xbox Live
    let xbl_resp = client
        .post("https://user.auth.xboxlive.com/user/authenticate")
        .json(&serde_json::json!({
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": format!("d={ms_access_token}")
            },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }))
        .send()
        .await?;

    if !xbl_resp.status().is_success() {
        return Err(RiftError::Auth(
            "Xbox Live authentication failed".to_string(),
        ));
    }

    let xbl: XblResponse = xbl_resp.json().await?;
    let first_xui = xbl
        .display_claims
        .xui
        .first()
        .ok_or_else(|| RiftError::Auth("Missing Xbox user hash".to_string()))?;
    let user_hash = first_xui.uhs.clone();

    // 2. Authorize with XSTS for Minecraft Services
    let xsts_resp = client
        .post("https://xsts.auth.xboxlive.com/xsts/authorize")
        .json(&serde_json::json!({
            "Properties": {
                "SandboxId": "RETAIL",
                "UserTokens": [xbl.token]
            },
            "RelyingParty": "rp://api.minecraftservices.com/",
            "TokenType": "JWT"
        }))
        .send()
        .await?;

    if !xsts_resp.status().is_success() {
        let xerr = xsts_resp
            .json::<XstsErrorResponse>()
            .await
            .ok()
            .and_then(|e| e.xerr);
        let msg = match xerr {
            Some(2148916233) => "This Microsoft account does not have an Xbox profile",
            Some(2148916235) => "Xbox Live is not available in your region",
            Some(2148916236) | Some(2148916237) => {
                "Adult verification is required on this Xbox account"
            }
            Some(2148916238) => "Child accounts must be added to a Microsoft Family",
            _ => "XSTS authorization failed",
        };
        return Err(RiftError::Auth(msg.to_string()));
    }

    let xsts: XblResponse = xsts_resp.json().await?;
    let xsts_xuid = xsts
        .display_claims
        .xui
        .first()
        .and_then(|x| x.xid.clone());

    // 3. Exchange XSTS token for Minecraft Services token
    let mc_login_resp = client
        .post("https://api.minecraftservices.com/authentication/login_with_xbox")
        .json(&serde_json::json!({
            "identityToken": format!("XBL3.0 x={user_hash};{}", xsts.token)
        }))
        .send()
        .await?;

    if !mc_login_resp.status().is_success() {
        return Err(RiftError::Auth(
            "Minecraft Services authentication failed (ensure your Azure App ID is approved by Mojang)"
                .to_string(),
        ));
    }

    let mc_login: McLoginResponse = mc_login_resp.json().await?;
    let xuid = xsts_xuid.or_else(|| extract_xuid_from_jwt(&mc_login.access_token));
    let mc_expires_at = Utc::now().timestamp() + mc_login.expires_in.max(300) - 120;

    // 4. Fetch Minecraft Java Edition profile & active skin URL
    let profile_resp = client
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&mc_login.access_token)
        .send()
        .await?;

    if profile_resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(RiftError::Auth(
            "This Microsoft account does not own Minecraft: Java Edition".to_string(),
        ));
    }

    if !profile_resp.status().is_success() {
        return Err(RiftError::Auth(
            "Failed to load Minecraft profile".to_string(),
        ));
    }

    let profile: McProfileResponse = profile_resp.json().await?;
    let formatted_uuid = Uuid::parse_str(&profile.id)
        .map(|u| u.to_string())
        .unwrap_or(profile.id);
    let skin_url = profile
        .skins
        .iter()
        .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
        .or_else(|| profile.skins.first())
        .map(|s| s.url.clone());

    let account = save_microsoft_profile(
        db,
        refresh_account_id,
        &profile.name,
        &formatted_uuid,
        skin_url.as_deref(),
        mc_expires_at,
    )?;

    let tokens = StoredMicrosoftTokens {
        ms_refresh_token: ms_refresh_token.to_string(),
        mc_access_token: mc_login.access_token,
        mc_expires_at,
        xuid,
        client_id: client_id.to_string(),
    };
    secret::store_tokens(db, &account.id, &tokens)?;

    Ok((account, tokens))
}

// ---------------------------------------------------------------------------
// Flow 1: Device Code Authentication
// ---------------------------------------------------------------------------

pub async fn start_microsoft_auth(
    db: &Database,
    client_id_override: Option<&str>,
) -> RiftResult<MicrosoftDeviceCode> {
    let client_id = resolve_microsoft_client_id(Some(db), client_id_override).ok_or_else(|| {
        RiftError::Auth(
            "Microsoft OAuth client ID is not configured (set RIFT_MS_CLIENT_ID or enter it below)"
                .to_string(),
        )
    })?;

    if let Some(custom) = client_id_override.map(str::trim).filter(|s| !s.is_empty()) {
        let _ = save_microsoft_client_id(db, Some(custom));
    }

    let client = oauth_http_client()?;
    let resp = client
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode")
        .form(&[
            ("client_id", client_id.as_str()),
            ("scope", MS_OAUTH_SCOPE),
        ])
        .send()
        .await?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(RiftError::Auth(format!(
            "Failed to start Microsoft sign-in: {body}"
        )));
    }

    let payload: DeviceCodeResponse = resp.json().await?;
    Ok(MicrosoftDeviceCode {
        device_code: payload.device_code,
        user_code: payload.user_code,
        verification_uri: payload.verification_uri,
        expires_in: payload.expires_in,
        interval: payload.interval.max(2),
    })
}

pub async fn poll_microsoft_auth(
    db: &Database,
    device_code: &str,
    client_id_override: Option<&str>,
) -> RiftResult<MicrosoftAuthPollResult> {
    let client_id = resolve_microsoft_client_id(Some(db), client_id_override).ok_or_else(|| {
        RiftError::Auth(
            "Microsoft OAuth client ID is not configured (set RIFT_MS_CLIENT_ID)".to_string(),
        )
    })?;

    let client = oauth_http_client()?;
    let token_resp = client
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        .form(&[
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ("client_id", client_id.as_str()),
            ("device_code", device_code),
        ])
        .send()
        .await?;

    if !token_resp.status().is_success() {
        let err_payload: TokenErrorResponse = token_resp
            .json()
            .await
            .unwrap_or(TokenErrorResponse {
                error: "unknown_error".to_string(),
                error_description: None,
            });
        return match err_payload.error.as_str() {
            "authorization_pending" => Ok(MicrosoftAuthPollResult::Pending),
            "slow_down" => Ok(MicrosoftAuthPollResult::SlowDown),
            "expired_token" => Ok(MicrosoftAuthPollResult::Expired),
            "authorization_declined" => Ok(MicrosoftAuthPollResult::Declined),
            other => Err(RiftError::Auth(
                err_payload
                    .error_description
                    .unwrap_or_else(|| format!("Microsoft OAuth error: {other}")),
            )),
        };
    }

    let ms_token: MsTokenResponse = token_resp.json().await?;
    let refresh_token = ms_token.refresh_token.unwrap_or_default();
    let (account, _) = exchange_ms_token_for_minecraft(
        &client,
        db,
        &client_id,
        &ms_token.access_token,
        &refresh_token,
        None,
    )
    .await?;

    Ok(MicrosoftAuthPollResult::Authorized { account })
}

// ---------------------------------------------------------------------------
// Flow 2: Browser OAuth 2.0 + PKCE (localhost callback)
// ---------------------------------------------------------------------------

fn generate_pkce_pair() -> (String, String) {
    let mut raw = [0u8; 48];
    raw[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    raw[16..32].copy_from_slice(Uuid::new_v4().as_bytes());
    raw[32..48].copy_from_slice(Uuid::new_v4().as_bytes());
    let verifier = URL_SAFE_NO_PAD.encode(raw);
    let challenge = pkce_s256_challenge(&verifier);
    (verifier, challenge)
}

pub fn pkce_s256_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn parse_callback_query(http_request: &str) -> Vec<(String, String)> {
    let first_line = http_request.lines().next().unwrap_or("");
    let path = first_line.split_whitespace().nth(1).unwrap_or("");
    let Some((_, query)) = path.split_once('?') else {
        return Vec::new();
    };
    query
        .split('&')
        .filter_map(|pair| {
            let (k, v) = pair.split_once('=')?;
            Some((percent_decode(k), percent_decode(v)))
        })
        .collect()
}

pub fn cancel_microsoft_browser_auth() {
    if let Ok(mut guard) = browser_auth_slot().lock() {
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
    }
}

pub async fn authenticate_microsoft_browser<F>(
    db: &Database,
    client_id_override: Option<&str>,
    open_url: F,
) -> RiftResult<Account>
where
    F: FnOnce(&str) -> RiftResult<()>,
{
    let (cancel_tx, cancel_rx) = oneshot::channel();
    if let Some(previous) = browser_auth_slot()
        .lock()
        .map_err(|_| RiftError::LockPoisoned)?
        .replace(cancel_tx)
    {
        let _ = previous.send(());
    }

    let result = tokio::select! {
        biased;
        _ = cancel_rx => Err(RiftError::Cancelled),
        result = browser_sign_in(db, client_id_override, open_url) => result,
    };
    // A newer attempt may already own the cancellation slot.
    if let Ok(mut slot) = browser_auth_slot().lock() {
        if slot.as_ref().is_some_and(oneshot::Sender::is_closed) {
            slot.take();
        }
    }
    result
}

async fn browser_sign_in<F>(
    db: &Database,
    client_id_override: Option<&str>,
    open_url: F,
) -> RiftResult<Account>
where
    F: FnOnce(&str) -> RiftResult<()>,
{
    let client_id = resolve_microsoft_client_id(Some(db), client_id_override).ok_or_else(|| {
        RiftError::Auth(
            "Microsoft OAuth client ID is not configured (set RIFT_MS_CLIENT_ID or enter it below)"
                .to_string(),
        )
    })?;

    if let Some(custom) = client_id_override.map(str::trim).filter(|s| !s.is_empty()) {
        let _ = save_microsoft_client_id(db, Some(custom));
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| RiftError::Auth(format!("Failed to start local OAuth callback server: {e}")))?;
    let port = listener
        .local_addr()
        .map_err(|e| RiftError::Auth(format!("Failed to resolve local callback port: {e}")))?
        .port();
    // Match `http://localhost` registered in Azure Public Client / Mobile & desktop apps (RFC 8252).
    // Azure allows any dynamic port on `http://localhost`, but requires the path to match exactly.
    let redirect_uri = format!("http://localhost:{port}");

    let (code_verifier, code_challenge) = generate_pkce_pair();
    let expected_state = Uuid::new_v4().to_string();

    let auth_url = format!(
        "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?client_id={}&response_type=code&redirect_uri={}&response_mode=query&scope={}&state={}&code_challenge={}&code_challenge_method=S256&prompt=select_account",
        percent_encode(&client_id),
        percent_encode(&redirect_uri),
        percent_encode(MS_OAUTH_SCOPE),
        percent_encode(&expected_state),
        percent_encode(&code_challenge),
    );

    open_url(&auth_url)?;
    let auth_code = tokio::time::timeout(
        Duration::from_secs(300),
        receive_browser_callback(listener, &expected_state),
    )
    .await
    .map_err(|_| RiftError::Auth("Microsoft browser sign-in timed out".to_string()))??;

    let client = oauth_http_client()?;
    let token_resp = client
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        .form(&[
            ("client_id", client_id.as_str()),
            ("grant_type", "authorization_code"),
            ("code", auth_code.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("code_verifier", code_verifier.as_str()),
            ("scope", MS_OAUTH_SCOPE),
        ])
        .send()
        .await?;

    if !token_resp.status().is_success() {
        let err_payload: TokenErrorResponse = token_resp
            .json()
            .await
            .unwrap_or(TokenErrorResponse {
                error: "token_exchange_failed".to_string(),
                error_description: None,
            });
        return Err(RiftError::Auth(
            err_payload
                .error_description
                .unwrap_or_else(|| format!("Microsoft OAuth error: {}", err_payload.error)),
        ));
    }

    let ms_token: MsTokenResponse = token_resp.json().await?;
    let refresh_token = ms_token.refresh_token.unwrap_or_default();
    let (account, _) = exchange_ms_token_for_minecraft(
        &client,
        db,
        &client_id,
        &ms_token.access_token,
        &refresh_token,
        None,
    )
    .await?;

    Ok(account)
}

async fn read_callback_line(stream: impl AsyncRead + Unpin) -> Option<String> {
    let mut line = Vec::new();
    BufReader::new(stream.take(8192))
        .read_until(b'\n', &mut line)
        .await
        .ok()?;
    if !line.ends_with(b"\n") {
        return None;
    }
    String::from_utf8(line).ok()
}

async fn receive_browser_callback(
    listener: TcpListener,
    expected_state: &str,
) -> RiftResult<String> {
    loop {
        let (mut stream, _) = listener
            .accept()
            .await
            .map_err(|e| RiftError::Auth(format!("Local OAuth callback error: {e}")))?;
        // A browser can open a speculative connection before sending the redirect on another.
        let Ok(Some(req_str)) =
            tokio::time::timeout(Duration::from_secs(2), read_callback_line(&mut stream)).await
        else {
            continue;
        };
        let req_target = req_str
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .unwrap_or("");

        // Ignore favicon, icons, robots, and non-OAuth probe requests.
        if req_target.starts_with("/favicon")
            || req_target.starts_with("/apple-touch-icon")
            || req_target.starts_with("/robots.txt")
        {
            let _ = stream
                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await;
            continue;
        }

        let params = parse_callback_query(&req_str);
        if params.is_empty() && !req_target.contains('?') {
            let _ = stream
                .write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await;
            continue;
        }
        let error = params.iter().find(|(k, _)| k == "error").map(|(_, v)| v.clone());
        let error_desc = params
            .iter()
            .find(|(k, _)| k == "error_description")
            .map(|(_, v)| v.clone());
        let state = params.iter().find(|(k, _)| k == "state").map(|(_, v)| v.clone());
        let code = params.iter().find(|(k, _)| k == "code").map(|(_, v)| v.clone());

        let (ok_html, result) = if let Some(err) = error {
            let msg = error_desc.unwrap_or(err);
            (
                render_callback_html(false, "Sign-in cancelled or failed. You can close this tab."),
                Err(RiftError::Auth(msg)),
            )
        } else if state.as_deref() != Some(expected_state) {
            (
                render_callback_html(false, "Invalid OAuth state. Please try signing in again."),
                Err(RiftError::Auth("Microsoft OAuth state mismatch".to_string())),
            )
        } else if let Some(code_val) = code {
            (
                render_callback_html(true, "Signed in to Rift. You can return to the launcher and close this tab."),
                Ok(code_val),
            )
        } else {
            (
                render_callback_html(false, "Missing authorization code."),
                Err(RiftError::Auth("Missing OAuth authorization code".to_string())),
            )
        };

        let http_resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            ok_html.len(),
            ok_html
        );
        let _ = stream.write_all(http_resp.as_bytes()).await;
        let _ = stream.shutdown().await;

        return result;
    }
}

fn render_callback_html(success: bool, message: &str) -> String {
    let accent = if success { "#3cc678" } else { "#f87171" };
    let heading = if success { "rift" } else { "rift — error" };
    format!(
        r#"<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Rift — Microsoft Sign-In</title>
<style>
body {{ margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:#0d0e11; color:#e8eaed; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }}
.card {{ background:#131418; border:1px solid rgba(255,255,255,0.08); border-radius:16px; padding:28px 32px; max-width:380px; text-align:center; }}
.dot {{ width:10px; height:10px; border-radius:999px; background:{accent}; display:inline-block; margin-bottom:12px; }}
h1 {{ margin:0 0 8px; font-size:17px; font-weight:600; letter-spacing:-0.01em; }}
p {{ margin:0; font-size:13px; color:rgba(255,255,255,0.55); line-height:1.5; }}
</style>
</head>
<body>
<div class="card"><span class="dot"></span><h1>{heading}</h1><p>{message}</p></div>
</body>
</html>"#
    )
}

// ---------------------------------------------------------------------------
// Automatic & Manual Microsoft Token Refresh
// ---------------------------------------------------------------------------

async fn refresh_tokens_internal(
    db: &Database,
    account: &Account,
    existing: &StoredMicrosoftTokens,
) -> RiftResult<(Account, StoredMicrosoftTokens)> {
    if existing.ms_refresh_token.trim().is_empty() {
        return Err(RiftError::Auth(
            "Microsoft session expired (no refresh token stored) — please sign in again in Profile settings"
                .to_string(),
        ));
    }

    let client_id = if !existing.client_id.trim().is_empty() {
        existing.client_id.clone()
    } else {
        resolve_microsoft_client_id(Some(db), None).ok_or_else(|| {
            RiftError::Auth(
                "Microsoft OAuth client ID is not configured — please re-authenticate in Profile settings"
                    .to_string(),
            )
        })?
    };

    let client = oauth_http_client()?;
    let resp = client
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        .form(&[
            ("client_id", client_id.as_str()),
            ("grant_type", "refresh_token"),
            ("refresh_token", existing.ms_refresh_token.as_str()),
            ("scope", MS_OAUTH_SCOPE),
        ])
        .send()
        .await?;

    if !resp.status().is_success() {
        let err_payload: TokenErrorResponse = resp
            .json()
            .await
            .unwrap_or(TokenErrorResponse {
                error: "refresh_failed".to_string(),
                error_description: None,
            });
        if err_payload.error == "invalid_grant" || err_payload.error == "interaction_required" {
            return Err(RiftError::Auth(
                "Microsoft session expired — please sign in again in Profile settings".to_string(),
            ));
        }
        return Err(RiftError::Auth(
            err_payload
                .error_description
                .unwrap_or_else(|| format!("Failed to refresh Microsoft token: {}", err_payload.error)),
        ));
    }

    let ms_token: MsTokenResponse = resp.json().await?;
    let next_refresh = ms_token
        .refresh_token
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| existing.ms_refresh_token.clone());

    exchange_ms_token_for_minecraft(
        &client,
        db,
        &client_id,
        &ms_token.access_token,
        &next_refresh,
        Some(&account.id),
    )
    .await
}

/// Manually refreshes a Microsoft account's session token, username, and skin URL.
pub async fn refresh_microsoft_account(db: &Database, account_id: &str) -> RiftResult<Account> {
    let account = get_account(db, account_id)?;
    if account.kind != AccountKind::Microsoft {
        return Ok(account);
    }
    let stored = secret::load_tokens(db, &account.id)?.ok_or_else(|| {
        RiftError::Auth(
            "Stored Microsoft credentials not found — please sign in again".to_string(),
        )
    })?;
    let (updated, _) = refresh_tokens_internal(db, &account, &stored).await?;
    Ok(updated)
}

/// Ensures a specific account has fresh Minecraft credentials for Mojang Services API calls.
pub async fn ensure_fresh_account_credentials(
    db: &Database,
    account_id: &str,
    force_refresh: bool,
) -> RiftResult<ResolvedLaunchCredentials> {
    ensure_fresh_account_credentials_inner(db, account_id, force_refresh, false).await
}

async fn ensure_fresh_account_credentials_inner(
    db: &Database,
    account_id: &str,
    force_refresh: bool,
    allow_offline_fallback: bool,
) -> RiftResult<ResolvedLaunchCredentials> {
    let account = get_account(db, account_id)?;

    if account.kind == AccountKind::Offline {
        return Ok(ResolvedLaunchCredentials {
            account,
            access_token: None,
            xuid: None,
            refreshed: false,
            offline_fallback: false,
        });
    }

    let stored = secret::load_tokens(db, &account.id)?.ok_or_else(|| {
        RiftError::Auth(
            "Microsoft session missing — please sign in again in Profile settings".to_string(),
        )
    })?;

    let now = Utc::now().timestamp();
    if !force_refresh && !stored.mc_access_token.is_empty() && now < stored.mc_expires_at {
        return Ok(ResolvedLaunchCredentials {
            account,
            access_token: Some(stored.mc_access_token),
            xuid: stored.xuid,
            refreshed: false,
            offline_fallback: false,
        });
    }

    match refresh_tokens_internal(db, &account, &stored).await {
        Ok((updated_account, updated_tokens)) => Ok(ResolvedLaunchCredentials {
            account: updated_account,
            access_token: Some(updated_tokens.mc_access_token),
            xuid: updated_tokens.xuid,
            refreshed: true,
            offline_fallback: false,
        }),
        Err(RiftError::Network(net_err)) => {
            if allow_offline_fallback {
                Ok(ResolvedLaunchCredentials {
                    account,
                    access_token: None,
                    xuid: stored.xuid,
                    refreshed: false,
                    offline_fallback: true,
                })
            } else {
                Err(RiftError::OfflineAuthAvailable(net_err.to_string()))
            }
        }
        Err(other) => Err(other),
    }
}

/// Updates an account's stored skin URL (Mojang texture URL for licensed accounts, or data URL for offline accounts).
pub fn update_account_skin_url(
    db: &Database,
    account_id: &str,
    skin_url: Option<&str>,
) -> RiftResult<Account> {
    db.with_conn(|conn| {
        let updated = conn.execute(
            "UPDATE accounts SET skin_url = ?1 WHERE id = ?2",
            params![skin_url, account_id],
        )?;
        if updated == 0 {
            return Err(RiftError::NotFound(format!(
                "Account '{account_id}' not found"
            )));
        }
        Ok(())
    })?;
    get_account(db, account_id)
}

/// Ensures the active account has fresh Minecraft credentials right before launching the JVM.
pub async fn ensure_fresh_active_credentials(
    db: &Database,
) -> RiftResult<ResolvedLaunchCredentials> {
    ensure_fresh_active_credentials_with_fallback(db, false).await
}

/// Ensures the active account has fresh credentials, optionally allowing an offline launch fallback
/// when Microsoft's authentication endpoints are unreachable.
pub async fn ensure_fresh_active_credentials_with_fallback(
    db: &Database,
    allow_offline_fallback: bool,
) -> RiftResult<ResolvedLaunchCredentials> {
    let account = get_active_account(db)?.ok_or_else(|| {
        RiftError::Validation(
            "No active profile found — create an offline profile or sign in first".to_string(),
        )
    })?;

    ensure_fresh_account_credentials_inner(db, &account.id, false, allow_offline_fallback).await
}

fn save_microsoft_profile(
    db: &Database,
    refresh_account_id: Option<&str>,
    username: &str,
    mc_uuid: &str,
    skin_url: Option<&str>,
    mc_expires_at: i64,
) -> RiftResult<Account> {
    let now = Utc::now().to_rfc3339();
    db.with_conn(|conn| {
        let tx = conn.unchecked_transaction()?;
        if let Some(id) = refresh_account_id {
            let updated = tx.execute(
                "UPDATE accounts SET username = ?1, skin_url = ?2, mc_expires_at = ?3
                 WHERE id = ?4 AND uuid = ?5 AND kind = 'microsoft'",
                params![username, skin_url, mc_expires_at, id, mc_uuid],
            )?;
            if updated == 0 {
                return Err(RiftError::NotFound(format!(
                    "Microsoft profile for '{id}' not found"
                )));
            }
            let account = tx.query_row(
                &format!("{ACCOUNT_SELECT} WHERE id = ?1"),
                params![id],
                row_to_account,
            )?;
            tx.commit()?;
            return Ok(account);
        }
        tx.execute("UPDATE accounts SET is_active = 0", [])?;

        let existing: Option<(String, String)> = tx
            .query_row(
                "SELECT id, created_at FROM accounts WHERE uuid = ?1 AND kind = 'microsoft' LIMIT 1",
                params![mc_uuid],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        let (id, created_at) = if let Some((id, created_at)) = existing {
            tx.execute(
                "UPDATE accounts
                 SET username = ?1, is_active = 1, last_used_at = ?2, skin_url = ?3, mc_expires_at = ?4
                 WHERE id = ?5",
                params![username, now, skin_url, mc_expires_at, id],
            )?;
            (id, created_at)
        } else {
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO accounts (id, username, uuid, kind, is_active, skin_url, mc_expires_at, created_at, last_used_at)
                 VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?7)",
                params![
                    id,
                    username,
                    mc_uuid,
                    AccountKind::Microsoft.as_str(),
                    skin_url,
                    mc_expires_at,
                    now
                ],
            )?;
            (id, now.clone())
        };
        tx.commit()?;

        Ok(Account {
            id,
            username: username.to_string(),
            uuid: mc_uuid.to_string(),
            kind: AccountKind::Microsoft,
            is_active: true,
            skin_url: skin_url.map(str::to_string),
            token_expires_at: Some(mc_expires_at),
            created_at,
            last_used_at: Some(now),
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_a_fragmented_browser_callback_before_parsing_the_query() {
        let (mut client, server) = tokio::io::duplex(8);
        let request = b"GET /?code=M.C123%2Babc&state=xyz HTTP/1.1\r\n";
        let (sent, line) = tokio::join!(client.write_all(request), read_callback_line(server));
        sent.unwrap();
        let params = parse_callback_query(&line.unwrap());
        assert_eq!(params[0].1, "M.C123+abc");
        assert_eq!(params[1].1, "xyz");
    }

    #[test]
    fn refreshing_a_microsoft_profile_preserves_the_selected_account() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let profile = save_microsoft_profile(&db, None, "Steve", "mc-uuid", None, 100).unwrap();
        let selected = create_offline_account(&db, "Alex").unwrap();
        let refresh = || {
            save_microsoft_profile(&db, Some(&profile.id), "SteveNew", "mc-uuid", None, 200)
        };
        let refreshed = refresh().unwrap();
        assert_eq!(refreshed.username, "SteveNew");
        assert_eq!(refreshed.token_expires_at, Some(200));
        assert!(!refreshed.is_active);
        assert!(get_account(&db, &selected.id).unwrap().is_active);

        set_active_account(&db, &profile.id).unwrap();
        assert!(refresh().unwrap().is_active);
        delete_account(&db, &profile.id).unwrap();
        assert!(matches!(refresh(), Err(RiftError::NotFound(_))));
        assert_eq!(list_accounts(&db).unwrap().len(), 1);
    }

    #[test]
    fn selecting_a_missing_account_preserves_the_active_account() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let first = create_offline_account(&db, "FirstPlayer").unwrap();
        let second = create_offline_account(&db, "SecondPlayer").unwrap();

        assert!(matches!(
            set_active_account(&db, "missing"),
            Err(RiftError::NotFound(_))
        ));
        assert!(get_account(&db, &second.id).unwrap().is_active);
        assert!(!get_account(&db, &first.id).unwrap().is_active);
        let updated = set_active_account(&db, &first.id).unwrap();
        assert_eq!(updated[0].id, first.id);
        assert!(get_account(&db, &first.id).unwrap().is_active);
    }

    #[test]
    fn computes_rfc7636_pkce_s256_challenge() {
        // RFC 7636 Appendix B test vector
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        assert_eq!(pkce_s256_challenge(verifier), expected);
    }

    #[test]
    fn extracts_xuid_from_jwt_payload() {
        let payload = URL_SAFE_NO_PAD.encode(r#"{"xuid":"2535412345678901","sub":"abc"}"#);
        let fake_jwt = format!("eyJhbGciOiJSUzI1NiJ9.{payload}.sig");
        assert_eq!(
            extract_xuid_from_jwt(&fake_jwt).as_deref(),
            Some("2535412345678901")
        );
    }

    #[test]
    fn parses_oauth_callback_query() {
        let root_req = "GET /?code=M.C123%2Babc&state=xyz-1 HTTP/1.1\r\nHost: localhost\r\n\r\n";
        let params = parse_callback_query(root_req);
        assert_eq!(
            params,
            vec![
                ("code".to_string(), "M.C123+abc".to_string()),
                ("state".to_string(), "xyz-1".to_string())
            ]
        );

        let legacy_req = "GET /callback?code=M.C123%2Babc&state=xyz-1 HTTP/1.1\r\nHost: localhost\r\n\r\n";
        assert_eq!(parse_callback_query(legacy_req), params);
    }
}
