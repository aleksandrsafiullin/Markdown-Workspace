use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use crate::domain::errors::{AppError, AppErrorDto};
use crate::domain::workspace::WorkspaceSessionDto;
use crate::menu::dialog_labels;
use crate::services::workspace_persistence::{
    add_workspace_root_entry, build_workspace_session, read_workspace, remove_workspace_root_entry,
    reorder_workspace_roots, restore_workspace_session, validate_reorder_root_ids,
    validate_root_id_for_add, validate_root_id_for_remove, write_workspace,
};
use crate::state::{workspace_path, AppState};

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn list_workspace_roots(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let workspace = read_workspace(&workspace_path(&app).map_err(map_path_error)?)?;
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    Ok(build_workspace_session(&workspace, &guard))
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn restore_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let path = workspace_path(&app).map_err(map_path_error)?;
    let workspace = read_workspace(&path)?;
    let session = {
        let guard = state.path_auth.lock().map_err(|_| lock_error())?;
        restore_workspace_session(&workspace, &guard)
    };
    state.persist_path_auth(&app).map_err(persist_error)?;
    Ok(session)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn add_workspace_root_command(
    app: AppHandle,
    state: State<'_, AppState>,
    root_id: String,
    grant_id: Option<String>,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let store_path = workspace_path(&app).map_err(map_path_error)?;
    let mut workspace = read_workspace(&store_path)?;
    validate_root_id_for_add(&workspace, &root_id)?;
    let selected = if let Some(grant_id) = grant_id.as_deref() {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        guard
            .consume_trusted_path_grant(grant_id)
            .map_err(AppErrorDto::from)?
    } else {
        let picked = app
            .dialog()
            .file()
            .set_title(dialog_labels(&app).open_folder)
            .blocking_pick_folder();
        let Some(selected) = picked else {
            let guard = state.path_auth.lock().map_err(|_| lock_error())?;
            return Ok(build_workspace_session(&workspace, &guard));
        };
        let path = selected
            .into_path()
            .map_err(|_| AppErrorDto::from(AppError::InvalidPath))?;
        let path = path
            .to_str()
            .ok_or_else(|| AppErrorDto::from(AppError::InvalidPath))?;
        let canonical =
            crate::services::path_auth::canonicalize_path(path).map_err(AppErrorDto::from)?;
        crate::services::path_auth::ResolvedPath {
            canonical,
            display: crate::services::path_auth::display_path(path),
        }
    };
    if !selected.canonical.is_dir() {
        return Err(AppError::InvalidPath.into());
    }
    let canonical_path = selected
        .canonical
        .to_str()
        .map(str::to_string)
        .ok_or_else(|| AppErrorDto::from(AppError::InvalidPath))?;
    add_workspace_root_entry(&mut workspace, &canonical_path, &root_id)?;
    {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        guard
            .grant_persistent_root(&canonical_path)
            .map_err(AppErrorDto::from)?;
    }
    write_workspace(&store_path, &workspace)?;
    let session = {
        let guard = state.path_auth.lock().map_err(|_| lock_error())?;
        build_workspace_session(&workspace, &guard)
    };
    state.persist_path_auth(&app).map_err(persist_error)?;
    Ok(session)
}

/// Confirm a folder delivered by a trusted OS event before making it durable.
/// The renderer supplies only the opaque grant and root id; the candidate path
/// stays in Rust and is consumed only after the native confirmation succeeds.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn confirm_workspace_root_command(
    app: AppHandle,
    state: State<'_, AppState>,
    root_id: String,
    grant_id: String,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let store_path = workspace_path(&app).map_err(map_path_error)?;
    let mut workspace = read_workspace(&store_path)?;
    validate_root_id_for_add(&workspace, &root_id)?;
    let labels = dialog_labels(&app);
    let (candidate_name, is_dir) = {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        let (candidate, is_dir) = guard
            .trusted_path(&grant_id)
            .ok_or_else(|| AppErrorDto::from(AppError::PermissionDenied))?;
        let name = candidate
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or(&labels.selected_folder)
            .to_string();
        (name, is_dir)
    };
    if !is_dir {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        guard.discard_trusted_path_grant(&grant_id);
        return Err(AppError::InvalidPath.into());
    }
    let confirmed = app
        .dialog()
        .message(labels.workspace_confirmation(&candidate_name))
        .title(labels.add_folder)
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show();
    let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
    if !confirmed {
        guard.discard_trusted_path_grant(&grant_id);
        return Ok(build_workspace_session(&workspace, &guard));
    }
    let selected = guard
        .consume_trusted_path_grant(&grant_id)
        .map_err(AppErrorDto::from)?;
    let canonical_path = selected
        .canonical
        .to_str()
        .map(str::to_string)
        .ok_or_else(|| AppErrorDto::from(AppError::InvalidPath))?;
    add_workspace_root_entry(&mut workspace, &canonical_path, &root_id)?;
    guard
        .grant_persistent_root(&canonical_path)
        .map_err(AppErrorDto::from)?;
    drop(guard);
    write_workspace(&store_path, &workspace)?;
    let guard = state.path_auth.lock().map_err(|_| lock_error())?;
    let session = build_workspace_session(&workspace, &guard);
    drop(guard);
    state.persist_path_auth(&app).map_err(persist_error)?;
    Ok(session)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn remove_workspace_root_command(
    app: AppHandle,
    state: State<'_, AppState>,
    root_id: String,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let store_path = workspace_path(&app).map_err(map_path_error)?;
    let mut workspace = read_workspace(&store_path)?;
    validate_root_id_for_remove(&workspace, &root_id)?;
    let removed_path = remove_workspace_root_entry(&mut workspace, &root_id)?;
    write_workspace(&store_path, &workspace)?;
    let session = {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        if let Some(path) = removed_path {
            guard
                .remove_authorized_root(&path)
                .map_err(AppErrorDto::from)?;
        }
        build_workspace_session(&workspace, &guard)
    };
    state.persist_path_auth(&app).map_err(persist_error)?;
    Ok(session)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn reorder_workspace_roots_command(
    app: AppHandle,
    state: State<'_, AppState>,
    ordered_root_ids: Vec<String>,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let store_path = workspace_path(&app).map_err(map_path_error)?;
    let mut workspace = read_workspace(&store_path)?;
    validate_reorder_root_ids(&workspace, &ordered_root_ids)?;
    let session = {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        reorder_workspace_roots(&mut workspace, &mut guard, &ordered_root_ids)?
    };
    write_workspace(&store_path, &workspace)?;
    Ok(session)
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

fn persist_error(error: String) -> AppErrorDto {
    AppErrorDto {
        code: crate::domain::errors::AppErrorCode::WriteFailed,
        message_key: error,
        safe_details: None,
        retryable: true,
        cause_id: None,
    }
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
