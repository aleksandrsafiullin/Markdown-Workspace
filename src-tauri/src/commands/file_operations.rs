use tauri::State;

use crate::domain::errors::AppErrorDto;
use crate::domain::file_operations::FileOperationResultDto;
use crate::services::file_operations::{
    create_file as create_file_service, create_folder as create_folder_service,
    duplicate_path as duplicate_path_service, move_path as move_path_service,
    rename_path as rename_path_service, trash_path as trash_path_service, FileOperationsContext,
};
use crate::state::AppState;

fn lock_error() -> AppErrorDto {
    AppErrorDto {
        code: crate::domain::errors::AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn with_file_ops<F>(
    state: &State<'_, AppState>,
    run: F,
) -> Result<FileOperationResultDto, AppErrorDto>
where
    F: FnOnce(
        FileOperationsContext<'_>,
    ) -> Result<FileOperationResultDto, crate::domain::errors::AppError>,
{
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    let ctx = FileOperationsContext {
        path_auth: &guard,
        listings: &state.directory_listings,
    };
    run(ctx).map_err(Into::into)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn create_file(
    state: State<'_, AppState>,
    parent_path: String,
    name: String,
) -> Result<FileOperationResultDto, AppErrorDto> {
    with_file_ops(&state, |ctx| create_file_service(&ctx, &parent_path, &name))
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn create_folder(
    state: State<'_, AppState>,
    parent_path: String,
    name: String,
) -> Result<FileOperationResultDto, AppErrorDto> {
    with_file_ops(&state, |ctx| {
        create_folder_service(&ctx, &parent_path, &name)
    })
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn rename_path(
    state: State<'_, AppState>,
    path: String,
    new_name: String,
) -> Result<FileOperationResultDto, AppErrorDto> {
    with_file_ops(&state, |ctx| rename_path_service(&ctx, &path, &new_name))
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn move_path(
    state: State<'_, AppState>,
    source_path: String,
    destination_dir: String,
) -> Result<FileOperationResultDto, AppErrorDto> {
    with_file_ops(&state, |ctx| {
        move_path_service(&ctx, &source_path, &destination_dir)
    })
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn duplicate_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<FileOperationResultDto, AppErrorDto> {
    with_file_ops(&state, |ctx| duplicate_path_service(&ctx, &path))
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn trash_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<FileOperationResultDto, AppErrorDto> {
    with_file_ops(&state, |ctx| trash_path_service(&ctx, &path))
}
