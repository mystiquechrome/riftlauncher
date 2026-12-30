use std::collections::{HashMap, HashSet};

use axum::{
    extract::{Multipart, Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    models::{
        BootstrapResponse, DirectMessage, MeSummary, MediaVideo, MediaVoice,
        MyProfileSettings, PlayerProfile, SharedModItem, SharedModpack, WallComment,
        WallDrawingStroke, WallPosition, WallPost, WallPostImage, WsServerEvent,
    },
    routes::{
        accessories::fetch_equipped_for_user,
        social_v3::{
            emit_notification, extract_tags, fetch_follow_stats, fetch_notifications_for_user,
            is_blocked_between, notify_mentions, truncate_excerpt,
        },
    },
    state::AppState,
    ws::{broadcast_presence_to_friends, get_friend_ids},
};

const MAX_MEDIA_BYTES: i64 = 100 * 1024 * 1024; // 100 MB

async fn fetch_pack_by_id(
    state: &AppState,
    pack_id: &str,
    viewer_id: &str,
) -> ApiResult<Option<SharedModpack>> {
    let row = sqlx::query_as::<_, PackRow>(
        r#"
        SELECT p.id, p.owner_id, p.local_instance_id, p.name, p.description, p.mc_version,
               p.loader, p.loader_version, p.icon_accent, p.icon_data, p.revision, p.changelog,
               p.visibility, p.allowed_friend_ids, p.mod_count, p.mods, p.resourcepacks, p.shaderpacks, p.mrpack_url, p.updated_at,
               (SELECT COUNT(*) FROM pack_likes pl WHERE pl.pack_id = p.id) AS likes,
               EXISTS(SELECT 1 FROM pack_likes pl WHERE pl.pack_id = p.id AND pl.user_id = $2) AS liked_by_me
        FROM shared_modpacks p
        WHERE p.id = $1
        "#,
    )
    .bind(pack_id)
    .bind(viewer_id)
    .fetch_optional(&state.db)
    .await?;

    Ok(row.map(|r| {
        let allowed: Vec<String> = serde_json::from_value(r.allowed_friend_ids).unwrap_or_default();
        let mods: Vec<SharedModItem> = serde_json::from_value(r.mods).unwrap_or_default();
        let resourcepacks: Vec<SharedModItem> = serde_json::from_value(r.resourcepacks).unwrap_or_default();
        let shaderpacks: Vec<SharedModItem> = serde_json::from_value(r.shaderpacks).unwrap_or_default();
        SharedModpack {
            id: r.id,
            owner_id: r.owner_id,
            local_instance_id: r.local_instance_id,
            name: r.name,
            description: r.description,
            mc_version: r.mc_version,
            loader: r.loader,
            loader_version: r.loader_version,
            icon_accent: r.icon_accent,
            icon_data: r.icon_data,
            revision: r.revision,
            changelog: r.changelog,
            visibility: r.visibility.clone(),
            allowed_friend_ids: if r.visibility == "selected" {
                Some(allowed)
            } else {
                None
            },
            mod_count: r.mod_count,
            mods,
            resourcepacks,
            shaderpacks,
            mrpack_url: r.mrpack_url,
            updated_at: r.updated_at,
            likes: r.likes,
            liked_by_me: r.liked_by_me,
        }
    }))
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: String,
    username: String,
    uuid: String,
    bio: String,
    accent_color: String,
    skin_head_data: String,
    custom_avatar_data: Option<String>,
    avatar_kind: String,
    avatar_preset_id: Option<String>,
    avatar_color: Option<String>,
    banner_data: Option<String>,
    banner_preset: String,
    preferred_presence: String,
    allow_messages_from: String,
    playtime_hours: f64,
    last_seen_at: DateTime<Utc>,
    created_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct PackRow {
    id: String,
    owner_id: String,
    local_instance_id: Option<String>,
    name: String,
    description: String,
    mc_version: String,
    loader: String,
    loader_version: Option<String>,
    icon_accent: String,
    icon_data: Option<String>,
    revision: String,
    changelog: String,
    visibility: String,
    allowed_friend_ids: Value,
    mod_count: i32,
    mods: Value,
    resourcepacks: Value,
    shaderpacks: Value,
    mrpack_url: Option<String>,
    updated_at: DateTime<Utc>,
    likes: i64,
    liked_by_me: bool,
}

pub async fn bootstrap(
    State(state): State<AppState>,
    auth: AuthUser,
) -> ApiResult<Json<BootstrapResponse>> {
    // 1. Load self
    let me_row = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT id, username, uuid, bio, accent_color, skin_head_data, custom_avatar_data,
               avatar_kind, avatar_preset_id, avatar_color, banner_data, banner_preset,
               preferred_presence, allow_messages_from, playtime_hours, last_seen_at, created_at
        FROM users
        WHERE id = $1
        "#,
    )
    .bind(&auth.id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ApiError::NotFound("User not found".into()))?;

    let me = MeSummary {
        id: me_row.id.clone(),
        username: me_row.username.clone(),
        uuid: me_row.uuid.clone(),
        skin_head_data: me_row.skin_head_data.clone(),
        joined_at: me_row.created_at,
        playtime_hours: me_row.playtime_hours,
    };

    let live_self = state.hub.get_presence(&auth.id);
    let my_profile = MyProfileSettings {
        bio: me_row.bio,
        accent_color: me_row.accent_color,
        custom_avatar_data: me_row.custom_avatar_data,
        avatar_kind: Some(me_row.avatar_kind),
        avatar_preset_id: me_row.avatar_preset_id,
        avatar_color: me_row.avatar_color,
        banner_data: me_row.banner_data,
        banner_preset: me_row.banner_preset,
        presence: live_self
            .as_ref()
            .map(|p| p.status.clone())
            .unwrap_or(me_row.preferred_presence),
        allow_messages_from: me_row.allow_messages_from,
    };

    // 2. Load relations involving me
    let rel_rows = sqlx::query_as::<_, (String, String, String)>(
        r#"
        SELECT requester_id, addressee_id, status
        FROM friendships
        WHERE requester_id = $1 OR addressee_id = $1
        "#,
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;

    let mut relation_by_peer: HashMap<String, String> = HashMap::new();
    let mut friend_ids: HashSet<String> = HashSet::new();
    for (req_id, addr_id, status) in rel_rows {
        let (peer, rel) = if req_id == auth.id {
            (
                addr_id,
                if status == "accepted" {
                    "friend"
                } else {
                    "outgoing"
                },
            )
        } else {
            (
                req_id,
                if status == "accepted" {
                    "friend"
                } else {
                    "incoming"
                },
            )
        };
        if rel == "friend" {
            friend_ids.insert(peer.clone());
        }
        relation_by_peer.insert(peer, rel.to_string());
    }

    // 3. Peer prefs (favorite, muted, pinned message)
    let pref_rows = sqlx::query_as::<_, (String, bool, bool, Option<String>)>(
        r#"
        SELECT peer_id, is_favorite, is_muted, pinned_message_id
        FROM user_peer_prefs
        WHERE user_id = $1
        "#,
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;

    let mut prefs_by_peer: HashMap<String, (bool, bool)> = HashMap::new();
    let mut pinned_message_by_peer: HashMap<String, String> = HashMap::new();
    for (peer_id, fav, muted, pinned) in pref_rows {
        prefs_by_peer.insert(peer_id.clone(), (fav, muted));
        if let Some(pin) = pinned {
            pinned_message_by_peer.insert(peer_id, pin);
        }
    }

    // 4. Load other users (friends + pending + up to 50 recent discoverable users)
    let other_rows = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT id, username, uuid, bio, accent_color, skin_head_data, custom_avatar_data,
               avatar_kind, avatar_preset_id, avatar_color, banner_data, banner_preset,
               preferred_presence, allow_messages_from, playtime_hours, last_seen_at, created_at
        FROM users
        WHERE id <> $1
        ORDER BY last_seen_at DESC
        LIMIT 100
        "#,
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;

    // Friend counts & mutual friends for all loaded users
    let accepted_edges = sqlx::query_as::<_, (String, String)>(
        "SELECT requester_id, addressee_id FROM friendships WHERE status = 'accepted'",
    )
    .fetch_all(&state.db)
    .await?;
    let mut friend_counts: HashMap<String, i64> = HashMap::new();
    let mut mutual_friends_by_user: HashMap<String, Vec<String>> = HashMap::new();
    for (a, b) in accepted_edges {
        *friend_counts.entry(a.clone()).or_insert(0) += 1;
        *friend_counts.entry(b.clone()).or_insert(0) += 1;
        if a != auth.id && friend_ids.contains(&b) {
            mutual_friends_by_user.entry(a.clone()).or_default().push(b.clone());
        }
        if b != auth.id && friend_ids.contains(&a) {
            mutual_friends_by_user.entry(b).or_default().push(a);
        }
    }

    // 4b. Follows, hidden authors, blocks
    let (is_following_set, is_followed_by_set, followers_counts, following_counts) =
        fetch_follow_stats(&state, &auth.id).await?;
    let hidden_author_ids: Vec<String> = sqlx::query_scalar(
        "SELECT target_id FROM user_hidden_authors WHERE user_id = $1",
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;
    let hidden_set: HashSet<String> = hidden_author_ids.iter().cloned().collect();
    let blocked_user_ids: Vec<String> = sqlx::query_scalar(
        "SELECT target_id FROM user_blocks WHERE user_id = $1",
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;
    let blocked_set: HashSet<String> = blocked_user_ids.iter().cloned().collect();
    let bookmarked_post_ids: Vec<String> = sqlx::query_scalar(
        "SELECT post_id FROM post_bookmarks WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200",
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;

    let players: Vec<PlayerProfile> = other_rows
        .into_iter()
        .map(|u| {
            let relation = relation_by_peer
                .get(&u.id)
                .cloned()
                .unwrap_or_else(|| "none".into());
            let (is_favorite, is_muted) = prefs_by_peer.get(&u.id).copied().unwrap_or((false, false));
            let live = state.hub.get_presence(&u.id);
            let presence = live
                .as_ref()
                .map(|p| p.status.clone())
                .unwrap_or_else(|| "offline".into());
            let playing_pack_id = live.as_ref().and_then(|p| p.playing_pack_id.clone());
            let playing_label = live.as_ref().and_then(|p| p.playing_label.clone());
            let last_seen_at = live.as_ref().map(|p| p.updated_at).unwrap_or(u.last_seen_at);
            let mutual_friend_ids = mutual_friends_by_user.remove(&u.id).unwrap_or_default();

            PlayerProfile {
                id: u.id.clone(),
                username: u.username,
                uuid: u.uuid,
                bio: u.bio,
                accent_color: u.accent_color,
                skin_head_data: u.skin_head_data,
                custom_avatar_data: u.custom_avatar_data,
                banner_data: u.banner_data,
                banner_preset: u.banner_preset,
                presence,
                playing_pack_id,
                playing_label,
                last_seen_at,
                playtime_hours: u.playtime_hours,
                friends_count: friend_counts.get(&u.id).copied().unwrap_or(0),
                mutual_friend_ids,
                joined_at: u.created_at,
                is_favorite,
                is_muted,
                relation,
                is_following: is_following_set.contains(&u.id),
                is_followed_by: is_followed_by_set.contains(&u.id),
                followers_count: followers_counts.get(&u.id).copied().unwrap_or(0),
                following_count: following_counts.get(&u.id).copied().unwrap_or(0),
                is_hidden: hidden_set.contains(&u.id),
                is_blocked: blocked_set.contains(&u.id),
            }
        })
        .collect();

    // 5. Direct messages involving me (latest 1000 in chronological order)
    let mut dm_rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<DateTime<Utc>>,
            bool,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<Value>,
            Option<String>,
            Option<Value>,
            DateTime<Utc>,
        ),
    >(
        r#"
        SELECT id, sender_id, recipient_id, text, read_at, edited, reply_to_id,
               forwarded_from_username, shared_pack_id, shared_post_id, image_data,
               video_url, video_meta, voice_url, voice_meta, created_at
        FROM direct_messages
        WHERE sender_id = $1 OR recipient_id = $1
        ORDER BY created_at DESC
        LIMIT 1000
        "#,
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;
    dm_rows.reverse();

    let mut dm_shared_pack_ids: HashSet<String> = HashSet::new();
    let messages: Vec<DirectMessage> = dm_rows
        .into_iter()
        .map(|m| {
            if let Some(ref pid) = m.8 {
                dm_shared_pack_ids.insert(pid.clone());
            }
            let peer_id = if m.1 == auth.id {
                m.2.clone()
            } else {
                m.1.clone()
            };
            let video_meta: Option<MediaVideo> =
                m.12.and_then(|v| serde_json::from_value(v).ok());
            let voice_meta: Option<MediaVoice> =
                m.14.and_then(|v| serde_json::from_value(v).ok());
            DirectMessage {
                id: m.0,
                peer_id,
                sender_id: m.1.clone(),
                text: m.3,
                read: m.4.is_some(),
                edited: if m.5 { Some(true) } else { None },
                reply_to_id: m.6,
                forwarded_from_username: m.7,
                shared_pack_id: m.8,
                shared_post_id: m.9,
                image_data: m.10,
                video_url: m.11,
                video_meta,
                voice_url: m.13,
                voice_meta,
                created_at: m.15,
            }
        })
        .collect();

    // 6. Load visible shared modpacks (including any pack shared directly in a DM with me)
    let pack_rows = sqlx::query_as::<_, PackRow>(
        r#"
        SELECT p.id, p.owner_id, p.local_instance_id, p.name, p.description, p.mc_version,
               p.loader, p.loader_version, p.icon_accent, p.icon_data, p.revision, p.changelog,
               p.visibility, p.allowed_friend_ids, p.mod_count, p.mods, p.resourcepacks, p.shaderpacks, p.mrpack_url, p.updated_at,
               (SELECT COUNT(*) FROM pack_likes pl WHERE pl.pack_id = p.id) AS likes,
               EXISTS(SELECT 1 FROM pack_likes pl WHERE pl.pack_id = p.id AND pl.user_id = $1) AS liked_by_me
        FROM shared_modpacks p
        ORDER BY p.updated_at DESC
        LIMIT 250
        "#,
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;

    let mut packs = Vec::new();
    for r in pack_rows {
        let allowed: Vec<String> = serde_json::from_value(r.allowed_friend_ids.clone()).unwrap_or_default();
        let visible = r.owner_id == auth.id
            || r.visibility == "public"
            || (r.visibility == "friends" && friend_ids.contains(&r.owner_id))
            || (r.visibility == "selected" && allowed.iter().any(|id| id == &auth.id))
            || dm_shared_pack_ids.contains(&r.id);
        if !visible {
            continue;
        }
        let mods: Vec<SharedModItem> = serde_json::from_value(r.mods).unwrap_or_default();
        let resourcepacks: Vec<SharedModItem> = serde_json::from_value(r.resourcepacks).unwrap_or_default();
        let shaderpacks: Vec<SharedModItem> = serde_json::from_value(r.shaderpacks).unwrap_or_default();
        packs.push(SharedModpack {
            id: r.id,
            owner_id: r.owner_id,
            local_instance_id: r.local_instance_id,
            name: r.name,
            description: r.description,
            mc_version: r.mc_version,
            loader: r.loader,
            loader_version: r.loader_version,
            icon_accent: r.icon_accent,
            icon_data: r.icon_data,
            revision: r.revision,
            changelog: r.changelog,
            visibility: r.visibility.clone(),
            allowed_friend_ids: if r.visibility == "selected" {
                Some(allowed)
            } else {
                None
            },
            mod_count: r.mod_count,
            mods,
            resourcepacks,
            shaderpacks,
            mrpack_url: r.mrpack_url,
            updated_at: r.updated_at,
            likes: r.likes,
            liked_by_me: r.liked_by_me,
        });
    }

    // 7. Wall posts & comments
    let posts = fetch_wall_posts(&state, &auth.id, None, None, 250).await?;

    // 8. Wall drawings for self & loaded players
    let mut drawing_user_ids: Vec<String> = Vec::with_capacity(players.len() + 1);
    drawing_user_ids.push(auth.id.clone());
    for p in &players {
        drawing_user_ids.push(p.id.clone());
    }
    let drawing_rows = sqlx::query_as::<_, (String, Value)>(
        r#"
        SELECT user_id, strokes
        FROM wall_drawings
        WHERE user_id = ANY($1) AND jsonb_array_length(strokes) > 0
        "#,
    )
    .bind(&drawing_user_ids)
    .fetch_all(&state.db)
    .await?;
    let mut wall_drawings: HashMap<String, Vec<WallDrawingStroke>> = HashMap::new();
    for (uid, raw) in drawing_rows {
        if let Ok(strokes) = serde_json::from_value::<Vec<WallDrawingStroke>>(raw) {
            if !strokes.is_empty() {
                wall_drawings.insert(uid, strokes);
            }
        }
    }

    let equipped_accessories = fetch_equipped_for_user(&state, &auth.id).await?;
    let (notifications, unread_notifications_count) =
        fetch_notifications_for_user(&state, &auth.id, 60).await?;

    Ok(Json(BootstrapResponse {
        me,
        my_profile,
        players,
        packs,
        posts,
        wall_drawings,
        messages,
        pinned_message_by_peer,
        equipped_accessories,
        notifications,
        unread_notifications_count,
        bookmarked_post_ids,
        hidden_author_ids,
        blocked_user_ids,
    }))
}

const SEARCH_PAGE_SIZE: i64 = 30;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallCursor {
    created_at: DateTime<Utc>,
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallSearch {
    wall_owner_id: String,
    query: String,
    // Match the same player and modpack names the viewer can see locally.
    author_ids: Vec<String>,
    pack_ids: Vec<String>,
    before: Option<WallCursor>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedQuery {
    pub before_created_at: Option<DateTime<Utc>>,
    pub before_id: Option<String>,
    pub limit: Option<i64>,
    pub scope: Option<String>,
    pub tag: Option<String>,
}

pub async fn list_feed_posts(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(query): Query<FeedQuery>,
) -> ApiResult<Json<Value>> {
    let limit = query.limit.unwrap_or(30).clamp(1, 50);
    let cursor = match (query.before_created_at, query.before_id) {
        (Some(created_at), Some(id)) if !id.trim().is_empty() => Some(WallCursor {
            created_at,
            id,
        }),
        _ => None,
    };

    let scope = query.scope.as_deref().unwrap_or("all");
    let tag_filter = query
        .tag
        .as_deref()
        .map(|t| t.trim().trim_start_matches('#').to_lowercase())
        .filter(|t| !t.is_empty());

    let mut posts = fetch_wall_posts_filtered(
        &state,
        &auth.id,
        None,
        cursor.as_ref(),
        limit + 1,
        Some(scope),
        tag_filter.as_deref(),
        None,
        false,
    )
    .await?;
    let has_more = posts.len() as i64 > limit;
    posts.truncate(limit as usize);

    let mut referenced_user_ids: HashSet<String> = HashSet::new();
    for post in &posts {
        if post.author_id != auth.id {
            referenced_user_ids.insert(post.author_id.clone());
        }
        if post.wall_owner_id != auth.id {
            referenced_user_ids.insert(post.wall_owner_id.clone());
        }
        for c in &post.comments {
            if c.author_id != auth.id {
                referenced_user_ids.insert(c.author_id.clone());
            }
        }
    }

    let mut players: Vec<PlayerProfile> = Vec::new();
    if !referenced_user_ids.is_empty() {
        let ids: Vec<String> = referenced_user_ids.into_iter().collect();
        let user_rows = sqlx::query_as::<_, UserRow>(
            r#"
            SELECT id, username, uuid, bio, accent_color, skin_head_data, custom_avatar_data,
                   avatar_kind, avatar_preset_id, avatar_color, banner_data, banner_preset,
                   preferred_presence, allow_messages_from, playtime_hours, last_seen_at, created_at
            FROM users
            WHERE id = ANY($1)
            "#,
        )
        .bind(&ids)
        .fetch_all(&state.db)
        .await?;

        let rel_rows = sqlx::query_as::<_, (String, String, String)>(
            "SELECT requester_id, addressee_id, status FROM friendships WHERE requester_id = $1 OR addressee_id = $1",
        )
        .bind(&auth.id)
        .fetch_all(&state.db)
        .await?;
        let mut rel_map: HashMap<String, String> = HashMap::new();
        for (req_id, addr_id, status) in rel_rows {
            let (peer, rel) = if req_id == auth.id {
                (addr_id, if status == "accepted" { "friend" } else { "outgoing" })
            } else {
                (req_id, if status == "accepted" { "friend" } else { "incoming" })
            };
            rel_map.insert(peer, rel.to_string());
        }
        let (is_following_set, is_followed_by_set, followers_counts, following_counts) =
            fetch_follow_stats(&state, &auth.id).await?;
        let hidden_set: HashSet<String> = sqlx::query_scalar::<_, String>(
            "SELECT target_id FROM user_hidden_authors WHERE user_id = $1",
        )
        .bind(&auth.id)
        .fetch_all(&state.db)
        .await?
        .into_iter()
        .collect();
        let blocked_set: HashSet<String> = sqlx::query_scalar::<_, String>(
            "SELECT target_id FROM user_blocks WHERE user_id = $1",
        )
        .bind(&auth.id)
        .fetch_all(&state.db)
        .await?
        .into_iter()
        .collect();

        players = user_rows
            .into_iter()
            .map(|u| {
                let live = state.hub.get_presence(&u.id);
                PlayerProfile {
                    id: u.id.clone(),
                    username: u.username,
                    uuid: u.uuid,
                    bio: u.bio,
                    accent_color: u.accent_color,
                    skin_head_data: u.skin_head_data,
                    custom_avatar_data: u.custom_avatar_data,
                    banner_data: u.banner_data,
                    banner_preset: u.banner_preset,
                    presence: live
                        .as_ref()
                        .map(|p| p.status.clone())
                        .unwrap_or_else(|| "offline".into()),
                    playing_pack_id: live.as_ref().and_then(|p| p.playing_pack_id.clone()),
                    playing_label: live.as_ref().and_then(|p| p.playing_label.clone()),
                    last_seen_at: live.as_ref().map(|p| p.updated_at).unwrap_or(u.last_seen_at),
                    playtime_hours: u.playtime_hours,
                    friends_count: 0,
                    mutual_friend_ids: vec![],
                    joined_at: u.created_at,
                    is_favorite: false,
                    is_muted: false,
                    relation: rel_map.get(&u.id).cloned().unwrap_or_else(|| "none".into()),
                    is_following: is_following_set.contains(&u.id),
                    is_followed_by: is_followed_by_set.contains(&u.id),
                    followers_count: followers_counts.get(&u.id).copied().unwrap_or(0),
                    following_count: following_counts.get(&u.id).copied().unwrap_or(0),
                    is_hidden: hidden_set.contains(&u.id),
                    is_blocked: blocked_set.contains(&u.id),
                }
            })
            .collect();
    }

    Ok(Json(json!({
        "posts": posts,
        "hasMore": has_more,
        "players": players,
    })))
}

pub async fn search_wall_posts(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(mut search): Json<WallSearch>,
) -> ApiResult<Json<Value>> {
    search.query = search.query.trim().to_lowercase();
    if search.query.is_empty() || search.author_ids.len() > 1000 || search.pack_ids.len() > 1000 {
        return Err(ApiError::BadRequest("Invalid wall search".into()));
    }
    let mut posts = fetch_wall_posts(
        &state,
        &auth.id,
        Some(&search),
        search.before.as_ref(),
        SEARCH_PAGE_SIZE + 1,
    )
    .await?;
    let has_more = posts.len() > SEARCH_PAGE_SIZE as usize;
    posts.truncate(SEARCH_PAGE_SIZE as usize);
    Ok(Json(json!({ "posts": posts, "hasMore": has_more })))
}

async fn fetch_wall_posts(
    state: &AppState,
    viewer_id: &str,
    search: Option<&WallSearch>,
    before: Option<&WallCursor>,
    limit: i64,
) -> ApiResult<Vec<WallPost>> {
    fetch_wall_posts_filtered(state, viewer_id, search, before, limit, None, None, None, true).await
}

pub async fn fetch_wall_posts_by_ids(
    state: &AppState,
    viewer_id: &str,
    ids: &[String],
) -> ApiResult<Vec<WallPost>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let mut posts = fetch_wall_posts_filtered(
        state,
        viewer_id,
        None,
        None,
        ids.len() as i64,
        None,
        None,
        Some(ids),
        true,
    )
    .await?;
    let order: HashMap<&str, usize> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    posts.sort_by_key(|p| order.get(p.id.as_str()).copied().unwrap_or(usize::MAX));
    Ok(posts)
}

#[derive(sqlx::FromRow)]
struct WallPostRow {
    id: String,
    author_id: String,
    wall_owner_id: String,
    text: String,
    edited: bool,
    images: Value,
    videos: Value,
    attached_pack_id: Option<String>,
    created_at: DateTime<Utc>,
    likes: i64,
    liked_by_me: bool,
    formatted_html: Option<String>,
    wall_position: Option<sqlx::types::Json<WallPosition>>,
    repost_of_id: Option<String>,
    pinned: bool,
    tags: Vec<String>,
    source_kind: Option<String>,
    repost_count: i64,
    reposted_by_me: bool,
    bookmarked_by_me: bool,
}

#[allow(clippy::too_many_arguments)]
async fn fetch_wall_posts_filtered(
    state: &AppState,
    viewer_id: &str,
    search: Option<&WallSearch>,
    before: Option<&WallCursor>,
    limit: i64,
    scope: Option<&str>,
    tag: Option<&str>,
    only_ids: Option<&[String]>,
    include_hidden: bool,
) -> ApiResult<Vec<WallPost>> {
    let post_rows = sqlx::query_as::<_, WallPostRow>(
        r#"
        SELECT wp.id, wp.author_id, COALESCE(wp.wall_owner_id, wp.author_id) AS wall_owner_id,
               wp.text, wp.edited, wp.images, wp.videos, wp.attached_pack_id, wp.created_at,
               (SELECT COUNT(*) FROM wall_post_likes l WHERE l.post_id = wp.id) AS likes,
               EXISTS(SELECT 1 FROM wall_post_likes l WHERE l.post_id = wp.id AND l.user_id = $1) AS liked_by_me,
               wp.formatted_html, wp.wall_position,
               wp.repost_of_id, wp.pinned, wp.tags, wp.source_kind,
               (SELECT COUNT(*) FROM wall_posts rp WHERE rp.repost_of_id = wp.id) AS repost_count,
               EXISTS(
                   SELECT 1 FROM wall_posts rp
                   WHERE rp.repost_of_id = wp.id
                     AND rp.author_id = $1
                     AND rp.text = ''
                     AND jsonb_array_length(rp.images) = 0
                     AND jsonb_array_length(rp.videos) = 0
                     AND rp.attached_pack_id IS NULL
               ) AS reposted_by_me,
               EXISTS(SELECT 1 FROM post_bookmarks bm WHERE bm.post_id = wp.id AND bm.user_id = $1) AS bookmarked_by_me
        FROM wall_posts wp
        WHERE ($3::timestamptz IS NULL OR (wp.created_at, wp.id) < ($3, $4::text))
          AND ($9::text[] IS NULL OR wp.id = ANY($9::text[]))
          AND ($10::text IS NULL OR $10 = ANY(wp.tags))
          AND NOT EXISTS(
              SELECT 1 FROM user_blocks ub
              WHERE (ub.user_id = $1 AND ub.target_id = wp.author_id)
                 OR (ub.user_id = wp.author_id AND ub.target_id = $1)
          )
          AND (
              $11::boolean = TRUE
              OR NOT EXISTS(
                  SELECT 1 FROM user_hidden_authors ha
                  WHERE ha.user_id = $1 AND ha.target_id = wp.author_id
              )
          )
          AND (
              $12::text IS NULL OR $12 = 'all' OR wp.author_id = $1
              OR (
                  $12 = 'friends' AND EXISTS(
                      SELECT 1 FROM friendships f
                      WHERE f.status = 'accepted'
                        AND ((f.requester_id = $1 AND f.addressee_id = wp.author_id)
                          OR (f.requester_id = wp.author_id AND f.addressee_id = $1))
                  )
              )
              OR (
                  $12 = 'following' AND EXISTS(
                      SELECT 1 FROM user_follows uf
                      WHERE uf.follower_id = $1 AND uf.following_id = wp.author_id
                  )
              )
          )
          AND (
              $2::text IS NULL OR (
                  COALESCE(wp.wall_owner_id, wp.author_id) = $2
                  AND (strpos(lower(wp.text), $5) > 0
                       OR wp.author_id = ANY($6::text[])
                       OR wp.attached_pack_id = ANY($7::text[]))
              )
          )
        ORDER BY wp.created_at DESC, wp.id DESC
        LIMIT $8
        "#,
    )
    .bind(viewer_id)
    .bind(search.map(|s| s.wall_owner_id.as_str()))
    .bind(before.map(|c| c.created_at))
    .bind(before.map(|c| c.id.as_str()))
    .bind(search.map(|s| s.query.as_str()))
    .bind(search.map(|s| s.author_ids.as_slice()))
    .bind(search.map(|s| s.pack_ids.as_slice()))
    .bind(limit)
    .bind(only_ids)
    .bind(tag)
    .bind(include_hidden)
    .bind(scope)
    .fetch_all(&state.db)
    .await?;

    let post_ids: Vec<String> = post_rows.iter().map(|r| r.id.clone()).collect();
    let comment_rows = if post_ids.is_empty() {
        vec![]
    } else {
        sqlx::query_as::<
            _,
            (
                String,
                String,
                String,
                String,
                DateTime<Utc>,
                i64,
                bool,
                Option<String>,
                Option<String>,
            ),
        >(
            r#"
            SELECT wc.id, wc.post_id, wc.author_id, wc.text, wc.created_at,
                   (SELECT COUNT(*) FROM wall_comment_likes cl WHERE cl.comment_id = wc.id) AS likes,
                   EXISTS(SELECT 1 FROM wall_comment_likes cl WHERE cl.comment_id = wc.id AND cl.user_id = $2) AS liked_by_me,
                   wc.parent_id,
                   wc.reply_to_id
            FROM wall_comments wc
            WHERE wc.post_id = ANY($1)
            ORDER BY wc.created_at ASC
            "#,
        )
        .bind(&post_ids)
        .bind(viewer_id)
        .fetch_all(&state.db)
        .await?
    };

    let mut comments_by_post: HashMap<String, Vec<WallComment>> = HashMap::new();
    for c in comment_rows {
        comments_by_post.entry(c.1).or_default().push(WallComment {
            id: c.0,
            author_id: c.2,
            text: c.3,
            created_at: c.4,
            likes: c.5,
            liked_by_me: c.6,
            parent_id: c.7,
            reply_to_id: c.8,
        });
    }

    let posts: Vec<WallPost> = post_rows
        .into_iter()
        .map(|p| {
            let images: Vec<WallPostImage> = serde_json::from_value(p.images).unwrap_or_default();
            let videos: Vec<MediaVideo> = serde_json::from_value(p.videos).unwrap_or_default();
            let comments = comments_by_post.remove(&p.id).unwrap_or_default();
            WallPost {
                id: p.id,
                author_id: p.author_id,
                wall_owner_id: p.wall_owner_id,
                text: p.text,
                formatted_html: p.formatted_html,
                position: p.wall_position.map(|value| value.0),
                edited: if p.edited { Some(true) } else { None },
                images,
                videos,
                attached_pack_id: p.attached_pack_id,
                repost_of_id: p.repost_of_id,
                pinned: p.pinned,
                tags: p.tags,
                source_kind: p.source_kind,
                repost_count: p.repost_count,
                reposted_by_me: p.reposted_by_me,
                bookmarked_by_me: p.bookmarked_by_me,
                created_at: p.created_at,
                likes: p.likes,
                liked_by_me: p.liked_by_me,
                comments,
            }
        })
        .collect();

    Ok(posts)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProfileRequest {
    pub bio: Option<String>,
    pub accent_color: Option<String>,
    pub skin_head_data: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub custom_avatar_data: Option<Option<String>>,
    pub avatar_kind: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub avatar_preset_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub avatar_color: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub banner_data: Option<Option<String>>,
    pub banner_preset: Option<String>,
    pub presence: Option<String>,
    pub allow_messages_from: Option<String>,
}

pub async fn update_my_profile(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpdateProfileRequest>,
) -> ApiResult<Json<Value>> {
    let mut public_profile_changed = false;

    if let Some(bio) = req.bio {
        sqlx::query("UPDATE users SET bio = $1 WHERE id = $2")
            .bind(bio.chars().take(400).collect::<String>())
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
        public_profile_changed = true;
    }
    if let Some(accent) = req.accent_color {
        sqlx::query("UPDATE users SET accent_color = $1 WHERE id = $2")
            .bind(accent)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
    }
    if let Some(skin_head) = req.skin_head_data {
        sqlx::query("UPDATE users SET skin_head_data = $1 WHERE id = $2")
            .bind(skin_head)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
        public_profile_changed = true;
    }
    if let Some(avatar) = req.custom_avatar_data {
        sqlx::query("UPDATE users SET custom_avatar_data = $1 WHERE id = $2")
            .bind(avatar)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
        public_profile_changed = true;
    }
    if let Some(kind) = req.avatar_kind {
        sqlx::query("UPDATE users SET avatar_kind = $1 WHERE id = $2")
            .bind(kind)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
    }
    if let Some(preset_id) = req.avatar_preset_id {
        sqlx::query("UPDATE users SET avatar_preset_id = $1 WHERE id = $2")
            .bind(preset_id)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
    }
    if let Some(color) = req.avatar_color {
        sqlx::query("UPDATE users SET avatar_color = $1 WHERE id = $2")
            .bind(color)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
    }
    if let Some(banner) = req.banner_data {
        sqlx::query("UPDATE users SET banner_data = $1 WHERE id = $2")
            .bind(banner)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
        public_profile_changed = true;
    }
    if let Some(preset) = req.banner_preset {
        sqlx::query("UPDATE users SET banner_preset = $1 WHERE id = $2")
            .bind(preset)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
        public_profile_changed = true;
    }
    if let Some(allow) = req.allow_messages_from {
        if matches!(allow.as_str(), "everyone" | "friends") {
            sqlx::query("UPDATE users SET allow_messages_from = $1 WHERE id = $2")
                .bind(allow)
                .bind(&auth.id)
                .execute(&state.db)
                .await?;
        }
    }
    if let Some(presence) = req.presence {
        if matches!(presence.as_str(), "online" | "dnd" | "offline" | "in_game") {
            sqlx::query("UPDATE users SET preferred_presence = $1 WHERE id = $2")
                .bind(&presence)
                .bind(&auth.id)
                .execute(&state.db)
                .await?;
            let current = state.hub.get_presence(&auth.id);
            let playing_pack = current.as_ref().and_then(|p| p.playing_pack_id.clone());
            let playing_label = current.as_ref().and_then(|p| p.playing_label.clone());
            state.hub.set_presence(
                &auth.id,
                presence.clone(),
                playing_pack.clone(),
                playing_label.clone(),
            );
            broadcast_presence_to_friends(&state, &auth.id, &presence, playing_pack, playing_label)
                .await;
        }
    }

    if public_profile_changed {
        let friends = get_friend_ids(&state, &auth.id).await;
        if !friends.is_empty() {
            if let Ok(Some((bio, skin_head_data, custom_avatar_data, banner_data, banner_preset))) =
                sqlx::query_as::<_, (String, String, Option<String>, Option<String>, String)>(
                    "SELECT bio, skin_head_data, custom_avatar_data, banner_data, banner_preset FROM users WHERE id = $1",
                )
                .bind(&auth.id)
                .fetch_optional(&state.db)
                .await
            {
                state.hub.send_to_users(
                    &friends,
                    &WsServerEvent::ProfileUpdated {
                        player_id: auth.id.clone(),
                        bio,
                        skin_head_data,
                        custom_avatar_data,
                        banner_data,
                        banner_preset,
                    },
                );
            }
        }
    }

    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceRequest {
    pub presence: String,
    pub playing_pack_id: Option<String>,
    pub playing_label: Option<String>,
}

pub async fn update_presence(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PresenceRequest>,
) -> ApiResult<Json<Value>> {
    let status = match req.presence.as_str() {
        "in_game" | "online" | "dnd" | "offline" => req.presence,
        _ => return Err(ApiError::BadRequest("Invalid presence value".into())),
    };
    state.hub.set_presence(
        &auth.id,
        status.clone(),
        req.playing_pack_id.clone(),
        req.playing_label.clone(),
    );
    broadcast_presence_to_friends(
        &state,
        &auth.id,
        &status,
        req.playing_pack_id,
        req.playing_label,
    )
    .await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct SearchPlayersQuery {
    pub q: Option<String>,
}

pub async fn search_players(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(query): Query<SearchPlayersQuery>,
) -> ApiResult<Json<Vec<PlayerProfile>>> {
    let q = query.q.unwrap_or_default().trim().to_lowercase();
    let rows = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT id, username, uuid, bio, accent_color, skin_head_data, custom_avatar_data,
               avatar_kind, avatar_preset_id, avatar_color, banner_data, banner_preset,
               preferred_presence, allow_messages_from, playtime_hours, last_seen_at, created_at
        FROM users
        WHERE id <> $1
          AND ($2 = '' OR LOWER(username) LIKE '%' || $2 || '%')
        ORDER BY last_seen_at DESC
        LIMIT 30
        "#,
    )
    .bind(&auth.id)
    .bind(&q)
    .fetch_all(&state.db)
    .await?;

    let rel_rows = sqlx::query_as::<_, (String, String, String)>(
        "SELECT requester_id, addressee_id, status FROM friendships WHERE requester_id = $1 OR addressee_id = $1",
    )
    .bind(&auth.id)
    .fetch_all(&state.db)
    .await?;

    let mut rel_map = HashMap::new();
    for (req_id, addr_id, status) in rel_rows {
        let (peer, rel) = if req_id == auth.id {
            (addr_id, if status == "accepted" { "friend" } else { "outgoing" })
        } else {
            (req_id, if status == "accepted" { "friend" } else { "incoming" })
        };
        rel_map.insert(peer, rel.to_string());
    }

    let list = rows
        .into_iter()
        .map(|u| {
            let live = state.hub.get_presence(&u.id);
            PlayerProfile {
                id: u.id.clone(),
                username: u.username,
                uuid: u.uuid,
                bio: u.bio,
                accent_color: u.accent_color,
                skin_head_data: u.skin_head_data,
                custom_avatar_data: u.custom_avatar_data,
                banner_data: u.banner_data,
                banner_preset: u.banner_preset,
                presence: live.as_ref().map(|p| p.status.clone()).unwrap_or_else(|| "offline".into()),
                playing_pack_id: live.as_ref().and_then(|p| p.playing_pack_id.clone()),
                playing_label: live.as_ref().and_then(|p| p.playing_label.clone()),
                last_seen_at: live.as_ref().map(|p| p.updated_at).unwrap_or(u.last_seen_at),
                playtime_hours: u.playtime_hours,
                friends_count: 0,
                mutual_friend_ids: vec![],
                joined_at: u.created_at,
                is_favorite: false,
                is_muted: false,
                relation: rel_map.get(&u.id).cloned().unwrap_or_else(|| "none".into()),
                is_following: false,
                is_followed_by: false,
                followers_count: 0,
                following_count: 0,
                is_hidden: false,
                is_blocked: false,
            }
        })
        .collect();

    Ok(Json(list))
}

pub async fn send_friend_request(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    if target_id == auth.id {
        return Err(ApiError::BadRequest("Cannot friend yourself".into()));
    }
    if is_blocked_between(&state, &auth.id, &target_id).await? {
        return Err(ApiError::Forbidden("Action not allowed".into()));
    }

    // If the target already sent us a pending request, accept it immediately!
    let reverse = sqlx::query_scalar::<_, String>(
        "SELECT status FROM friendships WHERE requester_id = $1 AND addressee_id = $2",
    )
    .bind(&target_id)
    .bind(&auth.id)
    .fetch_optional(&state.db)
    .await?;

    if reverse.as_deref() == Some("pending") {
        sqlx::query(
            "UPDATE friendships SET status = 'accepted', updated_at = NOW() WHERE requester_id = $1 AND addressee_id = $2",
        )
        .bind(&target_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;

        state.hub.send_to_user(
            &target_id,
            &WsServerEvent::FriendUpdated {
                player_id: auth.id.clone(),
                relation: "friend".into(),
            },
        );
        return Ok(Json(json!({ "relation": "friend" })));
    }

    if reverse.as_deref() == Some("accepted") {
        return Ok(Json(json!({ "relation": "friend" })));
    }

    sqlx::query(
        r#"
        INSERT INTO friendships (requester_id, addressee_id, status)
        VALUES ($1, $2, 'pending')
        ON CONFLICT (requester_id, addressee_id) DO NOTHING
        "#,
    )
    .bind(&auth.id)
    .bind(&target_id)
    .execute(&state.db)
    .await?;

    state.hub.send_to_user(
        &target_id,
        &WsServerEvent::FriendUpdated {
            player_id: auth.id.clone(),
            relation: "incoming".into(),
        },
    );

    Ok(Json(json!({ "relation": "outgoing" })))
}

pub async fn cancel_friend_request(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(target_id): Path<String>,
) -> ApiResult<Json<Value>> {
    sqlx::query(
        "DELETE FROM friendships WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'",
    )
    .bind(&auth.id)
    .bind(&target_id)
    .execute(&state.db)
    .await?;

    state.hub.send_to_user(
        &target_id,
        &WsServerEvent::FriendUpdated {
            player_id: auth.id.clone(),
            relation: "none".into(),
        },
    );
    Ok(Json(json!({ "relation": "none" })))
}

pub async fn accept_friend_request(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(requester_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let res = sqlx::query(
        "UPDATE friendships SET status = 'accepted', updated_at = NOW() WHERE requester_id = $1 AND addressee_id = $2",
    )
    .bind(&requester_id)
    .bind(&auth.id)
    .execute(&state.db)
    .await?;

    if res.rows_affected() == 0 {
        return Err(ApiError::NotFound("Incoming friend request not found".into()));
    }

    state.hub.send_to_user(
        &requester_id,
        &WsServerEvent::FriendUpdated {
            player_id: auth.id.clone(),
            relation: "friend".into(),
        },
    );

    Ok(Json(json!({ "relation": "friend" })))
}

pub async fn decline_friend_request(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(requester_id): Path<String>,
) -> ApiResult<Json<Value>> {
    sqlx::query(
        "DELETE FROM friendships WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'",
    )
    .bind(&requester_id)
    .bind(&auth.id)
    .execute(&state.db)
    .await?;

    state.hub.send_to_user(
        &requester_id,
        &WsServerEvent::FriendUpdated {
            player_id: auth.id.clone(),
            relation: "none".into(),
        },
    );

    Ok(Json(json!({ "relation": "none" })))
}

pub async fn remove_friend(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(peer_id): Path<String>,
) -> ApiResult<Json<Value>> {
    sqlx::query(
        "DELETE FROM friendships WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)",
    )
    .bind(&auth.id)
    .bind(&peer_id)
    .execute(&state.db)
    .await?;

    state.hub.send_to_user(
        &peer_id,
        &WsServerEvent::FriendUpdated {
            player_id: auth.id.clone(),
            relation: "none".into(),
        },
    );

    Ok(Json(json!({ "relation": "none" })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerPrefsRequest {
    pub is_favorite: Option<bool>,
    pub is_muted: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub pinned_message_id: Option<Option<String>>,
}

pub async fn update_peer_prefs(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(peer_id): Path<String>,
    Json(req): Json<PeerPrefsRequest>,
) -> ApiResult<Json<Value>> {
    sqlx::query(
        r#"
        INSERT INTO user_peer_prefs (user_id, peer_id)
        VALUES ($1, $2)
        ON CONFLICT (user_id, peer_id) DO NOTHING
        "#,
    )
    .bind(&auth.id)
    .bind(&peer_id)
    .execute(&state.db)
    .await?;

    if let Some(fav) = req.is_favorite {
        sqlx::query("UPDATE user_peer_prefs SET is_favorite = $1 WHERE user_id = $2 AND peer_id = $3")
            .bind(fav)
            .bind(&auth.id)
            .bind(&peer_id)
            .execute(&state.db)
            .await?;
    }
    if let Some(muted) = req.is_muted {
        sqlx::query("UPDATE user_peer_prefs SET is_muted = $1 WHERE user_id = $2 AND peer_id = $3")
            .bind(muted)
            .bind(&auth.id)
            .bind(&peer_id)
            .execute(&state.db)
            .await?;
    }
    if let Some(pin) = req.pinned_message_id {
        sqlx::query("UPDATE user_peer_prefs SET pinned_message_id = $1 WHERE user_id = $2 AND peer_id = $3")
            .bind(&pin)
            .bind(&auth.id)
            .bind(&peer_id)
            .execute(&state.db)
            .await?;

        // Sync pinned message to both sides of the DM (like Telegram)
        sqlx::query(
            r#"
            INSERT INTO user_peer_prefs (user_id, peer_id, pinned_message_id)
            VALUES ($1, $2, $3)
            ON CONFLICT (user_id, peer_id) DO UPDATE SET pinned_message_id = EXCLUDED.pinned_message_id
            "#,
        )
        .bind(&peer_id)
        .bind(&auth.id)
        .bind(&pin)
        .execute(&state.db)
        .await?;

        state.hub.send_to_user(
            &peer_id,
            &WsServerEvent::MessagePinned {
                peer_id: auth.id.clone(),
                message_id: pin.clone(),
            },
        );
        state.hub.send_to_user(
            &auth.id,
            &WsServerEvent::MessagePinned {
                peer_id: peer_id.clone(),
                message_id: pin,
            },
        );
    }

    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageRequest {
    pub peer_id: String,
    #[serde(default)]
    pub text: String,
    pub reply_to_id: Option<String>,
    pub forwarded_from_username: Option<String>,
    pub shared_pack_id: Option<String>,
    pub shared_post_id: Option<String>,
    pub image_data: Option<String>,
    pub video_url: Option<String>,
    pub video_meta: Option<MediaVideo>,
    pub voice_url: Option<String>,
    pub voice_meta: Option<MediaVoice>,
}

pub async fn send_message(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<SendMessageRequest>,
) -> ApiResult<Json<DirectMessage>> {
    let trimmed = req.text.trim().to_string();
    if trimmed.is_empty()
        && req.shared_pack_id.is_none()
        && req.shared_post_id.is_none()
        && req.image_data.is_none()
        && req.video_url.is_none()
        && req.voice_url.is_none()
    {
        return Err(ApiError::BadRequest("Message cannot be empty".into()));
    }
    if req.peer_id == auth.id {
        return Err(ApiError::BadRequest("Cannot message yourself".into()));
    }
    if is_blocked_between(&state, &auth.id, &req.peer_id).await? {
        return Err(ApiError::Forbidden("Cannot message this player".into()));
    }

    let video_meta_json = req
        .video_meta
        .as_ref()
        .and_then(|v| serde_json::to_value(v).ok());
    let voice_meta_json = req
        .voice_meta
        .as_ref()
        .and_then(|v| serde_json::to_value(v).ok());

    let forwarded_from = req
        .forwarded_from_username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(64).collect::<String>());

    let id = format!("msg_{}", uuid::Uuid::new_v4().simple());
    let created_at = sqlx::query_scalar::<_, DateTime<Utc>>(
        r#"
        INSERT INTO direct_messages (
            id, sender_id, recipient_id, text, reply_to_id, forwarded_from_username,
            shared_pack_id, shared_post_id, image_data, video_url, video_meta,
            voice_url, voice_meta
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING created_at
        "#,
    )
    .bind(&id)
    .bind(&auth.id)
    .bind(&req.peer_id)
    .bind(&trimmed)
    .bind(&req.reply_to_id)
    .bind(&forwarded_from)
    .bind(&req.shared_pack_id)
    .bind(&req.shared_post_id)
    .bind(&req.image_data)
    .bind(&req.video_url)
    .bind(&video_meta_json)
    .bind(&req.voice_url)
    .bind(&voice_meta_json)
    .fetch_one(&state.db)
    .await?;

    // If this message shares a modpack, push the pack metadata to the recipient
    // BEFORE the message event so the card renders immediately (even for private packs).
    if let Some(ref pack_id) = req.shared_pack_id {
        if let Ok(Some(pack_for_recipient)) = fetch_pack_by_id(&state, pack_id, &req.peer_id).await {
            state
                .hub
                .send_to_user(&req.peer_id, &WsServerEvent::PackShared(pack_for_recipient));
        }
        if let Ok(Some(pack_for_sender)) = fetch_pack_by_id(&state, pack_id, &auth.id).await {
            state
                .hub
                .send_to_user(&auth.id, &WsServerEvent::PackShared(pack_for_sender));
        }
    }

    let for_sender = DirectMessage {
        id: id.clone(),
        peer_id: req.peer_id.clone(),
        sender_id: auth.id.clone(),
        text: trimmed.clone(),
        created_at,
        read: false,
        edited: None,
        reply_to_id: req.reply_to_id.clone(),
        forwarded_from_username: forwarded_from.clone(),
        shared_pack_id: req.shared_pack_id.clone(),
        shared_post_id: req.shared_post_id.clone(),
        image_data: req.image_data.clone(),
        video_url: req.video_url.clone(),
        video_meta: req.video_meta.clone(),
        voice_url: req.voice_url.clone(),
        voice_meta: req.voice_meta.clone(),
    };

    let for_recipient = DirectMessage {
        peer_id: auth.id.clone(),
        read: false,
        ..for_sender.clone()
    };

    state
        .hub
        .send_to_user(&req.peer_id, &WsServerEvent::MessageNew(for_recipient));
    state
        .hub
        .send_to_user(&auth.id, &WsServerEvent::MessageNew(for_sender.clone()));

    Ok(Json(for_sender))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditMessageRequest {
    pub text: String,
}

pub async fn edit_message(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(message_id): Path<String>,
    Json(req): Json<EditMessageRequest>,
) -> ApiResult<Json<Value>> {
    let trimmed = req.text.trim().to_string();
    if trimmed.is_empty() {
        return Err(ApiError::BadRequest("Text cannot be empty".into()));
    }

    let recipient_id = sqlx::query_scalar::<_, String>(
        r#"
        UPDATE direct_messages
        SET text = $1, edited = TRUE
        WHERE id = $2 AND sender_id = $3
        RETURNING recipient_id
        "#,
    )
    .bind(&trimmed)
    .bind(&message_id)
    .bind(&auth.id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ApiError::NotFound("Message not found".into()))?;

    state.hub.send_to_user(
        &recipient_id,
        &WsServerEvent::MessageUpdated {
            id: message_id.clone(),
            peer_id: auth.id.clone(),
            text: trimmed.clone(),
        },
    );
    state.hub.send_to_user(
        &auth.id,
        &WsServerEvent::MessageUpdated {
            id: message_id,
            peer_id: recipient_id,
            text: trimmed,
        },
    );

    Ok(Json(json!({ "ok": true })))
}

pub async fn delete_message(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(message_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let recipient_id = sqlx::query_scalar::<_, String>(
        "DELETE FROM direct_messages WHERE id = $1 AND sender_id = $2 RETURNING recipient_id",
    )
    .bind(&message_id)
    .bind(&auth.id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ApiError::NotFound("Message not found".into()))?;

    state.hub.send_to_user(
        &recipient_id,
        &WsServerEvent::MessageDeleted {
            id: message_id.clone(),
            peer_id: auth.id.clone(),
        },
    );
    state.hub.send_to_user(
        &auth.id,
        &WsServerEvent::MessageDeleted {
            id: message_id,
            peer_id: recipient_id,
        },
    );

    Ok(Json(json!({ "ok": true })))
}

pub async fn mark_conversation_read(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(peer_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let res = sqlx::query(
        "UPDATE direct_messages SET read_at = NOW() WHERE sender_id = $1 AND recipient_id = $2 AND read_at IS NULL",
    )
    .bind(&peer_id)
    .bind(&auth.id)
    .execute(&state.db)
    .await?;

    if res.rows_affected() > 0 {
        state.hub.send_to_user(
            &peer_id,
            &WsServerEvent::MessageRead {
                peer_id: auth.id.clone(),
            },
        );
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct MessagesHistoryQuery {
    pub before: Option<DateTime<Utc>>,
    pub limit: Option<i64>,
}

pub async fn list_messages_history(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(peer_id): Path<String>,
    Query(query): Query<MessagesHistoryQuery>,
) -> ApiResult<Json<Value>> {
    let limit = query.limit.unwrap_or(50).clamp(1, 100);
    let fetch_limit = limit + 1;

    let mut rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<DateTime<Utc>>,
            bool,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<Value>,
            Option<String>,
            Option<Value>,
            DateTime<Utc>,
        ),
    >(
        r#"
        SELECT id, sender_id, recipient_id, text, read_at, edited, reply_to_id,
               forwarded_from_username, shared_pack_id, shared_post_id, image_data,
               video_url, video_meta, voice_url, voice_meta, created_at
        FROM direct_messages
        WHERE ((sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1))
          AND ($3::timestamptz IS NULL OR created_at < $3)
        ORDER BY created_at DESC
        LIMIT $4
        "#,
    )
    .bind(&auth.id)
    .bind(&peer_id)
    .bind(query.before)
    .bind(fetch_limit)
    .fetch_all(&state.db)
    .await?;

    let has_more = rows.len() as i64 > limit;
    if has_more {
        rows.truncate(limit as usize);
    }
    rows.reverse();

    let messages: Vec<DirectMessage> = rows
        .into_iter()
        .map(|m| {
            let video_meta: Option<MediaVideo> =
                m.12.and_then(|v| serde_json::from_value(v).ok());
            let voice_meta: Option<MediaVoice> =
                m.14.and_then(|v| serde_json::from_value(v).ok());
            DirectMessage {
                id: m.0,
                peer_id: peer_id.clone(),
                sender_id: m.1,
                text: m.3,
                read: m.4.is_some(),
                edited: if m.5 { Some(true) } else { None },
                reply_to_id: m.6,
                forwarded_from_username: m.7,
                shared_pack_id: m.8,
                shared_post_id: m.9,
                image_data: m.10,
                video_url: m.11,
                video_meta,
                voice_url: m.13,
                voice_meta,
                created_at: m.15,
            }
        })
        .collect();

    Ok(Json(json!({
        "messages": messages,
        "hasMore": has_more,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPackRequest {
    pub local_instance_id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub mc_version: String,
    pub loader: String,
    pub loader_version: Option<String>,
    #[serde(default = "default_accent")]
    pub icon_accent: String,
    pub icon_data: Option<String>,
    #[serde(default = "default_visibility")]
    pub visibility: String,
    #[serde(default)]
    pub allowed_friend_ids: Vec<String>,
    #[serde(default)]
    pub mod_count: i32,
    #[serde(default)]
    pub mods: Vec<SharedModItem>,
    #[serde(default)]
    pub resourcepacks: Vec<SharedModItem>,
    #[serde(default)]
    pub shaderpacks: Vec<SharedModItem>,
}

fn default_accent() -> String {
    "#46c97f".into()
}
fn default_visibility() -> String {
    "friends".into()
}

pub async fn publish_pack(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PublishPackRequest>,
) -> ApiResult<Json<SharedModpack>> {
    let id = format!("pack_{}", uuid::Uuid::new_v4().simple());
    let mods_json = serde_json::to_value(&req.mods).unwrap_or_else(|_| json!([]));
    let resourcepacks_json = serde_json::to_value(&req.resourcepacks).unwrap_or_else(|_| json!([]));
    let shaderpacks_json = serde_json::to_value(&req.shaderpacks).unwrap_or_else(|_| json!([]));
    let allowed_json = serde_json::to_value(&req.allowed_friend_ids).unwrap_or_else(|_| json!([]));
    let mod_count = req.mod_count.max(req.mods.len() as i32);

    let updated_at = sqlx::query_scalar::<_, DateTime<Utc>>(
        r#"
        INSERT INTO shared_modpacks (
            id, owner_id, local_instance_id, name, description, mc_version, loader,
            loader_version, icon_accent, icon_data, revision, changelog, visibility,
            allowed_friend_ids, mod_count, mods, resourcepacks, shaderpacks
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '1.0', 'Initial publication', $11, $12, $13, $14, $15, $16)
        RETURNING updated_at
        "#,
    )
    .bind(&id)
    .bind(&auth.id)
    .bind(&req.local_instance_id)
    .bind(&req.name)
    .bind(&req.description)
    .bind(&req.mc_version)
    .bind(&req.loader)
    .bind(&req.loader_version)
    .bind(&req.icon_accent)
    .bind(&req.icon_data)
    .bind(&req.visibility)
    .bind(&allowed_json)
    .bind(mod_count)
    .bind(&mods_json)
    .bind(&resourcepacks_json)
    .bind(&shaderpacks_json)
    .fetch_one(&state.db)
    .await?;

    Ok(Json(SharedModpack {
        id,
        owner_id: auth.id,
        local_instance_id: req.local_instance_id,
        name: req.name,
        description: req.description,
        mc_version: req.mc_version,
        loader: req.loader,
        loader_version: req.loader_version,
        icon_accent: req.icon_accent,
        icon_data: req.icon_data,
        revision: "1.0".into(),
        updated_at,
        changelog: "Initial publication".into(),
        visibility: req.visibility.clone(),
        allowed_friend_ids: if req.visibility == "selected" {
            Some(req.allowed_friend_ids)
        } else {
            None
        },
        mod_count,
        mods: req.mods,
        resourcepacks: req.resourcepacks,
        shaderpacks: req.shaderpacks,
        likes: 0,
        liked_by_me: false,
        mrpack_url: None,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePackVisibilityRequest {
    pub visibility: String,
    #[serde(default)]
    pub allowed_friend_ids: Vec<String>,
}

pub async fn update_pack_visibility(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(pack_id): Path<String>,
    Json(req): Json<UpdatePackVisibilityRequest>,
) -> ApiResult<Json<Value>> {
    let allowed = serde_json::to_value(&req.allowed_friend_ids).unwrap_or_else(|_| json!([]));
    sqlx::query(
        "UPDATE shared_modpacks SET visibility = $1, allowed_friend_ids = $2, updated_at = NOW() WHERE id = $3 AND owner_id = $4",
    )
    .bind(&req.visibility)
    .bind(&allowed)
    .bind(&pack_id)
    .bind(&auth.id)
    .execute(&state.db)
    .await?;

    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRevisionRequest {
    pub changelog: String,
    #[serde(default)]
    pub also_post_to_wall: bool,
    pub mods: Option<Vec<SharedModItem>>,
    pub resourcepacks: Option<Vec<SharedModItem>>,
    pub shaderpacks: Option<Vec<SharedModItem>>,
}

fn bump_minor(rev: &str) -> String {
    let parts: Vec<i32> = rev.split('.').filter_map(|p| p.parse().ok()).collect();
    if parts.len() >= 2 {
        format!("{}.{}", parts[0], parts[1] + 1)
    } else {
        "1.1".into()
    }
}

pub async fn publish_pack_revision(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(pack_id): Path<String>,
    Json(req): Json<PublishRevisionRequest>,
) -> ApiResult<Json<Value>> {
    let (name, cur_rev) = sqlx::query_as::<_, (String, String)>(
        "SELECT name, revision FROM shared_modpacks WHERE id = $1 AND owner_id = $2",
    )
    .bind(&pack_id)
    .bind(&auth.id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ApiError::NotFound("Pack not found".into()))?;

    let next_rev = bump_minor(&cur_rev);
    let changelog = req.changelog.trim().to_string();

    if let Some(mods) = req.mods {
        let count = mods.len() as i32;
        let mods_json = serde_json::to_value(&mods).unwrap_or_else(|_| json!([]));
        let resourcepacks_json = req
            .resourcepacks
            .as_ref()
            .map(|list| serde_json::to_value(list).unwrap_or_else(|_| json!([])));
        let shaderpacks_json = req
            .shaderpacks
            .as_ref()
            .map(|list| serde_json::to_value(list).unwrap_or_else(|_| json!([])));
        sqlx::query(
            r#"
            UPDATE shared_modpacks
            SET revision = $1,
                changelog = $2,
                mods = $3,
                mod_count = $4,
                resourcepacks = COALESCE($5, resourcepacks),
                shaderpacks = COALESCE($6, shaderpacks),
                updated_at = NOW()
            WHERE id = $7 AND owner_id = $8
            "#,
        )
        .bind(&next_rev)
        .bind(&changelog)
        .bind(&mods_json)
        .bind(count)
        .bind(&resourcepacks_json)
        .bind(&shaderpacks_json)
        .bind(&pack_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;
    } else if req.resourcepacks.is_some() || req.shaderpacks.is_some() {
        let resourcepacks_json = req
            .resourcepacks
            .as_ref()
            .map(|list| serde_json::to_value(list).unwrap_or_else(|_| json!([])));
        let shaderpacks_json = req
            .shaderpacks
            .as_ref()
            .map(|list| serde_json::to_value(list).unwrap_or_else(|_| json!([])));
        sqlx::query(
            r#"
            UPDATE shared_modpacks
            SET revision = $1,
                changelog = $2,
                resourcepacks = COALESCE($3, resourcepacks),
                shaderpacks = COALESCE($4, shaderpacks),
                updated_at = NOW()
            WHERE id = $5 AND owner_id = $6
            "#,
        )
        .bind(&next_rev)
        .bind(&changelog)
        .bind(&resourcepacks_json)
        .bind(&shaderpacks_json)
        .bind(&pack_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;
    } else {
        sqlx::query(
            "UPDATE shared_modpacks SET revision = $1, changelog = $2, updated_at = NOW() WHERE id = $3 AND owner_id = $4",
        )
        .bind(&next_rev)
        .bind(&changelog)
        .bind(&pack_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;
    }

    let mut created_post: Option<WallPost> = None;
    if req.also_post_to_wall {
        let post_id = format!("post_{}", uuid::Uuid::new_v4().simple());
        let text = if changelog.is_empty() {
            format!("Updated \"{name}\" to v{next_rev}")
        } else {
            changelog.clone()
        };
        let created_at = sqlx::query_scalar::<_, DateTime<Utc>>(
            "INSERT INTO wall_posts (id, author_id, wall_owner_id, text, attached_pack_id, tags, source_kind) VALUES ($1, $2, $2, $3, $4, $5, 'pack_update') RETURNING created_at",
        )
        .bind(&post_id)
        .bind(&auth.id)
        .bind(&text)
        .bind(&pack_id)
        .bind(&extract_tags(&text))
        .fetch_one(&state.db)
        .await?;

        let post = WallPost {
            id: post_id,
            position: None,
            author_id: auth.id.clone(),
            wall_owner_id: auth.id,
            created_at,
            text: text.clone(),
            formatted_html: None,
            edited: None,
            images: vec![],
            videos: vec![],
            attached_pack_id: Some(pack_id),
            repost_of_id: None,
            pinned: false,
            tags: extract_tags(&text),
            source_kind: Some("pack_update".into()),
            repost_count: 0,
            reposted_by_me: false,
            bookmarked_by_me: false,
            likes: 0,
            liked_by_me: false,
            comments: vec![],
        };
        state.hub.broadcast_all(&WsServerEvent::PostCreated(post.clone()));
        created_post = Some(post);
    }

    Ok(Json(json!({
        "revision": next_rev,
        "updatedAt": Utc::now(),
        "post": created_post,
    })))
}

pub async fn delete_pack(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(pack_id): Path<String>,
) -> ApiResult<Json<Value>> {
    sqlx::query("DELETE FROM shared_modpacks WHERE id = $1 AND owner_id = $2")
        .bind(&pack_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn toggle_pack_like(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(pack_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted = sqlx::query("DELETE FROM pack_likes WHERE pack_id = $1 AND user_id = $2")
        .bind(&pack_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;

    let liked = if deleted.rows_affected() > 0 {
        false
    } else {
        sqlx::query("INSERT INTO pack_likes (pack_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(&pack_id)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
        true
    };

    let likes: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pack_likes WHERE pack_id = $1")
        .bind(&pack_id)
        .fetch_one(&state.db)
        .await?;

    Ok(Json(json!({ "likedByMe": liked, "likes": likes })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePostRequest {
    #[serde(default)]
    pub text: String,
    pub formatted_html: Option<String>,
    #[serde(default)]
    pub images: Vec<WallPostImage>,
    #[serde(default)]
    pub videos: Vec<MediaVideo>,
    pub attached_pack_id: Option<String>,
    pub wall_owner_id: Option<String>,
    pub repost_of_id: Option<String>,
    pub source_kind: Option<String>,
}

pub async fn create_wall_post(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CreatePostRequest>,
) -> ApiResult<Json<WallPost>> {
    let trimmed = req.text.trim().to_string();
    let repost_of_id = req
        .repost_of_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let source_kind = req
        .source_kind
        .as_deref()
        .map(str::trim)
        .filter(|s| matches!(*s, "pack_update" | "screenshot"))
        .map(str::to_string);

    if trimmed.is_empty()
        && req.images.is_empty()
        && req.videos.is_empty()
        && req.attached_pack_id.is_none()
        && repost_of_id.is_none()
    {
        return Err(ApiError::BadRequest("Post cannot be empty".into()));
    }

    let repost_author_id: Option<String> = if let Some(ref rid) = repost_of_id {
        let author = sqlx::query_scalar::<_, String>(
            "SELECT author_id FROM wall_posts WHERE id = $1",
        )
        .bind(rid)
        .fetch_optional(&state.db)
        .await?;
        let Some(author_id) = author else {
            return Err(ApiError::NotFound("Original post not found".into()));
        };
        if is_blocked_between(&state, &auth.id, &author_id).await? {
            return Err(ApiError::Forbidden("Action not allowed".into()));
        }
        Some(author_id)
    } else {
        None
    };

    let wall_owner_id = match req.wall_owner_id.as_deref() {
        Some(target) if !target.trim().is_empty() && target != "me" && target != auth.id => {
            if is_blocked_between(&state, &auth.id, target).await? {
                return Err(ApiError::Forbidden("Action not allowed".into()));
            }
            // Only friends can post on each other's wall
            let is_friend: bool = sqlx::query_scalar(
                r#"
                SELECT EXISTS(
                    SELECT 1 FROM friendships
                    WHERE status = 'accepted'
                      AND ((requester_id = $1 AND addressee_id = $2)
                        OR (requester_id = $2 AND addressee_id = $1))
                )
                "#,
            )
            .bind(&auth.id)
            .bind(target)
            .fetch_one(&state.db)
            .await?;
            if !is_friend {
                return Err(ApiError::Forbidden(
                    "Only friends can write on this player's wall".into(),
                ));
            }
            target.to_string()
        }
        _ => auth.id.clone(),
    };

    let id = format!("post_{}", uuid::Uuid::new_v4().simple());
    let formatted_html = if trimmed.is_empty() { None } else { req.formatted_html };
    let tags = extract_tags(&trimmed);
    let images_json = serde_json::to_value(&req.images).unwrap_or_else(|_| json!([]));
    let videos_json = serde_json::to_value(&req.videos).unwrap_or_else(|_| json!([]));
    let created_at = sqlx::query_scalar::<_, DateTime<Utc>>(
        r#"
        INSERT INTO wall_posts (
            id, author_id, wall_owner_id, text, images, videos, attached_pack_id,
            formatted_html, repost_of_id, tags, source_kind
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING created_at
        "#,
    )
    .bind(&id)
    .bind(&auth.id)
    .bind(&wall_owner_id)
    .bind(&trimmed)
    .bind(&images_json)
    .bind(&videos_json)
    .bind(&req.attached_pack_id)
    .bind(&formatted_html)
    .bind(&repost_of_id)
    .bind(&tags)
    .bind(&source_kind)
    .fetch_one(&state.db)
    .await?;

    let post = WallPost {
        id: id.clone(),
        position: None,
        author_id: auth.id.clone(),
        wall_owner_id: wall_owner_id.clone(),
        created_at,
        text: trimmed.clone(),
        formatted_html,
        edited: None,
        images: req.images,
        videos: req.videos,
        attached_pack_id: req.attached_pack_id,
        repost_of_id: repost_of_id.clone(),
        pinned: false,
        tags,
        source_kind,
        repost_count: 0,
        reposted_by_me: false,
        bookmarked_by_me: false,
        likes: 0,
        liked_by_me: false,
        comments: vec![],
    };

    state.hub.broadcast_all(&WsServerEvent::PostCreated(post.clone()));

    let mut notified: HashSet<String> = HashSet::new();
    if let (Some(ref rid), Some(ref orig_author)) = (&repost_of_id, &repost_author_id) {
        let kind = if trimmed.is_empty() { "repost" } else { "quote" };
        let excerpt = truncate_excerpt(&trimmed, 96);
        emit_notification(&state, orig_author, &auth.id, kind, Some(rid), None, excerpt).await;
        notified.insert(orig_author.clone());
        let repost_count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM wall_posts WHERE repost_of_id = $1")
                .bind(rid)
                .fetch_one(&state.db)
                .await
                .unwrap_or(0);
        state.hub.broadcast_all(&WsServerEvent::PostReposted {
            post_id: rid.clone(),
            repost_count,
            actor_id: auth.id.clone(),
            reposted: true,
        });
    }
    notify_mentions(&state, &auth.id, &trimmed, &id, None, &notified).await;

    Ok(Json(post))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditPostRequest {
    #[serde(default)]
    pub text: String,
    pub formatted_html: Option<String>,
    pub images: Option<Vec<WallPostImage>>,
    pub videos: Option<Vec<MediaVideo>>,
}

pub async fn move_wall_post(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
    Json(position): Json<Option<WallPosition>>,
) -> ApiResult<Json<Value>> {
    if let Some(point) = &position {
        let valid_scale = point
            .scale
            .map(|s| s.is_finite() && (0.5..=1.5).contains(&s))
            .unwrap_or(true);
        let valid_rotate = point
            .rotate
            .map(|r| r.is_finite() && (-25.0..=25.0).contains(&r))
            .unwrap_or(true);
        if !point.x.is_finite()
            || !(0.0..=1.0).contains(&point.x)
            || point.y > 100_000
            || !valid_scale
            || !valid_rotate
        {
            return Err(ApiError::BadRequest("Invalid wall position".into()));
        }
    }

    // Placement belongs to the wall owner, including posts written by guests.
    let result = sqlx::query(
        "UPDATE wall_posts SET wall_position = $1
         WHERE id = $2 AND COALESCE(wall_owner_id, author_id) = $3",
    )
    .bind(position.as_ref().map(sqlx::types::Json))
    .bind(&post_id)
    .bind(&auth.id)
    .execute(&state.db)
    .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Post not found".into()));
    }
    state
        .hub
        .broadcast_all(&WsServerEvent::PostMoved { post_id, position });
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
#[sqlx::test]
#[ignore = "requires a PostgreSQL test DATABASE_URL"]
async fn wall_owner_can_position_and_restore_guest_posts(db: sqlx::PgPool) {
    use crate::{
        config::Config,
        state::{ClientSession, RealtimeHub},
    };

    sqlx::query("INSERT INTO users (id, username, uuid) VALUES ('a','guest','a'), ('b','owner','b')")
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO wall_posts (id, author_id, wall_owner_id) VALUES ('p','a','b')")
        .execute(&db)
        .await
        .unwrap();
    let state = AppState {
        db,
        config: Config::from_env().unwrap().into(),
        http: reqwest::Client::new(),
        hub: RealtimeHub::new().into(),
        s3: None,
    };
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    state.hub.add_session(
        "a",
        ClientSession {
            session_id: "viewer".into(),
            tx,
            subscribed_uuids: Default::default(),
        },
    );
    let update = |id: &str, position| {
        let auth = AuthUser {
            id: id.into(),
            username: id.into(),
            uuid: id.into(),
        };
        move_wall_post(State(state.clone()), auth, Path("p".into()), Json(position))
    };
    let position = Some(WallPosition {
        x: 0.8,
        y: 120,
        scale: Some(1.12),
        rotate: Some(-6.0),
    });
    assert!(matches!(
        update("a", position.clone()).await,
        Err(ApiError::NotFound(_))
    ));
    assert!(matches!(
        update(
            "b",
            Some(WallPosition {
                x: 1.2,
                y: 0,
                scale: None,
                rotate: None,
            })
        )
        .await,
        Err(ApiError::BadRequest(_))
    ));
    assert!(matches!(
        update(
            "b",
            Some(WallPosition {
                x: 0.5,
                y: 0,
                scale: Some(2.0),
                rotate: None,
            })
        )
        .await,
        Err(ApiError::BadRequest(_))
    ));
    assert!(matches!(
        update(
            "b",
            Some(WallPosition {
                x: 0.5,
                y: 0,
                scale: None,
                rotate: Some(45.0),
            })
        )
        .await,
        Err(ApiError::BadRequest(_))
    ));
    assert!(rx.try_recv().is_err());
    for next in [position, None] {
        let _ = update("b", next.clone()).await.unwrap();
        let posts = fetch_wall_posts(&state, "a", None, None, 250).await.unwrap();
        assert_eq!(json!(posts[0])["position"], json!(next));
        let event: Value = serde_json::from_str(&rx.try_recv().unwrap()).unwrap();
        assert_eq!(
            event,
            json!({"type": "post:moved", "payload": {"postId": "p", "position": next}})
        );
    }
}

pub async fn edit_wall_post(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
    Json(req): Json<EditPostRequest>,
) -> ApiResult<Json<Value>> {
    let existing = sqlx::query_as::<_, (Value, Value, Option<String>)>(
        "SELECT images, videos, attached_pack_id FROM wall_posts WHERE id = $1 AND author_id = $2",
    )
    .bind(&post_id)
    .bind(&auth.id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ApiError::NotFound("Post not found".into()))?;

    let existing_images: Vec<WallPostImage> =
        serde_json::from_value(existing.0).unwrap_or_default();
    let existing_videos: Vec<MediaVideo> =
        serde_json::from_value(existing.1).unwrap_or_default();
    let attached_pack_id = existing.2;

    let trimmed = req.text.trim().to_string();
    let next_images = req.images.unwrap_or(existing_images);
    let next_videos = req.videos.unwrap_or(existing_videos);
    if trimmed.is_empty()
        && next_images.is_empty()
        && next_videos.is_empty()
        && attached_pack_id.is_none()
    {
        return Err(ApiError::BadRequest("Post cannot be empty".into()));
    }

    let formatted_html = if trimmed.is_empty() {
        None
    } else {
        req.formatted_html
    };
    let images_json = serde_json::to_value(&next_images).unwrap_or_else(|_| json!([]));
    let videos_json = serde_json::to_value(&next_videos).unwrap_or_else(|_| json!([]));

    let tags = extract_tags(&trimmed);
    let res = sqlx::query(
        "UPDATE wall_posts SET text = $1, formatted_html = $2, images = $3, videos = $4, tags = $5, edited = TRUE WHERE id = $6 AND author_id = $7",
    )
    .bind(&trimmed)
    .bind(&formatted_html)
    .bind(&images_json)
    .bind(&videos_json)
    .bind(&tags)
    .bind(&post_id)
    .bind(&auth.id)
    .execute(&state.db)
    .await?;

    if res.rows_affected() == 0 {
        return Err(ApiError::NotFound("Post not found".into()));
    }

    state.hub.broadcast_all(&WsServerEvent::PostUpdated {
        post_id,
        text: trimmed.clone(),
        formatted_html: formatted_html.clone(),
        images: Some(next_images.clone()),
        videos: Some(next_videos.clone()),
    });

    Ok(Json(json!({
        "ok": true,
        "text": trimmed,
        "formattedHtml": formatted_html,
        "images": next_images,
        "videos": next_videos,
    })))
}

pub async fn delete_wall_post(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let res = sqlx::query(
        "DELETE FROM wall_posts WHERE id = $1 AND (author_id = $2 OR wall_owner_id = $2)",
    )
    .bind(&post_id)
    .bind(&auth.id)
    .execute(&state.db)
    .await?;

    if res.rows_affected() > 0 {
        state.hub.broadcast_all(&WsServerEvent::PostDeleted { post_id });
    }

    Ok(Json(json!({ "ok": true })))
}

pub async fn toggle_post_like(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted = sqlx::query("DELETE FROM wall_post_likes WHERE post_id = $1 AND user_id = $2")
        .bind(&post_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;

    let liked = if deleted.rows_affected() > 0 {
        false
    } else {
        sqlx::query("INSERT INTO wall_post_likes (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(&post_id)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
        true
    };

    let likes: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM wall_post_likes WHERE post_id = $1")
        .bind(&post_id)
        .fetch_one(&state.db)
        .await?;

    if liked {
        if let Ok(Some((author_id, post_text))) = sqlx::query_as::<_, (String, String)>(
            "SELECT author_id, text FROM wall_posts WHERE id = $1",
        )
        .bind(&post_id)
        .fetch_optional(&state.db)
        .await
        {
            emit_notification(
                &state,
                &author_id,
                &auth.id,
                "post_like",
                Some(&post_id),
                None,
                truncate_excerpt(&post_text, 72),
            )
            .await;
        }
    }

    state.hub.broadcast_all(&WsServerEvent::PostLiked {
        post_id,
        likes,
        actor_id: auth.id,
        liked,
    });

    Ok(Json(json!({ "likedByMe": liked, "likes": likes })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddCommentRequest {
    pub text: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub reply_to_id: Option<String>,
}

pub async fn add_post_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(post_id): Path<String>,
    Json(req): Json<AddCommentRequest>,
) -> ApiResult<Json<WallComment>> {
    let trimmed = req.text.trim().to_string();
    if trimmed.is_empty() {
        return Err(ApiError::BadRequest("Comment cannot be empty".into()));
    }

    // Resolve 2-level TikTok-style thread root: if replying to a subcomment,
    // attach under its root parent_id while preserving reply_to_id.
    let target_id = req.reply_to_id.as_deref().or(req.parent_id.as_deref());
    let (resolved_parent_id, resolved_reply_to_id) = if let Some(tid) = target_id {
        let target_row = sqlx::query_as::<_, (String, Option<String>)>(
            "SELECT id, parent_id FROM wall_comments WHERE id = $1 AND post_id = $2",
        )
        .bind(tid)
        .bind(&post_id)
        .fetch_optional(&state.db)
        .await?;

        if let Some((found_id, existing_parent)) = target_row {
            let root_id = existing_parent.unwrap_or_else(|| found_id.clone());
            (Some(root_id), Some(found_id))
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };

    let post_author_id = sqlx::query_scalar::<_, String>(
        "SELECT author_id FROM wall_posts WHERE id = $1",
    )
    .bind(&post_id)
    .fetch_optional(&state.db)
    .await?;
    let Some(post_author_id) = post_author_id else {
        return Err(ApiError::NotFound("Post not found".into()));
    };
    if is_blocked_between(&state, &auth.id, &post_author_id).await? {
        return Err(ApiError::Forbidden("Action not allowed".into()));
    }

    let id = format!("cmt_{}", uuid::Uuid::new_v4().simple());
    let created_at = sqlx::query_scalar::<_, DateTime<Utc>>(
        "INSERT INTO wall_comments (id, post_id, author_id, text, parent_id, reply_to_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING created_at",
    )
    .bind(&id)
    .bind(&post_id)
    .bind(&auth.id)
    .bind(&trimmed)
    .bind(&resolved_parent_id)
    .bind(&resolved_reply_to_id)
    .fetch_one(&state.db)
    .await?;

    let comment = WallComment {
        id: id.clone(),
        author_id: auth.id.clone(),
        text: trimmed.clone(),
        created_at,
        likes: 0,
        liked_by_me: false,
        parent_id: resolved_parent_id.clone(),
        reply_to_id: resolved_reply_to_id.clone(),
    };

    state.hub.broadcast_all(&WsServerEvent::CommentCreated {
        post_id: post_id.clone(),
        comment: comment.clone(),
    });

    let excerpt = truncate_excerpt(&trimmed, 96);
    let mut notified: HashSet<String> = HashSet::new();
    if let Some(ref reply_id) = resolved_reply_to_id {
        if let Ok(Some(reply_author)) = sqlx::query_scalar::<_, String>(
            "SELECT author_id FROM wall_comments WHERE id = $1",
        )
        .bind(reply_id)
        .fetch_optional(&state.db)
        .await
        {
            emit_notification(
                &state,
                &reply_author,
                &auth.id,
                "comment_reply",
                Some(&post_id),
                Some(&id),
                excerpt.clone(),
            )
            .await;
            notified.insert(reply_author);
        }
    }
    if !notified.contains(&post_author_id) {
        emit_notification(
            &state,
            &post_author_id,
            &auth.id,
            "comment",
            Some(&post_id),
            Some(&id),
            excerpt,
        )
        .await;
        notified.insert(post_author_id);
    }
    notify_mentions(&state, &auth.id, &trimmed, &post_id, Some(&id), &notified).await;

    Ok(Json(comment))
}

pub async fn toggle_comment_like(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(comment_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted =
        sqlx::query("DELETE FROM wall_comment_likes WHERE comment_id = $1 AND user_id = $2")
            .bind(&comment_id)
            .bind(&auth.id)
            .execute(&state.db)
            .await?;

    let liked = if deleted.rows_affected() > 0 {
        false
    } else {
        sqlx::query(
            "INSERT INTO wall_comment_likes (comment_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(&comment_id)
        .bind(&auth.id)
        .execute(&state.db)
        .await?;
        true
    };

    let likes: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM wall_comment_likes WHERE comment_id = $1")
            .bind(&comment_id)
            .fetch_one(&state.db)
            .await?;

    if let Ok(Some((post_id, comment_author_id, comment_text))) =
        sqlx::query_as::<_, (String, String, String)>(
            "SELECT post_id, author_id, text FROM wall_comments WHERE id = $1",
        )
        .bind(&comment_id)
        .fetch_optional(&state.db)
        .await
    {
        if liked {
            emit_notification(
                &state,
                &comment_author_id,
                &auth.id,
                "comment_like",
                Some(&post_id),
                Some(&comment_id),
                truncate_excerpt(&comment_text, 72),
            )
            .await;
        }
        state.hub.broadcast_all(&WsServerEvent::CommentLiked {
            post_id,
            comment_id,
            likes,
            actor_id: auth.id,
            liked,
        });
    }

    Ok(Json(json!({ "likedByMe": liked, "likes": likes })))
}

pub async fn delete_post_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(comment_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let post_id = sqlx::query_scalar::<_, String>(
        r#"
        DELETE FROM wall_comments wc
        USING wall_posts wp
        WHERE wc.id = $1
          AND wp.id = wc.post_id
          AND (wc.author_id = $2 OR wp.author_id = $2 OR wp.wall_owner_id = $2)
        RETURNING wc.post_id
        "#,
    )
    .bind(&comment_id)
    .bind(&auth.id)
    .fetch_optional(&state.db)
    .await?;

    if let Some(post_id) = post_id {
        state.hub.broadcast_all(&WsServerEvent::CommentDeleted {
            post_id,
            comment_id,
        });
    }

    Ok(Json(json!({ "ok": true })))
}

// ---------- Media & Video Uploads (up to 100 MB, S3 presigned + fallback) ----------

fn media_ext_for_mime(mime: &str) -> Option<&'static str> {
    let base = mime.split(';').next().unwrap_or(mime).trim().to_ascii_lowercase();
    match base.as_str() {
        "video/mp4" => Some("mp4"),
        "video/webm" => Some("webm"),
        "video/quicktime" => Some("mov"),
        "image/png" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/webp" => Some("webp"),
        "image/gif" => Some("gif"),
        "audio/webm" => Some("webm"),
        "audio/ogg" => Some("ogg"),
        "audio/mp4" | "audio/x-m4a" | "audio/m4a" => Some("m4a"),
        "audio/mpeg" | "audio/mp3" => Some("mp3"),
        "audio/wav" | "audio/x-wav" => Some("wav"),
        "audio/aac" => Some("aac"),
        _ => None,
    }
}

fn validate_media_key(raw: &str) -> Result<String, ApiError> {
    let clean = raw.trim().trim_start_matches('/');
    if !clean.starts_with("media/") || clean.contains("..") || clean.len() > 256 {
        return Err(ApiError::BadRequest("Invalid media key".into()));
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-'))
    {
        return Err(ApiError::BadRequest("Invalid media key characters".into()));
    }
    Ok(clean.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresignMediaRequest {
    pub content_type: String,
    pub size_bytes: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresignMediaResponse {
    pub key: String,
    pub upload_url: String,
    pub media_url: String,
}

pub async fn presign_media_upload(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PresignMediaRequest>,
) -> ApiResult<Json<PresignMediaResponse>> {
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::Internal("Media storage is not configured".into()))?;

    if req.size_bytes <= 0 || req.size_bytes > MAX_MEDIA_BYTES {
        return Err(ApiError::BadRequest(
            "File size must be between 1 byte and 100 MB".into(),
        ));
    }
    let ext = media_ext_for_mime(&req.content_type).ok_or_else(|| {
        ApiError::BadRequest(
            "Unsupported media format (allowed: MP4, WebM, MOV, PNG, JPEG, WebP, GIF, OGG, M4A, MP3, WAV)".into(),
        )
    })?;

    let key = format!("media/{}/{}.{}", auth.id, uuid::Uuid::new_v4().simple(), ext);
    let upload_url = s3.presign_put_url(&key, 900)?;
    let media_url = format!("/api/v1/media/{key}");

    Ok(Json(PresignMediaResponse {
        key,
        upload_url,
        media_url,
    }))
}

pub async fn upload_media_direct(
    State(state): State<AppState>,
    auth: AuthUser,
    mut multipart: Multipart,
) -> ApiResult<Json<Value>> {
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::Internal("Media storage is not configured".into()))?;

    let mut file_bytes: Option<Vec<u8>> = None;
    let mut content_type = String::new();
    let mut file_name = String::new();

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::BadRequest(format!("Malformed upload: {e}")))?
    {
        if field.name() == Some("file") {
            content_type = field.content_type().unwrap_or("").to_string();
            file_name = field.file_name().unwrap_or("media").to_string();
            let bytes = field
                .bytes()
                .await
                .map_err(|e| ApiError::BadRequest(format!("Failed reading file: {e}")))?;
            if bytes.is_empty() || (bytes.len() as i64) > MAX_MEDIA_BYTES {
                return Err(ApiError::BadRequest(
                    "File size must be between 1 byte and 100 MB".into(),
                ));
            }
            file_bytes = Some(bytes.to_vec());
            break;
        }
    }

    let bytes = file_bytes.ok_or_else(|| ApiError::BadRequest("Missing 'file' field".into()))?;
    let ext = media_ext_for_mime(&content_type).ok_or_else(|| {
        ApiError::BadRequest(
            "Unsupported media format (allowed: MP4, WebM, MOV, PNG, JPEG, WebP, GIF, OGG, M4A, MP3, WAV)".into(),
        )
    })?;

    let key = format!("media/{}/{}.{}", auth.id, uuid::Uuid::new_v4().simple(), ext);
    s3.put_object(&key, &bytes, &content_type).await?;

    Ok(Json(json!({
        "key": key,
        "mediaUrl": format!("/api/v1/media/{key}"),
        "fileName": file_name,
        "contentType": content_type,
        "sizeBytes": bytes.len(),
    })))
}

/// Redirects to a short-lived presigned S3 GET URL so `<video>` range seeking & CDN streaming work natively.
pub async fn serve_media(
    State(state): State<AppState>,
    Path(key): Path<String>,
) -> ApiResult<impl IntoResponse> {
    let s3 = state
        .s3
        .as_ref()
        .ok_or_else(|| ApiError::NotFound("Media storage is not configured".into()))?;

    let clean = validate_media_key(&key)?;
    let presigned = s3.presign_get_url(&clean, None, 3600)?;

    Ok((
        StatusCode::FOUND,
        [
            (header::LOCATION, presigned),
            (header::CACHE_CONTROL, "no-store".to_string()),
        ],
    ))
}

const MAX_WALL_DRAWING_STROKES: usize = 400;
const MAX_WALL_STROKE_POINTS: usize = 1500;
const MAX_WALL_TOTAL_POINTS: usize = 25_000;

fn is_valid_wall_stroke_color(color: &str) -> bool {
    if matches!(color, "ink" | "accent") {
        return true;
    }
    let bytes = color.as_bytes();
    bytes.len() == 7
        && bytes[0] == b'#'
        && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

fn validate_wall_drawing_strokes(strokes: &[WallDrawingStroke]) -> Result<(), ApiError> {
    if strokes.len() > MAX_WALL_DRAWING_STROKES {
        return Err(ApiError::BadRequest("Too many wall drawing strokes".into()));
    }
    let mut total_points: usize = 0;
    for stroke in strokes {
        if stroke.id.is_empty() || stroke.id.len() > 64 {
            return Err(ApiError::BadRequest("Invalid stroke id".into()));
        }
        if !is_valid_wall_stroke_color(&stroke.color) {
            return Err(ApiError::BadRequest("Invalid stroke color".into()));
        }
        if !stroke.size.is_finite() || !(2.0..=32.0).contains(&stroke.size) {
            return Err(ApiError::BadRequest("Invalid stroke size".into()));
        }
        if let Some(opacity) = stroke.opacity {
            if !opacity.is_finite() || !(0.15..=1.0).contains(&opacity) {
                return Err(ApiError::BadRequest("Invalid stroke opacity".into()));
            }
        }
        if stroke.points.len() < 2
            || stroke.points.len() % 2 != 0
            || stroke.points.len() > MAX_WALL_STROKE_POINTS * 2
        {
            return Err(ApiError::BadRequest("Invalid stroke points".into()));
        }
        total_points += stroke.points.len() / 2;
        if total_points > MAX_WALL_TOTAL_POINTS {
            return Err(ApiError::BadRequest("Wall drawing exceeds point limit".into()));
        }
        for pair in stroke.points.chunks_exact(2) {
            let (x, y) = (pair[0], pair[1]);
            if !x.is_finite()
                || !y.is_finite()
                || !(-2000.0..=2840.0).contains(&x)
                || !(-64.0..=100_000.0).contains(&y)
            {
                return Err(ApiError::BadRequest("Stroke point out of wall bounds".into()));
            }
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateWallDrawingRequest {
    pub strokes: Vec<WallDrawingStroke>,
}

pub async fn update_my_wall_drawing(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpdateWallDrawingRequest>,
) -> ApiResult<Json<Value>> {
    validate_wall_drawing_strokes(&req.strokes)?;

    if req.strokes.is_empty() {
        sqlx::query("DELETE FROM wall_drawings WHERE user_id = $1")
            .bind(&auth.id)
            .execute(&state.db)
            .await?;
    } else {
        sqlx::query(
            r#"
            INSERT INTO wall_drawings (user_id, strokes, updated_at)
            VALUES ($1, $2, NOW())
            ON CONFLICT (user_id)
            DO UPDATE SET strokes = EXCLUDED.strokes, updated_at = NOW()
            "#,
        )
        .bind(&auth.id)
        .bind(sqlx::types::Json(&req.strokes))
        .execute(&state.db)
        .await?;
    }

    state.hub.broadcast_all(&WsServerEvent::WallDrawingUpdated {
        player_id: auth.id,
        strokes: req.strokes,
    });

    Ok(Json(json!({ "ok": true })))
}

pub async fn get_player_wall_drawing(
    State(state): State<AppState>,
    _auth: AuthUser,
    Path(player_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let row = sqlx::query_scalar::<_, Value>(
        "SELECT strokes FROM wall_drawings WHERE user_id = $1",
    )
    .bind(&player_id)
    .fetch_optional(&state.db)
    .await?;

    let strokes: Vec<WallDrawingStroke> = row
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();

    Ok(Json(json!({ "strokes": strokes })))
}
