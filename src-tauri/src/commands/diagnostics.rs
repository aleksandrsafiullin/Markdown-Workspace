//! Logs + diagnostics bundle IPC (P8-08). Closed command list — no `append_event`.

use std::fs;

use serde::Deserialize;
use tauri::{AppHandle, State};

use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::diagnostics_bundle::{
    build_preview, export_diagnostics_bundle, BundleInputs, DiagnosticsExportResponse,
    DiagnosticsPreviewDto,
};
use crate::services::diagnostics_log::{self, DiagnosticsLog};
use crate::services::session_persistence::{self, RECENT_FILE};
use crate::services::workspace_persistence::{self, WORKSPACE_FILE};
use crate::state::{self, AppState};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsExportRequest {
    pub destination_path: String,
    pub include_logs: bool,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogsClearResponse {
    pub cleared_files: u32,
}

fn internal(message: &str) -> AppErrorDto {
    AppError::Internal(message.into()).into()
}

fn open_logs(app: &AppHandle) -> Result<DiagnosticsLog, AppErrorDto> {
    let dir = if let Some(log) = diagnostics_log::global() {
        log.logs_dir().to_path_buf()
    } else {
        state::logs_dir(app).map_err(|_| internal("logs-dir"))?
    };
    DiagnosticsLog::open(dir).map_err(|_| internal("logs-dir"))
}

fn read_settings_value(app: &AppHandle) -> serde_json::Value {
    let Ok(path) = state::app_data_file(app, "settings.json") else {
        return serde_json::json!({ "schemaVersion": 1 });
    };
    fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_else(|| serde_json::json!({ "schemaVersion": 1 }))
}

fn workspace_root_paths(app: &AppHandle, state: &AppState) -> Vec<String> {
    if let Ok(path) = state::app_data_file(app, WORKSPACE_FILE) {
        if let Ok(workspace) = workspace_persistence::read_workspace(&path) {
            return workspace
                .roots
                .into_iter()
                .map(|entry| entry.canonical_path)
                .collect();
        }
    }
    let Ok(guard) = state.path_auth.lock() else {
        return Vec::new();
    };
    guard.list_roots()
}

fn recent_paths(app: &AppHandle) -> Vec<String> {
    let Ok(path) = state::app_data_file(app, RECENT_FILE) else {
        return Vec::new();
    };
    session_persistence::read_recent(&path)
        .map(|recent| {
            recent
                .items
                .into_iter()
                .map(|item| item.canonical_path)
                .collect()
        })
        .unwrap_or_default()
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn logs_open_directory(app: AppHandle) -> Result<(), AppErrorDto> {
    let dir = state::logs_dir(&app).map_err(|_| internal("logs-dir"))?;
    open::that(&dir).map_err(|_| internal("open-logs-dir"))?;
    Ok(())
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn logs_clear(app: AppHandle) -> Result<LogsClearResponse, AppErrorDto> {
    let log = open_logs(&app)?;
    let cleared_files = log.clear_allowlisted();
    Ok(LogsClearResponse { cleared_files })
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value, clippy::unnecessary_wraps)]
pub fn diagnostics_preview(app: AppHandle) -> Result<DiagnosticsPreviewDto, AppErrorDto> {
    let log = open_logs(&app).ok();
    Ok(build_preview(log.as_ref()))
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn diagnostics_export_bundle(
    app: AppHandle,
    state: State<'_, AppState>,
    request: DiagnosticsExportRequest,
) -> Result<DiagnosticsExportResponse, AppErrorDto> {
    let app_data = state::app_data_dir(&app).map_err(|_| internal("app-data"))?;
    let settings = read_settings_value(&app);
    let roots = workspace_root_paths(&app, &state);
    let recent = recent_paths(&app);
    let logs = open_logs(&app).ok();
    let destination_path = request.destination_path;
    let include_logs = request.include_logs;

    let result = tauri::async_runtime::spawn_blocking(move || {
        export_diagnostics_bundle(
            &destination_path,
            include_logs,
            &BundleInputs {
                settings,
                workspace_root_paths: roots,
                recent_paths: recent,
                app_data_dir: app_data,
                logs,
            },
        )
    })
    .await
    .map_err(|_| internal("diagnostics-export-join"))?;

    result.map_err(AppErrorDto::from)
}
