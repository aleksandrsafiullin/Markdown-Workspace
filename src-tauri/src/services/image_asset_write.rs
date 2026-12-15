//! Authorized image asset write for paste/drop (P7-05 / FR-EDIT-010).
//!
//! Create-only publish (`OpenOptions::create_new`) — never overwrite via rename.
//!
//! `relativeDir` validation rules — keep in sync with
//! `src/domain/editor/image-paste.ts` (`clampImageAssetsRelativeDir`).

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::errors::{AppError, AppErrorCode, AppErrorDto};
use crate::services::asset_io::MAX_ASSET_BYTES;
use crate::services::path_auth::PathAuthService;

const ROLLBACK_TTL: Duration = Duration::from_mins(5);
const MAX_COLLISION_RETRIES: u32 = 100;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteImageAssetRequest {
    pub document_path: String,
    pub relative_dir: String,
    pub file_stem: Option<String>,
    pub extension: String,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteImageAssetResponse {
    pub canonical_path: String,
    pub relative_markdown_path: String,
    pub byte_length: u64,
    pub rollback_token: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackImageAssetRequest {
    pub rollback_token: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackImageAssetResponse {
    pub ok: bool,
}

struct RollbackEntry {
    canonical: PathBuf,
    created_at: Instant,
}

/// Process-local single-use rollback allowlist (token → path).
#[derive(Default)]
pub struct ImageAssetRollbackAllowlist {
    entries: HashMap<String, RollbackEntry>,
}

impl ImageAssetRollbackAllowlist {
    pub fn new() -> Self {
        Self::default()
    }

    fn purge_expired(&mut self) {
        let now = Instant::now();
        self.entries
            .retain(|_, entry| now.duration_since(entry.created_at) < ROLLBACK_TTL);
    }

    pub fn insert(&mut self, token: String, canonical: PathBuf) {
        self.purge_expired();
        self.entries.insert(
            token,
            RollbackEntry {
                canonical,
                created_at: Instant::now(),
            },
        );
    }

    pub fn take(&mut self, token: &str) -> Option<PathBuf> {
        self.purge_expired();
        self.entries.remove(token).map(|entry| entry.canonical)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageExtension {
    Png,
    Jpg,
    Gif,
    Webp,
}

impl ImageExtension {
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "png" => Some(Self::Png),
            "jpg" | "jpeg" => Some(Self::Jpg),
            "gif" => Some(Self::Gif),
            "webp" => Some(Self::Webp),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpg => "jpg",
            Self::Gif => "gif",
            Self::Webp => "webp",
        }
    }
}

/// Validate relativeDir — fail closed (no silent `"assets"` substitution).
/// Keep rules in sync with FE `clampImageAssetsRelativeDir`.
pub fn validate_relative_dir(value: &str) -> Result<String, AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(AppError::InvalidPath);
    }
    if trimmed.contains('\\') {
        return Err(AppError::InvalidPath);
    }
    if trimmed.starts_with('/') || looks_like_windows_absolute(trimmed) {
        return Err(AppError::InvalidPath);
    }
    let cleaned: Vec<&str> = trimmed
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();
    if cleaned.is_empty() {
        return Err(AppError::InvalidPath);
    }
    for segment in &cleaned {
        if *segment == "." || *segment == ".." {
            return Err(AppError::InvalidPath);
        }
        if segment.contains('\\') {
            return Err(AppError::InvalidPath);
        }
    }
    Ok(cleaned.join("/"))
}

fn looks_like_windows_absolute(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

/// Reject oversized base64 **before** allocating a full decoded buffer.
pub fn estimate_decoded_base64_len(b64: &str) -> u64 {
    let len = b64.len() as u64;
    let padding = b64.bytes().rev().take_while(|b| *b == b'=').count() as u64;
    len.saturating_mul(3)
        .saturating_div(4)
        .saturating_sub(padding)
}

pub fn decode_image_bytes(bytes_base64: &str) -> Result<Vec<u8>, AppErrorDto> {
    if estimate_decoded_base64_len(bytes_base64) > MAX_ASSET_BYTES {
        return Err(image_too_large_dto());
    }
    let decoded = STANDARD
        .decode(bytes_base64.as_bytes())
        .map_err(|_| unsupported_format_dto())?;
    if decoded.len() as u64 > MAX_ASSET_BYTES {
        return Err(image_too_large_dto());
    }
    Ok(decoded)
}

pub fn sniff_image_magic(bytes: &[u8]) -> Option<ImageExtension> {
    if bytes.len() >= 8 && bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some(ImageExtension::Png);
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some(ImageExtension::Jpg);
    }
    if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return Some(ImageExtension::Gif);
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some(ImageExtension::Webp);
    }
    None
}

