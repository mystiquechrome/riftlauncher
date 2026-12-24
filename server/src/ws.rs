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
    auth::{normalize_uuid, verify_token},
    error::ApiResult,
    models::{WsClientEvent, WsServerEvent},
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
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state, user.id)))
}

async fn handle_socket(socket: WebSocket, state: AppState, user_id: String) {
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
                            .collect();
                        state.hub.set_subscribed_uuids(&user_id, &session_id, set);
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
