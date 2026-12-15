use std::fs;
use std::path::{Path, PathBuf};

use crate::domain::errors::{AppError, AppErrorDto};
use crate::domain::workspace::{
    WorkspaceRootDto, WorkspaceRootEntryV1, WorkspaceSessionDto, WorkspaceStateV1,
    WORKSPACE_SCHEMA_VERSION,
};
use crate::services::path_auth::{
    canonicalize_path, display_path, is_path_within_root, PathAuthService,
};

pub const WORKSPACE_FILE: &str = "workspace.json";
const MAX_WORKSPACE_BYTES: usize = 256 * 1024;

pub fn default_workspace() -> WorkspaceStateV1 {
    WorkspaceStateV1::default()
}

pub fn read_workspace(path: &Path) -> Result<WorkspaceStateV1, AppErrorDto> {
    read_json(path, default_workspace)
}

pub fn write_workspace(path: &Path, workspace: &WorkspaceStateV1) -> Result<(), AppErrorDto> {
    validate_workspace(workspace)?;
    write_json(path, workspace)
}

pub fn build_workspace_session(
    workspace: &WorkspaceStateV1,
    path_auth: &PathAuthService,
) -> WorkspaceSessionDto {
    let roots = workspace
        .roots
        .iter()
        .map(|entry| WorkspaceRootDto {
            id: entry.id.clone(),
            canonical_path: entry.canonical_path.clone(),
            display_name: entry.display_name.clone(),
            authorized: is_root_authorized(path_auth, &entry.canonical_path),
        })
        .collect();
    WorkspaceSessionDto {
        id: workspace.id.clone(),
        name: workspace.name.clone(),
        roots,
        expanded_node_ids: workspace.expanded_node_ids.clone(),
        active_root_id: workspace.active_root_id.clone(),
        search_exclusions: workspace.search_exclusions.clone(),
    }
}

pub fn restore_workspace_session(
    workspace: &WorkspaceStateV1,
    path_auth: &PathAuthService,
) -> WorkspaceSessionDto {
    let mut roots = Vec::with_capacity(workspace.roots.len());
    for entry in &workspace.roots {
        // Persisted workspace entries are descriptive only. Authorization is
        // restored exclusively from the versioned native-owned root store.
        let authorized = is_root_authorized(path_auth, &entry.canonical_path);
        roots.push(WorkspaceRootDto {
            id: entry.id.clone(),
            canonical_path: entry.canonical_path.clone(),
            display_name: entry.display_name.clone(),
            authorized,
        });
    }
    WorkspaceSessionDto {
        id: workspace.id.clone(),
        name: workspace.name.clone(),
        roots,
        expanded_node_ids: workspace.expanded_node_ids.clone(),
        active_root_id: workspace.active_root_id.clone(),
        search_exclusions: workspace.search_exclusions.clone(),
    }
}

pub fn validate_root_id_for_add(
    workspace: &WorkspaceStateV1,
    root_id: &str,
) -> Result<(), AppErrorDto> {
    if root_id.is_empty() {
        return Err(workspace_conflict_error("errors.workspaceInvalidRootId"));
    }
    if workspace.roots.iter().any(|entry| entry.id == root_id) {
        return Err(workspace_conflict_error("errors.workspaceDuplicateRootId"));
    }
    Ok(())
}

pub fn validate_root_id_for_remove(
    workspace: &WorkspaceStateV1,
    root_id: &str,
) -> Result<(), AppErrorDto> {
    if root_id.is_empty() {
        return Err(workspace_conflict_error("errors.workspaceInvalidRootId"));
    }
    if !workspace.roots.iter().any(|entry| entry.id == root_id) {
        return Err(workspace_conflict_error("errors.workspaceInvalidRootId"));
    }
    Ok(())
}

