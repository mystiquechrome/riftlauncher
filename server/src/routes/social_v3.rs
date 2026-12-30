use std::collections::{HashMap, HashSet};

use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    models::{SocialNotification, WallPost, WsServerEvent},
    state::AppState,
};

use super::social::fetch_wall_posts_by_ids;

const MAX_TAGS_PER_POST: usize = 12;
const MAX_MENTIONS_PER_ITEM: usize = 10;

pub fn extract_tags(text: &str) -> Vec<String> {
    let mut tags: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let bytes = text.as_bytes();
    let chars: Vec<(usize, char)> = text.char_indices().collect();

    let mut i = 0;
    while i < chars.len() {
        let (_, ch) = chars[i];
        if ch == '#' {
            let prev_ok = if i == 0 {
                true
            } else {
                let p = chars[i - 1].1;
                !p.is_alphanumeric() && p != '_' && p != '/' && p != '#'
            };
            if prev_ok {
                let start = i + 1;
                let mut end = start;
                while end < chars.len() {
                    let c = chars[end].1;
                    if c.is_alphanumeric() || c == '_' || c == '-' {
                        end += 1;
                    } else {
                        break;
                    }
                }
                if end > start {
                    let raw_start = chars[start].0;
                    let raw_end = if end < chars.len() {
                        chars[end].0
                    } else {
                        bytes.len()
                    };
                    let tag = text[raw_start..raw_end].to_lowercase();
                    if tag.len() >= 2 && tag.len() <= 32 && seen.insert(tag.clone()) {
                        tags.push(tag);
                        if tags.len() >= MAX_TAGS_PER_POST {
                            break;
                        }
                    }
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }

    tags
}

pub fn extract_mentions(text: &str) -> Vec<String> {
    let mut mentions: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let chars: Vec<(usize, char)> = text.char_indices().collect();

    let mut i = 0;
    while i < chars.len() {
        let (_, ch) = chars[i];
        if ch == '@' {
            let prev_ok = if i == 0 {
                true
            } else {
                let p = chars[i - 1].1;
                !p.is_alphanumeric() && p != '_' && p != '.' && p != '@'
            };
            if prev_ok {
                let start = i + 1;
                let mut end = start;
                while end < chars.len() {
                    let c = chars[end].1;
                    if c.is_ascii_alphanumeric() || c == '_' {
                        end += 1;
                    } else {
                        break;
                    }
                }
                if end > start {
                    let raw_start = chars[start].0;
                    let raw_end = if end < chars.len() {
                        chars[end].0
                    } else {
                        text.len()
                    };
                    let username = text[raw_start..raw_end].to_lowercase();
                    if username.len() >= 2 && username.len() <= 32 && seen.insert(username.clone())
                    {
                        mentions.push(username);
                        if mentions.len() >= MAX_MENTIONS_PER_ITEM {
                            break;
                        }
                    }
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }

    mentions
}

pub fn truncate_excerpt(text: &str, max_chars: usize) -> Option<String> {
    let cleaned = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        return None;
    }
    let count = cleaned.chars().count();
    if count <= max_chars {
        Some(cleaned)
    } else {
        let cut: String = cleaned.chars().take(max_chars).collect();
        Some(format!("{}…", cut.trim_end()))
    }
}

pub async fn is_blocked_between(state: &AppState, a: &str, b: &str) -> ApiResult<bool> {
    let blocked: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM user_blocks
            WHERE (user_id = $1 AND target_id = $2)
               OR (user_id = $2 AND target_id = $1)
        )
        "#,
    )
    .bind(a)
    .bind(b)
    .fetch_one(&state.db)
    .await?;
    Ok(blocked)
}

pub async fn emit_notification(
    state: &AppState,
    recipient_id: &str,
    actor_id: &str,
    kind: &str,
    post_id: Option<&str>,
    comment_id: Option<&str>,
    excerpt: Option<String>,
) {
    if recipient_id.is_empty() || recipient_id == actor_id {
        return;
    }

    // Never notify across a block or hidden-author boundary
    let suppressed: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM user_blocks
            WHERE (user_id = $1 AND target_id = $2)
               OR (user_id = $2 AND target_id = $1)
        ) OR EXISTS(
            SELECT 1 FROM user_hidden_authors
            WHERE user_id = $1 AND target_id = $2
        )
        "#,
    )
    .bind(recipient_id)
    .bind(actor_id)
    .fetch_one(&state.db)
    .await
    .unwrap_or(false);

    if suppressed {
        return;
    }

    let id = format!("ntf_{}", uuid::Uuid::new_v4().simple());
    let created_at = sqlx::query_scalar::<_, DateTime<Utc>>(
        r#"
        INSERT INTO social_notifications (id, user_id, actor_id, kind, post_id, comment_id, excerpt)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING created_at
        "#,
    )
    .bind(&id)
    .bind(recipient_id)
    .bind(actor_id)
    .bind(kind)
    .bind(post_id)
    .bind(comment_id)
    .bind(&excerpt)
    .fetch_one(&state.db)
    .await;

    if let Ok(created_at) = created_at {
        let notif = SocialNotification {
            id,
            actor_id: actor_id.to_string(),
            kind: kind.to_string(),
            post_id: post_id.map(str::to_string),
            comment_id: comment_id.map(str::to_string),
            excerpt,
            read: false,
            created_at,
        };
        state
            .hub
            .send_to_user(recipient_id, &WsServerEvent::NotificationNew(notif));
    }
}

pub async fn notify_mentions(
    state: &AppState,
    actor_id: &str,
    text: &str,
    post_id: &str,
    comment_id: Option<&str>,
    already_notified: &HashSet<String>,
) {
    let mentions = extract_mentions(text);
    if mentions.is_empty() {
        return;
    }
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT id, LOWER(username) FROM users WHERE LOWER(username) = ANY($1)",
    )
    .bind(&mentions)
    .fetch_all(&state.db)
    .await
    .unwrap_or_default();

    let excerpt = truncate_excerpt(text, 96);
    for (uid, _) in rows {
        if uid != actor_id && !already_notified.contains(&uid) {
            emit_notification(
                state,
                &uid,
                actor_id,
                "mention",
                Some(post_id),
                comment_id,
                excerpt.clone(),
            )
            .await;
        }
    }
}

