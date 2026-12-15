use std::path::Path;
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::process::Command;

use tauri::State;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::state::AppState;

/// Reveal an authorized existing path in the OS file manager (select, do not open).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn reveal_in_file_manager(state: State<'_, AppState>, path: String) -> Result<(), AppErrorDto> {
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

    if !resolved.canonical.exists() {
        return Err(AppError::FileNotFound.into());
    }

    reveal_path(&resolved.canonical).map_err(AppErrorDto::from)
}

fn reveal_path(canonical: &Path) -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("open")
            .args(["-R"])
            .arg(canonical)
            .status()
            .map_err(|_| AppError::Internal("reveal-failed".into()))?;
        if status.success() {
            Ok(())
        } else {
            Err(AppError::Internal("reveal-failed".into()))
        }
    }

    #[cfg(target_os = "windows")]
    {
        // Single argv `/select,{path}` — spaces-safe; never cmd.exe.
        let arg = format!("/select,{}", canonical.display());
        let status = Command::new("explorer")
            .arg(arg)
            .status()
            .map_err(|_| AppError::Internal("reveal-failed".into()))?;
        // explorer often returns non-zero even on success; treat spawn success as OK.
        let _ = status;
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        // Best-effort: open parent directory (GA targets are macOS + Windows).
        let parent = canonical
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(canonical);
        open::that(parent).map_err(|_| AppError::Internal("reveal-failed".into()))
    }
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "macos")]
    use super::Command;
    use std::path::PathBuf;

    #[test]
    fn windows_select_arg_is_single_string() {
        let path = PathBuf::from(r"C:\Users\test\My Docs\note.md");
        let arg = format!("/select,{}", path.display());
        assert!(arg.starts_with("/select,"));
        assert!(arg.contains("My Docs"));
        // Must remain one argument — no separate /select token.
        assert!(!arg.split_whitespace().any(|p| p == "/select"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_reveal_args_use_dash_r() {
        // Smoke: builder shape for open -R <path>.
        let path = PathBuf::from("/tmp/note.md");
        let mut cmd = Command::new("open");
        cmd.args(["-R"]).arg(&path);
        let args: Vec<String> = cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert_eq!(args, vec!["-R".to_string(), "/tmp/note.md".to_string()]);
    }
}
