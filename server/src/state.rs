use std::{collections::HashSet, sync::Arc};

use chrono::{DateTime, Utc};
use dashmap::DashMap;
use sqlx::PgPool;
use tokio::sync::mpsc;

use crate::{config::Config, models::WsServerEvent, s3::S3Client};

#[derive(Clone, Debug)]
pub struct LivePresence {
    pub status: String,
    pub playing_pack_id: Option<String>,
    pub playing_label: Option<String>,
    pub updated_at: DateTime<Utc>,
}

pub struct ClientSession {
    pub session_id: String,
    pub tx: mpsc::UnboundedSender<String>,
    /// Normalized Minecraft UUIDs this session (Companion mod) wants real-time cosmetic updates for
    pub subscribed_uuids: HashSet<String>,
}

pub struct RealtimeHub {
    /// user_id -> list of active WS sessions (supports launcher + Companion mod simultaneously!)
    pub sessions: DashMap<String, Vec<ClientSession>>,
    /// user_id -> live presence
    pub presence: DashMap<String, LivePresence>,
}

impl RealtimeHub {
    pub fn new() -> Self {
        Self {
            sessions: DashMap::new(),
            presence: DashMap::new(),
        }
    }

    pub fn add_session(&self, user_id: &str, session: ClientSession) -> bool {
        let mut entry = self.sessions.entry(user_id.to_string()).or_default();
        let was_empty = entry.is_empty();
        entry.push(session);
        was_empty
    }

    pub fn remove_session(&self, user_id: &str, session_id: &str) -> bool {
        let mut became_empty = false;
        if let Some(mut entry) = self.sessions.get_mut(user_id) {
            entry.retain(|s| s.session_id != session_id);
            if entry.is_empty() {
                became_empty = true;
            }
        }
        if became_empty {
            self.sessions.remove(user_id);
            self.presence.remove(user_id);
        }
        became_empty
    }

    pub fn set_subscribed_uuids(&self, user_id: &str, session_id: &str, uuids: HashSet<String>) {
        if let Some(mut entry) = self.sessions.get_mut(user_id) {
            if let Some(s) = entry.iter_mut().find(|s| s.session_id == session_id) {
                s.subscribed_uuids = uuids;
            }
        }
    }

    pub fn set_presence(
        &self,
        user_id: &str,
        status: String,
        playing_pack_id: Option<String>,
        playing_label: Option<String>,
    ) -> LivePresence {
        let lp = LivePresence {
            status,
            playing_pack_id,
            playing_label,
            updated_at: Utc::now(),
        };
        self.presence.insert(user_id.to_string(), lp.clone());
        lp
    }

    pub fn get_presence(&self, user_id: &str) -> Option<LivePresence> {
        self.presence.get(user_id).map(|v| v.clone())
    }

    pub fn send_to_user(&self, user_id: &str, event: &WsServerEvent) {
        let Ok(payload) = serde_json::to_string(event) else {
            return;
        };
        if let Some(sessions) = self.sessions.get(user_id) {
            for s in sessions.iter() {
                let _ = s.tx.send(payload.clone());
            }
        }
    }

    pub fn send_to_users(&self, user_ids: &[String], event: &WsServerEvent) {
        let Ok(payload) = serde_json::to_string(event) else {
            return;
        };
        for uid in user_ids {
            if let Some(sessions) = self.sessions.get(uid) {
                for s in sessions.iter() {
                    let _ = s.tx.send(payload.clone());
                }
            }
        }
    }

    pub fn broadcast_all(&self, event: &WsServerEvent) {
        let Ok(payload) = serde_json::to_string(event) else {
            return;
        };
        for entry in self.sessions.iter() {
            for s in entry.value().iter() {
                let _ = s.tx.send(payload.clone());
            }
        }
    }

    /// Broadcasts an accessory change to all Companion mod / launcher sessions subscribed to `target_uuid`
    /// as well as the player's own sessions.
    pub fn broadcast_accessory_update(
        &self,
        owner_id: &str,
        normalized_uuid: &str,
        event: &WsServerEvent,
    ) {
        let Ok(payload) = serde_json::to_string(event) else {
            return;
        };
        for entry in self.sessions.iter() {
            let uid = entry.key();
            for s in entry.value().iter() {
                if uid == owner_id || s.subscribed_uuids.contains(normalized_uuid) {
                    let _ = s.tx.send(payload.clone());
                }
            }
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub config: Arc<Config>,
    pub http: reqwest::Client,
    pub s3: Option<Arc<S3Client>>,
    pub hub: Arc<RealtimeHub>,
}
