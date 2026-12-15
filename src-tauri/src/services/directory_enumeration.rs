use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use ignore::gitignore::{Gitignore, GitignoreBuilder};

use crate::domain::directory::{
    DirectoryNodeDto, ListDirectoryPageRequest, ListDirectoryPageResponse, MAX_DIRECTORY_PAGE_SIZE,
};
use crate::domain::errors::AppError;
use crate::services::path_auth::PathAuthService;

const DIRECTORY_LISTING_CACHE_TTL: Duration = Duration::from_secs(30);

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

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct DirectoryCacheKey {
    canonical_path: String,
    show_hidden: bool,
}

#[derive(Debug)]
struct DirectoryCacheEntry {
    entries: Arc<Vec<DirectoryNodeDto>>,
    directory_mtime: Option<SystemTime>,
    cached_at: Instant,
}

#[derive(Debug, Default)]
pub struct DirectoryListingService {
    tokens: Mutex<HashMap<String, Arc<AtomicBool>>>,
    cache: Mutex<HashMap<DirectoryCacheKey, DirectoryCacheEntry>>,
}

impl DirectoryListingService {
    pub fn register(&self, operation_id: &str) -> Arc<AtomicBool> {
        if let Ok(mut guard) = self.tokens.lock() {
            if let Some(existing) = guard.get(operation_id) {
                return Arc::clone(existing);
            }
            let token = Arc::new(AtomicBool::new(false));
            guard.insert(operation_id.to_string(), Arc::clone(&token));
            return token;
        }
        Arc::new(AtomicBool::new(false))
    }

    pub fn cancel(&self, operation_id: &str) -> bool {
        let Ok(guard) = self.tokens.lock() else {
            return false;
        };
        if let Some(token) = guard.get(operation_id) {
            token.store(true, Ordering::SeqCst);
            return true;
        }
        false
    }

    pub fn unregister(&self, operation_id: &str) {
        if let Ok(mut guard) = self.tokens.lock() {
            guard.remove(operation_id);
        }
    }

    fn cached_entries(
        &self,
        canonical_path: &str,
        show_hidden: bool,
        directory_mtime: Option<SystemTime>,
    ) -> Option<Arc<Vec<DirectoryNodeDto>>> {
        let guard = self.cache.lock().ok()?;
        let entry = guard.get(&DirectoryCacheKey {
            canonical_path: canonical_path.to_string(),
            show_hidden,
        })?;
        if entry.directory_mtime != directory_mtime {
            return None;
        }
        if entry.cached_at.elapsed() >= DIRECTORY_LISTING_CACHE_TTL {
            return None;
        }
        Some(Arc::clone(&entry.entries))
    }

    pub fn invalidate_directory(&self, canonical_path: &str) {
        if let Ok(mut guard) = self.cache.lock() {
            guard.retain(|key, _| key.canonical_path != canonical_path);
        }
    }

    pub fn invalidate_directory_tree(&self, canonical_path: &str) {
        if let Ok(mut guard) = self.cache.lock() {
            guard.retain(|key, _| {
                !key.canonical_path.starts_with(canonical_path)
                    || key.canonical_path.len() < canonical_path.len()
            });
        }
    }

    fn store_cached_entries(
        &self,
        canonical_path: &str,
        show_hidden: bool,
        directory_mtime: Option<SystemTime>,
        entries: Arc<Vec<DirectoryNodeDto>>,
    ) {
        if let Ok(mut guard) = self.cache.lock() {
            guard.insert(
                DirectoryCacheKey {
                    canonical_path: canonical_path.to_string(),
                    show_hidden,
                },
                DirectoryCacheEntry {
                    entries,
                    directory_mtime,
                    cached_at: Instant::now(),
                },
            );
        }
    }
}

struct DirectoryListingQuery<'a> {
    path_auth: &'a PathAuthService,
    listings: &'a DirectoryListingService,
    directory: &'a Path,
    canonical_path: &'a str,
    directory_mtime: Option<SystemTime>,
    show_hidden: bool,
    cancel_token: Option<&'a Arc<AtomicBool>>,
}

