use tauri::{AppHandle, State};

use crate::domain::errors::AppErrorDto;
use crate::domain::search::{StartWorkspaceSearchResponse, WorkspaceSearchRequest};
use crate::services::workspace_search::{
    map_search_startup_error, start_workspace_search as spawn_workspace_search,
};
use crate::state::AppState;

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::needless_pass_by_value)]
pub fn start_workspace_search(
    app: AppHandle,
    state: State<'_, AppState>,
    request: WorkspaceSearchRequest,
) -> Result<StartWorkspaceSearchResponse, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    spawn_workspace_search(app, &guard, &state.workspace_search, request)
        .map_err(map_search_startup_error)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn cancel_workspace_search(state: State<'_, AppState>, search_id: String) -> bool {
    state.workspace_search.cancel(&search_id)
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
