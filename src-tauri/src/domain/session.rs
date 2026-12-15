use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionDocumentEntry {
    pub document_id: String,
    pub canonical_path: Option<String>,
    pub display_name: String,
    pub view_mode: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionStateV1 {
    pub schema_version: u32,
    pub documents: Vec<SessionDocumentEntry>,
    pub active_document_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentItemV1 {
    pub canonical_path: String,
    pub display_name: String,
    pub last_opened_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentItemsV1 {
    pub schema_version: u32,
    pub items: Vec<RecentItemV1>,
}

pub const SESSION_SCHEMA_VERSION: u32 = 1;
pub const RECENT_SCHEMA_VERSION: u32 = 1;
pub const MAX_RECENT_ITEMS: usize = 20;

impl Default for SessionStateV1 {
    fn default() -> Self {
        Self {
            schema_version: SESSION_SCHEMA_VERSION,
            documents: Vec::new(),
            active_document_id: None,
        }
    }
}

impl Default for RecentItemsV1 {
    fn default() -> Self {
        Self {
            schema_version: RECENT_SCHEMA_VERSION,
            items: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_schema_version_is_one() {
        assert_eq!(SessionStateV1::default().schema_version, 1);
    }
}