pub fn validate_reorder_root_ids(
    workspace: &WorkspaceStateV1,
    ordered_root_ids: &[String],
) -> Result<(), AppErrorDto> {
    if ordered_root_ids.iter().any(|id| id.is_empty()) {
        return Err(workspace_conflict_error("errors.workspaceInvalidRootId"));
    }
    let mut seen = std::collections::HashSet::with_capacity(ordered_root_ids.len());
    for id in ordered_root_ids {
        if !seen.insert(id) {
            return Err(workspace_conflict_error("errors.workspaceInvalidReorder"));
        }
    }
    if ordered_root_ids.len() != workspace.roots.len() {
        return Err(workspace_conflict_error("errors.workspaceInvalidReorder"));
    }
    Ok(())
}

pub fn add_workspace_root_entry(
    workspace: &mut WorkspaceStateV1,
    path: &str,
    root_id: &str,
) -> Result<String, AppErrorDto> {
    let canonical = canonicalize_path(path).map_err(AppErrorDto::from)?;
    let metadata =
        fs::metadata(&canonical).map_err(|_| AppErrorDto::from(AppError::InvalidPath))?;
    if !metadata.is_dir() {
        // Reject non-directories before any in-memory mutation or workspace.json write.
        return Err(AppErrorDto::from(AppError::InvalidPath));
    }
    validate_root_addition(workspace, &canonical)?;
    validate_root_id_for_add(workspace, root_id)?;
    let canonical_path = path_to_string(&canonical);
    let entry = WorkspaceRootEntryV1 {
        id: root_id.to_string(),
        canonical_path: canonical_path.clone(),
        display_name: display_path(&canonical_path),
    };
    workspace.roots.push(entry);
    if workspace.active_root_id.is_none() {
        workspace.active_root_id = Some(root_id.to_string());
    }
    Ok(canonical_path)
}

pub fn remove_workspace_root_entry(
    workspace: &mut WorkspaceStateV1,
    root_id: &str,
) -> Result<Option<String>, AppErrorDto> {
    validate_root_id_for_remove(workspace, root_id)?;
    let removed = workspace
        .roots
        .iter()
        .find(|entry| entry.id == root_id)
        .map(|entry| entry.canonical_path.clone());
    workspace.roots.retain(|entry| entry.id != root_id);
    workspace
        .expanded_node_ids
        .retain(|node_id| !node_id.starts_with(&format!("{root_id}:")));
    if workspace.active_root_id.as_deref() == Some(root_id) {
        workspace.active_root_id = workspace.roots.first().map(|entry| entry.id.clone());
    }
    Ok(removed)
}

pub fn add_workspace_root(
    workspace: &mut WorkspaceStateV1,
    path_auth: &mut PathAuthService,
    path: &str,
    root_id: &str,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let canonical_path = add_workspace_root_entry(workspace, path, root_id)?;
    path_auth
        .grant_persistent_root(&canonical_path)
        .map_err(AppErrorDto::from)?;
    Ok(restore_workspace_session(workspace, path_auth))
}

pub fn remove_workspace_root(
    workspace: &mut WorkspaceStateV1,
    path_auth: &mut PathAuthService,
    root_id: &str,
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    let removed = remove_workspace_root_entry(workspace, root_id)?;
    if let Some(path) = removed {
        path_auth
            .remove_authorized_root(&path)
            .map_err(AppErrorDto::from)?;
    }
    Ok(restore_workspace_session(workspace, path_auth))
}

pub fn reorder_workspace_roots(
    workspace: &mut WorkspaceStateV1,
    path_auth: &mut PathAuthService,
    ordered_root_ids: &[String],
) -> Result<WorkspaceSessionDto, AppErrorDto> {
    validate_reorder_root_ids(workspace, ordered_root_ids)?;
    let by_id = workspace
        .roots
        .iter()
        .map(|entry| (entry.id.clone(), entry.clone()))
        .collect::<std::collections::HashMap<String, WorkspaceRootEntryV1>>();
    let mut reordered = Vec::with_capacity(ordered_root_ids.len());
    for id in ordered_root_ids {
        let entry = by_id
            .get(id)
            .cloned()
            .ok_or_else(|| workspace_conflict_error("errors.workspaceInvalidReorder"))?;
        reordered.push(entry);
    }
    workspace.roots = reordered;
    Ok(restore_workspace_session(workspace, path_auth))
}

