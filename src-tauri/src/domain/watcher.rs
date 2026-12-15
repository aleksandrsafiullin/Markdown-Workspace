use serde::{Deserialize, Serialize};

use crate::domain::errors::AppErrorDto;

pub const WATCH_COALESCE_WINDOW_MS: u64 = 75;
pub const WATCH_DEBOUNCE_MS: u64 = 100;
pub const WATCH_EVENT_QUEUE_CAPACITY: usize = 10_000;
pub const WATCH_BATCH_MAX_EVENTS: usize = 64;
pub const WATCH_EMIT_INTERVAL_MS: u64 = 50;
pub const MAX_WATCH_FILE_PATHS: usize = 512;
pub const MAX_ROOTS_PER_SUB: usize = 16;
pub const MAX_WATCH_PATH_LEN: usize = 4096;
pub const MAX_ACTIVE_SUBSCRIPTIONS: usize = 64;
pub const MAX_SUBSCRIPTION_ID_LEN: usize = 128;

pub const FILE_WATCH_BATCH_EVENT: &str = "file-watch://batch";
pub const FILE_WATCH_ERROR_EVENT: &str = "file-watch://error";
pub const FILE_WATCH_OVERFLOW_EVENT: &str = "file-watch://overflow";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NormalizedFileEventKind {
    Created,
    Modified,
    Removed,
    Renamed,
    MetadataChanged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WatchMode {
    Files,
    Roots,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartFileWatchRequest {
    pub subscription_id: String,
    pub mode: WatchMode,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartFileWatchResponse {
    pub subscription_id: String,
    pub started: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StopFileWatchRequest {
    pub subscription_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StopFileWatchResponse {
    pub stopped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StopAllFileWatchesResponse {
    pub stopped_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedFileEventDto {
    pub subscription_id: String,
    pub kind: NormalizedFileEventKind,
    pub path: Option<String>,
    pub previous_path: Option<String>,
    pub observed_at_ms: u64,
    pub is_directory: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileWatchBatchDto {
    pub subscription_id: String,
    pub events: Vec<NormalizedFileEventDto>,
    pub overflow_dropped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileWatchErrorDto {
    pub subscription_id: String,
    pub error: AppErrorDto,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileWatchOverflowDto {
    pub subscription_id: String,
    pub dropped_count: usize,
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn event_kind_serializes_camel_case() {
        let json =
            serde_json::to_value(NormalizedFileEventKind::MetadataChanged).expect("serialize");
        assert_eq!(json, serde_json::json!("metadataChanged"));
    }

    #[test]
    fn request_deserializes_camel_case() {
        let request: StartFileWatchRequest =
            serde_json::from_str(r#"{"subscriptionId":"s1","mode":"files","paths":["/a/b.md"]}"#)
                .expect("deserialize");
        assert_eq!(request.subscription_id, "s1");
        assert!(matches!(request.mode, WatchMode::Files));
        assert_eq!(request.paths, vec!["/a/b.md"]);
    }
}
