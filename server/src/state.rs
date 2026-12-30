use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
};

use chrono::{DateTime, Utc};
use dashmap::DashMap;
use sqlx::PgPool;
use tokio::sync::mpsc;

use crate::{
    config::Config,
    models::{CompanionPlayerState, LiveAvatarLoadout, LiveEmoteState, WsServerEvent},
    s3::S3Client,
};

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
    /// Normalized Minecraft UUIDs this session (Companion mod) wants real-time cosmetic/emote updates for
    pub subscribed_uuids: HashSet<String>,
}

/// Result of an atomic TF2-style paired emote handshake arbitrated by the Rift server.
#[derive(Clone, Debug)]
pub struct PairedEmoteStart {
    pub session_id: String,
    pub emote_id: String,
    pub initiator_id: String,
    pub initiator_uuid: String,
    pub partner_id: String,
    pub partner_uuid: String,
    pub start_at_ms: i64,
    pub seed: u64,
    pub distance: f32,
    pub server_time_ms: i64,
}

pub struct RealtimeHub {
    /// user_id -> list of active WS sessions (supports launcher + Companion mod simultaneously!)
    pub sessions: DashMap<String, Vec<ClientSession>>,
    /// user_id -> live presence
    pub presence: DashMap<String, LivePresence>,
    /// normalized Minecraft UUID -> live avatar & cosmetics loadout
    pub avatar_loadouts: DashMap<String, LiveAvatarLoadout>,
    /// normalized Minecraft UUID -> live emote state (guarded by Mutex for atomic pair arbitration)
    pub active_emotes: Mutex<HashMap<String, LiveEmoteState>>,
}

