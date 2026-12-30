//! Local WebSocket IPC bridge between Rift Launcher and Rift Companion Mod.
//!
//! Transport:
//! - Launcher binds a local WebSocket server on `127.0.0.1:<ephemeral_port>`.
//! - For each launched instance, launcher registers a one-time session token and passes
//!   `-Drift.ipc.port=<port>`, `-Drift.ipc.token=<token>`, `-Drift.instance.id=<id>`, and
//!   `-Drift.instance.name=<name>` to the JVM.
//! - Companion Mod connects to `ws://127.0.0.1:<port>/` and sends a `handshake` message.
//! - Once authenticated, Launcher pushes live state snapshots (profiles, friends, chats,
//!   current modpack, accent color, language) and receives actions (send message, mark read,
//!   typing, presence updates, friend actions, install pack).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use tokio_tungstenite::accept_async;
use tokio_tungstenite::tungstenite::Message;

use crate::error::{RiftError, RiftResult};

/// JVM launch parameters passed to an instance so Rift Companion can connect back.
#[derive(Debug, Clone)]
pub struct CompanionLaunchConfig {
    pub port: u16,
    pub token: String,
    pub instance_id: String,
    pub instance_name: String,
}

/// Messages sent from Rift Companion Mod -> Rift Launcher.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CompanionClientMessage {
    Handshake {
        token: String,
        instance_id: String,
        mod_version: String,
        #[serde(default)]
        mc_version: String,
    },
    Ping {},
    PresenceUpdate {
        state: String,
        detail: Option<String>,
        server_address: Option<String>,
    },
    SendMessage {
        peer_id: String,
        #[serde(default)]
        text: String,
        #[serde(default)]
        reply_to_id: Option<String>,
        #[serde(default)]
        forwarded_from_username: Option<String>,
        #[serde(default)]
        shared_pack_id: Option<String>,
        #[serde(default)]
        shared_post_id: Option<String>,
        #[serde(default)]
        image_data: Option<String>,
    },
    EditMessage {
        message_id: String,
        text: String,
    },
    DeleteMessage {
        message_id: String,
    },
    TogglePinMessage {
        peer_id: String,
        message_id: String,
    },
    MarkRead {
        peer_id: String,
    },
    SetTyping {
        peer_id: String,
        is_typing: bool,
    },
    SetPresenceStatus {
        status: String,
    },
    UpdateMyProfile {
        #[serde(default)]
        bio: Option<String>,
        #[serde(default)]
        banner_preset: Option<String>,
        #[serde(default)]
        presence: Option<String>,
    },
    FriendAction {
        player_id: String,
        action: String,
    },
    SearchPlayers {
        query: String,
    },
    CreateWallPost {
        #[serde(default)]
        text: String,
        #[serde(default)]
        image_data: Option<String>,
        #[serde(default)]
        attached_pack_id: Option<String>,
        #[serde(default)]
        wall_owner_id: Option<String>,
    },
    EditWallPost {
        post_id: String,
        text: String,
    },
    DeleteWallPost {
        post_id: String,
    },
    TogglePostLike {
        post_id: String,
    },
    AddPostComment {
        post_id: String,
        text: String,
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        reply_to_id: Option<String>,
    },
    DeletePostComment {
        post_id: String,
        comment_id: String,
    },
    ToggleCommentLike {
        post_id: String,
        comment_id: String,
    },
    TogglePackLike {
        pack_id: String,
    },
    OpenLauncherPage {
        section: String,
        target_id: Option<String>,
    },
    RequestInstallPack {
        pack_id: String,
    },
    SubscribeNearbyUuids {
        #[serde(default)]
        uuids: Vec<String>,
    },
    SyncAvatarLoadout {
        #[serde(default)]
        avatar_id: Option<String>,
        #[serde(default)]
        avatar_url: Option<String>,
        #[serde(default)]
        avatar_sha256: Option<String>,
        #[serde(default)]
        cosmetic_ids: Vec<String>,
        #[serde(default)]
        remote_assets: Vec<serde_json::Value>,
        #[serde(default)]
        vanilla_mask_bits: Option<i32>,
    },
    UploadAvatarAsset {
        asset_id: String,
        #[serde(default)]
        name: String,
        #[serde(default)]
        kind: String,
        #[serde(default)]
        slot: String,
        sha256: String,
        model_json: String,
        #[serde(default)]
        manifest_json: Option<String>,
    },
    PlayEmote {
        emote_id: String,
        #[serde(default)]
        tags: Vec<String>,
        #[serde(default)]
        looping: bool,
        #[serde(default)]
        sync_phase: bool,
        #[serde(default)]
        interactive: bool,
        #[serde(default)]
        interact_label: Option<String>,
        #[serde(default)]
        interact_distance: f32,
    },
    StopEmote {},
    InteractEmote {
        target_uuid: String,
    },
}

