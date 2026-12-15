use serde::{Deserialize, Serialize};

pub const DEFAULT_DIRECTORY_PAGE_SIZE: usize = 200;
pub const MAX_DIRECTORY_PAGE_SIZE: usize = 1_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryNodeDto {
    pub id: String,
    pub name: String,
    pub is_dir: bool,
    /// Links retain their own absolute entry path, never the target's ID.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_symlink: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_unix_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ListDirectoryPageResponse {
    pub nodes: Vec<DirectoryNodeDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListDirectoryPageRequest {
    pub path: String,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default = "default_directory_page_size")]
    pub page_size: usize,
    #[serde(default)]
    pub operation_id: Option<String>,
    #[serde(default)]
    pub show_hidden: bool,
}

fn default_directory_page_size() -> usize {
    DEFAULT_DIRECTORY_PAGE_SIZE
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn request_deserializes_with_defaults() {
        let request: ListDirectoryPageRequest =
            serde_json::from_str(r#"{"path":"/tmp/workspace"}"#).expect("deserialize");
        assert_eq!(request.path, "/tmp/workspace");
        assert_eq!(request.page_size, DEFAULT_DIRECTORY_PAGE_SIZE);
        assert!(!request.show_hidden);
    }
}
