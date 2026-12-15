use tauri::{AppHandle, State};

use crate::domain::errors::AppErrorDto;
use crate::domain::quick_open::{StartWorkspaceFileIndexResponse, WorkspaceFileIndexRequest};
use crate::services::workspace_file_index::{
    map_file_index_startup_error, start_workspace_file_index as spawn_workspace_file_index,
};
use crate::state::AppState;

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::needless_pass_by_value)]
pub fn start_workspace_file_index(
    app: AppHandle,
    state: State<'_, AppState>,
    request: WorkspaceFileIndexRequest,
) -> Result<StartWorkspaceFileIndexResponse, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    spawn_workspace_file_index(app, &guard, &state.workspace_file_index, request)
        .map_err(map_file_index_startup_error)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn cancel_workspace_file_index(state: State<'_, AppState>, index_id: String) -> bool {
    state.workspace_file_index.cancel(&index_id)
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