fn validate_root_addition(
    workspace: &WorkspaceStateV1,
    canonical: &Path,
) -> Result<(), AppErrorDto> {
    for entry in &workspace.roots {
        let existing = PathBuf::from(&entry.canonical_path);
        if existing == canonical {
            return Err(workspace_conflict_error("errors.workspaceDuplicateRoot"));
        }
        if is_nested_workspace_path(&existing, canonical) {
            return Err(workspace_conflict_error("errors.workspaceNestedRoot"));
        }
    }
    Ok(())
}

fn is_nested_workspace_path(left: &Path, right: &Path) -> bool {
    if left == right {
        return false;
    }
    is_path_within_root(right, left) || is_path_within_root(left, right)
}

fn is_root_authorized(path_auth: &PathAuthService, path: &str) -> bool {
    match canonicalize_path(path) {
        Ok(canonical) => path_auth.is_authorized(&canonical),
        Err(_) => false,
    }
}

fn validate_workspace(workspace: &WorkspaceStateV1) -> Result<(), AppErrorDto> {
    if workspace.schema_version != WORKSPACE_SCHEMA_VERSION {
        return Err(AppError::InvalidSettings.into());
    }
    if workspace.id.is_empty() || workspace.name.is_empty() {
        return Err(AppError::InvalidSettings.into());
    }
    for entry in &workspace.roots {
        if entry.id.is_empty() || entry.canonical_path.is_empty() || entry.display_name.is_empty() {
            return Err(AppError::InvalidSettings.into());
        }
    }
    Ok(())
}

