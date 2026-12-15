use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRootEntryV1 {
    pub id: String,
    pub canonical_path: String,
    pub display_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceStateV1 {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub roots: Vec<WorkspaceRootEntryV1>,
    pub active_root_id: Option<String>,
    pub expanded_node_ids: Vec<String>,
    pub search_exclusions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRootDto {
    pub id: String,
    pub canonical_path: String,
    pub display_name: String,
    pub authorized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSessionDto {
    pub id: String,
    pub name: String,
    pub roots: Vec<WorkspaceRootDto>,
    pub expanded_node_ids: Vec<String>,
    pub active_root_id: Option<String>,
    pub search_exclusions: Vec<String>,
}

pub const WORKSPACE_SCHEMA_VERSION: u32 = 1;
pub const DEFAULT_WORKSPACE_ID: &str = "default";

impl Default for WorkspaceStateV1 {
    fn default() -> Self {
        Self {
            schema_version: WORKSPACE_SCHEMA_VERSION,
            id: DEFAULT_WORKSPACE_ID.to_string(),
            name: "Workspace".to_string(),
            roots: Vec::new(),
            active_root_id: None,
            expanded_node_ids: Vec::new(),
            search_exclusions: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_schema_version_is_one() {
        assert_eq!(WorkspaceStateV1::default().schema_version, 1);
    }
}
