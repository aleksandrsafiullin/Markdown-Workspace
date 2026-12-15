use std::path::PathBuf;
use std::time::Instant;

use tauri::State;

use crate::domain::document::{
    FileMetadataResponse, ReadDocumentResponse, SaveDocumentAsRequest, SaveDocumentRequest,
    SaveDocumentResponse,
};
use crate::domain::errors::AppErrorDto;
use crate::services::atomic_save::{
    save_document_as_atomic as atomic_save_as, save_document_atomic as atomic_save,
    AtomicSaveTestHooks,
};
use crate::services::diagnostics_log;
use crate::services::document_io::{get_metadata, read_document as read_document_from_disk};
use crate::services::fingerprint_reconciler::now_ms;
use crate::state::AppState;

fn resolve_authorized(
    state: &State<'_, AppState>,
    path: &str,
) -> Result<crate::services::path_auth::ResolvedPath, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| AppErrorDto {
        code: crate::domain::errors::AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    })?;
    guard.resolve_authorized_path(path).map_err(Into::into)
}

fn resolve_read(
    state: &State<'_, AppState>,
    path: &str,
    grant_id: Option<&str>,
) -> Result<crate::services::path_auth::ResolvedPath, AppErrorDto> {
    let mut guard = state.path_auth.lock().map_err(|_| AppErrorDto {
        code: crate::domain::errors::AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    })?;
    guard
        .consume_read_authorization(path, grant_id)
        .map_err(Into::into)
}

fn register_self_save(state: &State<'_, AppState>, response: &SaveDocumentResponse) {
    let Ok(mut ledger) = state.self_save_ledger.lock() else {
        return;
    };
    let path = PathBuf::from(&response.canonical_path);
    ledger.register(
        path,
        response.fingerprint.content_hash.clone(),
        response.fingerprint.byte_length,
        now_ms(),
    );
}

fn retain_document_authority(
    state: &State<'_, AppState>,
    canonical: &std::path::Path,
) -> Result<(), AppErrorDto> {
    let mut guard = state.path_auth.lock().map_err(|_| {
        crate::domain::errors::AppError::Internal("document-authority-lock".into()).into_dto()
    })?;
    guard
        .retain_document_authority(canonical)
        .map_err(Into::into)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn read_document(
    state: State<'_, AppState>,
    path: String,
    grant_id: Option<String>,
) -> Result<ReadDocumentResponse, AppErrorDto> {
    let started = Instant::now();
    let resolved = resolve_read(&state, &path, grant_id.as_deref())?;
    let canonical = resolved.canonical.clone();
    match read_document_from_disk(&resolved) {
        Ok(response) => {
            if grant_id.is_some() {
                retain_document_authority(&state, &canonical)?;
            }
            let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            diagnostics_log::log_document_io_global(
                "document.read",
                &canonical,
                "ok",
                Some(response.fingerprint.byte_length),
                ms,
            );
            Ok(response)
        }
        Err(error) => {
            let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            diagnostics_log::log_document_io_global("document.read", &canonical, "err", None, ms);
            Err(error.into())
        }
    }
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn get_document_metadata(
    state: State<'_, AppState>,
    path: String,
) -> Result<FileMetadataResponse, AppErrorDto> {
    let resolved = resolve_authorized(&state, &path)?;
    get_metadata(&resolved).map_err(Into::into)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn save_document_atomic(
    state: State<'_, AppState>,
    request: SaveDocumentRequest,
) -> Result<SaveDocumentResponse, AppErrorDto> {
    let started = Instant::now();
    let resolved = resolve_authorized(&state, &request.path)?;
    let canonical = resolved.canonical.clone();
    // Text stays local to the save path — logging uses byte length only.
    let byte_length = Some(request.text.len() as u64);
    match atomic_save(&resolved, &request, &AtomicSaveTestHooks::default()) {
        Ok(response) => {
            let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            diagnostics_log::log_document_io_global(
                "document.save",
                &canonical,
                "ok",
                byte_length,
                ms,
            );
            register_self_save(&state, &response);
            Ok(response)
        }
        Err(error) => {
            let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            diagnostics_log::log_document_io_global(
                "document.save",
                &canonical,
                "err",
                byte_length,
                ms,
            );
            Err(error.into())
        }
    }
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn save_document_as_atomic(
    state: State<'_, AppState>,
    request: SaveDocumentAsRequest,
) -> Result<SaveDocumentResponse, AppErrorDto> {
    let started = Instant::now();
    let lease = {
        let mut guard = state.path_auth.lock().map_err(|_| AppErrorDto {
            code: crate::domain::errors::AppErrorCode::Unknown,
            message_key: "errors.unknown".to_string(),
            safe_details: None,
            retryable: false,
            cause_id: None,
        })?;
        guard
            .consume_document_save_lease(&request.lease_id)
            .map_err(AppErrorDto::from)?
    };
    let resolved = &lease.resolved;
    let canonical = resolved.canonical.clone();
    let byte_length = Some(request.text.len() as u64);
    match atomic_save_as(
        &lease,
        &request.text,
        &request.encoding,
        &request.line_ending,
        request.had_final_newline,
        &AtomicSaveTestHooks::default(),
    ) {
        Ok(response) => {
            retain_document_authority(&state, &canonical)?;
            let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            diagnostics_log::log_document_io_global(
                "document.saveAs",
                &canonical,
                "ok",
                byte_length,
                ms,
            );
            register_self_save(&state, &response);
            Ok(response)
        }
        Err(error) => {
            let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            diagnostics_log::log_document_io_global(
                "document.saveAs",
                &canonical,
                "err",
                byte_length,
                ms,
            );
            Err(error.into())
        }
    }
}
