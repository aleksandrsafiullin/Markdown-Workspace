use tauri::State;

use crate::domain::directory::{ListDirectoryPageRequest, ListDirectoryPageResponse};
use crate::domain::errors::AppErrorDto;
use crate::services::directory_enumeration::list_directory_page;
use crate::state::AppState;

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn list_directory_page_command(
    state: State<'_, AppState>,
    request: ListDirectoryPageRequest,
) -> Result<ListDirectoryPageResponse, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    list_directory_page(&guard, &state.directory_listings, &request).map_err(Into::into)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn cancel_directory_listing(state: State<'_, AppState>, operation_id: String) -> bool {
    state.directory_listings.cancel(&operation_id)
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
