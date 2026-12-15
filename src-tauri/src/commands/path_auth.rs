use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::domain::document::{AuthorizedRootsResponse, CanonicalizePathResponse};
use crate::domain::errors::{AppError, AppErrorDto};
use crate::menu::dialog_labels;
use crate::services::path_auth::display_path;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFileSelectionResponse {
    pub display_name: String,
    pub grant_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveLeaseResponse {
    pub display_path: String,
    pub lease_id: String,
}

fn lock_error() -> AppErrorDto {
    AppError::Internal("path-auth-lock".into()).into()
}

fn dialog_error() -> AppErrorDto {
    AppError::InvalidPath.into()
}

fn path_from_dialog(path: tauri_plugin_dialog::FilePath) -> Result<PathBuf, AppErrorDto> {
    path.into_path().map_err(|_| dialog_error())
}

/// Native file selection and grant creation are one Rust-owned operation. The
/// renderer receives an opaque, single-use read grant and cannot mint one from
/// the returned path.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn select_native_file(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<NativeFileSelectionResponse>, AppErrorDto> {
    let labels = dialog_labels(&app);
    let selected = app
        .dialog()
        .file()
        .set_title(labels.open_file)
        .add_filter(labels.markdown_files, &["md", "markdown"])
        .blocking_pick_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = path_from_dialog(selected)?;
    let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
    let grant_id = guard
        .issue_trusted_path_grant(&path)
        .map_err(AppErrorDto::from)?;
    let display_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .ok_or_else(|| AppErrorDto::from(AppError::InvalidPath))?;
    Ok(Some(NativeFileSelectionResponse {
        display_name,
        grant_id,
    }))
}

/// Rust owns the native Save As dialog and returns an operation-bound,
/// single-use lease. No renderer-supplied destination path is accepted.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn select_save_lease(
    app: AppHandle,
    state: State<'_, AppState>,
    operation: String,
    default_name: Option<String>,
    forbidden_path: Option<String>,
) -> Result<Option<SaveLeaseResponse>, AppErrorDto> {
    let mut dialog = app.dialog().file().set_title(dialog_labels(&app).save);
    if let Some(default_name) = default_name.filter(|name| !name.trim().is_empty()) {
        dialog = dialog.set_file_name(default_name);
    }
    let selected = dialog.blocking_save_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = path_from_dialog(selected)?;
    let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
    let lease_id = guard
        .issue_save_lease_excluding(&path, &operation, forbidden_path.as_deref())
        .map_err(AppErrorDto::from)?;
    let display = path
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .ok_or_else(|| AppErrorDto::from(AppError::InvalidPath))?;
    Ok(Some(SaveLeaseResponse {
        display_path: display,
        lease_id,
    }))
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn list_authorized_roots(
    state: State<'_, AppState>,
) -> Result<AuthorizedRootsResponse, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    Ok(AuthorizedRootsResponse {
        roots: guard.list_roots(),
    })
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn canonicalize_authorized_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<CanonicalizePathResponse, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    let resolved = guard
        .resolve_authorized_path(&path)
        .map_err(AppErrorDto::from)?;
    Ok(CanonicalizePathResponse {
        canonical_path: resolved
            .canonical
            .to_str()
            .map_or_else(|| resolved.canonical.display().to_string(), str::to_string),
        display_path: display_path(&path),
    })
}
