use tauri::{AppHandle, State};

use crate::domain::errors::AppErrorDto;
use crate::domain::recovery::{
    DeleteRecoverySnapshotRequest, ListRecoverySnapshotsRequest, ListRecoverySnapshotsResponse,
    OkResponse, ReadRecoverySnapshotRequest, RecoveryBlobDto, WriteRecoverySnapshotRequest,
    WriteRecoverySnapshotResponse,
};
use crate::state::{recovery_dir, AppState};

fn map_poison() -> AppErrorDto {
    AppErrorDto {
        code: crate::domain::errors::AppErrorCode::RecoveryUnavailable,
        message_key: "errors.recoveryUnavailable".to_string(),
        safe_details: Some(std::collections::HashMap::from([(
            "reason".to_string(),
            serde_json::Value::String("io".to_string()),
        )])),
        retryable: true,
        cause_id: None,
    }
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn write_recovery_snapshot(
    app: AppHandle,
    state: State<'_, AppState>,
    request: WriteRecoverySnapshotRequest,
) -> Result<WriteRecoverySnapshotResponse, AppErrorDto> {
    let _ = recovery_dir(&app).map_err(map_path_error)?;
    let mut store = state.recovery.lock().map_err(|_| map_poison())?;
    store.write_snapshot(&request)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn list_recovery_snapshots(
    app: AppHandle,
    state: State<'_, AppState>,
    request: ListRecoverySnapshotsRequest,
) -> Result<ListRecoverySnapshotsResponse, AppErrorDto> {
    let _ = recovery_dir(&app).map_err(map_path_error)?;
    let mut store = state.recovery.lock().map_err(|_| map_poison())?;
    store.list_snapshots(&request)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn read_recovery_snapshot(
    app: AppHandle,
    state: State<'_, AppState>,
    request: ReadRecoverySnapshotRequest,
) -> Result<RecoveryBlobDto, AppErrorDto> {
    let _ = recovery_dir(&app).map_err(map_path_error)?;
    let mut store = state.recovery.lock().map_err(|_| map_poison())?;
    store.read_snapshot(&request)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn delete_recovery_snapshot(
    app: AppHandle,
    state: State<'_, AppState>,
    request: DeleteRecoverySnapshotRequest,
) -> Result<OkResponse, AppErrorDto> {
    let _ = recovery_dir(&app).map_err(map_path_error)?;
    let mut store = state.recovery.lock().map_err(|_| map_poison())?;
    store.delete_snapshot(&request)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn clear_recovery_snapshots(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<OkResponse, AppErrorDto> {
    let _ = recovery_dir(&app).map_err(map_path_error)?;
    let mut store = state.recovery.lock().map_err(|_| map_poison())?;
    store.clear_all()
}

fn map_path_error(error: String) -> AppErrorDto {
    AppErrorDto {
        code: crate::domain::errors::AppErrorCode::RecoveryUnavailable,
        message_key: error,
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}
