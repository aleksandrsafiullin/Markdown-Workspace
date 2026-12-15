use tauri::State;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::asset_io::{read_authorized_asset, AuthorizedAssetResponse};
use crate::state::AppState;

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn read_authorized_asset_command(
    state: State<'_, AppState>,
    path: String,
) -> Result<AuthorizedAssetResponse, AppErrorDto> {
    let guard = state.path_auth.lock().map_err(|_| AppErrorDto {
        code: crate::domain::errors::AppErrorCode::Unknown,
        message_key: "errors.unknown".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    })?;
    let resolved = guard
        .resolve_authorized_path(&path)
        .map_err(AppErrorDto::from)?;
    read_authorized_asset(&resolved).map_err(Into::into)
}

fn is_allowed_external_url(raw: &str) -> bool {
    if raw.is_empty() || raw.chars().any(char::is_whitespace) {
        return false;
    }
    let Ok(parsed) = url::Url::parse(raw) else {
        return false;
    };
    matches!(parsed.scheme(), "http" | "https" | "mailto")
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn open_external_url(url: String) -> Result<(), AppErrorDto> {
    if !is_allowed_external_url(&url) {
        return Err(AppError::InvalidPath.into());
    }
    open::that(url).map_err(|_| AppError::Internal("open-failed".into()).into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_http_https_mailto() {
        assert!(is_allowed_external_url("https://example.com/path"));
        assert!(is_allowed_external_url("http://example.com"));
        assert!(is_allowed_external_url("mailto:user@example.com"));
        assert!(is_allowed_external_url("HTTPS://EXAMPLE.COM"));
    }

    #[test]
    fn rejects_unsafe_schemes() {
        let blocked = [
            "javascript:alert(1)",
            "javascript:https://evil",
            "data:text/html,hi",
            "file:///etc/passwd",
            "vbscript:msgbox",
            "about:blank",
            "//evil.example",
            "",
            "   ",
            "ftp://example.com",
            "http://example.com\n",
        ];
        for url in blocked {
            assert!(!is_allowed_external_url(url), "expected block for {url:?}");
        }
    }

    #[test]
    fn rejects_whitespace_padded_urls() {
        assert!(!is_allowed_external_url(" https://example.com"));
        assert!(!is_allowed_external_url("https://example.com "));
    }
}
