use serde::{Deserialize, Serialize};

use crate::domain::errors::AppErrorDto;

pub const MAX_FILE_INDEX: usize = 10_000;
pub const FILE_INDEX_BATCH_SIZE: usize = 100;

pub const FILE_INDEX_BATCH_EVENT: &str = "workspace-file-index://batch";
pub const FILE_INDEX_FINISHED_EVENT: &str = "workspace-file-index://finished";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileIndexRequest {
    pub index_id: String,
    #[serde(default)]
    pub roots: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileEntryDto {
    pub path: String,
    pub file_name: String,
    pub root_relative_path: String,
    pub root_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileIndexBatchDto {
    pub index_id: String,
    pub entries: Vec<WorkspaceFileEntryDto>,
    pub files_so_far: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileIndexFinishedDto {
    pub index_id: String,
    pub total_files: usize,
    pub truncated: bool,
    pub cancelled: bool,
    pub files_skipped: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<AppErrorDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartWorkspaceFileIndexResponse {
    pub index_id: String,
    pub started: bool,
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn request_deserializes_with_option_defaults() {
        let request: WorkspaceFileIndexRequest =
            serde_json::from_str(r#"{"indexId":"idx-1"}"#).expect("deserialize");
        assert_eq!(request.index_id, "idx-1");
        assert!(request.roots.is_none());
    }
}
