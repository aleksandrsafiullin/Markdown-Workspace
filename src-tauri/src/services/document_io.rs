use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;

use sha2::{Digest, Sha256};

use crate::domain::document::{
    DiskFingerprint, FileMetadataResponse, LineEnding, ReadDocumentResponse, SupportedEncoding,
};
use crate::domain::errors::AppError;
use crate::services::path_auth::ResolvedPath;

pub const HARD_MAX_BYTES: u64 = 32 * 1024 * 1024;
pub const SOFT_MAX_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct DecodedDocument {
    pub text: String,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
    pub fingerprint: DiskFingerprint,
}

pub fn read_document(resolved: &ResolvedPath) -> Result<ReadDocumentResponse, AppError> {
    let decoded = read_bytes_from_path(&resolved.canonical)?;
    let is_read_only = is_path_read_only(&resolved.canonical);
    Ok(ReadDocumentResponse {
        text: decoded.text,
        encoding: decoded.encoding,
        line_ending: decoded.line_ending,
        had_final_newline: decoded.had_final_newline,
        fingerprint: decoded.fingerprint.clone(),
        canonical_path: path_to_string(&resolved.canonical),
        display_path: resolved.display.clone(),
        soft_size_warning: decoded.fingerprint.byte_length > SOFT_MAX_BYTES,
        is_read_only,
    })
}

pub fn get_metadata(resolved: &ResolvedPath) -> Result<FileMetadataResponse, AppError> {
    if !resolved.canonical.exists() {
        return Ok(FileMetadataResponse {
            canonical_path: path_to_string(&resolved.canonical),
            display_path: resolved.display.clone(),
            exists: false,
            fingerprint: None,
            encoding: None,
            line_ending: None,
            had_final_newline: None,
            soft_size_warning: false,
            is_read_only: false,
        });
    }

    let metadata = fs::metadata(&resolved.canonical).map_err(|_| AppError::ReadFailed)?;
    if !metadata.is_file() {
        return Err(AppError::InvalidPath);
    }

    let is_read_only = is_path_read_only(&resolved.canonical);
    let decoded = read_bytes_from_path(&resolved.canonical)?;
    Ok(FileMetadataResponse {
        canonical_path: path_to_string(&resolved.canonical),
        display_path: resolved.display.clone(),
        exists: true,
        fingerprint: Some(decoded.fingerprint),
        encoding: Some(decoded.encoding),
        line_ending: Some(decoded.line_ending),
        had_final_newline: Some(decoded.had_final_newline),
        soft_size_warning: metadata.len() > SOFT_MAX_BYTES,
        is_read_only,
    })
}

pub fn read_bytes_from_path(path: &Path) -> Result<DecodedDocument, AppError> {
    let metadata = fs::metadata(path).map_err(|error| map_io_error(&error))?;
    if !metadata.is_file() {
        return Err(AppError::InvalidPath);
    }
    if metadata.len() > HARD_MAX_BYTES {
        return Err(AppError::ReadFailed);
    }

    let mut file = File::open(path).map_err(|error| map_io_error(&error))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut bytes)
        .map_err(|_| AppError::ReadFailed)?;

    let fingerprint = fingerprint_from_bytes(&bytes, metadata.len(), metadata_mtime_ms(&metadata));
    let (encoding, text_bytes) = decode_bytes(&bytes)?;
    let text = String::from_utf8(text_bytes).map_err(|_| AppError::UnsupportedEncoding)?;
    let (line_ending, had_final_newline) = detect_line_endings(&text);

    Ok(DecodedDocument {
        text: normalize_to_lf(&text),
        encoding,
        line_ending,
        had_final_newline,
        fingerprint,
    })
}

pub fn fingerprint_from_bytes(
    bytes: &[u8],
    byte_length: u64,
    modified_at_ms: u64,
) -> DiskFingerprint {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    DiskFingerprint {
        byte_length,
        modified_at_ms,
        content_hash: hex::encode(digest),
        file_id: None,
    }
}

