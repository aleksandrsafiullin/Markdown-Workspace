use serde::{Deserialize, Serialize};

use crate::domain::errors::AppErrorDto;

pub const MAX_SEARCH_RESULTS: usize = 10_000;
pub const MAX_SEARCH_QUERY_LEN: usize = 1024;
pub const REGEX_SIZE_LIMIT: usize = 1 << 20;
pub const MAX_MATCHES_PER_FILE: usize = 200;
pub const DEFAULT_MAX_FILE_SIZE_BYTES: u64 = 5 * 1024 * 1024;
pub const SEARCH_CONTEXT_LINES: usize = 2;
pub const SEARCH_BATCH_SIZE: usize = 50;
pub const BINARY_SAMPLE_BYTES: usize = 8_192;

pub const SEARCH_BATCH_EVENT: &str = "workspace-search://batch";
pub const SEARCH_FINISHED_EVENT: &str = "workspace-search://finished";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[allow(clippy::struct_excessive_bools)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchOptionsDto {
    #[serde(default)]
    pub use_regex: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub path_glob: Option<String>,
    #[serde(default)]
    pub include_oversized: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchRequest {
    pub search_id: String,
    pub query: String,
    #[serde(default)]
    pub roots: Option<Vec<String>>,
    pub options: WorkspaceSearchOptionsDto,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatchDto {
    pub path: String,
    pub root_relative_path: String,
    pub root_id: String,
    pub line_number: u32,
    pub column: u32,
    pub match_text: String,
    pub line_text: String,
    pub context_before: Vec<String>,
    pub context_after: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultBatchDto {
    pub search_id: String,
    pub matches: Vec<SearchMatchDto>,
    pub results_so_far: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFinishedDto {
    pub search_id: String,
    pub total_matches: usize,
    pub truncated: bool,
    pub cancelled: bool,
    pub files_searched: usize,
    pub files_skipped: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<AppErrorDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartWorkspaceSearchResponse {
    pub search_id: String,
    pub started: bool,
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn request_deserializes_with_option_defaults() {
        let request: WorkspaceSearchRequest = serde_json::from_str(
            r#"{"searchId":"s1","query":"needle","options":{"useRegex":false}}"#,
        )
        .expect("deserialize");
        assert_eq!(request.search_id, "s1");
        assert_eq!(request.query, "needle");
        assert!(!request.options.case_sensitive);
        assert!(request.roots.is_none());
    }
}