fn sanitize_stem(raw: Option<&str>) -> String {
    let stem = raw
        .map(|value| {
            Path::new(value)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(value)
        })
        .unwrap_or("pasted-image");
    let mut out = String::new();
    for ch in stem.chars() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-' {
            out.push(ch);
        } else {
            out.push('-');
        }
    }
    while out.contains("--") {
        out = out.replace("--", "-");
    }
    let trimmed = out.trim_matches(|c| c == '-' || c == '.').chars().take(40);
    let result: String = trimmed.collect();
    if result.is_empty() {
        "pasted-image".to_string()
    } else {
        result
    }
}

fn format_utc_compact(now: SystemTime) -> String {
    let secs = now
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (year, month, day, hour, min, sec) = civil_from_unix(secs);
    format!("{year:04}{month:02}{day:02}{hour:02}{min:02}{sec:02}")
}

/// Civil UTC date/time from Unix seconds (Howard Hinnant algorithm).
#[allow(
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss,
    clippy::cast_possible_truncation
)]
fn civil_from_unix(secs: u64) -> (i32, u32, u32, u32, u32, u32) {
    let z = (secs / 86_400) as i64 + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    let tod = secs % 86_400;
    let hour = (tod / 3600) as u32;
    let min = ((tod % 3600) / 60) as u32;
    let sec = (tod % 60) as u32;
    (year as i32, m as u32, d as u32, hour, min, sec)
}

fn rand4_hex() -> String {
    let id = Uuid::new_v4();
    hex::encode(id.as_bytes())[..4].to_string()
}

fn candidate_names(stem: &str, ext: ImageExtension, stamp: &str, rand4: &str) -> Vec<String> {
    let base = format!("{stem}-{stamp}-{rand4}.{ext}", ext = ext.as_str());
    let mut names = vec![base.clone()];
    for n in 2..=MAX_COLLISION_RETRIES {
        names.push(format!(
            "{stem}-{stamp}-{rand4}-{n}.{ext}",
            ext = ext.as_str()
        ));
    }
    names
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

fn relative_markdown_path(document_dir: &Path, file: &Path) -> Result<String, AppError> {
    let rel = file
        .strip_prefix(document_dir)
        .map_err(|_| AppError::InvalidPath)?;
    let mut parts = Vec::new();
    for component in rel.components() {
        match component {
            Component::Normal(os) => {
                parts.push(os.to_string_lossy().to_string());
            }
            Component::CurDir => {}
            _ => return Err(AppError::InvalidPath),
        }
    }
    if parts.is_empty() {
        return Err(AppError::InvalidPath);
    }
    Ok(parts.join("/"))
}

fn write_create_new(path: &Path, bytes: &[u8]) -> Result<(), std::io::Error> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes)?;
    file.flush()?;
    let _ = file.sync_all();
    Ok(())
}

fn image_too_large_dto() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::WriteFailed,
        message_key: "editor.imagePaste.tooLarge".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn unsupported_format_dto() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::InvalidPath,
        message_key: "editor.imagePaste.unsupportedFormat".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn write_failed_dto() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::WriteFailed,
        message_key: "editor.imagePaste.writeFailed".to_string(),
        safe_details: None,
        retryable: true,
        cause_id: None,
    }
}