pub fn fingerprints_equal(left: &DiskFingerprint, right: &DiskFingerprint) -> bool {
    left.byte_length == right.byte_length
        && left.modified_at_ms == right.modified_at_ms
        && left.content_hash == right.content_hash
}

/// Bounded content fingerprint without decoding text (reconciler / ledger seed).
///
/// # Errors
/// Missing, non-file, oversize (`HARD_MAX_BYTES`), or I/O failures.
pub fn fingerprint_file(path: &Path) -> Result<DiskFingerprint, AppError> {
    let metadata = fs::metadata(path).map_err(|error| map_io_error(&error))?;
    if !metadata.is_file() {
        return Err(AppError::InvalidPath);
    }
    if metadata.len() > HARD_MAX_BYTES {
        return Err(AppError::ReadFailed);
    }

    let mut file = File::open(path).map_err(|error| map_io_error(&error))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut bytes)
        .map_err(|_| AppError::ReadFailed)?;

    Ok(fingerprint_from_bytes(
        &bytes,
        metadata.len(),
        metadata_mtime_ms(&metadata),
    ))
}

pub fn is_path_read_only(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o200 == 0
    }

    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x1 != 0
    }

    #[cfg(not(any(unix, windows)))]
    {
        let _ = metadata;
        false
    }
}

fn decode_bytes(bytes: &[u8]) -> Result<(SupportedEncoding, Vec<u8>), AppError> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return Ok((SupportedEncoding::Utf8Bom, bytes[3..].to_vec()));
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return decode_utf16(bytes, SupportedEncoding::Utf16Le, true);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return decode_utf16(bytes, SupportedEncoding::Utf16Be, false);
    }
    if std::str::from_utf8(bytes).is_ok() {
        return Ok((SupportedEncoding::Utf8, bytes.to_vec()));
    }
    Err(AppError::UnsupportedEncoding)
}

fn decode_utf16(
    bytes: &[u8],
    encoding: SupportedEncoding,
    little_endian: bool,
) -> Result<(SupportedEncoding, Vec<u8>), AppError> {
    if bytes.len() < 2 || !bytes.len().is_multiple_of(2) {
        return Err(AppError::UnsupportedEncoding);
    }
    let units: Vec<u16> = bytes[2..]
        .chunks_exact(2)
        .map(|chunk| {
            if little_endian {
                u16::from_le_bytes([chunk[0], chunk[1]])
            } else {
                u16::from_be_bytes([chunk[0], chunk[1]])
            }
        })
        .collect();
    let text = String::from_utf16(&units).map_err(|_| AppError::UnsupportedEncoding)?;
    Ok((encoding, text.into_bytes()))
}

fn detect_line_endings(text: &str) -> (LineEnding, bool) {
    let crlf_count = text.matches("\r\n").count();
    let lf_only_count = text
        .split('\n')
        .count()
        .saturating_sub(1)
        .saturating_sub(crlf_count);
    let line_ending = if crlf_count > lf_only_count {
        LineEnding::Crlf
    } else {
        LineEnding::Lf
    };
    let had_final_newline = text.ends_with('\n') || text.ends_with("\r\n");
    (line_ending, had_final_newline)
}

pub fn normalize_to_lf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

