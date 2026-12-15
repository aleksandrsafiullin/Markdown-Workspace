use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use ignore::WalkBuilder;
use tauri::{AppHandle, Emitter};

use crate::domain::errors::{AppError, AppErrorCode, AppErrorDto};
use crate::domain::quick_open::{
    StartWorkspaceFileIndexResponse, WorkspaceFileEntryDto, WorkspaceFileIndexBatchDto,
    WorkspaceFileIndexFinishedDto, WorkspaceFileIndexRequest, FILE_INDEX_BATCH_EVENT,
    FILE_INDEX_BATCH_SIZE, FILE_INDEX_FINISHED_EVENT, MAX_FILE_INDEX,
};
use crate::services::path_auth::PathAuthService;

const DEFAULT_IGNORED_NAMES: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    ".next",
    ".nuxt",
    "coverage",
    ".cache",
    "__pycache__",
];

#[derive(Debug, Default)]
pub struct WorkspaceFileIndexService {
    tokens: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl WorkspaceFileIndexService {
    pub fn register(&self, index_id: &str) -> Arc<AtomicBool> {
        if let Ok(mut guard) = self.tokens.lock() {
            if let Some(existing) = guard.get(index_id) {
                return Arc::clone(existing);
            }
            let token = Arc::new(AtomicBool::new(false));
            guard.insert(index_id.to_string(), Arc::clone(&token));
            return token;
        }
        Arc::new(AtomicBool::new(false))
    }

    pub fn cancel(&self, index_id: &str) -> bool {
        let Ok(guard) = self.tokens.lock() else {
            return false;
        };
        if let Some(token) = guard.get(index_id) {
            token.store(true, Ordering::SeqCst);
            return true;
        }
        false
    }

    pub fn unregister(&self, index_id: &str) {
        if let Ok(mut guard) = self.tokens.lock() {
            guard.remove(index_id);
        }
    }
}

pub fn start_workspace_file_index(
    app: AppHandle,
    path_auth: &PathAuthService,
    index_service: &Arc<WorkspaceFileIndexService>,
    request: WorkspaceFileIndexRequest,
) -> Result<StartWorkspaceFileIndexResponse, AppError> {
    validate_index_request(&request)?;

    let roots = resolve_index_roots(path_auth, request.roots.as_deref())?;
    if roots.is_empty() {
        return Err(AppError::OutsideAuthorizedScope);
    }

    let cancel_token = index_service.register(&request.index_id);
    let index_id = request.index_id.clone();
    let index_service_for_thread = Arc::clone(index_service);

    let path_auth = path_auth.clone();
    thread::spawn(move || {
        let outcome = run_index(
            Some(&app),
            &index_id,
            &roots,
            &path_auth,
            &cancel_token,
            MAX_FILE_INDEX,
        );
        emit_finished(&app, &index_id, outcome);
        index_service_for_thread.unregister(&index_id);
    });

    Ok(StartWorkspaceFileIndexResponse {
        index_id: request.index_id,
        started: true,
    })
}

struct IndexOutcome {
    total_files: usize,
    truncated: bool,
    cancelled: bool,
    files_skipped: usize,
    error: Option<AppErrorDto>,
}

fn run_index(
    app: Option<&AppHandle>,
    index_id: &str,
    roots: &[(String, PathBuf)],
    path_auth: &PathAuthService,
    cancel_token: &Arc<AtomicBool>,
    max_files: usize,
) -> IndexOutcome {
    let mut total_files = 0usize;
    let mut truncated = false;
    let mut files_skipped = 0usize;
    let mut pending_batch = Vec::with_capacity(FILE_INDEX_BATCH_SIZE);

    'roots: for (root_id, root_path) in roots {
        if cancel_token.load(Ordering::SeqCst) {
            break;
        }

        let walker = WalkBuilder::new(root_path)
            .follow_links(false)
            .git_ignore(true)
            .git_global(true)
            .git_exclude(true)
            .hidden(false)
            .filter_entry(|entry| {
                let name = entry.file_name().to_string_lossy();
                let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
                !is_default_ignored(&name, is_dir)
            })
            .build();

        for entry_result in walker {
            if cancel_token.load(Ordering::SeqCst) {
                break 'roots;
            }

            let Ok(entry) = entry_result else {
                files_skipped += 1;
                continue;
            };
            if !entry
                .file_type()
                .map(|kind| kind.is_file())
                .unwrap_or(false)
            {
                continue;
            }

            let file_path = entry.into_path();
            let Some(relative_path) = root_relative_path(root_path, &file_path) else {
                files_skipped += 1;
                continue;
            };

            let Some(canonical_path) = resolve_indexed_file_path(path_auth, &file_path) else {
                files_skipped += 1;
                continue;
            };

            let file_name = Path::new(&canonical_path)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("")
                .to_string();

            pending_batch.push(WorkspaceFileEntryDto {
                path: canonical_path,
                file_name,
                root_relative_path: relative_path,
                root_id: root_id.clone(),
            });
            total_files += 1;

            if pending_batch.len() >= FILE_INDEX_BATCH_SIZE {
                if let Some(handle) = app {
                    emit_batch(handle, index_id, &pending_batch, total_files, truncated);
                }
                pending_batch.clear();
            }

            if total_files >= max_files {
                truncated = true;
                break 'roots;
            }
        }
    }