/// Test / production write entry. `force_first_name` overrides the first candidate (tests).
pub fn write_authorized_image_asset(
    path_auth: &PathAuthService,
    rollback: &Mutex<ImageAssetRollbackAllowlist>,
    request: &WriteImageAssetRequest,
    force_first_name: Option<&str>,
) -> Result<WriteImageAssetResponse, AppErrorDto> {
    let declared_ext =
        ImageExtension::parse(&request.extension).ok_or_else(unsupported_format_dto)?;

    let relative_dir = validate_relative_dir(&request.relative_dir).map_err(AppErrorDto::from)?;

    let decoded = decode_image_bytes(&request.bytes_base64)?;
    let sniffed = sniff_image_magic(&decoded).ok_or_else(unsupported_format_dto)?;
    if sniffed != declared_ext {
        // Allow jpg/jpeg alias only — both map to Jpg.
        return Err(unsupported_format_dto());
    }

    let resolved = path_auth
        .resolve_authorized_path(&request.document_path)
        .map_err(AppErrorDto::from)?;
    let document_dir = resolved
        .canonical
        .parent()
        .ok_or(AppError::InvalidPath)
        .map_err(AppErrorDto::from)?
        .to_path_buf();
    let document_dir = fs::canonicalize(&document_dir).map_err(|_| AppError::InvalidPath)?;
    if !path_auth.is_authorized(&document_dir) {
        return Err(AppError::OutsideAuthorizedScope.into());
    }

    let mut dest_dir = document_dir.clone();
    for segment in relative_dir.split('/') {
        dest_dir.push(segment);
    }
    fs::create_dir_all(&dest_dir).map_err(|_| write_failed_dto())?;
    let dest_dir = fs::canonicalize(&dest_dir).map_err(|_| AppError::InvalidPath)?;
    if !path_auth.is_authorized(&dest_dir) {
        return Err(AppError::OutsideAuthorizedScope.into());
    }

    let stem = sanitize_stem(request.file_stem.as_deref());
    let stamp = format_utc_compact(SystemTime::now());
    let rand4 = rand4_hex();
    let mut names = candidate_names(&stem, sniffed, &stamp, &rand4);
    if let Some(forced) = force_first_name {
        names.insert(0, forced.to_string());
    }

    let mut written: Option<PathBuf> = None;
    for name in names {
        let final_path = dest_dir.join(&name);
        match write_create_new(&final_path, &decoded) {
            Ok(()) => {
                written = Some(final_path);
                break;
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(write_failed_dto()),
        }
    }

    let final_path = written.ok_or_else(write_failed_dto)?;
    let final_canonical = fs::canonicalize(&final_path).map_err(|_| AppError::InvalidPath)?;
    if !path_auth.is_authorized(&final_canonical) {
        let _ = fs::remove_file(&final_canonical);
        return Err(AppError::OutsideAuthorizedScope.into());
    }

    let relative_markdown_path =
        relative_markdown_path(&document_dir, &final_canonical).map_err(AppErrorDto::from)?;

    let rollback_token = hex::encode(Uuid::new_v4().as_bytes());
    {
        let Ok(mut guard) = rollback.lock() else {
            // No orphan file without a recoverable token.
            let _ = fs::remove_file(&final_canonical);
            return Err(write_failed_dto());
        };
        guard.insert(rollback_token.clone(), final_canonical.clone());
    }

    Ok(WriteImageAssetResponse {
        canonical_path: path_to_string(&final_canonical),
        relative_markdown_path,
        byte_length: decoded.len() as u64,
        rollback_token,
    })
}

pub fn rollback_authorized_image_asset(
    path_auth: &PathAuthService,
    rollback: &Mutex<ImageAssetRollbackAllowlist>,
    request: &RollbackImageAssetRequest,
) -> Result<RollbackImageAssetResponse, AppErrorDto> {
    let token = request.rollback_token.trim();
    if token.is_empty() {
        return Err(AppError::InvalidPath.into());
    }

    let canonical = {
        let mut guard = rollback.lock().map_err(|_| AppErrorDto {
            code: AppErrorCode::Unknown,
            message_key: "errors.unknown".to_string(),
            safe_details: None,
            retryable: false,
            cause_id: None,
        })?;
        guard.take(token)
    };

    let Some(canonical) = canonical else {
        return Err(AppErrorDto {
            code: AppErrorCode::InvalidPath,
            message_key: "editor.imagePaste.rollbackFailed".to_string(),
            safe_details: None,
            retryable: false,
            cause_id: None,
        });
    };

    if !path_auth.is_authorized(&canonical) {
        return Err(AppError::OutsideAuthorizedScope.into());
    }

    let metadata = fs::symlink_metadata(&canonical).map_err(|_| AppError::FileNotFound)?;
    if !metadata.is_file() {
        return Err(AppError::InvalidPath.into());
    }

    fs::remove_file(&canonical).map_err(|_| AppErrorDto {
        code: AppErrorCode::WriteFailed,
        message_key: "editor.imagePaste.rollbackFailed".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    })?;

    Ok(RollbackImageAssetResponse { ok: true })
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-img-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp");
        path
    }

    fn png_bytes() -> Vec<u8> {
        let mut bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        bytes.extend_from_slice(b"mw-test-png-payload");
        bytes
    }

    fn auth_with_root(root: &Path) -> PathAuthService {
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&root.to_string_lossy())
            .expect("authorize");
        auth
    }

    #[test]
    fn validate_relative_dir_rejects_escape() {
        assert!(validate_relative_dir("assets").is_ok());
        assert!(validate_relative_dir("notes/media").is_ok());
        assert!(validate_relative_dir("../x").is_err());
        assert!(validate_relative_dir("/abs").is_err());
        assert!(validate_relative_dir("a\\b").is_err());
        assert!(validate_relative_dir("").is_err());
    }

    #[test]
    fn rejects_oversize_before_full_decode() {
        // ~17 MiB decoded estimate without allocating 17 MiB of image data.
        let huge = "A".repeat((MAX_ASSET_BYTES as usize + 1024) * 4 / 3);
        let err = decode_image_bytes(&huge).expect_err("oversize");
        assert_eq!(err.message_key, "editor.imagePaste.tooLarge");
    }

    #[test]
    fn create_only_preserves_existing_bytes() {
        let root = temp_dir("create-only");
        let doc = root.join("note.md");
        fs::write(&doc, b"# note").expect("doc");
        let assets = root.join("assets");
        fs::create_dir_all(&assets).expect("assets");
        let keep = assets.join("keep-me.png");
        let keep_bytes = b"EXISTING-KEEP-ME-BYTES-DO-NOT-TOUCH";
        fs::write(&keep, keep_bytes).expect("keep");

        let auth = auth_with_root(&root);
        let rollback = Mutex::new(ImageAssetRollbackAllowlist::new());
        let request = WriteImageAssetRequest {
            document_path: path_to_string(&doc),
            relative_dir: "assets".into(),
            file_stem: Some("pasted".into()),
            extension: "png".into(),
            bytes_base64: STANDARD.encode(png_bytes()),
        };

        let response =
            write_authorized_image_asset(&auth, &rollback, &request, Some("keep-me.png"))
                .expect("write");

        let after = fs::read(&keep).expect("read keep");
        assert_eq!(after, keep_bytes, "existing file must be byte-identical");
        assert_ne!(
            PathBuf::from(&response.canonical_path),
            keep,
            "must create a different file"
        );
        assert!(PathBuf::from(&response.canonical_path).exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rollback_token_deletes_only_allowlisted() {
        let root = temp_dir("rollback");
        let doc = root.join("note.md");
        fs::write(&doc, b"# note").expect("doc");
        let auth = auth_with_root(&root);
        let rollback = Mutex::new(ImageAssetRollbackAllowlist::new());
        let request = WriteImageAssetRequest {
            document_path: path_to_string(&doc),
            relative_dir: "assets".into(),
            file_stem: Some("pasted".into()),
            extension: "png".into(),
            bytes_base64: STANDARD.encode(png_bytes()),
        };
        let response =
            write_authorized_image_asset(&auth, &rollback, &request, None).expect("write");
        assert!(PathBuf::from(&response.canonical_path).exists());

        let denied = rollback_authorized_image_asset(
            &auth,
            &rollback,
            &RollbackImageAssetRequest {
                rollback_token: "unknown-token".into(),
            },
        );
        assert!(denied.is_err());
        assert!(PathBuf::from(&response.canonical_path).exists());

        rollback_authorized_image_asset(
            &auth,
            &rollback,
            &RollbackImageAssetRequest {
                rollback_token: response.rollback_token.clone(),
            },
        )
        .expect("rollback");
        assert!(!PathBuf::from(&response.canonical_path).exists());

        // Single-use: second attempt fails, no crash.
        let reused = rollback_authorized_image_asset(
            &auth,
            &rollback,
            &RollbackImageAssetRequest {
                rollback_token: response.rollback_token,
            },
        );
        assert!(reused.is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_svg_magic() {
        assert!(sniff_image_magic(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>").is_none());
    }
}
