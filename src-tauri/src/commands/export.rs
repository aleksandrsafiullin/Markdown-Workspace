use tauri::State;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::html_export_write::{
    export_standalone_html_at as export_service, ExportStandaloneHtmlIpcRequest,
    ExportStandaloneHtmlRequest, ExportStandaloneHtmlResponse,
};
use crate::state::AppState;

fn lock_error() -> AppErrorDto {
    AppError::Internal("path-auth-lock".into()).into()
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn export_standalone_html(
    state: State<'_, AppState>,
    request: ExportStandaloneHtmlIpcRequest,
) -> Result<ExportStandaloneHtmlResponse, AppErrorDto> {
    let (auth, resolved) = {
        let mut guard = state.path_auth.lock().map_err(|_| lock_error())?;
        let resolved = guard
            .consume_save_lease(&request.lease_id, "export.html")
            .map_err(AppErrorDto::from)?;
        (guard.clone(), resolved)
    };
    let internal = ExportStandaloneHtmlRequest {
        destination_path: resolved.canonical.to_string_lossy().into_owned(),
        html: request.html,
        asset_copies: request.asset_copies,
    };
    export_service(&auth, &resolved, &internal).map_err(Into::into)
}
