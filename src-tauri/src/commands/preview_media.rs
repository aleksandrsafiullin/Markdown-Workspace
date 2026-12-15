use tauri::State;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::preview_media_write::{
    write_preview_media_file_at as write_service, WritePreviewMediaIpcRequest,
    WritePreviewMediaRequest, WritePreviewMediaResponse,
};
use crate::state::AppState;

fn lock_error() -> AppErrorDto {
    AppError::Internal("path-auth-lock".into()).into()
}

fn join_error() -> AppErrorDto {
    AppError::Internal("preview-media-write-join".into()).into()
}

/// Decode + disk write on a blocking pool thread (≤ `MAX_ASSET_BYTES`) — SEC-MEDIA-05-002.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn write_preview_media_file(
    state: State<'_, AppState>,
    request: WritePreviewMediaIpcRequest,
) -> Result<WritePreviewMediaResponse, AppErrorDto> {
    let (auth, resolved) = {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        let resolved = guard
            .consume_save_lease(&request.lease_id, "previewMedia.write")
            .map_err(AppErrorDto::from)?;
        (guard.clone(), resolved)
    };
    let internal = WritePreviewMediaRequest {
        destination_path: resolved.canonical.to_string_lossy().into_owned(),
        bytes_base64: request.bytes_base64,
        media_kind: request.media_kind,
    };
    tauri::async_runtime::spawn_blocking(move || write_service(&auth, &resolved, &internal))
        .await
        .map_err(|_| join_error())?
}
