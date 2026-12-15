use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;
use uuid::Uuid;

type CauseLogger = fn(&str, AppErrorCode);

static CAUSE_LOGGER: OnceLock<CauseLogger> = OnceLock::new();

/// Register a logger invoked when `cause_id` is generated (P8-08). Idempotent first-wins.
pub fn install_cause_logger(logger: CauseLogger) {
    let _ = CAUSE_LOGGER.set(logger);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AppErrorCode {
    FileNotFound,
    PermissionDenied,
    OutsideAuthorizedScope,
    UnsupportedEncoding,
    InvalidPath,
    ReadFailed,
    WriteFailed,
    DiskChanged,
    AtomicReplaceFailed,
    RecoveryUnavailable,
    SearchCancelled,
    SearchFailed,
    WatchFailed,
    ExportFailed,
    UpdateFailed,
    InvalidSettings,
    InvalidArgument,
    PathAlreadyExists,
    CrossRootMove,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppErrorDto {
    pub code: AppErrorCode,
    pub message_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub safe_details: Option<HashMap<String, serde_json::Value>>,
    pub retryable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cause_id: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("file not found")]
    FileNotFound,
    #[error("permission denied")]
    PermissionDenied,
    #[error("outside authorized scope")]
    OutsideAuthorizedScope,
    #[error("unsupported encoding")]
    UnsupportedEncoding,
    #[error("invalid path")]
    InvalidPath,
    #[error("read failed")]
    ReadFailed,
    #[error("write failed")]
    WriteFailed,
    #[error("disk changed")]
    DiskChanged,
    #[error("atomic replace failed")]
    AtomicReplaceFailed,
    #[error("recovery unavailable")]
    RecoveryUnavailable,
    #[error("invalid settings")]
    InvalidSettings,
    #[error("path already exists")]
    PathAlreadyExists,
    #[error("cross-root move rejected")]
    CrossRootMove,
    #[error("watch failed")]
    WatchFailed,
    #[error("export failed")]
    ExportFailed,
    #[error("internal error: {0}")]
    Internal(String),
}

impl AppError {
    pub fn message_key(&self) -> &'static str {
        match self {
            Self::FileNotFound => "errors.fileNotFound",
            Self::PermissionDenied => "errors.permissionDenied",
            Self::OutsideAuthorizedScope => "errors.outsideAuthorizedScope",
            Self::UnsupportedEncoding => "errors.unsupportedEncoding",
            Self::InvalidPath => "errors.invalidPath",
            Self::ReadFailed => "errors.readFailed",
            Self::WriteFailed => "errors.writeFailed",
            Self::DiskChanged => "errors.diskChanged",
            Self::AtomicReplaceFailed => "errors.atomicReplaceFailed",
            Self::RecoveryUnavailable => "errors.recoveryUnavailable",
            Self::InvalidSettings => "errors.invalidSettings",
            Self::PathAlreadyExists => "errors.pathAlreadyExists",
            Self::CrossRootMove => "errors.crossRootMove",
            Self::WatchFailed => "errors.watchFailed",
            Self::ExportFailed => "errors.exportFailed",
            Self::Internal(_) => "errors.unknown",
        }
    }

    pub fn code(&self) -> AppErrorCode {
        match self {
            Self::FileNotFound => AppErrorCode::FileNotFound,
            Self::PermissionDenied => AppErrorCode::PermissionDenied,
            Self::OutsideAuthorizedScope => AppErrorCode::OutsideAuthorizedScope,
            Self::UnsupportedEncoding => AppErrorCode::UnsupportedEncoding,
            Self::InvalidPath => AppErrorCode::InvalidPath,
            Self::ReadFailed => AppErrorCode::ReadFailed,
            Self::WriteFailed => AppErrorCode::WriteFailed,
            Self::DiskChanged => AppErrorCode::DiskChanged,
            Self::AtomicReplaceFailed => AppErrorCode::AtomicReplaceFailed,
            Self::RecoveryUnavailable => AppErrorCode::RecoveryUnavailable,
            Self::InvalidSettings => AppErrorCode::InvalidSettings,
            Self::PathAlreadyExists => AppErrorCode::PathAlreadyExists,
            Self::CrossRootMove => AppErrorCode::CrossRootMove,
            Self::WatchFailed => AppErrorCode::WatchFailed,
            Self::ExportFailed => AppErrorCode::ExportFailed,
            Self::Internal(_) => AppErrorCode::Unknown,
        }
    }

    pub fn retryable(&self) -> bool {
        matches!(
            self,
            Self::WriteFailed
                | Self::AtomicReplaceFailed
                | Self::ReadFailed
                | Self::RecoveryUnavailable
                | Self::ExportFailed
        )
    }

    pub fn into_dto(self) -> AppErrorDto {
        let code = self.code();
        let cause_id = match &self {
            Self::Internal(_) | Self::WatchFailed => Some(Uuid::new_v4().to_string()),
            _ => None,
        };
        if let Some(ref id) = cause_id {
            if let Some(logger) = CAUSE_LOGGER.get() {
                logger(id, code);
            }
        }
        AppErrorDto {
            code,
            message_key: self.message_key().to_string(),
            safe_details: None,
            retryable: self.retryable(),
            cause_id,
        }
    }

    pub fn watch_failed_cap(cap: &str) -> AppErrorDto {
        let mut safe_details = HashMap::new();
        safe_details.insert(
            "cap".to_string(),
            serde_json::Value::String(cap.to_string()),
        );
        AppErrorDto {
            code: AppErrorCode::WatchFailed,
            message_key: "errors.watchFailed".to_string(),
            safe_details: Some(safe_details),
            retryable: false,
            cause_id: None,
        }
    }
}

impl From<AppError> for AppErrorDto {
    fn from(value: AppError) -> Self {
        value.into_dto()
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn error_codes_use_screaming_snake_case_serialization() {
        let dto = AppError::DiskChanged.into_dto();
        let json = serde_json::to_value(&dto).unwrap_or_else(|_| serde_json::json!({}));
        assert_eq!(json.get("code"), Some(&serde_json::json!("DISK_CHANGED")));
    }
}
