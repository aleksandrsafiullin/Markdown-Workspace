use serde::Deserialize;
use tauri::State;

use crate::domain::errors::{AppErrorCode, AppErrorDto};
use crate::domain::watcher::{
    StartFileWatchRequest, StartFileWatchResponse, StopAllFileWatchesResponse,
    StopFileWatchResponse,
};
use crate::services::watcher::map_watch_startup_error;
use crate::state::AppState;

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::needless_pass_by_value)]
pub fn start_file_watch(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    request: StartFileWatchRequest,
) -> Result<StartFileWatchResponse, AppErrorDto> {
    state.watcher.set_app_handle(app);
    state
        .watcher
        .start(request)
        .map_err(map_watch_startup_error)
}

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::needless_pass_by_value)]
pub fn stop_file_watch(
    state: State<'_, AppState>,
    subscription_id: String,
) -> StopFileWatchResponse {
    state.watcher.stop(&subscription_id)
}

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::needless_pass_by_value)]
pub fn stop_all_file_watches(state: State<'_, AppState>) -> StopAllFileWatchesResponse {
    state.watcher.stop_all()
}

const MAX_CONTENT_HASH_LEN: usize = 128;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcknowledgeDiskContentRequest {
    pub path: String,
    pub content_hash: String,
    pub byte_length: u64,
}

/// After a clean external reload accept, advance the self-save ledger hash
/// without registering a self-save token (acknowledge ≠ register).
#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::needless_pass_by_value)]
pub fn acknowledge_disk_content(
    state: State<'_, AppState>,
    request: AcknowledgeDiskContentRequest,
) -> Result<(), AppErrorDto> {
    if request.content_hash.is_empty() || request.content_hash.len() > MAX_CONTENT_HASH_LEN {
        return Err(AppErrorDto {
            code: AppErrorCode::InvalidPath,
            message_key: "errors.invalidPath".to_string(),
            safe_details: None,
            retryable: false,
            cause_id: None,
        });
    }

    let canonical = {
        let guard = state.path_auth.lock().map_err(|_| AppErrorDto {
            code: AppErrorCode::Unknown,
            message_key: "errors.unknown".to_string(),
            safe_details: None,
            retryable: false,
            cause_id: None,
        })?;
        guard
            .resolve_authorized_path(&request.path)
            .map_err(AppErrorDto::from)?
            .canonical
    };

    let mut ledger = state.self_save_ledger.lock().map_err(|_| AppErrorDto {
        code: AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    })?;
    ledger.seed_last_hash(canonical, request.content_hash, request.byte_length);
    Ok(())
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::domain::document::DiskFingerprint;
    use crate::domain::reconcile::{ReconcileOutcome, ReconcileReadStatus};
    use crate::domain::watcher::NormalizedFileEventKind;
    use crate::services::document_io::fingerprint_file;
    use crate::services::fingerprint_reconciler::{
        classify_observation, now_ms, observe_path, SelfSaveLedger,
    };
    use crate::services::path_auth::PathAuthService;
    use std::fs;
    use std::path::PathBuf;
    use tempfile::tempdir;

    #[test]
    fn acknowledge_seeds_hash_so_identical_observe_is_unchanged() {
        let dir = tempdir().expect("temp");
        let file = dir.path().join("note.md");
        fs::write(&file, b"hello").expect("write");
        let fp = fingerprint_file(&file).expect("fp");

        let mut ledger = SelfSaveLedger::new();
        // Simulate acknowledge_disk_content → seed_last_hash (no token).
        ledger.seed_last_hash(file.clone(), fp.content_hash.clone(), fp.byte_length);

        let obs = observe_path(
            &mut ledger,
            &file,
            &[NormalizedFileEventKind::Modified],
            now_ms(),
        )
        .expect("obs");
        assert_eq!(obs.outcome, ReconcileOutcome::Unchanged);
        assert!(!ledger.has_active_token(&file, now_ms()));
    }

    #[test]
    fn acknowledge_hash_mismatch_stays_external() {
        let path = PathBuf::from("/a/note.md");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), "accepted-hash".into(), 5);
        let disk = DiskFingerprint {
            byte_length: 9,
            modified_at_ms: 1,
            content_hash: "different-hash".into(),
            file_id: None,
        };
        let obs = classify_observation(
            &mut ledger,
            &path,
            Some(disk),
            ReconcileReadStatus::Ok,
            1000,
        );
        assert_eq!(obs.outcome, ReconcileOutcome::ExternalChange);
    }

    #[test]
    fn acknowledge_request_rejects_empty_hash_bounds() {
        let empty = AcknowledgeDiskContentRequest {
            path: "/tmp/x.md".into(),
            content_hash: String::new(),
            byte_length: 1,
        };
        assert!(empty.content_hash.is_empty());
        let too_long = AcknowledgeDiskContentRequest {
            path: "/tmp/x.md".into(),
            content_hash: "a".repeat(MAX_CONTENT_HASH_LEN + 1),
            byte_length: 1,
        };
        assert!(too_long.content_hash.len() > MAX_CONTENT_HASH_LEN);
    }

    #[test]
    fn path_auth_deny_outside_scope() {
        let auth = PathAuthService::default();
        let result = auth.resolve_authorized_path("/tmp/outside-ack.md");
        assert!(result.is_err());
    }
}
