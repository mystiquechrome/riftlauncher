//! Local IPC bridge contract between Rift Launcher and the future Rift Companion Mod.
//!
//! Planned transport:
//! - Launcher binds a local WebSocket server on `127.0.0.1:<ephemeral_port>`.
//! - Launcher passes `-Drift.ipc.port=<port>` and `-Drift.ipc.token=<one_time_secret>` to the JVM.
//! - Companion Mod authenticates with the token and exchanges presence, profile, friend, and chat events.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CompanionMessage {
    Handshake {
        token: String,
        instance_id: String,
        mod_version: String,
    },
    PresenceUpdate {
        state: String,
        server_name: Option<String>,
    },
    ChatMessage {
        channel_id: String,
        body: String,
    },
}