impl RealtimeHub {
    pub fn new() -> Self {
        Self {
            sessions: DashMap::new(),
            presence: DashMap::new(),
            avatar_loadouts: DashMap::new(),
            active_emotes: Mutex::new(HashMap::new()),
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
        self.broadcast_to_uuid_subscribers(&[normalized_uuid], &[owner_id], event);
    }

    /// Broadcasts a Companion realtime event to every session owned by any user in `owner_ids`
    /// OR subscribed to any UUID in `normalized_uuids`, delivering at most once per session.
    pub fn broadcast_to_uuid_subscribers(
        &self,
        normalized_uuids: &[&str],
        owner_ids: &[&str],
        event: &WsServerEvent,
    ) {
        let Ok(payload) = serde_json::to_string(event) else {
            return;
        };
        for entry in self.sessions.iter() {
            let uid = entry.key().as_str();
            let is_owner = owner_ids.contains(&uid);
            for s in entry.value().iter() {
                if is_owner
                    || normalized_uuids
                        .iter()
                        .any(|u| !u.is_empty() && s.subscribed_uuids.contains(*u))
                {
                    let _ = s.tx.send(payload.clone());
                }
            }
        }
    }

    /// Updates a player's live avatar loadout and returns it for broadcasting.
    pub fn set_avatar_loadout(&self, loadout: LiveAvatarLoadout) {
        self.avatar_loadouts.insert(loadout.uuid.clone(), loadout);
    }

    /// Collects current live loadouts & active emotes for a set of subscribed normalized UUIDs.
    pub fn snapshot_for_uuids(&self, uuids: &HashSet<String>) -> Vec<CompanionPlayerState> {
        let emotes_guard = self.active_emotes.lock().ok();
        let mut out = Vec::new();
        for u in uuids {
            let loadout = self.avatar_loadouts.get(u).map(|v| v.clone());
            let emote = emotes_guard.as_ref().and_then(|m| m.get(u).cloned());
            if loadout.is_none() && emote.is_none() {
                continue;
            }
            let player_id = loadout
                .as_ref()
                .map(|l| l.player_id.clone())
                .or_else(|| emote.as_ref().map(|e| e.player_id.clone()))
                .unwrap_or_default();
            out.push(CompanionPlayerState {
                uuid: u.clone(),
                player_id,
                loadout,
                emote,
            });
        }
        out
    }

    /// Starts (or replaces) a player's active emote. Returns any previously paired partner UUID
    /// and pair session ID if starting this emote broke an existing pair.
    pub fn set_active_emote(
        &self,
        emote: LiveEmoteState,
    ) -> Option<(String, String, String)> {
        let Ok(mut guard) = self.active_emotes.lock() else {
            return None;
        };
        let broken_partner = Self::detach_existing_pair(&mut guard, &emote.uuid);
        guard.insert(emote.uuid.clone(), emote);
        broken_partner
    }

    /// Clears a player's active emote. Returns `(pair_session_id, partner_info)` if it was paired.
    pub fn clear_active_emote(
        &self,
        normalized_uuid: &str,
    ) -> (bool, Option<String>, Option<(String, String)>) {
        let Ok(mut guard) = self.active_emotes.lock() else {
            return (false, None, None);
        };
        let Some(prev) = guard.remove(normalized_uuid) else {
            return (false, None, None);
        };
        let pair_sid = prev.pair_session_id.clone();
        let partner = if let (Some(sid), Some(p_uuid)) = (&prev.pair_session_id, &prev.partner_uuid)
        {
            if let Some(p_state) = guard.get(p_uuid) {
                if p_state.pair_session_id.as_deref() == Some(sid.as_str()) {
                    let p_id = p_state.player_id.clone();
                    guard.remove(p_uuid);
                    Some((p_id, p_uuid.clone()))
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };
        (true, pair_sid, partner)
    }

    fn detach_existing_pair(
        guard: &mut HashMap<String, LiveEmoteState>,
        uuid: &str,
    ) -> Option<(String, String, String)> {
        let prev = guard.get(uuid)?;
        let sid = prev.pair_session_id.clone()?;
        let p_uuid = prev.partner_uuid.clone()?;
        if let Some(p_state) = guard.get(&p_uuid) {
            if p_state.pair_session_id.as_deref() == Some(sid.as_str()) {
                let p_id = p_state.player_id.clone();
                guard.remove(&p_uuid);
                return Some((p_id, p_uuid, sid));
            }
        }
        None
    }

    /// Atomic TF2-style paired emote arbiter:
    /// succeeds ONLY if `target_uuid` is currently in an interactive `waiting_for_partner` emote
    /// and has not yet been paired with anyone else.
    pub fn try_start_pair(
        &self,
        partner_id: &str,
        partner_uuid: &str,
        target_uuid: &str,
    ) -> Option<PairedEmoteStart> {
        if partner_uuid.is_empty() || target_uuid.is_empty() || partner_uuid == target_uuid {
            return None;
        }
        let Ok(mut guard) = self.active_emotes.lock() else {
            return None;
        };

        let target = guard.get(target_uuid)?;
        if !target.interactive || !target.waiting_for_partner || target.partner_uuid.is_some() {
            return None;
        }

        let initiator_id = target.player_id.clone();
        let initiator_uuid = target.uuid.clone();
        let emote_id = target.emote_id.clone();
        let tags = target.tags.clone();
        let interact_label = target.interact_label.clone();
        let distance = if target.interact_distance > 0.25 && target.interact_distance <= 3.0 {
            target.interact_distance
        } else {
            1.35
        };

        // Detach any old pair the partner may have been in
        let _ = Self::detach_existing_pair(&mut guard, partner_uuid);

        let now_ms = Utc::now().timestamp_millis();
        let start_at_ms = now_ms + 120;
        let session_id = format!("pair_{}", uuid::Uuid::new_v4().simple());
        let seed_uuid = uuid::Uuid::new_v4();
        let seed = u64::from_le_bytes(seed_uuid.as_bytes()[0..8].try_into().unwrap_or([0; 8]));

        // Update initiator state
        if let Some(init_mut) = guard.get_mut(&initiator_uuid) {
            init_mut.waiting_for_partner = false;
            init_mut.partner_uuid = Some(partner_uuid.to_string());
            init_mut.pair_session_id = Some(session_id.clone());
            init_mut.pair_role = Some("initiator".to_string());
            init_mut.pair_start_at_ms = Some(start_at_ms);
            init_mut.pair_seed = Some(seed);
            init_mut.started_at_ms = start_at_ms;
        }

        // Insert partner state
        guard.insert(
            partner_uuid.to_string(),
            LiveEmoteState {
                player_id: partner_id.to_string(),
                uuid: partner_uuid.to_string(),
                emote_id: emote_id.clone(),
                tags,
                started_at_ms: start_at_ms,
                looping: false,
                sync_phase: false,
                interactive: true,
                interact_label,
                interact_distance: distance,
                waiting_for_partner: false,
                partner_uuid: Some(initiator_uuid.clone()),
                pair_session_id: Some(session_id.clone()),
                pair_role: Some("partner".to_string()),
                pair_start_at_ms: Some(start_at_ms),
                pair_seed: Some(seed),
            },
        );

        Some(PairedEmoteStart {
            session_id,
            emote_id,
            initiator_id,
            initiator_uuid,
            partner_id: partner_id.to_string(),
            partner_uuid: partner_uuid.to_string(),
            start_at_ms,
            seed,
            distance,
            server_time_ms: now_ms,
        })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paired_emote_arbiter_is_atomic_and_rejects_second_partner() {
        let hub = RealtimeHub::new();
        let init_uuid = "11111111111111111111111111111111";
        let partner_a = "22222222222222222222222222222222";
        let partner_b = "33333333333333333333333333333333";

        hub.set_active_emote(LiveEmoteState {
            player_id: "u1".into(),
            uuid: init_uuid.into(),
            emote_id: "builtin:high_five".into(),
            tags: vec!["high_five".into(), "interactive".into()],
            started_at_ms: 1000,
            looping: true,
            sync_phase: false,
            interactive: true,
            interact_label: Some("High Five".into()),
            interact_distance: 1.35,
            waiting_for_partner: true,
            partner_uuid: None,
            pair_session_id: None,
            pair_role: None,
            pair_start_at_ms: None,
            pair_seed: None,
        });

        // Self-interact is rejected
        assert!(hub.try_start_pair("u1", init_uuid, init_uuid).is_none());

        // First partner succeeds
        let first = hub.try_start_pair("u2", partner_a, init_uuid).expect("first pair succeeds");
        assert_eq!(first.initiator_uuid, init_uuid);
        assert_eq!(first.partner_uuid, partner_a);
        assert_eq!(first.emote_id, "builtin:high_five");

        // Second partner racing in is rejected cleanly
        assert!(hub.try_start_pair("u3", partner_b, init_uuid).is_none());

        // Stopping initiator clears partner too
        let (existed, sid, partner) = hub.clear_active_emote(init_uuid);
        assert!(existed);
        assert_eq!(sid.as_deref(), Some(first.session_id.as_str()));
        assert_eq!(partner, Some(("u2".into(), partner_a.into())));
    }
}
