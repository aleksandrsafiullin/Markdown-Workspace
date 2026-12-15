use serde::{Deserialize, Serialize};

use super::errors::AppErrorCode;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LineEnding {
    Lf,
    Crlf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SupportedEncoding {
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "utf-8-bom")]
    Utf8Bom,
    #[serde(rename = "utf-16le")]
    Utf16Le,
    #[serde(rename = "utf-16be")]
    Utf16Be,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskFingerprint {
    pub byte_length: u64,
    pub modified_at_ms: u64,
    pub content_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadDocumentResponse {
    pub text: String,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
    pub fingerprint: DiskFingerprint,
    pub canonical_path: String,
    pub display_path: String,
    pub soft_size_warning: bool,
    pub is_read_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentRequest {
    pub path: String,
    pub text: String,
    pub expected_fingerprint: Option<DiskFingerprint>,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentResponse {
    pub fingerprint: DiskFingerprint,
    pub canonical_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentAsRequest {
    pub lease_id: String,
    pub text: String,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMetadataResponse {
    pub canonical_path: String,
    pub display_path: String,
    pub exists: bool,
    pub fingerprint: Option<DiskFingerprint>,
    pub encoding: Option<SupportedEncoding>,
    pub line_ending: Option<LineEnding>,
    pub had_final_newline: Option<bool>,
    pub soft_size_warning: bool,
    pub is_read_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalizePathResponse {
    pub canonical_path: String,
    pub display_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizedRootsResponse {
    pub roots: Vec<String>,
}

/// Contract fixture export for TypeScript drift tests.
pub const CONTRACT_ERROR_SAMPLE: AppErrorCode = AppErrorCode::DiskChanged;