pub async fn fetch_notifications_for_user(
    state: &AppState,
    user_id: &str,
    limit: i64,
) -> ApiResult<(Vec<SocialNotification>, i64)> {
    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<DateTime<Utc>>,
            DateTime<Utc>,
        ),
    >(
        r#"
        SELECT id, actor_id, kind, post_id, comment_id, excerpt, read_at, created_at
        FROM social_notifications
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT $2
        "#,
    )
    .bind(user_id)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;

    let unread_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM social_notifications WHERE user_id = $1 AND read_at IS NULL",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;

    let list = rows
        .into_iter()
        .map(|r| SocialNotification {
            id: r.0,
            actor_id: r.1,
            kind: r.2,
            post_id: r.3,
            comment_id: r.4,
            excerpt: r.5,
            read: r.6.is_some(),
            created_at: r.7,
        })
        .collect();

    Ok((list, unread_count))
}

pub async fn fetch_follow_stats(
    state: &AppState,
    viewer_id: &str,
) -> ApiResult<(
    HashSet<String>,
    HashSet<String>,
    HashMap<String, i64>,
    HashMap<String, i64>,
)> {
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT follower_id, following_id FROM user_follows",
    )
    .fetch_all(&state.db)
    .await?;

    let mut is_following = HashSet::new();
    let mut is_followed_by = HashSet::new();
    let mut followers_count: HashMap<String, i64> = HashMap::new();
    let mut following_count: HashMap<String, i64> = HashMap::new();

    for (follower, following) in rows {
        *following_count.entry(follower.clone()).or_insert(0) += 1;
        *followers_count.entry(following.clone()).or_insert(0) += 1;
        if follower == viewer_id {
            is_following.insert(following);
        } else if following == viewer_id {
            is_followed_by.insert(follower);
        }
    }

    Ok((is_following, is_followed_by, followers_count, following_count))
}

