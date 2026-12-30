use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedModItem {
    pub name: String,
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedModpack {
    pub id: String,
    pub owner_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_instance_id: Option<String>,
    pub name: String,
    pub description: String,
    pub mc_version: String,
    pub loader: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loader_version: Option<String>,
    pub icon_accent: String,
    pub icon_data: Option<String>,
    pub revision: String,
    pub updated_at: DateTime<Utc>,
    pub changelog: String,
    pub visibility: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allowed_friend_ids: Option<Vec<String>>,
    pub mod_count: i32,
    pub mods: Vec<SharedModItem>,
    #[serde(default)]
    pub resourcepacks: Vec<SharedModItem>,
    #[serde(default)]
    pub shaderpacks: Vec<SharedModItem>,
    pub likes: i64,
    pub liked_by_me: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mrpack_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaVideo {
    pub url: String,
    #[serde(default)]
    pub file_name: String,
    #[serde(default)]
    pub mime_type: String,
    #[serde(default)]
    pub size_bytes: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_sec: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaVoice {
    pub url: String,
    #[serde(default)]
    pub file_name: String,
    #[serde(default)]
    pub mime_type: String,
    #[serde(default)]
    pub size_bytes: i64,
    #[serde(default)]
    pub duration_sec: f64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waveform: Vec<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transcript: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transcript_lang: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallComment {
    pub id: String,
    pub author_id: String,
    pub text: String,
    pub created_at: DateTime<Utc>,
    #[serde(default)]
    pub likes: i64,
    #[serde(default)]
    pub liked_by_me: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallPostImage {
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallPosition {
    /// Fraction of horizontal space left after subtracting the visual card width.
    pub x: f64,
    /// Offset from the start of the wall, in canonical stage pixels.
    pub y: u32,
    /// Optional per-card scale multiplier (0.5..=1.5, default 1.0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<f64>,
    /// Optional per-card tilt angle in degrees (-25.0..=25.0, default 0.0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotate: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallDrawingStroke {
    pub id: String,
    pub color: String,
    pub size: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    pub points: Vec<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallPost {
    pub id: String,
    pub position: Option<WallPosition>,
    pub author_id: String,
    pub wall_owner_id: String,
    pub created_at: DateTime<Utc>,
    pub text: String,
    pub formatted_html: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edited: Option<bool>,
    pub images: Vec<WallPostImage>,
    #[serde(default)]
    pub videos: Vec<MediaVideo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attached_pack_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repost_of_id: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<String>,
    #[serde(default)]
    pub repost_count: i64,
    #[serde(default)]
    pub reposted_by_me: bool,
    #[serde(default)]
    pub bookmarked_by_me: bool,
    pub likes: i64,
    pub liked_by_me: bool,
    pub comments: Vec<WallComment>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialNotification {
    pub id: String,
    pub actor_id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub excerpt: Option<String>,
    pub read: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerProfile {
    pub id: String,
    pub username: String,
    pub uuid: String,
    pub bio: String,
    pub accent_color: String,
    pub skin_head_data: String,
    pub custom_avatar_data: Option<String>,
    pub banner_data: Option<String>,
    pub banner_preset: String,
    pub presence: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playing_pack_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playing_label: Option<String>,
    pub last_seen_at: DateTime<Utc>,
    pub playtime_hours: f64,
    pub friends_count: i64,
    #[serde(default)]
    pub mutual_friend_ids: Vec<String>,
    pub joined_at: DateTime<Utc>,
    pub is_favorite: bool,
    pub is_muted: bool,
    pub relation: String,
    #[serde(default)]
    pub is_following: bool,
    #[serde(default)]
    pub is_followed_by: bool,
    #[serde(default)]
    pub followers_count: i64,
    #[serde(default)]
    pub following_count: i64,
    #[serde(default)]
    pub is_hidden: bool,
    #[serde(default)]
    pub is_blocked: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectMessage {
    pub id: String,
    pub peer_id: String,
    pub sender_id: String,
    pub text: String,
    pub created_at: DateTime<Utc>,
    pub read: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edited: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forwarded_from_username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shared_pack_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shared_post_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_meta: Option<MediaVideo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub voice_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub voice_meta: Option<MediaVoice>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MyProfileSettings {
    pub bio: String,
    pub accent_color: String,
    pub custom_avatar_data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_preset_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_color: Option<String>,
    pub banner_data: Option<String>,
    pub banner_preset: String,
    pub presence: String,
    pub allow_messages_from: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Accessory {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub author_id: Option<String>,
    pub slot: String,
    pub model_url: String,
    pub texture_url: String,
    pub preview_url: Option<String>,
    pub sha256: String,
    pub is_public: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EquippedAccessory {
    pub slot: String,
    pub accessory: Accessory,
    pub config: Value,
    pub updated_at: DateTime<Utc>,
}

/// Content-addressed remote Blockbench asset referenced in a live multiplayer avatar loadout.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedRemoteAsset {
    pub id: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub slot: String,
    #[serde(default)]
    pub name: String,
    pub model_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manifest_url: Option<String>,
    #[serde(default)]
    pub sha256: String,
}

/// Live per-player avatar & cosmetics loadout synchronized over Rift WS relay.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveAvatarLoadout {
    pub player_id: String,
    pub uuid: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_sha256: Option<String>,
    #[serde(default)]
    pub cosmetic_ids: Vec<String>,
    #[serde(default)]
    pub remote_assets: Vec<SyncedRemoteAsset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vanilla_mask_bits: Option<i32>,
    pub updated_at_ms: i64,
}

/// Live per-player emote state (including beat-sync timestamps and TF2-style paired emote status).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveEmoteState {
    pub player_id: String,
    pub uuid: String,
    pub emote_id: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub started_at_ms: i64,
    #[serde(default)]
    pub looping: bool,
    #[serde(default)]
    pub sync_phase: bool,
    #[serde(default)]
    pub interactive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interact_label: Option<String>,
    #[serde(default)]
    pub interact_distance: f32,
    #[serde(default)]
    pub waiting_for_partner: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub partner_uuid: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pair_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pair_role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pair_start_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pair_seed: Option<u64>,
}

/// Snapshot entry for one nearby Rift Companion player returned immediately upon UUID subscription.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionPlayerState {
    pub uuid: String,
    pub player_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loadout: Option<LiveAvatarLoadout>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emote: Option<LiveEmoteState>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeSummary {
    pub id: String,
    pub username: String,
    pub uuid: String,
    pub skin_head_data: String,
    pub joined_at: DateTime<Utc>,
    pub playtime_hours: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapResponse {
    pub me: MeSummary,
    pub my_profile: MyProfileSettings,
    pub players: Vec<PlayerProfile>,
    pub packs: Vec<SharedModpack>,
    pub posts: Vec<WallPost>,
    #[serde(default)]
    pub wall_drawings: std::collections::HashMap<String, Vec<WallDrawingStroke>>,
    pub messages: Vec<DirectMessage>,
    pub pinned_message_by_peer: std::collections::HashMap<String, String>,
    pub equipped_accessories: Vec<EquippedAccessory>,
    #[serde(default)]
    pub notifications: Vec<SocialNotification>,
    #[serde(default)]
    pub unread_notifications_count: i64,
    #[serde(default)]
    pub bookmarked_post_ids: Vec<String>,
    #[serde(default)]
    pub hidden_author_ids: Vec<String>,
    #[serde(default)]
    pub blocked_user_ids: Vec<String>,
}

/// Server-to-client WebSocket event envelope
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", content = "payload")]
pub enum WsServerEvent {
    #[serde(rename = "presence:changed")]
    PresenceChanged {
        #[serde(rename = "playerId")]
        player_id: String,
        presence: String,
        #[serde(rename = "playingPackId")]
        playing_pack_id: Option<String>,
        #[serde(rename = "playingLabel")]
        playing_label: Option<String>,
        #[serde(rename = "lastSeenAt")]
        last_seen_at: DateTime<Utc>,
    },
    #[serde(rename = "message:new")]
    MessageNew(DirectMessage),
    #[serde(rename = "message:updated")]
    MessageUpdated {
        id: String,
        #[serde(rename = "peerId")]
        peer_id: String,
        text: String,
    },
    #[serde(rename = "message:deleted")]
    MessageDeleted {
        id: String,
        #[serde(rename = "peerId")]
        peer_id: String,
    },
    #[serde(rename = "message:read")]
    MessageRead {
        #[serde(rename = "peerId")]
        peer_id: String,
    },
    #[serde(rename = "message:pinned")]
    MessagePinned {
        #[serde(rename = "peerId")]
        peer_id: String,
        #[serde(rename = "messageId")]
        message_id: Option<String>,
    },
    #[serde(rename = "typing")]
    Typing {
        #[serde(rename = "peerId")]
        peer_id: String,
        #[serde(rename = "isTyping")]
        is_typing: bool,
    },
    #[serde(rename = "friend:updated")]
    FriendUpdated {
        #[serde(rename = "playerId")]
        player_id: String,
        relation: String,
    },
    #[serde(rename = "profile:updated")]
    ProfileUpdated {
        #[serde(rename = "playerId")]
        player_id: String,
        bio: String,
        #[serde(rename = "skinHeadData")]
        skin_head_data: String,
        #[serde(rename = "customAvatarData")]
        custom_avatar_data: Option<String>,
        #[serde(rename = "bannerData")]
        banner_data: Option<String>,
        #[serde(rename = "bannerPreset")]
        banner_preset: String,
    },
    #[serde(rename = "accessories:updated")]
    AccessoriesUpdated {
        #[serde(rename = "playerId")]
        player_id: String,
        uuid: String,
        equipped: Vec<EquippedAccessory>,
    },
    #[serde(rename = "companion:players_state")]
    CompanionPlayersState {
        #[serde(rename = "serverTimeMs")]
        server_time_ms: i64,
        players: Vec<CompanionPlayerState>,
    },
    #[serde(rename = "companion:loadout_updated")]
    CompanionLoadoutUpdated {
        #[serde(rename = "playerId")]
        player_id: String,
        uuid: String,
        loadout: LiveAvatarLoadout,
    },
    #[serde(rename = "companion:emote_started")]
    CompanionEmoteStarted {
        #[serde(rename = "playerId")]
        player_id: String,
        uuid: String,
        emote: LiveEmoteState,
        #[serde(rename = "serverTimeMs")]
        server_time_ms: i64,
    },
    #[serde(rename = "companion:emote_stopped")]
    CompanionEmoteStopped {
        #[serde(rename = "playerId")]
        player_id: String,
        uuid: String,
        #[serde(rename = "pairSessionId", skip_serializing_if = "Option::is_none")]
        pair_session_id: Option<String>,
    },
    #[serde(rename = "companion:emote_pair_start")]
    CompanionEmotePairStart {
        #[serde(rename = "sessionId")]
        session_id: String,
        #[serde(rename = "emoteId")]
        emote_id: String,
        #[serde(rename = "initiatorUuid")]
        initiator_uuid: String,
        #[serde(rename = "partnerUuid")]
        partner_uuid: String,
        #[serde(rename = "startAtMs")]
        start_at_ms: i64,
        seed: u64,
        distance: f32,
        #[serde(rename = "serverTimeMs")]
        server_time_ms: i64,
    },
    #[serde(rename = "pack:shared")]
    PackShared(SharedModpack),
    #[serde(rename = "post:created")]
    PostCreated(WallPost),
    #[serde(rename = "post:moved")]
    PostMoved {
        #[serde(rename = "postId")]
        post_id: String,
        position: Option<WallPosition>,
    },
    #[serde(rename = "wall:drawing_updated")]
    WallDrawingUpdated {
        #[serde(rename = "playerId")]
        player_id: String,
        strokes: Vec<WallDrawingStroke>,
    },
    #[serde(rename = "post:updated")]
    PostUpdated {
        #[serde(rename = "postId")]
        post_id: String,
        text: String,
        #[serde(rename = "formattedHtml")]
        formatted_html: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        images: Option<Vec<WallPostImage>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        videos: Option<Vec<MediaVideo>>,
    },
    #[serde(rename = "post:deleted")]
    PostDeleted {
        #[serde(rename = "postId")]
        post_id: String,
    },
    #[serde(rename = "post:liked")]
    PostLiked {
        #[serde(rename = "postId")]
        post_id: String,
        likes: i64,
        #[serde(rename = "actorId")]
        actor_id: String,
        liked: bool,
    },
    #[serde(rename = "comment:created")]
    CommentCreated {
        #[serde(rename = "postId")]
        post_id: String,
        comment: WallComment,
    },
    #[serde(rename = "comment:liked")]
    CommentLiked {
        #[serde(rename = "postId")]
        post_id: String,
        #[serde(rename = "commentId")]
        comment_id: String,
        likes: i64,
        #[serde(rename = "actorId")]
        actor_id: String,
        liked: bool,
    },
    #[serde(rename = "comment:deleted")]
    CommentDeleted {
        #[serde(rename = "postId")]
        post_id: String,
        #[serde(rename = "commentId")]
        comment_id: String,
    },
    #[serde(rename = "post:pinned")]
    PostPinned {
        #[serde(rename = "postId")]
        post_id: String,
        #[serde(rename = "wallOwnerId")]
        wall_owner_id: String,
        pinned: bool,
    },
    #[serde(rename = "post:reposted")]
    PostReposted {
        #[serde(rename = "postId")]
        post_id: String,
        #[serde(rename = "repostCount")]
        repost_count: i64,
        #[serde(rename = "actorId")]
        actor_id: String,
        reposted: bool,
    },
    #[serde(rename = "follow:updated")]
    FollowUpdated {
        #[serde(rename = "playerId")]
        player_id: String,
        #[serde(rename = "followersCount")]
        followers_count: i64,
        following: bool,
    },
    #[serde(rename = "notification:new")]
    NotificationNew(SocialNotification),
    #[serde(rename = "notification:read")]
    NotificationRead {
        #[serde(rename = "notificationIds")]
        notification_ids: Option<Vec<String>>,
    },
    #[serde(rename = "pong")]
    Pong {},
}

/// Client-to-server WebSocket event envelope
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", content = "payload")]
pub enum WsClientEvent {
    #[serde(rename = "ping")]
    Ping {},
    #[serde(rename = "typing")]
    Typing {
        #[serde(rename = "peerId")]
        peer_id: String,
        #[serde(rename = "isTyping")]
        is_typing: bool,
    },
    #[serde(rename = "presence:update")]
    PresenceUpdate {
        presence: String,
        #[serde(rename = "playingPackId")]
        playing_pack_id: Option<String>,
        #[serde(rename = "playingLabel")]
        playing_label: Option<String>,
    },
    /// Used by Rift Companion mod to subscribe to real-time cosmetic/emote changes for nearby Minecraft UUIDs
    #[serde(rename = "companion:subscribe_uuids")]
    CompanionSubscribeUuids { uuids: Vec<String> },
    /// Broadcast local player's active avatar model & equipped cosmetics to nearby subscribers
    #[serde(rename = "companion:loadout_update")]
    CompanionLoadoutUpdate {
        #[serde(default, rename = "avatarId")]
        avatar_id: Option<String>,
        #[serde(default, rename = "avatarUrl")]
        avatar_url: Option<String>,
        #[serde(default, rename = "avatarSha256")]
        avatar_sha256: Option<String>,
        #[serde(default, rename = "cosmeticIds")]
        cosmetic_ids: Vec<String>,
        #[serde(default, rename = "remoteAssets")]
        remote_assets: Vec<SyncedRemoteAsset>,
        #[serde(default, rename = "vanillaMaskBits")]
        vanilla_mask_bits: Option<i32>,
    },
    /// Broadcast emote start (with optional beat-sync and TF2-style interactive waiting stance)
    #[serde(rename = "companion:emote_play")]
    CompanionEmotePlay {
        #[serde(rename = "emoteId")]
        emote_id: String,
        #[serde(default)]
        tags: Vec<String>,
        #[serde(default)]
        looping: bool,
        #[serde(default, rename = "syncPhase")]
        sync_phase: bool,
        #[serde(default)]
        interactive: bool,
        #[serde(default, rename = "interactLabel")]
        interact_label: Option<String>,
        #[serde(default, rename = "interactDistance")]
        interact_distance: f32,
    },
    /// Broadcast emote cancellation/completion
    #[serde(rename = "companion:emote_stop")]
    CompanionEmoteStop {},
    /// Request to join another player's waiting interactive emote (server acts as atomic arbiter)
    #[serde(rename = "companion:emote_interact")]
    CompanionEmoteInteract {
        #[serde(rename = "targetUuid")]
        target_uuid: String,
    },
}