fn workspace_conflict_error(message_key: &str) -> AppErrorDto {
    AppErrorDto {
        code: crate::domain::errors::AppErrorCode::InvalidPath,
        message_key: message_key.to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn read_json<T>(path: &Path, default: fn() -> T) -> Result<T, AppErrorDto>
where
    T: serde::de::DeserializeOwned,
{
    if !path.exists() {
        return Ok(default());
    }
    let bytes = fs::read(path).map_err(|_| AppError::ReadFailed)?;
    if bytes.len() > MAX_WORKSPACE_BYTES {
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
    if serialized.len() > MAX_WORKSPACE_BYTES {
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

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-workspace-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    #[test]
    fn writes_and_reads_workspace_round_trip() {
        let path = temp_dir("round-trip").join("workspace.json");
        let workspace = WorkspaceStateV1 {
            schema_version: WORKSPACE_SCHEMA_VERSION,
            id: "default".to_string(),
            name: "Workspace".to_string(),
            roots: vec![WorkspaceRootEntryV1 {
                id: "root-1".to_string(),
                canonical_path: "/tmp/workspace".to_string(),
                display_name: "workspace".to_string(),
            }],
            active_root_id: Some("root-1".to_string()),
            expanded_node_ids: vec![],
            search_exclusions: vec![],
        };
        write_workspace(&path, &workspace).expect("write");
        let loaded = read_workspace(&path).expect("read");
        assert_eq!(loaded.roots.len(), 1);
        assert_eq!(loaded.active_root_id, Some("root-1".to_string()));
    }

    #[test]
    fn rejects_duplicate_and_nested_roots() {
        let root = temp_dir("validation");
        let nested = root.join("docs");
        fs::create_dir_all(&nested).expect("nested");
        let other = temp_dir("other");

        let mut workspace = default_workspace();
        let mut auth = PathAuthService::new();
        add_workspace_root(&mut workspace, &mut auth, &path_to_string(&root), "root-1")
            .expect("add root");

        let duplicate =
            add_workspace_root(&mut workspace, &mut auth, &path_to_string(&root), "root-2");
        assert_eq!(
            duplicate.unwrap_err().message_key,
            "errors.workspaceDuplicateRoot"
        );

        let nested_result = add_workspace_root(
            &mut workspace,
            &mut auth,
            &path_to_string(&nested),
            "root-3",
        );
        assert_eq!(
            nested_result.unwrap_err().message_key,
            "errors.workspaceNestedRoot"
        );

        let parent_result =
            add_workspace_root(&mut workspace, &mut auth, &path_to_string(&other), "root-4");
        parent_result.expect("add other");

        let parent_conflict = add_workspace_root(&mut workspace, &mut auth, "/", "root-5");
        assert_eq!(
            parent_conflict.unwrap_err().message_key,
            "errors.workspaceNestedRoot"
        );
    }

    #[test]
    fn restore_marks_unavailable_roots_as_unauthorized() {
        let mut workspace = default_workspace();
        workspace.roots.push(WorkspaceRootEntryV1 {
            id: "missing".to_string(),
            canonical_path: "/tmp/missing-workspace-root".to_string(),
            display_name: "missing".to_string(),
        });
        let auth = PathAuthService::new();
        let session = restore_workspace_session(&workspace, &auth);
        assert_eq!(session.roots.len(), 1);
        assert!(!session.roots[0].authorized);
    }

    #[test]
    fn removing_workspace_root_revokes_path_authorization() {
        let root = temp_dir("revoke");
        let file = root.join("note.md");
        fs::write(&file, "x").expect("write");

        let mut workspace = default_workspace();
        let mut auth = PathAuthService::new();
        let canonical_path =
            add_workspace_root_entry(&mut workspace, &path_to_string(&root), "root-1")
                .expect("add entry");
        auth.grant_persistent_root_for_internal_use(&canonical_path)
            .expect("authorize");

        let file_canonical = canonicalize_path(&path_to_string(&file)).expect("canon file");
        assert!(auth.is_authorized(&file_canonical));

        remove_workspace_root_entry(&mut workspace, "root-1").expect("remove entry");
        auth.remove_authorized_root(&canonical_path)
            .expect("revoke");

        assert!(!auth.is_authorized(&file_canonical));
    }

    #[test]
    fn rejects_empty_and_duplicate_root_ids() {
        let root = temp_dir("root-id-validation");
        let mut workspace = default_workspace();

        let empty = validate_root_id_for_add(&workspace, "");
        assert_eq!(
            empty.unwrap_err().message_key,
            "errors.workspaceInvalidRootId"
        );

        workspace.roots.push(WorkspaceRootEntryV1 {
            id: "root-1".to_string(),
            canonical_path: path_to_string(&root),
            display_name: "root".to_string(),
        });
        let duplicate = validate_root_id_for_add(&workspace, "root-1");
        assert_eq!(
            duplicate.unwrap_err().message_key,
            "errors.workspaceDuplicateRootId"
        );
    }

    #[test]
    fn rejects_file_path_before_mutating_workspace() {
        let root = temp_dir("file-not-root");
        let file = root.join("notes.txt");
        fs::write(&file, "x").expect("write file");

        let mut workspace = default_workspace();
        let before = workspace.clone();
        let result = add_workspace_root_entry(&mut workspace, &path_to_string(&file), "root-file");
        assert_eq!(result.unwrap_err().message_key, "errors.invalidPath");
        assert_eq!(workspace.roots.len(), before.roots.len());
        assert_eq!(workspace.active_root_id, before.active_root_id);
    }

    #[test]
    fn rejects_file_path_without_changing_workspace_json_bytes() {
        let root = temp_dir("file-not-root-json");
        let store = root.join("workspace.json");
        let file = root.join("notes.txt");
        fs::write(&file, "x").expect("write file");

        let workspace = default_workspace();
        write_workspace(&store, &workspace).expect("seed workspace.json");
        let before_bytes = fs::read(&store).expect("read seeded bytes");

        let mut loaded = read_workspace(&store).expect("read workspace");
        let result = add_workspace_root_entry(&mut loaded, &path_to_string(&file), "root-file");
        assert_eq!(result.unwrap_err().message_key, "errors.invalidPath");
        // Command path only calls write_workspace after a successful entry add.
        assert_eq!(fs::read(&store).expect("re-read"), before_bytes);
        assert!(loaded.roots.is_empty());
    }
}
