use axum::{
    extract::{FromRef, FromRequestParts, State},
    http::{header::AUTHORIZATION, request::Parts},
    Json,
};
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

use crate::{
    error::{ApiError, ApiResult},
    models::{MeSummary, WsServerEvent},
    state::AppState,
    ws::get_friend_ids,
};

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub username: String,
    pub uuid: String,
    pub exp: usize,
}

#[derive(Clone, Debug)]
#[allow(dead_code)]
pub struct AuthUser {
    pub id: String,
    pub username: String,
    pub uuid: String,
}

pub fn normalize_uuid(raw: &str) -> String {
    raw.trim().replace('-', "").to_lowercase()
}

pub fn format_uuid(compact: &str) -> String {
    let c = normalize_uuid(compact);
    if c.len() == 32 {
        format!(
            "{}-{}-{}-{}-{}",
            &c[0..8],
            &c[8..12],
            &c[12..16],
            &c[16..20],
            &c[20..32]
        )
    } else {
        compact.trim().to_lowercase()
    }
}

pub fn issue_token(secret: &str, user_id: &str, username: &str, uuid: &str) -> ApiResult<String> {
    let exp = (Utc::now() + Duration::days(30)).timestamp() as usize;
    let claims = Claims {
        sub: user_id.to_string(),
        username: username.to_string(),
        uuid: uuid.to_string(),
        exp,
    };
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| ApiError::Internal(format!("JWT encode failed: {e}")))
}

pub fn verify_token(secret: &str, token: &str) -> ApiResult<AuthUser> {
    let data = decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .map_err(|_| ApiError::Unauthorized("Invalid or expired session token".into()))?;

    Ok(AuthUser {
        id: data.claims.sub,
        username: data.claims.username,
        uuid: data.claims.uuid,
    })
}

impl<S> FromRequestParts<S> for AuthUser
where
    AppState: FromRef<S>,
    S: Send + Sync,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let app = AppState::from_ref(state);
        let auth = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|h| h.to_str().ok())
            .ok_or_else(|| ApiError::Unauthorized("Missing Authorization header".into()))?;

        let token = auth
            .strip_prefix("Bearer ")
            .ok_or_else(|| ApiError::Unauthorized("Expected Bearer token".into()))?;

        verify_token(&app.config.jwt_secret, token)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftAuthRequest {
    pub mc_access_token: String,
    #[serde(default)]
    pub skin_head_data: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevAuthRequest {
    pub username: String,
    #[serde(default)]
    pub uuid: Option<String>,
    #[serde(default)]
    pub skin_head_data: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthResponse {
    pub token: String,
    pub me: MeSummary,
}

#[derive(Deserialize)]
struct MojangProfileResp {
    id: String,
    name: String,
}

/// Production authentication: verifies an official Minecraft: Java Edition access token
/// directly against Mojang's `api.minecraftservices.com/minecraft/profile`.
pub async fn auth_minecraft(
    State(state): State<AppState>,
    Json(req): Json<MinecraftAuthRequest>,
) -> ApiResult<Json<AuthResponse>> {
    let token_str = req.mc_access_token.trim();
    if token_str.is_empty() {
        return Err(ApiError::BadRequest("mcAccessToken is required".into()));
    }

    let resp = state
        .http
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(token_str)
        .send()
        .await
        .map_err(|e| ApiError::Internal(format!("Mojang verification failed: {e}")))?;

    if !resp.status().is_success() {
        return Err(ApiError::Unauthorized(
            "Invalid or expired Minecraft access token".into(),
        ));
    }

    let mc: MojangProfileResp = resp
        .json()
        .await
        .map_err(|e| ApiError::Internal(format!("Mojang profile decode failed: {e}")))?;

    let user_id = normalize_uuid(&mc.id);
    let formatted_uuid = format_uuid(&mc.id);
    let me = upsert_user(
        &state,
        &user_id,
        &mc.name,
        &formatted_uuid,
        req.skin_head_data.as_deref(),
    )
    .await?;

    let token = issue_token(&state.config.jwt_secret, &me.id, &me.username, &me.uuid)?;
    Ok(Json(AuthResponse { token, me }))
}

/// Testing/development auth (only active when `ALLOW_DEV_AUTH=true`).
/// Lets offline/local accounts test social profiles, DMs, and Companion sync before Mojang App ID approval.
pub async fn auth_dev(
    State(state): State<AppState>,
    Json(req): Json<DevAuthRequest>,
) -> ApiResult<Json<AuthResponse>> {
    if !state.config.allow_dev_auth {
        return Err(ApiError::Forbidden(
            "Dev auth is disabled on this server; sign in with Microsoft".into(),
        ));
    }

    let username = req.username.trim();
    if username.len() < 2 || username.len() > 24 {
        return Err(ApiError::BadRequest(
            "Username must be 2-24 characters".into(),
        ));
    }

    let compact_uuid = match req.uuid.as_deref().map(normalize_uuid) {
        Some(u) if u.len() >= 16 => u,
        _ => {
            // Deterministic UUID v3 from OfflinePlayer:<username>
            let derived = uuid::Uuid::new_v3(
                &uuid::Uuid::NAMESPACE_OID,
                format!("rift-dev:{}", username.to_lowercase()).as_bytes(),
            );
            normalize_uuid(&derived.to_string())
        }
    };
    let formatted_uuid = format_uuid(&compact_uuid);

    let me = upsert_user(
        &state,
        &compact_uuid,
        username,
        &formatted_uuid,
        req.skin_head_data.as_deref(),
    )
    .await?;

    let token = issue_token(&state.config.jwt_secret, &me.id, &me.username, &me.uuid)?;
    Ok(Json(AuthResponse { token, me }))
}

async fn upsert_user(
    state: &AppState,
    id: &str,
    username: &str,
    uuid: &str,
    skin_head_data: Option<&str>,
) -> ApiResult<MeSummary> {
    let skin = skin_head_data.unwrap_or("");
    let row = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            chrono::DateTime<Utc>,
            f64,
            String,
            Option<String>,
            Option<String>,
            String,
        ),
    >(
        r#"
        INSERT INTO users (id, username, uuid, skin_head_data, last_seen_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (id) DO UPDATE SET
            username = EXCLUDED.username,
            uuid = EXCLUDED.uuid,
            skin_head_data = CASE
                WHEN EXCLUDED.skin_head_data <> '' THEN EXCLUDED.skin_head_data
                ELSE users.skin_head_data
            END,
            last_seen_at = NOW()
        RETURNING id, username, uuid, skin_head_data, created_at, playtime_hours,
                  bio, custom_avatar_data, banner_data, banner_preset
        "#,
    )
    .bind(id)
    .bind(username)
    .bind(uuid)
    .bind(skin)
    .fetch_one(&state.db)
    .await?;

    if !skin.is_empty() {
        let friends = get_friend_ids(state, &row.0).await;
        if !friends.is_empty() {
            state.hub.send_to_users(
                &friends,
                &WsServerEvent::ProfileUpdated {
                    player_id: row.0.clone(),
                    bio: row.6,
                    skin_head_data: row.3.clone(),
                    custom_avatar_data: row.7,
                    banner_data: row.8,
                    banner_preset: row.9,
                },
            );
        }
    }

    Ok(MeSummary {
        id: row.0,
        username: row.1,
        uuid: row.2,
        skin_head_data: row.3,
        joined_at: row.4,
        playtime_hours: row.5,
    })
}