pub fn list_directory_page(
    path_auth: &PathAuthService,
    listings: &DirectoryListingService,
    request: &ListDirectoryPageRequest,
) -> Result<ListDirectoryPageResponse, AppError> {
    let page_size = request.page_size.clamp(1, MAX_DIRECTORY_PAGE_SIZE);
    let resolved = path_auth.resolve_authorized_path(&request.path)?;
    let metadata = fs::metadata(&resolved.canonical).map_err(|error| map_io_error(&error))?;
    if !metadata.is_dir() {
        return Err(AppError::InvalidPath);
    }

    let cancel_token = request
        .operation_id
        .as_deref()
        .map(|operation_id| listings.register(operation_id));

    let directory_mtime = metadata.modified().ok();
    let canonical_path = resolved
        .canonical
        .to_str()
        .ok_or(AppError::InvalidPath)?
        .to_string();

    let query = DirectoryListingQuery {
        path_auth,
        listings,
        directory: &resolved.canonical,
        canonical_path: &canonical_path,
        directory_mtime,
        show_hidden: request.show_hidden,
        cancel_token: cancel_token.as_ref(),
    };

    let result = list_directory_page_inner(&query, page_size, request.cursor.as_deref());

    if let Some(operation_id) = request.operation_id.as_deref() {
        listings.unregister(operation_id);
    }

    result
}

fn list_directory_page_inner(
    query: &DirectoryListingQuery<'_>,
    page_size: usize,
    cursor: Option<&str>,
) -> Result<ListDirectoryPageResponse, AppError> {
    let start_index = parse_cursor(cursor)?;
    let (entries, cancelled) = entries_for_page(query)?;

    if cancelled && entries.is_empty() {
        return Ok(ListDirectoryPageResponse {
            nodes: Vec::new(),
            next_cursor: None,
            cancelled: true,
        });
    }

    let start_index = start_index.min(entries.len());
    let page_end = start_index.saturating_add(page_size).min(entries.len());
    let nodes = entries[start_index..page_end].to_vec();
    let next_cursor = if !cancelled && page_end < entries.len() {
        Some(page_end.to_string())
    } else {
        None
    };

    Ok(ListDirectoryPageResponse {
        nodes,
        next_cursor,
        cancelled,
    })
}

fn entries_for_page(
    query: &DirectoryListingQuery<'_>,
) -> Result<(Arc<Vec<DirectoryNodeDto>>, bool), AppError> {
    if let Some(cached) = query.listings.cached_entries(
        query.canonical_path,
        query.show_hidden,
        query.directory_mtime,
    ) {
        return Ok((cached, is_cancelled(query.cancel_token)));
    }

    let gitignore = build_gitignore_for_dir(query.directory);
    let entries = collect_sorted_entries(
        query.path_auth,
        query.directory,
        &gitignore,
        query.show_hidden,
        query.cancel_token,
    )?;
    let cancelled = is_cancelled(query.cancel_token);
    let entries = Arc::new(entries);

    if !cancelled {
        query.listings.store_cached_entries(
            query.canonical_path,
            query.show_hidden,
            query.directory_mtime,
            Arc::clone(&entries),
        );
    }

    Ok((entries, cancelled))
}

