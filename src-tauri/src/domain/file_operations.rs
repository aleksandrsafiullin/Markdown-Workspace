use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileOperationResultDto {
    pub canonical_path: String,
    pub display_path: String,
    pub previous_path: Option<String>,
    pub parent_path: String,
    pub is_dir: bool,
}
