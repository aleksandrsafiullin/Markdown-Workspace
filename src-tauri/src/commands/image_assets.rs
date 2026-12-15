use std::sync::Arc;

use tauri::State;

use crate::domain::errors::{AppErrorCode, AppErrorDto};
use crate::services::image_asset_write::{
    rollback_authorized_image_asset as rollback_service,
    write_authorized_image_asset as write_service, RollbackImageAssetRequest,
    RollbackImageAssetResponse, WriteImageAssetRequest, WriteImageAssetResponse,
};
use crate::state::AppState;

fn lock_error() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn join_error() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: true,
        cause_id: None,
    }
}

/// Decode + create-only write on a blocking pool thread (≤ 16 MiB) — SEC-P7-05-004.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn write_authorized_image_asset(
    state: State<'_, AppState>,
    request: WriteImageAssetRequest,
) -> Result<WriteImageAssetResponse, AppErrorDto> {
    let auth = {
        let guard = state.path_auth.lock().map_err(|_| lock_error())?;
        guard.clone()
    };
    let rollback = Arc::clone(&state.image_asset_rollback);
    tauri::async_runtime::spawn_blocking(move || {
        write_service(&auth, rollback.as_ref(), &request, None)
    })
    .await
    .map_err(|_| join_error())?
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn rollback_authorized_image_asset(
    state: State<'_, AppState>,
    request: RollbackImageAssetRequest,
) -> Result<RollbackImageAssetResponse, AppErrorDto> {
    let auth = {
        let guard = state.path_auth.lock().map_err(|_| lock_error())?;
        guard.clone()
    };
    let rollback = Arc::clone(&state.image_asset_rollback);
    tauri::async_runtime::spawn_blocking(move || {
        rollback_service(&auth, rollback.as_ref(), &request)
    })
    .await
    .map_err(|_| join_error())?
}
