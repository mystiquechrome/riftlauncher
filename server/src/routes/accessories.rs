use std::collections::HashMap;

use axum::{
    extract::{Multipart, Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    auth::{normalize_uuid, AuthUser},
    error::{ApiError, ApiResult},
    models::{Accessory, EquippedAccessory, WsServerEvent},
    state::AppState,
};

#[derive(Deserialize)]
pub struct ListAccessoriesQuery {
    pub slot: Option<String>,
    pub q: Option<String>,
}

/// Public catalog of Blockbench accessories
pub async fn list_accessories(
    State(state): State<AppState>,
    Query(query): Query<ListAccessoriesQuery>,
) -> ApiResult<Json<Vec<Accessory>>> {
    let slot_filter = query.slot.as_deref().unwrap_or("").trim().to_lowercase();
    let search = query.q.as_deref().unwrap_or("").trim().to_lowercase();

    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<String>,
            String,
            String,
            String,
            Option<String>,
            String,
            bool,
            DateTime<Utc>,
        ),
    >(
        r#"
        SELECT id, slug, name, description, author_id, slot, model_url, texture_url,
               preview_url, sha256, is_public, created_at
        FROM accessories
        WHERE is_public = TRUE
          AND ($1 = '' OR slot = $1)
          AND ($2 = '' OR LOWER(name) LIKE '%' || $2 || '%' OR LOWER(slug) LIKE '%' || $2 || '%')
        ORDER BY created_at DESC
        LIMIT 200
        "#,
    )
    .bind(&slot_filter)
    .bind(&search)
    .fetch_all(&state.db)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| Accessory {
            id: r.0,
            slug: r.1,
            name: r.2,
            description: r.3,
            author_id: r.4,
            slot: r.5,
            model_url: r.6,
            texture_url: r.7,
            preview_url: r.8,
            sha256: r.9,
            is_public: r.10,
            created_at: r.11,
        })
        .collect();

    Ok(Json(list))
}