// ---------- Endpoints ----------

pub async fn get_post_by_id(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
) -> ApiResult<Json<WallPost>> {
    let mut posts = fetch_wall_posts_by_ids(&state, &auth.id, &[post_id]).await?;
    let Some(post) = posts.pop() else {
        return Err(ApiError::NotFound("Post not found".into()));
    };
    Ok(Json(post))
}

pub async fn toggle_post_pin(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let row = sqlx::query_as::<_, (String, bool)>(
        "SELECT COALESCE(wall_owner_id, author_id), pinned FROM wall_posts WHERE id = $1",
    )
    .bind(&post_id)
    .fetch_optional(&state.db)
    .await?;

    let Some((wall_owner_id, currently_pinned)) = row else {
        return Err(ApiError::NotFound("Post not found".into()));
    };
    if wall_owner_id != auth.id {
        return Err(ApiError::Forbidden(
            "Only the wall owner can pin posts".into(),
        ));
    }

    let next_pinned = !currently_pinned;
    let mut tx = state.db.begin().await?;
    if next_pinned {
        sqlx::query(
            "UPDATE wall_posts SET pinned = FALSE WHERE COALESCE(wall_owner_id, author_id) = $1 AND pinned = TRUE",
        )
        .bind(&wall_owner_id)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query("UPDATE wall_posts SET pinned = $1 WHERE id = $2")
        .bind(next_pinned)
        .bind(&post_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    state.hub.broadcast_all(&WsServerEvent::PostPinned {
        post_id: post_id.clone(),
        wall_owner_id,
        pinned: next_pinned,
    });

    Ok(Json(json!({ "pinned": next_pinned })))
}

pub async fn toggle_post_repost(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let orig = sqlx::query_as::<_, (String, String, Option<String>)>(
        "SELECT id, author_id, repost_of_id FROM wall_posts WHERE id = $1",
    )
    .bind(&post_id)
    .fetch_optional(&state.db)
    .await?;

    let Some((orig_id, orig_author_id, _)) = orig else {
        return Err(ApiError::NotFound("Post not found".into()));
    };

    if is_blocked_between(&state, &auth.id, &orig_author_id).await? {
        return Err(ApiError::Forbidden("Action not allowed".into()));
    }

    // Pure reposts have empty text/images/videos/pack
    let existing_id = sqlx::query_scalar::<_, String>(
        r#"
        SELECT id FROM wall_posts
        WHERE author_id = $1
          AND wall_owner_id = $1
          AND repost_of_id = $2
          AND text = ''
          AND jsonb_array_length(images) = 0
          AND jsonb_array_length(videos) = 0
          AND attached_pack_id IS NULL
        LIMIT 1
        "#,
    )
    .bind(&auth.id)
    .bind(&orig_id)
    .fetch_optional(&state.db)
    .await?;

    let (reposted, created_post) = if let Some(repost_post_id) = existing_id {
        sqlx::query("DELETE FROM wall_posts WHERE id = $1")
            .bind(&repost_post_id)
            .execute(&state.db)
            .await?;
        state.hub.broadcast_all(&WsServerEvent::PostDeleted {
            post_id: repost_post_id,
        });
        (false, None)
    } else {
        let new_id = format!("post_{}", uuid::Uuid::new_v4().simple());
        sqlx::query(
            r#"
            INSERT INTO wall_posts (id, author_id, wall_owner_id, text, repost_of_id)
            VALUES ($1, $2, $2, '', $3)
            "#,
        )
        .bind(&new_id)
        .bind(&auth.id)
        .bind(&orig_id)
        .execute(&state.db)
        .await?;

        let post = fetch_wall_posts_by_ids(&state, &auth.id, &[new_id])
            .await?
            .into_iter()
            .next();
        if let Some(ref p) = post {
            state.hub.broadcast_all(&WsServerEvent::PostCreated(p.clone()));
        }
        emit_notification(
            &state,
            &orig_author_id,
            &auth.id,
            "repost",
            Some(&orig_id),
            None,
            None,
        )
        .await;
        (true, post)
    };

    let repost_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM wall_posts WHERE repost_of_id = $1")
            .bind(&orig_id)
            .fetch_one(&state.db)
            .await?;

    state.hub.broadcast_all(&WsServerEvent::PostReposted {
        post_id: orig_id,
        repost_count,
        actor_id: auth.id,
        reposted,
    });

    Ok(Json(json!({
        "repostedByMe": reposted,
        "repostCount": repost_count,
        "post": created_post,
    })))
}

pub async fn toggle_post_bookmark(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted = sqlx::query("DELETE FROM post_bookmarks WHERE user_id = $1 AND post_id = $2")
        .bind(&auth.id)
        .bind(&post_id)
        .execute(&state.db)
        .await?;

    let bookmarked = if deleted.rows_affected() > 0 {
        false
    } else {
        sqlx::query(
            "INSERT INTO post_bookmarks (user_id, post_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(&auth.id)
        .bind(&post_id)
        .execute(&state.db)
        .await?;
        true
    };

    Ok(Json(json!({ "bookmarkedByMe": bookmarked })))
}

pub async fn list_bookmarked_posts(
    State(state): State<AppState>,
    auth: AuthUser,
) -> ApiResult<Json<Vec<WallPost>>> {
    let ids = sqlx::query_scalar::<_, String>(
        "SELECT post_id FROM post_bookmarks WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;

    let posts = fetch_wall_posts_by_ids(&state, &auth.id, &ids).await?;
    Ok(Json(posts))
}

pub async fn list_liked_posts(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(player_id): Path<String>,
) -> ApiResult<Json<Vec<WallPost>>> {
    let target = if player_id == "me" {
        auth.id.as_str()
    } else {
        player_id.as_str()
    };

    if target != auth.id && is_blocked_between(&state, &auth.id, target).await? {
        return Ok(Json(vec![]));
    }

    let ids = sqlx::query_scalar::<_, String>(
        "SELECT post_id FROM wall_post_likes WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    )
    .bind(target)
    .fetch_all(&state.db)
    .await?;

    let posts = fetch_wall_posts_by_ids(&state, &auth.id, &ids).await?;
    Ok(Json(posts))
}

pub async fn follow_player(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    if target_id == auth.id {
        return Err(ApiError::BadRequest("Cannot follow yourself".into()));
    }
    if is_blocked_between(&state, &auth.id, &target_id).await? {
        return Err(ApiError::Forbidden("Cannot follow this player".into()));
    }

    let res = sqlx::query(
        "INSERT INTO user_follows (follower_id, following_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(&auth.id)
    .bind(&target_id)
    .execute(&state.db)
    .await?;

    let followers_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM user_follows WHERE following_id = $1")
            .bind(&target_id)
            .fetch_one(&state.db)
            .await?;

    if res.rows_affected() > 0 {
        emit_notification(
            &state,
            &target_id,
            &auth.id,
            "follow",
            None,
            None,
            None,
        )
        .await;
    }

    state.hub.send_to_user(
        &auth.id,
        &WsServerEvent::FollowUpdated {
            player_id: target_id.clone(),
            followers_count,
            following: true,
        },
    );
    state.hub.send_to_user(
        &target_id.clone(),
        &WsServerEvent::FollowUpdated {
            player_id: target_id,
            followers_count,
            following: false,
        },
    );

    Ok(Json(json!({
        "isFollowing": true,
        "followersCount": followers_count,
    })))
}

pub async fn unfollow_player(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    sqlx::query("DELETE FROM user_follows WHERE follower_id = $1 AND following_id = $2")
        .bind(&auth.id)
        .bind(&target_id)
        .execute(&state.db)
        .await?;

    let followers_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM user_follows WHERE following_id = $1")
            .bind(&target_id)
            .fetch_one(&state.db)
            .await?;

    state.hub.send_to_user(
        &auth.id,
        &WsServerEvent::FollowUpdated {
            player_id: target_id.clone(),
            followers_count,
            following: false,
        },
    );

    Ok(Json(json!({
        "isFollowing": false,
        "followersCount": followers_count,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsQuery {
    pub limit: Option<i64>,
}

pub async fn list_notifications(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(query): Query<NotificationsQuery>,
) -> ApiResult<Json<Value>> {
    let limit = query.limit.unwrap_or(60).clamp(1, 100);
    let (items, unread_count) = fetch_notifications_for_user(&state, &auth.id, limit).await?;
    Ok(Json(json!({
        "notifications": items,
        "unreadCount": unread_count,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkNotificationsReadRequest {
    pub notification_ids: Option<Vec<String>>,
}

pub async fn mark_notifications_read(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<MarkNotificationsReadRequest>,
) -> ApiResult<Json<Value>> {
    if let Some(ref ids) = req.notification_ids {
        if !ids.is_empty() {
            sqlx::query(
                "UPDATE social_notifications SET read_at = NOW() WHERE user_id = $1 AND id = ANY($2) AND read_at IS NULL",
            )
            .bind(&auth.id)
            .bind(ids)
            .execute(&state.db)
            .await?;
        }
    } else {
        sqlx::query(
            "UPDATE social_notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL",
        )
        .bind(&auth.id)
        .execute(&state.db)
        .await?;
    }

    state.hub.send_to_user(
        &auth.id,
        &WsServerEvent::NotificationRead {
            notification_ids: req.notification_ids,
        },
    );

    Ok(Json(json!({ "ok": true })))
}

pub async fn hide_author(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    if target_id == auth.id {
        return Err(ApiError::BadRequest("Cannot hide yourself".into()));
    }
    sqlx::query(
        "INSERT INTO user_hidden_authors (user_id, target_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(&auth.id)
    .bind(&target_id)
    .execute(&state.db)
    .await?;
    Ok(Json(json!({ "isHidden": true })))
}

pub async fn unhide_author(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    sqlx::query("DELETE FROM user_hidden_authors WHERE user_id = $1 AND target_id = $2")
        .bind(&auth.id)
        .bind(&target_id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "isHidden": false })))
}

pub async fn block_player(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    if target_id == auth.id {
        return Err(ApiError::BadRequest("Cannot block yourself".into()));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "INSERT INTO user_blocks (user_id, target_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(&auth.id)
    .bind(&target_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)",
    )
    .bind(&auth.id)
    .bind(&target_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "DELETE FROM user_follows WHERE (follower_id = $1 AND following_id = $2) OR (follower_id = $2 AND following_id = $1)",
    )
    .bind(&auth.id)
    .bind(&target_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    state.hub.send_to_user(
        &target_id,
        &WsServerEvent::FriendUpdated {
            player_id: auth.id,
            relation: "none".into(),
        },
    );

    Ok(Json(json!({ "isBlocked": true })))
}

pub async fn unblock_player(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    sqlx::query("DELETE FROM user_blocks WHERE user_id = $1 AND target_id = $2")
        .bind(&auth.id)
        .bind(&target_id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "isBlocked": false })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateReportRequest {
    pub target_type: String,
    pub target_id: String,
    pub reason: String,
    #[serde(default)]
    pub details: String,
}

pub async fn create_report(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CreateReportRequest>,
) -> ApiResult<Json<Value>> {
    let target_type = req.target_type.trim().to_lowercase();
    if !matches!(target_type.as_str(), "post" | "comment" | "player") {
        return Err(ApiError::BadRequest("Invalid report target type".into()));
    }
    let reason = req.reason.trim().chars().take(64).collect::<String>();
    if reason.is_empty() || req.target_id.trim().is_empty() {
        return Err(ApiError::BadRequest("Reason and target are required".into()));
    }
    let details = req.details.trim().chars().take(500).collect::<String>();
    let id = format!("rpt_{}", uuid::Uuid::new_v4().simple());

    sqlx::query(
        r#"
        INSERT INTO content_reports (id, reporter_id, target_type, target_id, reason, details)
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(&id)
    .bind(&auth.id)
    .bind(&target_type)
    .bind(req.target_id.trim())
    .bind(&reason)
    .bind(&details)
    .execute(&state.db)
    .await?;

    Ok(Json(json!({ "ok": true, "id": id })))
}