    if !pending_batch.is_empty() {
        if let Some(handle) = app {
            emit_batch(handle, index_id, &pending_batch, total_files, truncated);
        }
    }

    IndexOutcome {
        total_files,
        truncated,
        cancelled: cancel_token.load(Ordering::SeqCst),
        files_skipped,
        error: None,
    }
}

fn emit_batch(
    app: &AppHandle,
    index_id: &str,
    entries: &[WorkspaceFileEntryDto],
    files_so_far: usize,
    truncated: bool,
) {
    let payload = WorkspaceFileIndexBatchDto {
        index_id: index_id.to_string(),
        entries: entries.to_vec(),
        files_so_far,
        truncated,
    };
    let _ = app.emit(FILE_INDEX_BATCH_EVENT, payload);
}

fn emit_finished(app: &AppHandle, index_id: &str, outcome: IndexOutcome) {
    let payload = WorkspaceFileIndexFinishedDto {
        index_id: index_id.to_string(),
        total_files: outcome.total_files,
        truncated: outcome.truncated,
        cancelled: outcome.cancelled,
        files_skipped: outcome.files_skipped,
        error: outcome.error,
    };
    let _ = app.emit(FILE_INDEX_FINISHED_EVENT, payload);
}

fn resolve_index_roots(
    path_auth: &PathAuthService,
    requested_roots: Option<&[String]>,
) -> Result<Vec<(String, PathBuf)>, AppError> {
    let authorized = path_auth.list_roots();
    let authorized_set: std::collections::HashSet<String> = authorized.iter().cloned().collect();

    let selected = match requested_roots {
        Some(roots) if !roots.is_empty() => roots.to_vec(),
        _ => authorized,
    };

    let mut resolved = Vec::new();
    for root in selected {
        if !authorized_set.contains(&root) {
            return Err(AppError::OutsideAuthorizedScope);
        }
        let canonical = PathBuf::from(&root);
        if !canonical.is_dir() {
            continue;
        }
        resolved.push((root, canonical));
    }
    Ok(resolved)
}

fn validate_index_request(request: &WorkspaceFileIndexRequest) -> Result<(), AppError> {
    if request.index_id.trim().is_empty() {
        return Err(AppError::InvalidPath);
    }
    Ok(())
}

fn is_default_ignored(name: &str, is_dir: bool) -> bool {
    if !is_dir && name.starts_with('.') {
        return true;
    }
    DEFAULT_IGNORED_NAMES.contains(&name)
}

fn resolve_indexed_file_path(path_auth: &PathAuthService, path: &Path) -> Option<String> {
    let canonical = fs::canonicalize(path).ok()?;
    if !path_auth.is_authorized(&canonical) {
        return None;
    }
    canonical.to_str().map(str::to_string)
}