fn collect_sorted_entries(
    path_auth: &PathAuthService,
    directory: &Path,
    gitignore: &Gitignore,
    show_hidden: bool,
    cancel_token: Option<&Arc<AtomicBool>>,
) -> Result<Vec<DirectoryNodeDto>, AppError> {
    let read_dir = fs::read_dir(directory).map_err(|error| map_io_error(&error))?;
    let mut nodes = Vec::new();

    for entry_result in read_dir {
        if is_cancelled(cancel_token) {
            break;
        }

        let entry = match entry_result {
            Ok(value) => value,
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied => continue,
            Err(error) => return Err(map_io_error(&error)),
        };

        let file_name = entry.file_name();
        let name = match file_name.to_str() {
            Some(value) => value.to_string(),
            None => continue,
        };

        let entry_path = entry.path();
        let metadata = match fs::symlink_metadata(&entry_path) {
            Ok(value) => value,
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied => continue,
            Err(error) => return Err(map_io_error(&error)),
        };
        if !show_hidden && name.starts_with('.') {
            continue;
        }
        let is_symlink = is_link_or_reparse(&metadata);
        let Ok(canonical) = fs::canonicalize(&entry_path) else {
            continue;
        };
        if !path_auth.is_authorized(&canonical) {
            continue;
        }
        // A previously opened standalone document is not a workspace root.
        // Read link target metadata only after canonical workspace containment.
        let metadata = if is_symlink {
            if !path_auth
                .list_roots()
                .iter()
                .any(|root| canonical.starts_with(root))
            {
                continue;
            }
            let Ok(target) = fs::symlink_metadata(&canonical) else {
                continue;
            };
            target
        } else {
            // If the entry changed between lstat and canonicalization, never
            // pair the displayed name with a different mutable target.
            if canonical != entry_path {
                continue;
            }
            metadata
        };
        let is_dir = metadata.is_dir();
        if !is_dir && !metadata.is_file() {
            continue;
        }
        // Linux can stat a file even when nobody has read permission. Check the
        // authorized target's mode without opening each file during enumeration.
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.is_file() && metadata.permissions().mode() & 0o444 == 0 {
                continue;
            }
        }
        if is_default_ignored(&name, is_dir) {
            continue;
        }
        if gitignore
            .matched_path_or_any_parents(&entry_path, is_dir)
            .is_ignore()
        {
            continue;
        }

        let Some(id) = entry_path.to_str() else {
            continue;
        };

        nodes.push(DirectoryNodeDto {
            id: id.to_owned(),
            name,
            is_dir,
            is_symlink,
            size_bytes: if is_dir { None } else { Some(metadata.len()) },
            modified_unix_ms: modified_unix_ms(&metadata),
        });
    }

    nodes.sort_by(compare_nodes);
    Ok(nodes)
}

fn compare_nodes(left: &DirectoryNodeDto, right: &DirectoryNodeDto) -> std::cmp::Ordering {
    match (left.is_dir, right.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
    }
}

/// Windows directory junctions and other reparse points do not necessarily
/// report themselves as symbolic links. Always use no-follow metadata here.
pub(super) fn is_link_or_reparse(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    metadata.file_type().is_symlink()
}

fn build_gitignore_for_dir(directory: &Path) -> Gitignore {
    let mut builder = GitignoreBuilder::new(directory);
    let mut current = Some(directory);
    while let Some(path) = current {
        let gitignore_path = path.join(".gitignore");
        if gitignore_path.is_file() {
            let _ = builder.add(gitignore_path);
        }
        current = path.parent();
    }
    builder.build().unwrap_or_else(|_| Gitignore::empty())
}

fn is_default_ignored(name: &str, is_dir: bool) -> bool {
    if DEFAULT_IGNORED_NAMES.contains(&name) {
        return true;
    }
    is_dir && name.ends_with(".egg-info")
}

fn parse_cursor(cursor: Option<&str>) -> Result<usize, AppError> {
    let Some(raw) = cursor else {
        return Ok(0);
    };
    if raw.is_empty() {
        return Ok(0);
    }
    raw.parse::<usize>().map_err(|_| AppError::InvalidPath)
}

fn modified_unix_ms(metadata: &fs::Metadata) -> Option<u64> {
    metadata.modified().ok().and_then(|modified| {
        modified
            .duration_since(UNIX_EPOCH)
            .ok()
            .map(|duration| duration.as_millis() as u64)
    })
}

fn is_cancelled(cancel_token: Option<&Arc<AtomicBool>>) -> bool {
    cancel_token.is_some_and(|token| token.load(Ordering::SeqCst))
}

