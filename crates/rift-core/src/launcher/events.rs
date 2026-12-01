use std::sync::Arc;

use chrono::Local;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LaunchEvent {
    Progress {
        #[serde(rename = "instanceId")]
        instance_id: String,
        stage: String,
        progress: f32,
        #[serde(rename = "currentFile")]
        current_file: Option<String>,
        #[serde(rename = "completedFiles")]
        completed_files: Option<usize>,
        #[serde(rename = "totalFiles")]
        total_files: Option<usize>,
        #[serde(rename = "speedBytesPerSec")]
        speed_bytes_per_sec: Option<u64>,
    },
    Log {
        #[serde(rename = "instanceId")]
        instance_id: String,
        line: String,
    },
    Started {
        #[serde(rename = "instanceId")]
        instance_id: String,
        pid: u32,
    },
    Exited {
        #[serde(rename = "instanceId")]
        instance_id: String,
        #[serde(rename = "exitCode")]
        exit_code: i32,
        #[serde(rename = "playtimeDeltaSeconds")]
        playtime_delta_seconds: i64,
    },
    Error {
        #[serde(rename = "instanceId")]
        instance_id: String,
        message: String,
    },
    OfflineFallbackAvailable {
        #[serde(rename = "instanceId")]
        instance_id: String,
        reason: String,
    },
}

pub type LaunchEventSink = Arc<dyn Fn(LaunchEvent) + Send + Sync>;

pub fn emit_log(sink: &LaunchEventSink, instance_id: &str, msg: impl AsRef<str>) {
    let ts = Local::now().format("%H:%M:%S");
    sink(LaunchEvent::Log {
        instance_id: instance_id.to_string(),
        line: format!("[{ts}] [rift] {}", msg.as_ref()),
    });
}

pub fn emit_raw_log(sink: &LaunchEventSink, instance_id: &str, line: String) {
    sink(LaunchEvent::Log {
        instance_id: instance_id.to_string(),
        line,
    });
}

#[allow(clippy::too_many_arguments)]
pub fn emit_progress(
    sink: &LaunchEventSink,
    instance_id: &str,
    stage: impl Into<String>,
    progress: f32,
    current_file: Option<String>,
    completed_files: Option<usize>,
    total_files: Option<usize>,
    speed_bytes_per_sec: Option<u64>,
) {
    sink(LaunchEvent::Progress {
        instance_id: instance_id.to_string(),
        stage: stage.into(),
        progress: progress.clamp(0.0, 100.0),
        current_file,
        completed_files,
        total_files,
        speed_bytes_per_sec,
    });
}