/// Event forwarded from the IPC server up to the Tauri frontend (`rift://companion-event`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CompanionBridgeEvent {
    Connected {
        instance_id: String,
        instance_name: String,
        mod_version: String,
        mc_version: String,
    },
    Disconnected {
        instance_id: String,
    },
    Action {
        instance_id: String,
        message: CompanionClientMessage,
    },
}

pub type CompanionEventSink = Arc<dyn Fn(CompanionBridgeEvent) + Send + Sync>;

#[derive(Debug, Clone)]
struct RegisteredToken {
    instance_id: String,
    instance_name: String,
}

#[derive(Default)]
struct IpcInner {
    port: Option<u16>,
    /// One-time / per-session tokens valid while the corresponding instance is running.
    tokens: HashMap<String, RegisteredToken>,
    /// Connected authenticated clients keyed by `instance_id`.
    clients: HashMap<String, mpsc::UnboundedSender<String>>,
    /// Latest JSON state snapshot pushed by the frontend, replayed to newly connected mods.
    last_snapshot_json: Option<String>,
    /// Per-instance cached snapshots when multiple Minecraft windows are running.
    last_snapshots_by_instance: HashMap<String, String>,
    /// Event sink installed by the host (Tauri) to deliver events to the UI.
    event_sink: Option<CompanionEventSink>,
}

pub struct CompanionIpcServer {
    inner: Arc<Mutex<IpcInner>>,
}

impl Default for CompanionIpcServer {
    fn default() -> Self {
        Self::new()
    }
}

impl CompanionIpcServer {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(IpcInner::default())),
        }
    }

    pub fn set_event_sink(&self, sink: CompanionEventSink) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.event_sink = Some(sink);
        }
    }

    pub fn port(&self) -> Option<u16> {
        self.inner.lock().ok().and_then(|g| g.port)
    }

    pub fn connected_instance_ids(&self) -> Vec<String> {
        self.inner
            .lock()
            .map(|g| g.clients.keys().cloned().collect())
            .unwrap_or_default()
    }

    /// Starts the local WebSocket listener on `127.0.0.1:0` if not already running.
    pub async fn ensure_started(&self) -> RiftResult<u16> {
        if let Some(port) = self.port() {
            return Ok(port);
        }

        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let port = listener.local_addr()?.port();

        {
            let mut guard = self.inner.lock().map_err(|_| RiftError::LockPoisoned)?;
            if let Some(existing) = guard.port {
                return Ok(existing);
            }
            guard.port = Some(port);
        }

        let inner = Arc::clone(&self.inner);
        tokio::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((stream, _peer)) => {
                        let inner_clone = Arc::clone(&inner);
                        tokio::spawn(async move {
                            handle_connection(stream, inner_clone).await;
                        });
                    }
                    Err(err) => {
                        eprintln!("[rift-ipc] accept error: {err}");
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                }
            }
        });

        Ok(port)
    }

    /// Registers a fresh session token for an instance launch and returns the JVM config.
    pub fn register_session(
        &self,
        instance_id: &str,
        instance_name: &str,
    ) -> Option<CompanionLaunchConfig> {
        let mut guard = self.inner.lock().ok()?;
        let port = guard.port?;
        let token = uuid::Uuid::new_v4().to_string();
        guard.tokens.insert(
            token.clone(),
            RegisteredToken {
                instance_id: instance_id.to_string(),
                instance_name: instance_name.to_string(),
            },
        );
        Some(CompanionLaunchConfig {
            port,
            token,
            instance_id: instance_id.to_string(),
            instance_name: instance_name.to_string(),
        })
    }

    /// Invalidates any registered token for a finished instance.
    pub fn unregister_session(&self, token: &str) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.tokens.remove(token);
        }
    }

    /// Updates the cached `state_snapshot` JSON payload and broadcasts it to all connected mods.
    pub fn broadcast_snapshot(&self, snapshot_json: String) {
        let senders: Vec<mpsc::UnboundedSender<String>> = {
            let Ok(mut guard) = self.inner.lock() else {
                return;
            };
            guard.last_snapshot_json = Some(snapshot_json.clone());
            guard.clients.values().cloned().collect()
        };
        for tx in senders {
            let _ = tx.send(snapshot_json.clone());
        }
    }

    /// Updates and sends a tailored `state_snapshot` JSON payload to a specific connected instance.
    pub fn send_snapshot_to(&self, instance_id: &str, snapshot_json: String) {
        let sender = {
            let Ok(mut guard) = self.inner.lock() else {
                return;
            };
            guard
                .last_snapshots_by_instance
                .insert(instance_id.to_string(), snapshot_json.clone());
            guard.last_snapshot_json = Some(snapshot_json.clone());
            guard.clients.get(instance_id).cloned()
        };
        if let Some(tx) = sender {
            let _ = tx.send(snapshot_json);
        }
    }

    /// Sends an arbitrary JSON message (e.g. a `toast`) to all connected mods or a single instance.
    pub fn send_json(&self, instance_id: Option<&str>, payload_json: String) {
        let senders: Vec<mpsc::UnboundedSender<String>> = {
            let Ok(guard) = self.inner.lock() else {
                return;
            };
            if let Some(target) = instance_id {
                guard.clients.get(target).cloned().into_iter().collect()
            } else {
                guard.clients.values().cloned().collect()
            }
        };
        for tx in senders {
            let _ = tx.send(payload_json.clone());
        }
    }
}