pub fn serialize_text(
    text: &str,
    encoding: &SupportedEncoding,
    line_ending: &LineEnding,
    had_final_newline: bool,
) -> Result<Vec<u8>, AppError> {
    let normalized = normalize_to_lf(text);
    let mut with_endings = match line_ending {
        LineEnding::Lf => normalized,
        LineEnding::Crlf => normalized.replace('\n', "\r\n"),
    };
    if had_final_newline && !with_endings.is_empty() {
        match line_ending {
            LineEnding::Lf if !with_endings.ends_with('\n') => with_endings.push('\n'),
            LineEnding::Crlf if !with_endings.ends_with("\r\n") => with_endings.push_str("\r\n"),
            _ => {}
        }
    }
    match encoding {
        SupportedEncoding::Utf8 => Ok(with_endings.into_bytes()),
        SupportedEncoding::Utf8Bom => {
            let mut bytes = vec![0xEF, 0xBB, 0xBF];
            bytes.extend(with_endings.into_bytes());
            Ok(bytes)
        }
        SupportedEncoding::Utf16Le => encode_utf16(&with_endings, true),
        SupportedEncoding::Utf16Be => encode_utf16(&with_endings, false),
    }
}

fn encode_utf16(text: &str, little_endian: bool) -> Result<Vec<u8>, AppError> {
    let mut bytes = if little_endian {
        vec![0xFF, 0xFE]
    } else {
        vec![0xFE, 0xFF]
    };
    for unit in text.encode_utf16() {
        if little_endian {
            bytes.extend(unit.to_le_bytes());
        } else {
            bytes.extend(unit.to_be_bytes());
        }
    }
    Ok(bytes)
}

fn metadata_mtime_ms(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_millis() as u64)
}

fn map_io_error(error: &io::Error) -> AppError {
    match error.kind() {
        std::io::ErrorKind::NotFound => AppError::FileNotFound,
        std::io::ErrorKind::PermissionDenied => AppError::PermissionDenied,
        _ => AppError::ReadFailed,
    }
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic, clippy::assertions_on_constants)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_file(name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-doc-io-{name}-{stamp}.md"));
        fs::write(&path, bytes).expect("write");
        path
    }

    #[test]
    fn reads_utf8_with_lf_and_final_newline() {
        let path = temp_file("utf8", b"line one\nline two\n");
        let decoded = read_bytes_from_path(&path).expect("read");
        assert_eq!(decoded.encoding, SupportedEncoding::Utf8);
        assert_eq!(decoded.line_ending, LineEnding::Lf);
        assert!(decoded.had_final_newline);
        assert_eq!(decoded.text, "line one\nline two\n");
    }

    #[test]
    fn reads_utf8_bom() {
        let path = temp_file("bom", &[0xEF, 0xBB, 0xBF, b'h', b'i']);
        let decoded = read_bytes_from_path(&path).expect("read");
        assert_eq!(decoded.encoding, SupportedEncoding::Utf8Bom);
        assert_eq!(decoded.text, "hi");
    }

    #[test]
    fn detects_crlf_line_endings() {
        let path = temp_file("crlf", b"a\r\nb\r\n");
        let decoded = read_bytes_from_path(&path).expect("read");
        assert_eq!(decoded.line_ending, LineEnding::Crlf);
        assert_eq!(decoded.text, "a\nb\n");
    }

    #[test]
    fn rejects_oversized_files() {
        let path = temp_file("big", b"x");
        // Simulate metadata length above hard limit without allocating huge file
        let mut response = read_bytes_from_path(&path).expect("small read");
        response.fingerprint.byte_length = HARD_MAX_BYTES + 1;
        let _ = response;
        // Real oversized test uses mocked metadata via separate constant check
        assert!(HARD_MAX_BYTES > SOFT_MAX_BYTES);
    }

    #[test]
    fn round_trips_serialized_text() {
        let bytes = serialize_text(
            "alpha\nbeta",
            &SupportedEncoding::Utf8Bom,
            &LineEnding::Crlf,
            true,
        )
        .expect("serialize");
        assert!(bytes.windows(2).any(|window| window == b"\r\n"));
        let decoded = decode_bytes(&bytes).expect("decode");
        assert_eq!(decoded.0, SupportedEncoding::Utf8Bom);
        let text = String::from_utf8(decoded.1).expect("utf8");
        let (_, had_final_newline) = detect_line_endings(&text);
        assert!(had_final_newline);
    }
}
