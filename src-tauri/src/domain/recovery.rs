use serde::{Deserialize, Serialize};

use super::document::{LineEnding, SupportedEncoding};

pub const RECOVERY_SCHEMA_VERSION: u32 = 1;
pub const RECOVERY_TOTAL_BUDGET_BYTES: u64 = 128 * 1024 * 1024;
pub const RECOVERY_SOLE_RECENT_MS: u64 = 24 * 60 * 60 * 1000;
pub const RECOVERY_RETENTION_DAYS_MIN: u32 = 1;
pub const RECOVERY_RETENTION_DAYS_MAX: u32 = 365;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecoveryGeneration {
    Current,
    Previous,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryManifestV1 {
    pub schema_version: u32,
    pub entries: Vec<RecoveryManifestEntryV1>,
    pub total_blob_bytes: u64,
    pub updated_at_ms: u64,
}

impl RecoveryManifestV1 {
    pub fn empty(now_ms: u64) -> Self {
        Self {
            schema_version: RECOVERY_SCHEMA_VERSION,
            entries: Vec::new(),
            total_blob_bytes: 0,
            updated_at_ms: now_ms,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryManifestEntryV1 {
    pub snapshot_id: String,
    pub document_id: String,
    pub display_name: String,
    pub canonical_path: Option<String>,
    pub revision: u64,
    pub captured_at_ms: u64,
    pub content_hash: String,
    pub byte_length: u64,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
    pub base_content_hash: Option<String>,
    pub generation: RecoveryGeneration,
    pub blob_checksum: String,
}

/// Full on-disk blob including integrity checksum.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryBlobV1 {
    pub schema_version: u32,
    pub snapshot_id: String,
    pub document_id: String,
    pub display_name: String,
    pub canonical_path: Option<String>,
    pub revision: u64,
    pub captured_at_ms: u64,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
    pub base_content_hash: Option<String>,
    pub content_hash: String,
    pub text: String,
    pub checksum: String,
}

/// Canonical checksum payload — field order is the integrity contract (D2.3).
/// Do not reorder fields; `blob_checksum` serializes this struct only.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryBlobChecksumPayload<'a> {
    pub schema_version: u32,
    pub snapshot_id: &'a str,
    pub document_id: &'a str,
    pub display_name: &'a str,
    pub canonical_path: Option<&'a str>,
    pub revision: u64,
    pub captured_at_ms: u64,
    pub encoding: &'a SupportedEncoding,
    pub line_ending: &'a LineEnding,
    pub had_final_newline: bool,
    pub base_content_hash: Option<&'a str>,
    pub content_hash: &'a str,
    pub text: &'a str,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteRecoverySnapshotRequest {
    pub document_id: String,
    pub display_name: String,
    pub canonical_path: Option<String>,
    pub revision: u64,
    pub text: String,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
    pub base_content_hash: Option<String>,
    pub retention_days: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteRecoverySnapshotResponse {
    pub snapshot_id: String,
    pub content_hash: String,
    pub captured_at_ms: u64,
    pub generation: RecoveryGeneration,
    pub total_blob_bytes: u64,
    /// Document IDs that lost durable recovery coverage due to GC during this write.
    #[serde(default)]
    pub deleted_document_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListRecoverySnapshotsRequest {
    #[serde(default)]
    pub document_id: Option<String>,
    pub retention_days: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoverySnapshotSummaryDto {
    pub snapshot_id: String,
    pub document_id: String,
    pub display_name: String,
    pub canonical_path: Option<String>,
    pub revision: u64,
    pub captured_at_ms: u64,
    pub content_hash: String,
    pub byte_length: u64,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
    pub base_content_hash: Option<String>,
    pub generation: RecoveryGeneration,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListRecoverySnapshotsResponse {
    pub snapshots: Vec<RecoverySnapshotSummaryDto>,
    /// Document IDs that lost durable recovery coverage due to GC during this list.
    #[serde(default)]
    pub deleted_document_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadRecoverySnapshotRequest {
    pub snapshot_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryBlobDto {
    pub schema_version: u32,
    pub snapshot_id: String,
    pub document_id: String,
    pub display_name: String,
    pub canonical_path: Option<String>,
    pub revision: u64,
    pub captured_at_ms: u64,
    pub encoding: SupportedEncoding,
    pub line_ending: LineEnding,
    pub had_final_newline: bool,
    pub base_content_hash: Option<String>,
    pub content_hash: String,
    pub text: String,
    pub checksum: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteRecoverySnapshotRequest {
    #[serde(default)]
    pub snapshot_id: Option<String>,
    #[serde(default)]
    pub document_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OkResponse {
    pub ok: bool,
}

impl From<&RecoveryManifestEntryV1> for RecoverySnapshotSummaryDto {
    fn from(entry: &RecoveryManifestEntryV1) -> Self {
        Self {
            snapshot_id: entry.snapshot_id.clone(),
            document_id: entry.document_id.clone(),
            display_name: entry.display_name.clone(),
            canonical_path: entry.canonical_path.clone(),
            revision: entry.revision,
            captured_at_ms: entry.captured_at_ms,
            content_hash: entry.content_hash.clone(),
            byte_length: entry.byte_length,
            encoding: entry.encoding.clone(),
            line_ending: entry.line_ending.clone(),
            had_final_newline: entry.had_final_newline,
            base_content_hash: entry.base_content_hash.clone(),
            generation: entry.generation,
        }
    }
}

impl From<RecoveryBlobV1> for RecoveryBlobDto {
    fn from(blob: RecoveryBlobV1) -> Self {
        Self {
            schema_version: blob.schema_version,
            snapshot_id: blob.snapshot_id,
            document_id: blob.document_id,
            display_name: blob.display_name,
            canonical_path: blob.canonical_path,
            revision: blob.revision,
            captured_at_ms: blob.captured_at_ms,
            encoding: blob.encoding,
            line_ending: blob.line_ending,
            had_final_newline: blob.had_final_newline,
            base_content_hash: blob.base_content_hash,
            content_hash: blob.content_hash,
            text: blob.text,
            checksum: blob.checksum,
        }
    }
}
