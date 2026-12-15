use serde::{Deserialize, Serialize};

use crate::domain::document::DiskFingerprint;
use crate::domain::watcher::NormalizedFileEventKind;

/// Safety-only TTL for self-save tokens. Correctness uses `content_hash` + `last_content_hash`.
pub const SELF_SAVE_TOKEN_TTL_MS: u64 = 10_000;

pub const FILE_WATCH_RECONCILED_EVENT: &str = "file-watch://reconciled";

pub const MW_SAVE_TEMP_PREFIX: &str = ".mw-save-";
pub const MW_SAVE_TEMP_SUFFIX: &str = ".tmp";

pub const RECONCILE_BATCH_MAX_EVENTS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReconcileOutcome {
    ExternalChange,
    SelfSaveIgnored,
    Unchanged,
    ExternallyDeleted,
    ExternallyMoved,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReconcileReadStatus {
    Ok,
    Failed,
    Skipped,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileWatchReconciledEventDto {
    pub subscription_id: String,
    pub path: String,
    pub outcome: ReconcileOutcome,
    pub fingerprint: Option<DiskFingerprint>,
    pub observed_at_ms: u64,
    pub read_status: ReconcileReadStatus,
    pub source_kinds: Vec<NormalizedFileEventKind>,
    /// For moved: previous canonical path. For deleted: missing path (may echo `path`).
    #[serde(default)]
    pub previous_path: Option<String>,
    /// For moved: destination canonical path. For deleted: null.
    #[serde(default)]
    pub candidate_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileWatchReconciledBatchDto {
    pub subscription_id: String,
    pub events: Vec<FileWatchReconciledEventDto>,
}

/// Returns true when the path's file name matches `.mw-save-*.tmp`.
pub fn is_mw_save_temp_path(path: &std::path::Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    name.starts_with(MW_SAVE_TEMP_PREFIX) && name.ends_with(MW_SAVE_TEMP_SUFFIX)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn outcome_serializes_camel_case() {
        let json = serde_json::to_value(ReconcileOutcome::SelfSaveIgnored).expect("serialize");
        assert_eq!(json, serde_json::json!("selfSaveIgnored"));
        let external = serde_json::to_value(ReconcileOutcome::ExternalChange).expect("serialize");
        assert_eq!(external, serde_json::json!("externalChange"));
        let deleted = serde_json::to_value(ReconcileOutcome::ExternallyDeleted).expect("serialize");
        assert_eq!(deleted, serde_json::json!("externallyDeleted"));
        let moved = serde_json::to_value(ReconcileOutcome::ExternallyMoved).expect("serialize");
        assert_eq!(moved, serde_json::json!("externallyMoved"));
    }

    #[test]
    fn temp_path_detection() {
        assert!(is_mw_save_temp_path(Path::new("/a/.mw-save-123.tmp")));
        assert!(!is_mw_save_temp_path(Path::new("/a/note.md")));
        assert!(!is_mw_save_temp_path(Path::new("/a/.mw-save-123.md")));
    }
}