/// Upload a Blockbench accessory (multipart: name, slug, slot, description?, model, texture, preview?)
/// Stores binaries into Railway S3 Bucket (`rift-assets`).
pub async fn create_accessory(
    State(state): State<AppState>,
    auth: AuthUser,
    mut multipart: Multipart,
) -> ApiResult<Json<Accessory>> {
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::Internal("S3 object storage is not configured".into()))?;

    let mut name = String::new();
    let mut slug = String::new();
    let mut description = String::new();
    let mut slot = String::from("hat");
    let mut model_bytes: Option<Vec<u8>> = None;
    let mut texture_bytes: Option<Vec<u8>> = None;
    let mut preview_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::BadRequest(format!("Invalid multipart payload: {e}")))?
    {
        let field_name = field.name().unwrap_or("").to_string();
        match field_name.as_str() {
            "name" => name = field.text().await.unwrap_or_default().trim().to_string(),
            "slug" => slug = field.text().await.unwrap_or_default().trim().to_lowercase(),
            "description" => {
                description = field.text().await.unwrap_or_default().trim().to_string()
            }
            "slot" => slot = field.text().await.unwrap_or_default().trim().to_lowercase(),
            "model" => {
                model_bytes = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|e| ApiError::BadRequest(format!("Model read failed: {e}")))?
                        .to_vec(),
                );
            }
            "texture" => {
                texture_bytes = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|e| ApiError::BadRequest(format!("Texture read failed: {e}")))?
                        .to_vec(),
                );
            }
            "preview" => {
                preview_bytes = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|e| ApiError::BadRequest(format!("Preview read failed: {e}")))?
                        .to_vec(),
                );
            }
            _ => {}
        }
    }

    if name.is_empty() {
        return Err(ApiError::BadRequest("name is required".into()));
    }
    if !matches!(
        slot.as_str(),
        "hat" | "back" | "wings" | "cape" | "pet" | "shoulder" | "aura" | "other"
    ) {
        return Err(ApiError::BadRequest("Invalid accessory slot".into()));
    }
    let model = model_bytes.ok_or_else(|| ApiError::BadRequest("model file is required".into()))?;
    let texture =
        texture_bytes.ok_or_else(|| ApiError::BadRequest("texture file is required".into()))?;

    let id = format!("acc_{}", uuid::Uuid::new_v4().simple());
    if slug.is_empty() {
        slug = name
            .to_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect::<String>()
            .trim_matches('-')
            .to_string();
        if slug.is_empty() {
            slug = id.clone();
        }
    }

    let (model_hash, model_url) = s3
        .put_object(
            &format!("accessories/{id}/model.json"),
            &model,
            "application/json",
        )
        .await?;
    let (_, texture_url) = s3
        .put_object(
            &format!("accessories/{id}/texture.png"),
            &texture,
            "image/png",
        )
        .await?;
    let preview_url = if let Some(prev) = preview_bytes {
        let (_, url) = s3
            .put_object(
                &format!("accessories/{id}/preview.png"),
                &prev,
                "image/png",
            )
            .await?;
        Some(url)
    } else {
        None
    };

    let created_at = sqlx::query_scalar::<_, DateTime<Utc>>(
        r#"
        INSERT INTO accessories (
            id, slug, name, description, author_id, slot,
            model_url, texture_url, preview_url, sha256, is_public
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
        RETURNING created_at
        "#,
    )
    .bind(&id)
    .bind(&slug)
    .bind(&name)
    .bind(&description)
    .bind(&auth.id)
    .bind(&slot)
    .bind(&model_url)
    .bind(&texture_url)
    .bind(&preview_url)
    .bind(&model_hash)
    .fetch_one(&state.db)
    .await?;

    Ok(Json(Accessory {
        id,
        slug,
        name,
        description,
        author_id: Some(auth.id),
        slot,
        model_url,
        texture_url,
        preview_url,
        sha256: model_hash,
        is_public: true,
        created_at,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EquipSlotInput {
    pub slot: String,
    pub accessory_id: Option<String>,
    #[serde(default)]
    pub config: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEquippedRequest {
    pub slots: Vec<EquipSlotInput>,
}

/// Equip or unequip accessories on the authenticated player and broadcast instantaneously
/// to all Rift Companion mod clients subscribed to this player's UUID.
pub async fn update_my_accessories(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpdateEquippedRequest>,
) -> ApiResult<Json<Vec<EquippedAccessory>>> {
    for item in req.slots {
        let slot = item.slot.trim().to_lowercase();
        if let Some(acc_id) = item.accessory_id.filter(|s| !s.trim().is_empty()) {
            let exists: Option<String> =
                sqlx::query_scalar("SELECT id FROM accessories WHERE id = $1")
                    .bind(&acc_id)
                    .fetch_optional(&state.db)
                    .await?;
            if exists.is_none() {
                return Err(ApiError::NotFound(format!("Accessory {acc_id} not found")));
            }
            let cfg = item.config.unwrap_or_else(|| serde_json::json!({}));
            sqlx::query(
                r#"
                INSERT INTO user_equipped_accessories (user_id, slot, accessory_id, config, updated_at)
                VALUES ($1, $2, $3, $4, NOW())
                ON CONFLICT (user_id, slot) DO UPDATE SET
                    accessory_id = EXCLUDED.accessory_id,
                    config = EXCLUDED.config,
                    updated_at = NOW()
                "#,
            )
            .bind(&auth.id)
            .bind(&slot)
            .bind(&acc_id)
            .bind(&cfg)
            .execute(&state.db)
            .await?;
        } else {
            sqlx::query(
                "DELETE FROM user_equipped_accessories WHERE user_id = $1 AND slot = $2",
            )
            .bind(&auth.id)
            .bind(&slot)
            .execute(&state.db)
            .await?;
        }
    }

    let equipped = fetch_equipped_for_user(&state, &auth.id).await?;
    let norm_uuid = normalize_uuid(&auth.uuid);
    state.hub.broadcast_accessory_update(
        &auth.id,
        &norm_uuid,
        &WsServerEvent::AccessoriesUpdated {
            player_id: auth.id.clone(),
            uuid: auth.uuid.clone(),
            equipped: equipped.clone(),
        },
    );

    Ok(Json(equipped))
}

pub async fn get_player_accessories(
    State(state): State<AppState>,
    Path(player_id_or_uuid): Path<String>,
) -> ApiResult<Json<Vec<EquippedAccessory>>> {
    let norm = normalize_uuid(&player_id_or_uuid);
    let equipped = fetch_equipped_for_user(&state, &norm).await?;
    Ok(Json(equipped))
}

#[derive(Deserialize)]
pub struct BatchAccessoriesRequest {
    pub uuids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchAccessoriesResponse {
    pub players: HashMap<String, Vec<EquippedAccessory>>,
}

/// Fast batch endpoint for Rift Companion mod: fetch equipped accessories for all nearby players at once.
pub async fn companion_batch_accessories(
    State(state): State<AppState>,
    Json(req): Json<BatchAccessoriesRequest>,
) -> ApiResult<Json<BatchAccessoriesResponse>> {
    let ids: Vec<String> = req
        .uuids
        .into_iter()
        .take(256)
        .map(|u| normalize_uuid(&u))
        .collect();

    if ids.is_empty() {
        return Ok(Json(BatchAccessoriesResponse {
            players: HashMap::new(),
        }));
    }

    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            Value,
            DateTime<Utc>,
            String,
            String,
            String,
            String,
            Option<String>,
            String,
            String,
            String,
            Option<String>,
            String,
            bool,
            DateTime<Utc>,
        ),
    >(
        r#"
        SELECT uea.user_id, uea.slot, uea.config, uea.updated_at,
               a.id, a.slug, a.name, a.description, a.author_id, a.slot,
               a.model_url, a.texture_url, a.preview_url, a.sha256, a.is_public, a.created_at
        FROM user_equipped_accessories uea
        JOIN accessories a ON a.id = uea.accessory_id
        WHERE uea.user_id = ANY($1)
        "#,
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;

    let mut players: HashMap<String, Vec<EquippedAccessory>> = HashMap::new();
    for r in rows {
        players.entry(r.0).or_default().push(EquippedAccessory {
            slot: r.1,
            config: r.2,
            updated_at: r.3,
            accessory: Accessory {
                id: r.4,
                slug: r.5,
                name: r.6,
                description: r.7,
                author_id: r.8,
                slot: r.9,
                model_url: r.10,
                texture_url: r.11,
                preview_url: r.12,
                sha256: r.13,
                is_public: r.14,
                created_at: r.15,
            },
        });
    }

    Ok(Json(BatchAccessoriesResponse { players }))
}

pub async fn fetch_equipped_for_user(
    state: &AppState,
    user_id: &str,
) -> ApiResult<Vec<EquippedAccessory>> {
    let rows = sqlx::query_as::<
        _,
        (
            String,
            Value,
            DateTime<Utc>,
            String,
            String,
            String,
            String,
            Option<String>,
            String,
            String,
            String,
            Option<String>,
            String,
            bool,
            DateTime<Utc>,
        ),
    >(
        r#"
        SELECT uea.slot, uea.config, uea.updated_at,
               a.id, a.slug, a.name, a.description, a.author_id, a.slot,
               a.model_url, a.texture_url, a.preview_url, a.sha256, a.is_public, a.created_at
        FROM user_equipped_accessories uea
        JOIN accessories a ON a.id = uea.accessory_id
        WHERE uea.user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| EquippedAccessory {
            slot: r.0,
            config: r.1,
            updated_at: r.2,
            accessory: Accessory {
                id: r.3,
                slug: r.4,
                name: r.5,
                description: r.6,
                author_id: r.7,
                slot: r.8,
                model_url: r.9,
                texture_url: r.10,
                preview_url: r.11,
                sha256: r.12,
                is_public: r.13,
                created_at: r.14,
            },
        })
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadedAvatarBundle {
    pub sha256: String,
    pub model_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manifest_url: Option<String>,
    pub size_bytes: usize,
}

const MAX_AVATAR_BUNDLE_BYTES: usize = 4 * 1024 * 1024; // 4 MB safety cap per custom .bbmodel

/// Uploads a validated Blockbench `.bbmodel` (+ optional `avatar.json` manifest) to content-addressed
/// S3 object storage (`companion-avatars/<sha256>.bbmodel`) so nearby Rift Companion players can
/// download and verify custom local models by SHA-256.
pub async fn upload_companion_avatar_bundle(
    State(state): State<AppState>,
    _auth: AuthUser,
    mut multipart: Multipart,
) -> ApiResult<Json<UploadedAvatarBundle>> {
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::Internal("S3 object storage is not configured".into()))?;

    let mut model_bytes: Option<Vec<u8>> = None;
    let mut manifest_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::BadRequest(format!("Invalid multipart payload: {e}")))?
    {
        match field.name().unwrap_or("") {
            "model" => {
                let bytes = field
                    .bytes()
                    .await
                    .map_err(|e| ApiError::BadRequest(format!("Model read failed: {e}")))?
                    .to_vec();
                if bytes.is_empty() || bytes.len() > MAX_AVATAR_BUNDLE_BYTES {
                    return Err(ApiError::BadRequest(
                        "Avatar .bbmodel must be between 1 B and 4 MB".into(),
                    ));
                }
                model_bytes = Some(bytes);
            }
            "manifest" => {
                let bytes = field
                    .bytes()
                    .await
                    .map_err(|e| ApiError::BadRequest(format!("Manifest read failed: {e}")))?
                    .to_vec();
                if bytes.len() > 256 * 1024 {
                    return Err(ApiError::BadRequest(
                        "avatar.json manifest exceeds 256 KB".into(),
                    ));
                }
                if !bytes.is_empty() {
                    manifest_bytes = Some(bytes);
                }
            }
            _ => {}
        }
    }

    let model = model_bytes.ok_or_else(|| ApiError::BadRequest("model file is required".into()))?;
    // Basic structural JSON validation before uploading
    let parsed: Value = serde_json::from_slice(&model)
        .map_err(|_| ApiError::BadRequest("model must be valid .bbmodel JSON".into()))?;
    if !parsed.is_object() {
        return Err(ApiError::BadRequest("model must be a JSON object".into()));
    }
    if let Some(ref man) = manifest_bytes {
        let mval: Value = serde_json::from_slice(man)
            .map_err(|_| ApiError::BadRequest("manifest must be valid JSON".into()))?;
        if !mval.is_object() {
            return Err(ApiError::BadRequest(
                "manifest must be a JSON object".into(),
            ));
        }
    }

    // Content-addressed key deduplicates identical models across uploads
    let size_bytes = model.len();
    let content_hash = compute_sha256_hex(&model);
    let (model_hash, model_url) = s3
        .put_object(
            &format!("companion-avatars/{content_hash}.bbmodel"),
            &model,
            "application/json",
        )
        .await?;

    let manifest_url = if let Some(man) = manifest_bytes {
        let (_, url) = s3
            .put_object(
                &format!("companion-avatars/{model_hash}.meta.json"),
                &man,
                "application/json",
            )
            .await?;
        Some(url)
    } else {
        None
    };

    Ok(Json(UploadedAvatarBundle {
        sha256: model_hash,
        model_url,
        manifest_url,
        size_bytes,
    }))
}

fn compute_sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Proxies immutable asset objects from Railway's private S3 bucket with aggressive CDN/browser caching.
pub async fn serve_asset(
    State(state): State<AppState>,
    Path(key): Path<String>,
) -> ApiResult<impl IntoResponse> {
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::NotFound("Object storage not configured".into()))?;

    let clean = key.trim_start_matches('/');
    if clean.contains("..") {
        return Err(ApiError::BadRequest("Invalid asset key".into()));
    }

    let (bytes, content_type) = s3.get_object(clean).await?;
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, content_type),
            (
                header::CACHE_CONTROL,
                "public, max-age=31536000, immutable".to_string(),
            ),
        ],
        bytes,
    ))
}
