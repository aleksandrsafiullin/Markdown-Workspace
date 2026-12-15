use std::path::Path;

use tauri::State;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::state::AppState;

/// Case-insensitive executable / script / shortcut deny list (FR-PREV-010 / D5).
const DENIED_EXTENSIONS: &[&str] = &[
    "exe", "bat", "cmd", "com", "msi", "scr", "ps1", "sh", "bash", "zsh", "command", "app", "dmg",
    "pkg", "dll", "so", "dylib", "js", "vbs", "hta", "lnk",
];

pub(crate) fn is_denied_executable_extension(path: &Path) -> bool {
    let Some(os_name) = path.file_name() else {
        return false;
    };
    // SEC-P8-06-001: fail closed when the final path component is not UTF-8.
    let Some(name) = os_name.to_str() else {
        return true;
    };
    let Some((_, ext)) = name.rsplit_once('.') else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    DENIED_EXTENSIONS.iter().any(|denied| *denied == lower)
}

/// Open an authorized existing file with the OS default app (not directories, not executables).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn open_authorized_path(state: State<'_, AppState>, path: String) -> Result<(), AppErrorDto> {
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

    let metadata = std::fs::metadata(&resolved.canonical).map_err(|_| AppError::FileNotFound)?;
    if metadata.is_dir() {
        return Err(AppError::InvalidPath.into());
    }
    if !metadata.is_file() {
        return Err(AppError::InvalidPath.into());
    }

    if is_denied_executable_extension(&resolved.canonical) {
        return Err(AppError::InvalidPath.into());
    }

    open::that(&resolved.canonical).map_err(|_| AppError::Internal("open-failed".into()).into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn deny_matrix_blocks_executables_and_script_hosts() {
        let denied = [
            "payload.exe",
            "run.BAT",
            "x.cmd",
            "a.com",
            "setup.msi",
            "joke.scr",
            "script.ps1",
            "run.sh",
            "x.bash",
            "x.zsh",
            "App.command",
            "Thing.app",
            "disk.dmg",
            "pkg.pkg",
            "lib.dll",
            "lib.so",
            "lib.dylib",
            "evil.js",
            "macro.vbs",
            "page.hta",
            "shortcut.lnk",
        ];
        for name in denied {
            assert!(
                is_denied_executable_extension(&PathBuf::from(format!("/workspace/{name}"))),
                "expected deny for {name}"
            );
        }
    }

    #[test]
    fn allow_matrix_keeps_safe_documents() {
        let allowed = [
            "doc.pdf",
            "photo.png",
            "notes.txt",
            "data.csv",
            "slide.pptx",
        ];
        for name in allowed {
            assert!(
                !is_denied_executable_extension(&PathBuf::from(format!("/workspace/{name}"))),
                "expected allow for {name}"
            );
        }
    }

    #[test]
    fn extensionless_and_markdown_allowed() {
        assert!(!is_denied_executable_extension(&PathBuf::from(
            "/workspace/README"
        )));
        assert!(!is_denied_executable_extension(&PathBuf::from(
            "/workspace/note.md"
        )));
    }

    #[cfg(unix)]
    #[test]
    fn non_utf8_file_name_is_denied() {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        let name = OsStr::from_bytes(b"evil\xff.js");
        let path = PathBuf::from("/workspace").join(name);
        assert!(
            is_denied_executable_extension(&path),
            "non-UTF-8 file names must fail closed"
        );
    }
}