fn map_io_error(error: &io::Error) -> AppError {
    match error.kind() {
        io::ErrorKind::NotFound => AppError::FileNotFound,
        io::ErrorKind::PermissionDenied => AppError::PermissionDenied,
        _ => AppError::ReadFailed,
    }
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::services::path_auth::PathAuthService;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-dir-enum-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    fn authorize(auth: &mut PathAuthService, path: &Path) {
        auth.grant_persistent_root_for_internal_use(path.to_str().expect("path"))
            .expect("authorize");
    }

    #[test]
    fn ignores_default_directories_and_hidden_entries() {
        let root = temp_dir("ignored");
        fs::create_dir_all(root.join(".git")).expect("git");
        fs::create_dir_all(root.join("node_modules/pkg")).expect("node_modules");
        fs::create_dir_all(root.join("docs")).expect("docs");
        fs::write(root.join("docs/note.md"), "hello").expect("write");
        fs::write(root.join(".hidden.md"), "hidden").expect("hidden");

        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let listings = DirectoryListingService::default();
        let response = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().to_string(),
                cursor: None,
                page_size: 100,
                operation_id: None,
                show_hidden: false,
            },
        )
        .expect("list");

        let names: Vec<String> = response.nodes.into_iter().map(|node| node.name).collect();
        assert_eq!(names, vec!["docs"]);
    }

    #[test]
    fn paginates_sorted_children() {
        let root = temp_dir("pages");
        for name in ["b.md", "a.md", "c.md"] {
            fs::write(root.join(name), name).expect("write");
        }

        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let listings = DirectoryListingService::default();

        let first = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().to_string(),
                cursor: None,
                page_size: 2,
                operation_id: None,
                show_hidden: false,
            },
        )
        .expect("first page");
        assert_eq!(
            first
                .nodes
                .iter()
                .map(|node| node.name.as_str())
                .collect::<Vec<_>>(),
            vec!["a.md", "b.md"]
        );
        assert_eq!(first.next_cursor.as_deref(), Some("2"));

        let second = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().to_string(),
                cursor: first.next_cursor,
                page_size: 2,
                operation_id: None,
                show_hidden: false,
            },
        )
        .expect("second page");
        assert_eq!(
            second
                .nodes
                .iter()
                .map(|node| node.name.as_str())
                .collect::<Vec<_>>(),
            vec!["c.md"]
        );
        assert!(second.next_cursor.is_none());
    }

    #[test]
    fn stale_cursor_returns_empty_page_without_panic() {
        let root = temp_dir("stale-cursor");
        fs::write(root.join("only.md"), "x").expect("write");

        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let listings = DirectoryListingService::default();
        let response = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().to_string(),
                cursor: Some("999".to_string()),
                page_size: 100,
                operation_id: None,
                show_hidden: false,
            },
        )
        .expect("list");

        assert!(response.nodes.is_empty());
        assert!(response.next_cursor.is_none());
        assert!(!response.cancelled);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn skips_permission_denied_child_entries() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let root = temp_dir("perm-denied");
        let hidden = root.join("secret.md");
        fs::write(&hidden, "secret").expect("hidden");
        symlink(&hidden, root.join("alias.md")).expect("alias");
        fs::write(root.join("visible.md"), "ok").expect("visible");
        fs::set_permissions(&hidden, fs::Permissions::from_mode(0o000)).expect("chmod");

        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let listings = DirectoryListingService::default();
        let response = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().to_string(),
                cursor: None,
                page_size: 100,
                operation_id: None,
                show_hidden: false,
            },
        )
        .expect("list");

        let names: Vec<String> = response.nodes.into_iter().map(|node| node.name).collect();
        assert_eq!(names, vec!["visible.md"]);

        fs::set_permissions(&hidden, fs::Permissions::from_mode(0o644)).expect("restore");
    }

    #[test]
    fn rejects_unauthorized_directory() {
        let allowed = temp_dir("allowed");
        let outside = temp_dir("outside");
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &allowed);
        let listings = DirectoryListingService::default();
        let result = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: outside.to_string_lossy().to_string(),
                cursor: None,
                page_size: 100,
                operation_id: None,
                show_hidden: false,
            },
        );
        assert!(matches!(result, Err(AppError::OutsideAuthorizedScope)));
    }

    #[test]
    fn cancellation_stops_before_returning_results() {
        let root = temp_dir("cancel");
        for index in 0..20 {
            fs::write(root.join(format!("file-{index}.md")), "x").expect("write");
        }

        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let listings = DirectoryListingService::default();
        let operation_id = "cancel-op".to_string();
        let token = listings.register(&operation_id);
        token.store(true, Ordering::SeqCst);

        let response = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().to_string(),
                cursor: None,
                page_size: 100,
                operation_id: Some(operation_id),
                show_hidden: false,
            },
        )
        .expect("list");

        assert!(response.cancelled);
        assert!(response.nodes.is_empty());
    }

    #[test]
    #[cfg(unix)]
    fn lists_authorized_links_by_their_own_names_and_paths_only() {
        use std::os::unix::fs::symlink;

        let sandbox = tempfile::tempdir().expect("sandbox");
        let root = sandbox.path().join("workspace");
        let real_dir = root.join("docs");
        fs::create_dir_all(&real_dir).expect("folder");
        let file = root.join("real.md");
        fs::write(&file, "original").expect("file");
        let outside = sandbox.path().join("standalone.md");
        fs::write(&outside, "separate").expect("standalone");
        symlink(&file, root.join("alias.md")).expect("file alias");
        symlink(&real_dir, root.join("alias-dir")).expect("directory alias");
        symlink(&root, root.join("loop")).expect("root alias");
        symlink(&outside, root.join("escape.md")).expect("standalone alias");
        symlink(root.join("missing"), root.join("dangling")).expect("dangling link");
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        auth.retain_document_authority(&fs::canonicalize(&outside).expect("canonical"))
            .expect("exact document");
        let page = list_directory_page(
            &auth,
            &DirectoryListingService::default(),
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().into_owned(),
                cursor: None,
                page_size: 100,
                operation_id: None,
                show_hidden: true,
            },
        )
        .expect("list links");
        let canonical = fs::canonicalize(&root).expect("workspace");
        assert_eq!(page.nodes.len(), 5);
        for node in &page.nodes {
            assert_eq!(Path::new(&node.id), canonical.join(&node.name));
            let alias = matches!(node.name.as_str(), "alias.md" | "alias-dir" | "loop");
            assert_eq!(node.is_symlink, alias);
            assert_eq!(
                node.is_dir,
                matches!(node.name.as_str(), "alias-dir" | "loop" | "docs")
            );
            let json = serde_json::to_value(node).expect("serialize");
            assert_eq!(
                json.get("isSymlink").and_then(serde_json::Value::as_bool),
                alias.then_some(true)
            );
        }
    }

    #[test]
    fn skips_symlink_outside_authorized_scope() {
        let root = temp_dir("symlink");
        let outside = temp_dir("outside-target");
        let secret = outside.join("secret.md");
        fs::write(&secret, "secret").expect("write");
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(&secret, root.join("escape.md")).expect("symlink");
        }
        fs::write(root.join("inside.md"), "inside").expect("inside");

        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let listings = DirectoryListingService::default();
        let response = list_directory_page(
            &auth,
            &listings,
            &ListDirectoryPageRequest {
                path: root.to_string_lossy().to_string(),
                cursor: None,
                page_size: 100,
                operation_id: None,
                show_hidden: false,
            },
        )
        .expect("list");

        let names: Vec<String> = response.nodes.into_iter().map(|node| node.name).collect();
        #[cfg(unix)]
        assert_eq!(names, vec!["inside.md"]);
        #[cfg(not(unix))]
        assert!(names.contains(&"inside.md".to_string()));
    }

    #[test]
    fn large_directory_fixture_lists_incrementally() {
        // 10k children exercises cached pagination without re-scanning every IPC page.
        let root = temp_dir("large");
        fs::create_dir_all(root.join("node_modules/pkg")).expect("ignored");
        for index in 0..10_000 {
            fs::write(root.join(format!("note-{index:05}.md")), "x").expect("write");
        }

        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let listings = DirectoryListingService::default();

        let mut cursor = None;
        let mut total = 0usize;
        for _ in 0..100 {
            let response = list_directory_page(
                &auth,
                &listings,
                &ListDirectoryPageRequest {
                    path: root.to_string_lossy().to_string(),
                    cursor,
                    page_size: 100,
                    operation_id: None,
                    show_hidden: false,
                },
            )
            .expect("page");
            total += response.nodes.len();
            cursor = response.next_cursor;
            if cursor.is_none() {
                break;
            }
        }

        assert_eq!(total, 10_000);
    }
}
