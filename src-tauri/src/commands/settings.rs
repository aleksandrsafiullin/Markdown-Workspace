use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const SETTINGS_FILE: &str = "settings.json";
const MAX_SETTINGS_BYTES: usize = 256 * 1024;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsReadResponse {
    pub settings: serde_json::Value,
    pub quarantined: bool,
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join(SETTINGS_FILE))
}

fn quarantine_corrupt_file(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "invalid settings path".to_string())?;
    let quarantine_name = format!("{file_name}.corrupt.{}", chrono_like_stamp());
    let quarantine_path = path.with_file_name(quarantine_name);
    fs::rename(path, quarantine_path).map_err(|error| error.to_string())
}

fn chrono_like_stamp() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis())
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "settings directory missing".to_string())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let temp_path = parent.join(format!(".{}.tmp", chrono_like_stamp()));
    fs::write(&temp_path, content).map_err(|error| error.to_string())?;
    fs::rename(&temp_path, path).map_err(|error| {
        let _ = fs::remove_file(&temp_path);
        error.to_string()
    })
}

fn default_settings() -> serde_json::Value {
    serde_json::json!({
        "schemaVersion": 1,
        "locale": "system",
        "onboardingDismissed": false,
        "appearance": {
            "appTheme": "system",
            "previewTheme": "reading",
            "reducedMotion": "system"
        },
        "editor": {
            "fontFamily": "system-mono",
            "fontSizePx": 14,
            "lineWrapping": true,
            "lineNumbers": true,
            "tabSize": 2,
            "indentWithTabs": false,
            "highlightActiveLine": true,
            "largeFileOverrides": {
                "disableLineNumbers": true,
                "disableActiveLineHighlight": true,
                "forceLineWrapping": true
            }
        },
        "files": {
            "cleanExternalChange": "auto-reload",
            "autosaveOriginal": false,
            "autosaveIdleMs": 30000,
            "preserveLineEndings": true,
            "recoveryEnabled": true,
            "recoveryIdleMs": 2000,
            "recoveryRetentionDays": 14,
            "imageAssetsRelativeDir": "assets"
        },
        "preview": {
            "remoteImagePolicy": "ask",
            "syncScroll": true,
            "showFrontMatter": true,
            "customCss": ""
        },
        "updates": {
            "automaticChecks": false,
            "channel": "stable"
        }
    })
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn settings_read(app: AppHandle) -> Result<SettingsReadResponse, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        let defaults = default_settings();
        return Ok(SettingsReadResponse {
            settings: defaults,
            quarantined: false,
        });
    }

    let bytes = fs::read(&path).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_SETTINGS_BYTES {
        quarantine_corrupt_file(&path)?;
        return Ok(SettingsReadResponse {
            settings: default_settings(),
            quarantined: true,
        });
    }

    if let Ok(settings) = serde_json::from_slice::<serde_json::Value>(&bytes) {
        Ok(SettingsReadResponse {
            settings,
            quarantined: false,
        })
    } else {
        quarantine_corrupt_file(&path)?;
        Ok(SettingsReadResponse {
            settings: default_settings(),
            quarantined: true,
        })
    }
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn settings_write(app: AppHandle, settings: serde_json::Value) -> Result<(), String> {
    let serialized = serde_json::to_string_pretty(&settings).map_err(|error| error.to_string())?;
    if serialized.len() > MAX_SETTINGS_BYTES {
        return Err("settings payload too large".to_string());
    }

    if !settings.is_object() {
        return Err("settings payload must be an object".to_string());
    }

    let path = settings_path(&app)?;
    atomic_write(&path, &serialized)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn settings_reset(app: AppHandle) -> Result<serde_json::Value, String> {
    let defaults = default_settings();
    let path = settings_path(&app)?;
    let serialized = serde_json::to_string_pretty(&defaults).map_err(|error| error.to_string())?;
    atomic_write(&path, &serialized)?;
    Ok(defaults)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_settings_has_schema_version() {
        let settings = default_settings();
        assert_eq!(settings.get("schemaVersion"), Some(&serde_json::json!(1)));
    }
}
