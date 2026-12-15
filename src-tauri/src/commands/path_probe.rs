use tauri::State;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::path_probe::{
    probe_paths, PathProbeResult, ProbeAuthorizedPathsRequest, ProbeBatchError,
};
use crate::state::AppState;

#[tauri::command(rename_all = "camelCase")]
#[allow(clippy::needless_pass_by_value)]
pub fn probe_authorized_paths(
    state: State<'_, AppState>,
    request: ProbeAuthorizedPathsRequest,
) -> Result<Vec<PathProbeResult>, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    probe_paths(&guard, &request.paths).map_err(|error| match error {
        ProbeBatchError::BatchTooLarge => AppError::InvalidPath.into(),
    })
}

fn lock_error() -> AppErrorDto {
    AppErrorDto {
        code: crate::domain::errors::AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}