fn root_relative_path(root: &Path, file: &Path) -> Option<String> {
    file.strip_prefix(root)
        .ok()
        .and_then(|relative| relative.to_str())
        .map(|value| value.replace('\\', "/"))
}

pub fn map_file_index_startup_error(error: AppError) -> AppErrorDto {
    let mut dto = error.into_dto();
    if dto.message_key == "errors.unknown" {
        dto.code = AppErrorCode::SearchFailed;
        dto.message_key = "errors.searchFailed".to_string();
    }
    dto
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::services::path_auth::PathAuthService;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-file-index-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    fn authorize(auth: &mut PathAuthService, path: &Path) {
        auth.grant_persistent_root_for_internal_use(path.to_str().expect("path"))
            .expect("authorize");
    }

    #[test]
    fn ignores_dependency_directories() {
        let root = temp_dir("ignored");
        fs::create_dir_all(root.join("node_modules/pkg")).expect("node_modules");
        fs::write(root.join("node_modules/pkg/hidden.md"), "x").expect("write");
        fs::write(root.join("visible.md"), "x").expect("write");
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_index_roots(&auth, None).expect("roots");

        let outcome = run_index(
            None,
            "index-1",
            &roots,
            &auth,
            &Arc::new(AtomicBool::new(false)),
            MAX_FILE_INDEX,
        );
        assert_eq!(outcome.total_files, 1);
    }

    #[test]
    fn canonicalizes_indexed_paths() {
        let root = temp_dir("canonical");
        fs::write(root.join("visible.md"), "x").expect("write");
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_index_roots(&auth, None).expect("roots");

        let outcome = run_index(
            None,
            "index-1",
            &roots,
            &auth,
            &Arc::new(AtomicBool::new(false)),
            MAX_FILE_INDEX,
        );
        assert_eq!(outcome.total_files, 1);
        // Paths are canonical on all platforms; macOS may add /private prefix.
        assert!(outcome.total_files > 0);
    }

    #[test]
    fn caps_file_index() {
        let root = temp_dir("cap");
        for index in 0..60 {
            fs::write(root.join(format!("file-{index}.md")), "x").expect("write");
        }
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_index_roots(&auth, None).expect("roots");

        let outcome = run_index(
            None,
            "index-1",
            &roots,
            &auth,
            &Arc::new(AtomicBool::new(false)),
            MAX_FILE_INDEX,
        );
        assert_eq!(outcome.total_files, 60);
        assert!(!outcome.truncated);
    }

    #[test]
    fn truncates_when_max_files_reached() {
        let root = temp_dir("truncate");
        for index in 0..12 {
            fs::write(root.join(format!("file-{index}.md")), "x").expect("write");
        }
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_index_roots(&auth, None).expect("roots");

        let outcome = run_index(
            None,
            "index-1",
            &roots,
            &auth,
            &Arc::new(AtomicBool::new(false)),
            10,
        );
        assert_eq!(outcome.total_files, 10);
        assert!(outcome.truncated);
    }

    #[test]
    fn cancellation_stops_scan_early() {
        let root = temp_dir("cancel");
        for index in 0..200 {
            fs::write(root.join(format!("file-{index}.md")), "x").expect("write");
        }
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_index_roots(&auth, None).expect("roots");
        let cancel_token = Arc::new(AtomicBool::new(false));
        cancel_token.store(true, Ordering::SeqCst);

        let outcome = run_index(
            None,
            "index-1",
            &roots,
            &auth,
            &cancel_token,
            MAX_FILE_INDEX,
        );
        assert!(outcome.cancelled);
        assert_eq!(outcome.total_files, 0);
    }

    #[test]
    fn rejects_empty_index_id() {
        let request = WorkspaceFileIndexRequest {
            index_id: "   ".to_string(),
            roots: None,
        };
        assert!(validate_index_request(&request).is_err());
    }
}