async fn handle_connection(stream: tokio::net::TcpStream, inner: Arc<Mutex<IpcInner>>) {
    let ws = match accept_async(stream).await {
        Ok(ws) => ws,
        Err(_) => return,
    };

    let (mut ws_write, mut ws_read) = ws.split();

    // Require handshake within 5 seconds
    let handshake_msg = match tokio::time::timeout(Duration::from_secs(5), ws_read.next()).await {
        Ok(Some(Ok(Message::Text(text)))) => text,
        _ => {
            let _ = ws_write.close().await;
            return;
        }
    };

    let parsed = serde_json::from_str::<CompanionClientMessage>(&handshake_msg);
    let (token, mod_version, mc_version) = match parsed {
        Ok(CompanionClientMessage::Handshake {
            token,
            mod_version,
            mc_version,
            ..
        }) => (token, mod_version, mc_version),
        _ => {
            let _ = ws_write
                .send(Message::Text(
                    r#"{"type":"error","message":"Expected handshake"}"#.into(),
                ))
                .await;
            let _ = ws_write.close().await;
            return;
        }
    };

    let auth_result = {
        let Ok(mut guard) = inner.lock() else {
            return;
        };
        guard.tokens.get(&token).cloned().map(|reg| {
            let (tx, rx) = mpsc::unbounded_channel::<String>();
            guard.clients.insert(reg.instance_id.clone(), tx.clone());
            let cached_snapshot = guard
                .last_snapshots_by_instance
                .get(&reg.instance_id)
                .cloned()
                .or_else(|| guard.last_snapshot_json.clone());
            (
                reg.instance_id,
                reg.instance_name,
                tx,
                rx,
                cached_snapshot,
                guard.event_sink.clone(),
            )
        })
    };

    let Some((instance_id, instance_name, out_tx, mut out_rx, last_snapshot, sink)) = auth_result
    else {
        let _ = ws_write
            .send(Message::Text(
                r#"{"type":"error","message":"Invalid session token"}"#.into(),
            ))
            .await;
        let _ = ws_write.close().await;
        return;
    };

    // Send welcome immediately
    let welcome = serde_json::json!({
        "type": "welcome",
        "launcher_version": env!("CARGO_PKG_VERSION"),
        "instance_id": instance_id,
        "instance_name": instance_name,
    })
    .to_string();
    let _ = out_tx.send(welcome);

    // Replay latest cached state snapshot if already available
    if let Some(snapshot) = last_snapshot {
        let _ = out_tx.send(snapshot);
    }

    if let Some(sink) = sink {
        sink(CompanionBridgeEvent::Connected {
            instance_id: instance_id.clone(),
            instance_name: instance_name.clone(),
            mod_version,
            mc_version,
        });
    }

    let write_task = tokio::spawn(async move {
        while let Some(text) = out_rx.recv().await {
            if ws_write.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
        let _ = ws_write.close().await;
    });

    while let Some(next) = ws_read.next().await {
        match next {
            Ok(Message::Text(text)) => {
                if let Ok(msg) = serde_json::from_str::<CompanionClientMessage>(&text) {
                    match msg {
                        CompanionClientMessage::Ping {} => {
                            let _ = out_tx.send(r#"{"type":"pong"}"#.to_string());
                        }
                        other => {
                            let sink = inner.lock().ok().and_then(|g| g.event_sink.clone());
                            if let Some(sink) = sink {
                                sink(CompanionBridgeEvent::Action {
                                    instance_id: instance_id.clone(),
                                    message: other,
                                });
                            }
                        }
                    }
                }
            }
            Ok(Message::Ping(_)) | Ok(Message::Pong(_)) => {}
            Ok(Message::Close(_)) | Err(_) => break,
            _ => {}
        }
    }

    write_task.abort();

    let sink = {
        let Ok(mut guard) = inner.lock() else {
            return;
        };
        guard.clients.remove(&instance_id);
        guard.event_sink.clone()
    };

    if let Some(sink) = sink {
        sink(CompanionBridgeEvent::Disconnected { instance_id });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::connect_async;

    #[tokio::test]
    async fn ipc_handshake_snapshot_and_action_roundtrip() {
        let server = CompanionIpcServer::new();
        let (ev_tx, mut ev_rx) = mpsc::unbounded_channel::<CompanionBridgeEvent>();
        server.set_event_sink(Arc::new(move |ev| {
            let _ = ev_tx.send(ev);
        }));

        let port = server.ensure_started().await.expect("start ipc server");
        let cfg = server
            .register_session("inst-1", "Test 26.3")
            .expect("register session");
        assert_eq!(cfg.port, port);

        server.broadcast_snapshot(r#"{"type":"state_snapshot","social_connected":true}"#.into());

        let url = format!("ws://127.0.0.1:{port}/");
        let (mut ws, _) = connect_async(&url).await.expect("connect ws");

        let handshake = serde_json::json!({
            "type": "handshake",
            "token": cfg.token,
            "instance_id": cfg.instance_id,
            "mod_version": "0.1.0",
            "mc_version": "26.3"
        })
        .to_string();
        ws.send(Message::Text(handshake.into())).await.expect("send handshake");

        // 1. Welcome
        let welcome_raw = ws.next().await.unwrap().unwrap().into_text().unwrap();
        let welcome: serde_json::Value = serde_json::from_str(&welcome_raw).unwrap();
        assert_eq!(welcome["type"], "welcome");
        assert_eq!(welcome["instance_name"], "Test 26.3");

        // 2. Replayed snapshot
        let snap_raw = ws.next().await.unwrap().unwrap().into_text().unwrap();
        let snap: serde_json::Value = serde_json::from_str(&snap_raw).unwrap();
        assert_eq!(snap["type"], "state_snapshot");
        assert_eq!(snap["social_connected"], true);

        // 3. Connected event emitted to host
        let ev1 = tokio::time::timeout(Duration::from_secs(2), ev_rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(ev1, CompanionBridgeEvent::Connected { .. }));

        // 4. Send action from mod -> host
        ws.send(Message::Text(
            r#"{"type":"send_message","peer_id":"friend-42","text":"Привет!"}"#.into(),
        ))
        .await
        .unwrap();

        let ev2 = tokio::time::timeout(Duration::from_secs(2), ev_rx.recv())
            .await
            .unwrap()
            .unwrap();
        match ev2 {
            CompanionBridgeEvent::Action {
                instance_id,
                message: CompanionClientMessage::SendMessage { peer_id, text, .. },
            } => {
                assert_eq!(instance_id, "inst-1");
                assert_eq!(peer_id, "friend-42");
                assert_eq!(text, "Привет!");
            }
            other => panic!("Unexpected event: {other:?}"),
        }

        let _ = ws.close(None).await;
    }
}
