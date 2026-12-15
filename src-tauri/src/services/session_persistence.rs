use std::fs;
use std::path::Path;

use crate::domain::errors::{AppError, AppErrorDto};
use crate::domain::session::{
    RecentItemV1, RecentItemsV1, SessionStateV1, MAX_RECENT_ITEMS, RECENT_SCHEMA_VERSION,
    SESSION_SCHEMA_VERSION,
};

pub const SESSION_FILE: &str = "session.json";
pub const RECENT_FILE: &str = "recent.json";
const MAX_SESSION_BYTES: usize = 256 * 1024;

pub fn default_session() -> SessionStateV1 {
    SessionStateV1::default()
}

pub fn default_recent() -> RecentItemsV1 {
    RecentItemsV1::default()
}

pub fn read_session(path: &Path) -> Result<SessionStateV1, AppErrorDto> {
    read_json(path, default_session)
}

pub fn write_session(path: &Path, session: &SessionStateV1) -> Result<(), AppErrorDto> {
    validate_session(session)?;
    write_json(path, session)
}

pub fn read_recent(path: &Path) -> Result<RecentItemsV1, AppErrorDto> {
    read_json(path, default_recent)
}

pub fn write_recent(path: &Path, recent: &RecentItemsV1) -> Result<(), AppErrorDto> {
    validate_recent(recent)?;
    write_json(path, recent)
}

pub fn add_recent_item(mut recent: RecentItemsV1, item: RecentItemV1) -> RecentItemsV1 {
    recent
        .items
        .retain(|entry| entry.canonical_path != item.canonical_path);
    recent.items.insert(0, item);
    if recent.items.len() > MAX_RECENT_ITEMS {
        recent.items.truncate(MAX_RECENT_ITEMS);
    }
    recent
}

fn validate_session(session: &SessionStateV1) -> Result<(), AppErrorDto> {
    if session.schema_version != SESSION_SCHEMA_VERSION {
        return Err(AppError::InvalidSettings.into());
    }
    for document in &session.documents {
        if document.document_id.is_empty() || document.display_name.is_empty() {
            return Err(AppError::InvalidSettings.into());
        }
        if document
            .canonical_path
            .as_ref()
            .is_some_and(|path| path.is_empty())
        {
            return Err(AppError::InvalidSettings.into());
        }
    }
    Ok(())
}

fn validate_recent(recent: &RecentItemsV1) -> Result<(), AppErrorDto> {
    if recent.schema_version != RECENT_SCHEMA_VERSION {
        return Err(AppError::InvalidSettings.into());
    }
    for item in &recent.items {
        if item.canonical_path.is_empty() || item.display_name.is_empty() {
            return Err(AppError::InvalidSettings.into());
        }
    }
    Ok(())
}

fn read_json<T>(path: &Path, default: fn() -> T) -> Result<T, AppErrorDto>
where
    T: serde::de::DeserializeOwned,
{
    if !path.exists() {
        return Ok(default());
    }
    let bytes = fs::read(path).map_err(|_| AppError::ReadFailed)?;
    if bytes.len() > MAX_SESSION_BYTES {
        quarantine(path)?;
        return Ok(default());
    }
    if let Ok(value) = serde_json::from_slice::<T>(&bytes) {
        Ok(value)
    } else {
        quarantine(path)?;
        Ok(default())
    }
}

fn write_json<T>(path: &Path, value: &T) -> Result<(), AppErrorDto>
where
    T: serde::Serialize,
{
    let parent = path.parent().ok_or(AppError::WriteFailed)?;
    fs::create_dir_all(parent).map_err(|_| AppError::WriteFailed)?;
    let serialized = serde_json::to_string_pretty(value).map_err(|_| AppError::WriteFailed)?;
    if serialized.len() > MAX_SESSION_BYTES {
        return Err(AppError::InvalidSettings.into());
    }
    let temp = parent.join(format!(".{}.tmp", unique_stamp()));
    fs::write(&temp, serialized).map_err(|_| AppError::WriteFailed)?;
    fs::rename(&temp, path).map_err(|error| {
        let _ = fs::remove_file(&temp);
        let _ = error;
        AppError::WriteFailed
    })?;
    Ok(())
}

fn quarantine(path: &Path) -> Result<(), AppErrorDto> {
    if !path.exists() {
        return Ok(());
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(AppError::WriteFailed)?;
    let quarantine_path = path.with_file_name(format!("{file_name}.corrupt.{}", unique_stamp()));
    fs::rename(path, quarantine_path).map_err(|_| AppError::WriteFailed)?;
    Ok(())
}

fn unique_stamp() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| duration.as_nanos())
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::domain::session::SessionDocumentEntry;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_store(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        std::env::temp_dir().join(format!("mw-session-{name}-{stamp}.json"))
    }

    #[test]
    fn writes_and_reads_session_without_dirty_text() {
        let path = temp_store("session");
        let session = SessionStateV1 {
            schema_version: SESSION_SCHEMA_VERSION,
            documents: vec![SessionDocumentEntry {
                document_id: "doc-1".to_string(),
                canonical_path: Some("/tmp/a.md".to_string()),
                display_name: "a.md".to_string(),
                view_mode: "split".to_string(),
                is_active: true,
            }],
            active_document_id: Some("doc-1".to_string()),
        };
        write_session(&path, &session).expect("write");
        let loaded = read_session(&path).expect("read");
        assert_eq!(loaded.documents.len(), 1);
        assert_eq!(loaded.active_document_id, Some("doc-1".to_string()));
    }

    #[test]
    fn quarantines_corrupt_session() {
        let path = temp_store("corrupt");
        fs::write(&path, b"{not json").expect("write corrupt");
        let loaded = read_session(&path).expect("read");
        assert!(loaded.documents.is_empty());
    }

    #[test]
    fn recent_items_are_bounded_and_deduplicated() {
        let mut recent = default_recent();
        for index in 0..25 {
            recent = add_recent_item(
                recent,
                RecentItemV1 {
                    canonical_path: format!("/tmp/{index}.md"),
                    display_name: format!("{index}.md"),
                    last_opened_at_ms: index,
                },
            );
        }
        assert_eq!(recent.items.len(), MAX_RECENT_ITEMS);
        recent = add_recent_item(
            recent,
            RecentItemV1 {
                canonical_path: "/tmp/0.md".to_string(),
                display_name: "0.md".to_string(),
                last_opened_at_ms: 999,
            },
        );
        assert_eq!(recent.items[0].last_opened_at_ms, 999);
        assert_eq!(recent.items.len(), MAX_RECENT_ITEMS);
    }
}
