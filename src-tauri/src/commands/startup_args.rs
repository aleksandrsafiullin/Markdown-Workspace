use tauri::AppHandle;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::startup_args::{handshake_startup_paths, StartupArgsHandshakeResponse};

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn startup_args_handshake(
    app: AppHandle,
) -> Result<StartupArgsHandshakeResponse, AppErrorDto> {
    tauri::async_runtime::spawn_blocking(move || handshake_startup_paths(&app))
        .await
        .map_err(|_| AppErrorDto::from(AppError::Internal("startup-handshake-worker".into())))?
}
