//! Mutate the native menu handles owned by Rust. The renderer supplies only
//! command enablement and a locale code, never menu text or accelerators.

use crate::domain::errors::{AppError, AppErrorCode, AppErrorDto};
use crate::menu::{dictionary, MenuItemHandles};
use tauri::State;

const MAX_MENU_ID_LEN: usize = 128;

fn invalid_argument() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::InvalidArgument,
        message_key: "errors.invalidArgument".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn validate_menu_id(id: &str) -> Result<(), AppErrorDto> {
    if id.is_empty() || id.len() > MAX_MENU_ID_LEN {
        return Err(invalid_argument());
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
    {
        return Err(invalid_argument());
    }
    Ok(())
}

/// Unknown ids are a no-op so the frontend can sync a superset of commands.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn menu_set_enabled(
    state: State<'_, MenuItemHandles>,
    id: String,
    enabled: bool,
) -> Result<(), AppErrorDto> {
    validate_menu_id(&id)?;
    state
        .set_enabled(&id, enabled)
        .map_err(|_| AppError::Internal("menu enablement".into()).into_dto())
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn menu_set_locale(
    state: State<'_, MenuItemHandles>,
    locale: String,
) -> Result<(), AppErrorDto> {
    let resource = dictionary(&locale).ok_or_else(invalid_argument)?;
    state
        .set_labels(resource)
        .map_err(|_| AppError::Internal("menu localization".into()).into_dto())
}
