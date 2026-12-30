use std::{collections::HashSet, time::Duration};

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::IntoResponse,
};
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::mpsc;

use crate::{
    auth::{normalize_uuid, verify_token, AuthUser},
    error::ApiResult,
    models::{LiveAvatarLoadout, LiveEmoteState, WsClientEvent, WsServerEvent},
    state::{AppState, ClientSession},
};

const SERVER_PING_INTERVAL: Duration = Duration::from_secs(25);
const CLIENT_IDLE_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Deserialize)]
pub struct WsQuery {
    pub token: String,
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<WsQuery>,
    State(state): State<AppState>,
) -> ApiResult<impl IntoResponse> {
    let user = verify_token(&state.config.jwt_secret, &query.token)?;
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state, user)))
}

async fn handle_socket(socket: WebSocket, state: AppState, user: AuthUser) {
    let user_id = user.id;
    let user_uuid = normalize_uuid(&user.uuid);
    let session_id = uuid::Uuid::new_v4().to_string();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    let session_tx = tx.clone();
    let first_session = state.hub.add_session(
        &user_id,
        ClientSession {
            session_id: session_id.clone(),
            tx,
            subscribed_uuids: HashSet::new(),
        },
    );

    if first_session {
        let preferred: String = sqlx::query_scalar(
            "SELECT preferred_presence FROM users WHERE id = $1",
        )
        .bind(&user_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| "online".into());

        let lp = state.hub.set_presence(&user_id, preferred.clone(), None, None);
        broadcast_presence_to_friends(&state, &user_id, &lp.status, None, None).await;
    }

    let (mut ws_sender, mut ws_receiver) = socket.split();

    let send_task = tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(SERVER_PING_INTERVAL);
        ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping_interval.tick().await;
        loop {
            tokio::select! {
                maybe_msg = rx.recv() => {
                    let Some(msg) = maybe_msg else {
                        break;
                    };
                    if ws_sender.send(Message::Text(msg.into())).await.is_err() {
                        break;
                    }
                }
                _ = ping_interval.tick() => {
                    if ws_sender.send(Message::Ping(Vec::new().into())).await.is_err() {
                        break;
                    }
                }
            }
        }
    });

    while let Ok(Some(Ok(frame))) =
        tokio::time::timeout(CLIENT_IDLE_TIMEOUT, ws_receiver.next()).await
    {
        match frame {
            Message::Text(text) => {
                let Ok(event) = serde_json::from_str::<WsClientEvent>(&text) else {
                    continue;
                };
                match event {
                    WsClientEvent::Ping {} => {
                        if let Ok(payload) = serde_json::to_string(&WsServerEvent::Pong {}) {
                            let _ = session_tx.send(payload);
                        }
                    }
                    WsClientEvent::Typing { peer_id, is_typing } => {
                        state.hub.send_to_user(
                            &peer_id,
                            &WsServerEvent::Typing {
                                peer_id: user_id.clone(),
                                is_typing,
                            },
                        );
                    }
                    WsClientEvent::PresenceUpdate {
                        presence,
                        playing_pack_id,
                        playing_label,
                    } => {
                        let status = match presence.as_str() {
                            "in_game" | "online" | "dnd" | "offline" => presence,
                            _ => "online".to_string(),
                        };
                        state.hub.set_presence(
                            &user_id,
                            status.clone(),
                            playing_pack_id.clone(),
                            playing_label.clone(),
                        );
                        broadcast_presence_to_friends(
                            &state,
                            &user_id,
                            &status,
                            playing_pack_id,
                            playing_label,
                        )
                        .await;
                    }
                    WsClientEvent::CompanionSubscribeUuids { uuids } => {
                        let set: HashSet<String> = uuids
                            .into_iter()
                            .take(256)
                            .map(|u| normalize_uuid(&u))
                            .filter(|u| !u.is_empty())
                            .collect();
                        let snapshot = state.hub.snapshot_for_uuids(&set);
                        state.hub.set_subscribed_uuids(&user_id, &session_id, set);

                        let reply = WsServerEvent::CompanionPlayersState {
                            server_time_ms: Utc::now().timestamp_millis(),
                            players: snapshot,
                        };
                        if let Ok(payload) = serde_json::to_string(&reply) {
                            let _ = session_tx.send(payload);
                        }
                    }
                    WsClientEvent::CompanionLoadoutUpdate {
                        avatar_id,
                        avatar_url,
                        avatar_sha256,
                        cosmetic_ids,
                        remote_assets,
                        vanilla_mask_bits,
                    } => {
                        if user_uuid.is_empty() {
                            continue;
                        }
                        let loadout = LiveAvatarLoadout {
                            player_id: user_id.clone(),
                            uuid: user_uuid.clone(),
                            avatar_id: avatar_id.filter(|s| !s.trim().is_empty() && s.len() <= 160),
                            avatar_url: avatar_url.filter(|s| !s.trim().is_empty() && s.len() <= 512),
                            avatar_sha256: avatar_sha256
                                .filter(|s| !s.trim().is_empty() && s.len() <= 128),
                            cosmetic_ids: cosmetic_ids
                                .into_iter()
                                .take(24)
                                .filter(|s| !s.trim().is_empty() && s.len() <= 160)
                                .collect(),
                            remote_assets: remote_assets.into_iter().take(24).collect(),
                            vanilla_mask_bits,
                            updated_at_ms: Utc::now().timestamp_millis(),
                        };
                        state.hub.set_avatar_loadout(loadout.clone());
                        state.hub.broadcast_to_uuid_subscribers(
                            &[&user_uuid],
                            &[&user_id],
                            &WsServerEvent::CompanionLoadoutUpdated {
                                player_id: user_id.clone(),
                                uuid: user_uuid.clone(),
                                loadout,
                            },
                        );
                    }
                    WsClientEvent::CompanionEmotePlay {
                        emote_id,
                        tags,
                        looping,
                        sync_phase,
                        interactive,
                        interact_label,
                        interact_distance,
                    } => {
                        let clean_id = emote_id.trim();
                        if user_uuid.is_empty() || clean_id.is_empty() || clean_id.len() > 160 {
                            continue;
                        }
                        let now_ms = Utc::now().timestamp_millis();
                        let emote = LiveEmoteState {
                            player_id: user_id.clone(),
                            uuid: user_uuid.clone(),
                            emote_id: clean_id.to_string(),
                            tags: tags
                                .into_iter()
                                .take(8)
                                .map(|t| t.trim().to_lowercase())
                                .filter(|t| !t.is_empty() && t.len() <= 40)
                                .collect(),
                            started_at_ms: now_ms,
                            looping,
                            sync_phase,
                            interactive,
                            interact_label: interact_label
                                .map(|s| s.trim().chars().take(48).collect::<String>())
                                .filter(|s| !s.is_empty()),
                            interact_distance: if interact_distance > 0.25
                                && interact_distance <= 3.0
                            {
                                interact_distance
                            } else {
                                1.35
                            },
                            waiting_for_partner: interactive,
                            partner_uuid: None,
                            pair_session_id: None,
                            pair_role: None,
                            pair_start_at_ms: None,
                            pair_seed: None,
                        };
                        if let Some((partner_id, partner_uuid, sid)) =
                            state.hub.set_active_emote(emote.clone())
                        {
                            state.hub.broadcast_to_uuid_subscribers(
                                &[&partner_uuid],
                                &[&partner_id],
                                &WsServerEvent::CompanionEmoteStopped {
                                    player_id: partner_id.clone(),
                                    uuid: partner_uuid.clone(),
                                    pair_session_id: Some(sid),
                                },
                            );
                        }
                        state.hub.broadcast_to_uuid_subscribers(
                            &[&user_uuid],
                            &[&user_id],
                            &WsServerEvent::CompanionEmoteStarted {
                                player_id: user_id.clone(),
                                uuid: user_uuid.clone(),
                                emote,
                                server_time_ms: now_ms,
                            },
                        );
                    }
                    WsClientEvent::CompanionEmoteStop {} => {
                        if user_uuid.is_empty() {
                            continue;
                        }
                        let (existed, pair_sid, partner) = state.hub.clear_active_emote(&user_uuid);
                        if existed {
                            state.hub.broadcast_to_uuid_subscribers(
                                &[&user_uuid],
                                &[&user_id],
                                &WsServerEvent::CompanionEmoteStopped {
                                    player_id: user_id.clone(),
                                    uuid: user_uuid.clone(),
                                    pair_session_id: pair_sid.clone(),
                                },
                            );
                            if let Some((partner_id, partner_uuid)) = partner {
                                state.hub.broadcast_to_uuid_subscribers(
                                    &[&partner_uuid],
                                    &[&partner_id],
                                    &WsServerEvent::CompanionEmoteStopped {
                                        player_id: partner_id.clone(),
                                        uuid: partner_uuid.clone(),
                                        pair_session_id: pair_sid,
                                    },
                                );
                            }
                        }
                    }
                    WsClientEvent::CompanionEmoteInteract { target_uuid } => {
                        let norm_target = normalize_uuid(&target_uuid);
                        if user_uuid.is_empty() || norm_target.is_empty() {
                            continue;
                        }
                        if let Some(pair) =
                            state.hub.try_start_pair(&user_id, &user_uuid, &norm_target)
                        {
                            state.hub.broadcast_to_uuid_subscribers(
                                &[&pair.initiator_uuid, &pair.partner_uuid],
                                &[&pair.initiator_id, &pair.partner_id],
                                &WsServerEvent::CompanionEmotePairStart {
                                    session_id: pair.session_id,
                                    emote_id: pair.emote_id,
                                    initiator_uuid: pair.initiator_uuid.clone(),
                                    partner_uuid: pair.partner_uuid.clone(),
                                    start_at_ms: pair.start_at_ms,
                                    seed: pair.seed,
                                    distance: pair.distance,
                                    server_time_ms: pair.server_time_ms,
                                },
                            );
                        }
                    }
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    send_task.abort();
    let became_offline = state.hub.remove_session(&user_id, &session_id);
    if became_offline {
        if !user_uuid.is_empty() {
            let (existed, pair_sid, partner) = state.hub.clear_active_emote(&user_uuid);
            if existed {
                state.hub.broadcast_to_uuid_subscribers(
                    &[&user_uuid],
                    &[&user_id],
                    &WsServerEvent::CompanionEmoteStopped {
                        player_id: user_id.clone(),
                        uuid: user_uuid.clone(),
                        pair_session_id: pair_sid.clone(),
                    },
                );
                if let Some((partner_id, partner_uuid)) = partner {
                    state.hub.broadcast_to_uuid_subscribers(
                        &[&partner_uuid],
                        &[&partner_id],
                        &WsServerEvent::CompanionEmoteStopped {
                            player_id: partner_id.clone(),
                            uuid: partner_uuid.clone(),
                            pair_session_id: pair_sid,
                        },
                    );
                }
            }
        }
        let _ = sqlx::query("UPDATE users SET last_seen_at = NOW() WHERE id = $1")
            .bind(&user_id)
            .execute(&state.db)
            .await;
        broadcast_presence_to_friends(&state, &user_id, "offline", None, None).await;
    }
}

pub async fn get_friend_ids(state: &AppState, user_id: &str) -> Vec<String> {
    sqlx::query_scalar::<_, String>(
        r#"
        SELECT CASE
            WHEN requester_id = $1 THEN addressee_id
            ELSE requester_id
        END
        FROM friendships
        WHERE (requester_id = $1 OR addressee_id = $1) AND status = 'accepted'
        "#,
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await
    .unwrap_or_default()
}

pub async fn broadcast_presence_to_friends(
    state: &AppState,
    user_id: &str,
    presence: &str,
    playing_pack_id: Option<String>,
    playing_label: Option<String>,
) {
    let friends = get_friend_ids(state, user_id).await;
    if friends.is_empty() {
        return;
    }
    let event = WsServerEvent::PresenceChanged {
        player_id: user_id.to_string(),
        presence: presence.to_string(),
        playing_pack_id,
        playing_label,
        last_seen_at: Utc::now(),
    };
    state.hub.send_to_users(&friends, &event);
}
