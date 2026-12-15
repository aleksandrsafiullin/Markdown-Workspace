use tauri::AppHandle;

use crate::domain::errors::AppErrorDto;
use crate::domain::session::{RecentItemsV1, SessionStateV1};
use crate::services::session_persistence::{
    read_recent, read_session, write_recent, write_session,
};
use crate::state::{recent_path, session_path};

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn session_read(app: AppHandle) -> Result<SessionStateV1, AppErrorDto> {
    read_session(&session_path(&app).map_err(map_path_error)?)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn session_write(app: AppHandle, session: SessionStateV1) -> Result<(), AppErrorDto> {
    write_session(&session_path(&app).map_err(map_path_error)?, &session)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn recent_read(app: AppHandle) -> Result<RecentItemsV1, AppErrorDto> {
    read_recent(&recent_path(&app).map_err(map_path_error)?)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn recent_write(app: AppHandle, recent: RecentItemsV1) -> Result<(), AppErrorDto> {
    write_recent(&recent_path(&app).map_err(map_path_error)?, &recent)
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
