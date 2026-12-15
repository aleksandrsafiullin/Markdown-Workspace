use std::fs;
use std::path::Path;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;

use crate::domain::errors::AppError;
use crate::services::path_auth::ResolvedPath;

/// Max asset / pasted-image payload (16 MiB). Shared with image paste write (P7-05).
pub const MAX_ASSET_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizedAssetResponse {
    pub data_url: String,
    pub mime_type: String,
    pub byte_length: u64,
}

pub fn read_authorized_asset(resolved: &ResolvedPath) -> Result<AuthorizedAssetResponse, AppError> {
    let metadata = fs::metadata(&resolved.canonical).map_err(|_| AppError::FileNotFound)?;
    if !metadata.is_file() {
        return Err(AppError::InvalidPath);
    }
    if metadata.len() > MAX_ASSET_BYTES {
        return Err(AppError::ReadFailed);
    }
    let bytes = fs::read(&resolved.canonical).map_err(|_| AppError::ReadFailed)?;
    let mime_type = guess_mime_type(&resolved.canonical);
    let encoded = STANDARD.encode(bytes);
    let data_url = format!("data:{mime_type};base64,{encoded}");
    Ok(AuthorizedAssetResponse {
        data_url,
        mime_type,
        byte_length: metadata.len(),
    })
}

fn guess_mime_type(path: &Path) -> String {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some(ext) if ext == "jpg" || ext == "jpeg" => "image/jpeg",
        _ => "application/octet-stream",
    }
    .to_string()
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use crate::services::path_auth::{display_path, PathAuthService};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-asset-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    #[test]
    fn reads_authorized_image_as_data_url() {
        let root = temp_dir("image");
        let image = root.join("photo.png");
        fs::write(&image, [0x89, 0x50, 0x4E, 0x47]).expect("write");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&root.to_string_lossy())
            .expect("auth");
        let resolved = auth
            .resolve_authorized_path(&image.to_string_lossy())
            .expect("resolve");
        let response = read_authorized_asset(&ResolvedPath {
            canonical: resolved.canonical,
            display: display_path(&image.to_string_lossy()),
        })
        .expect("read");
        assert!(response.data_url.starts_with("data:image/png;base64,"));
    }
}
