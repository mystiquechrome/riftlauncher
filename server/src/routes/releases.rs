use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    error::{ApiError, ApiResult},
    state::AppState,
};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseInfo {
    pub version: String,
    pub notes: String,
    pub pub_date: DateTime<Utc>,
    pub platforms: Value,
    pub downloads: Value,
}

/// Public endpoint used by the Rift landing page and launcher update checker.
pub async fn get_latest_release(State(state): State<AppState>) -> ApiResult<Json<ReleaseInfo>> {
    let row = sqlx::query_as::<_, (String, String, DateTime<Utc>, Value, Value)>(
        r#"
        SELECT version, notes, pub_date, platforms, downloads
        FROM launcher_releases
        ORDER BY is_latest DESC, pub_date DESC
        LIMIT 1
        "#,
    )
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ApiError::NotFound("No releases published yet".into()))?;

    Ok(Json(ReleaseInfo {
        version: row.0,
        notes: row.1,
        pub_date: row.2,
        platforms: row.3,
        downloads: row.4,
    }))
}

#[derive(Serialize)]
struct TauriUpdaterResponse {
    version: String,
    notes: String,
    pub_date: String,
    url: String,
    signature: String,
}

/// Native Tauri v2 updater endpoint:
/// `GET /api/v1/updater/:target/:arch/:current_version`
/// Returns `204 No Content` when up to date, or `200 OK` with the signed update manifest.
pub async fn tauri_updater(
    State(state): State<AppState>,
    Path((target, arch, current_version)): Path<(String, String, String)>,
) -> ApiResult<impl IntoResponse> {
    let row = sqlx::query_as::<_, (String, String, DateTime<Utc>, Value)>(
        r#"
        SELECT version, notes, pub_date, platforms
        FROM launcher_releases
        WHERE is_latest = TRUE
        ORDER BY pub_date DESC
        LIMIT 1
        "#,
    )
    .fetch_optional(&state.db)
    .await?;

    let Some((latest_ver, notes, pub_date, platforms)) = row else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };

    let current_clean = current_version.trim().trim_start_matches('v');
    let latest_clean = latest_ver.trim().trim_start_matches('v');

    let is_newer = match (
        semver::Version::parse(latest_clean),
        semver::Version::parse(current_clean),
    ) {
        (Ok(lat), Ok(cur)) => lat > cur,
        _ => latest_clean != current_clean,
    };

    if !is_newer {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }

    let key = format!("{}-{}", target.to_lowercase(), arch.to_lowercase());
    let Some(entry) = platforms.get(&key) else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };

    let url = entry
        .get("url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let signature = entry
        .get("signature")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if url.is_empty() {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }

    Ok((
        StatusCode::OK,
        Json(TauriUpdaterResponse {
            version: latest_ver,
            notes,
            pub_date: pub_date.to_rfc3339_opts(SecondsFormat::Secs, true),
            url,
            signature,
        }),
    )
        .into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresignReleaseUploadRequest {
    pub key: String,
    #[serde(default)]
    pub expires_secs: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresignReleaseUploadResponse {
    pub key: String,
    pub upload_url: String,
    pub download_path: String,
}

fn require_admin(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    let provided = headers
        .get("x-admin-token")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");

    if state.config.admin_token.is_empty() || provided != state.config.admin_token {
        return Err(ApiError::Unauthorized("Invalid admin token".into()));
    }
    Ok(())
}

fn validate_release_key(raw: &str) -> Result<String, ApiError> {
    let clean = raw.trim().trim_start_matches('/');
    if !clean.starts_with("releases/") || clean.contains("..") || clean.len() > 256 {
        return Err(ApiError::BadRequest(
            "Release key must start with 'releases/' and contain no '..'".into(),
        ));
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-'))
    {
        return Err(ApiError::BadRequest(
            "Release key contains unsupported characters".into(),
        ));
    }
    Ok(clean.to_string())
}

/// Admin/CI endpoint to get a short-lived S3 presigned PUT URL for uploading release binaries.
pub async fn presign_release_upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<PresignReleaseUploadRequest>,
) -> ApiResult<Json<PresignReleaseUploadResponse>> {
    require_admin(&state, &headers)?;
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::Internal("S3 object storage is not configured".into()))?;

    let key = validate_release_key(&req.key)?;
    let expires = req.expires_secs.unwrap_or(900).clamp(60, 3600);
    let upload_url = s3.presign_put_url(&key, expires)?;
    let download_path = format!("/api/v1/releases/files/{key}");

    Ok(Json(PresignReleaseUploadResponse {
        key,
        upload_url,
        download_path,
    }))
}

/// Public download redirect for launcher installers and Tauri updater archives stored in S3.
pub async fn download_release_file(
    State(state): State<AppState>,
    Path(key): Path<String>,
) -> ApiResult<impl IntoResponse> {
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::NotFound("Object storage not configured".into()))?;

    let clean = validate_release_key(&key)?;
    let filename = clean.rsplit('/').next().filter(|s| !s.is_empty());
    let presigned = s3.presign_get_url(&clean, filename, 3600)?;

    Ok((
        StatusCode::FOUND,
        [
            (header::LOCATION, presigned),
            (header::CACHE_CONTROL, "no-store".to_string()),
        ],
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishReleaseRequest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default = "default_true")]
    pub is_latest: bool,
    #[serde(default)]
    pub merge: bool,
    #[serde(default)]
    pub platforms: Value,
    #[serde(default)]
    pub downloads: Value,
}

fn default_true() -> bool {
    true
}

/// Admin/CI endpoint protected by `X-Admin-Token` to publish a new Rift Launcher version.
pub async fn publish_release(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<PublishReleaseRequest>,
) -> ApiResult<Json<ReleaseInfo>> {
    require_admin(&state, &headers)?;

    let version = req.version.trim().trim_start_matches('v').to_string();
    if version.is_empty() {
        return Err(ApiError::BadRequest("version is required".into()));
    }

    if req.is_latest {
        sqlx::query("UPDATE launcher_releases SET is_latest = FALSE WHERE is_latest = TRUE")
            .execute(&state.db)
            .await?;
    }

    let platforms = if req.platforms.is_null() {
        serde_json::json!({})
    } else {
        req.platforms
    };
    let downloads = if req.downloads.is_null() {
        serde_json::json!({})
    } else {
        req.downloads
    };

    let (pub_date, saved_platforms, saved_downloads) = if req.merge {
        sqlx::query_as::<_, (DateTime<Utc>, Value, Value)>(
            r#"
            INSERT INTO launcher_releases (version, notes, pub_date, is_latest, platforms, downloads)
            VALUES ($1, $2, NOW(), $3, $4, $5)
            ON CONFLICT (version) DO UPDATE SET
                notes = CASE WHEN EXCLUDED.notes <> '' THEN EXCLUDED.notes ELSE launcher_releases.notes END,
                pub_date = NOW(),
                is_latest = EXCLUDED.is_latest,
                platforms = launcher_releases.platforms || EXCLUDED.platforms,
                downloads = launcher_releases.downloads || EXCLUDED.downloads
            RETURNING pub_date, platforms, downloads
            "#,
        )
        .bind(&version)
        .bind(&req.notes)
        .bind(req.is_latest)
        .bind(&platforms)
        .bind(&downloads)
        .fetch_one(&state.db)
        .await?
    } else {
        sqlx::query_as::<_, (DateTime<Utc>, Value, Value)>(
            r#"
            INSERT INTO launcher_releases (version, notes, pub_date, is_latest, platforms, downloads)
            VALUES ($1, $2, NOW(), $3, $4, $5)
            ON CONFLICT (version) DO UPDATE SET
                notes = EXCLUDED.notes,
                pub_date = NOW(),
                is_latest = EXCLUDED.is_latest,
                platforms = EXCLUDED.platforms,
                downloads = EXCLUDED.downloads
            RETURNING pub_date, platforms, downloads
            "#,
        )
        .bind(&version)
        .bind(&req.notes)
        .bind(req.is_latest)
        .bind(&platforms)
        .bind(&downloads)
        .fetch_one(&state.db)
        .await?
    };

    Ok(Json(ReleaseInfo {
        version,
        notes: req.notes,
        pub_date,
        platforms: saved_platforms,
        downloads: saved_downloads,
    }))
}
