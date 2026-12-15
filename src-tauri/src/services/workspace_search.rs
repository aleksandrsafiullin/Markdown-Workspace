use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use globset::{Glob, GlobMatcher};
use ignore::WalkBuilder;
use regex::Regex;
use tauri::{AppHandle, Emitter};

use crate::domain::errors::{AppError, AppErrorCode, AppErrorDto};
use crate::domain::search::{
    SearchFinishedDto, SearchMatchDto, SearchResultBatchDto, StartWorkspaceSearchResponse,
    WorkspaceSearchOptionsDto, WorkspaceSearchRequest, BINARY_SAMPLE_BYTES,
    DEFAULT_MAX_FILE_SIZE_BYTES, MAX_MATCHES_PER_FILE, MAX_SEARCH_QUERY_LEN, MAX_SEARCH_RESULTS,
    REGEX_SIZE_LIMIT, SEARCH_BATCH_EVENT, SEARCH_BATCH_SIZE, SEARCH_CONTEXT_LINES,
    SEARCH_FINISHED_EVENT,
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
pub struct WorkspaceSearchService {
    tokens: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl WorkspaceSearchService {
    pub fn register(&self, search_id: &str) -> Arc<AtomicBool> {
        if let Ok(mut guard) = self.tokens.lock() {
            if let Some(existing) = guard.get(search_id) {
                return Arc::clone(existing);
            }
            let token = Arc::new(AtomicBool::new(false));
            guard.insert(search_id.to_string(), Arc::clone(&token));
            return token;
        }
        Arc::new(AtomicBool::new(false))
    }

    pub fn cancel(&self, search_id: &str) -> bool {
        let Ok(guard) = self.tokens.lock() else {
            return false;
        };
        if let Some(token) = guard.get(search_id) {
            token.store(true, Ordering::SeqCst);
            return true;
        }
        false
    }

    pub fn unregister(&self, search_id: &str) {
        if let Ok(mut guard) = self.tokens.lock() {
            guard.remove(search_id);
        }
    }
}

pub fn start_workspace_search(
    app: AppHandle,
    path_auth: &PathAuthService,
    search_service: &Arc<WorkspaceSearchService>,
    request: WorkspaceSearchRequest,
) -> Result<StartWorkspaceSearchResponse, AppError> {
    validate_search_request(&request)?;

    let matcher = build_matcher(&request)?;
    let path_matcher = build_path_matcher(request.options.path_glob.as_deref())?;
    let roots = resolve_search_roots(path_auth, request.roots.as_deref())?;
    if roots.is_empty() {
        return Err(AppError::OutsideAuthorizedScope);
    }

    let cancel_token = search_service.register(&request.search_id);
    let search_id = request.search_id.clone();
    let options = request.options.clone();
    let search_service_for_thread = Arc::clone(search_service);

    // Lifecycle only — never log query / hit / snippet text (D1/D3/D9).
    crate::services::diagnostics_log::log_search_lifecycle_global("start", "ok", None, None);

    thread::spawn(move || {
        let started = std::time::Instant::now();
        let outcome = run_search(
            Some(&app),
            &search_id,
            &roots,
            &matcher,
            path_matcher.as_ref(),
            &options,
            &cancel_token,
        );
        let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        let finish_outcome = if outcome.cancelled {
            "cancelled"
        } else if outcome.error.is_some() {
            "err"
        } else {
            "ok"
        };
        crate::services::diagnostics_log::log_search_lifecycle_global(
            "finish",
            finish_outcome,
            Some(ms),
            Some(outcome.total_matches),
        );
        emit_finished(&app, &search_id, outcome);
        search_service_for_thread.unregister(&search_id);
    });

    Ok(StartWorkspaceSearchResponse {
        search_id: request.search_id,
        started: true,
    })
}

struct SearchOutcome {
    total_matches: usize,
    truncated: bool,
    cancelled: bool,
    files_searched: usize,
    files_skipped: usize,
    error: Option<AppErrorDto>,
}

#[allow(clippy::too_many_lines)]
fn run_search(
    app: Option<&AppHandle>,
    search_id: &str,
    roots: &[(String, PathBuf)],
    matcher: &SearchMatcher,
    path_matcher: Option<&GlobMatcher>,
    options: &WorkspaceSearchOptionsDto,
    cancel_token: &Arc<AtomicBool>,
) -> SearchOutcome {
    let mut total_matches = 0usize;
    let mut truncated = false;
    let mut files_searched = 0usize;
    let mut files_skipped = 0usize;
    let mut pending_batch = Vec::with_capacity(SEARCH_BATCH_SIZE);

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
                continue;
            };
            if let Some(glob_matcher) = path_matcher {
                if !glob_matcher.is_match(&relative_path) {
                    continue;
                }
            }

            match search_file(
                root_id,
                root_path,
                &file_path,
                &relative_path,
                matcher,
                options.include_oversized,
            ) {
                Ok(Some(file_matches)) => {
                    files_searched += 1;
                    for search_match in file_matches {
                        if cancel_token.load(Ordering::SeqCst) {
                            break 'roots;
                        }
                        pending_batch.push(search_match);
                        total_matches += 1;
                        if pending_batch.len() >= SEARCH_BATCH_SIZE {
                            if let Some(handle) = app {
                                emit_batch(
                                    handle,
                                    search_id,
                                    &pending_batch,
                                    total_matches,
                                    truncated,
                                );
                            }
                            pending_batch.clear();
                        }
                        if total_matches >= MAX_SEARCH_RESULTS {
                            truncated = true;
                            break 'roots;
                        }
                    }
                }
                Ok(None) | Err(_) => {
                    files_skipped += 1;
                }
            }
        }
    }

    if !pending_batch.is_empty() {
        if let Some(handle) = app {
            emit_batch(handle, search_id, &pending_batch, total_matches, truncated);
        }
    }

    SearchOutcome {
        total_matches,
        truncated,
        cancelled: cancel_token.load(Ordering::SeqCst),
        files_searched,
        files_skipped,
        error: None,
    }
}

fn emit_batch(
    app: &AppHandle,
    search_id: &str,
    matches: &[SearchMatchDto],
    results_so_far: usize,
    truncated: bool,
) {
    let payload = SearchResultBatchDto {
        search_id: search_id.to_string(),
        matches: matches.to_vec(),
        results_so_far,
        truncated,
    };
    let _ = app.emit(SEARCH_BATCH_EVENT, payload);
}

fn emit_finished(app: &AppHandle, search_id: &str, outcome: SearchOutcome) {
    let payload = SearchFinishedDto {
        search_id: search_id.to_string(),
        total_matches: outcome.total_matches,
        truncated: outcome.truncated,
        cancelled: outcome.cancelled,
        files_searched: outcome.files_searched,
        files_skipped: outcome.files_skipped,
        error: outcome.error,
    };
    let _ = app.emit(SEARCH_FINISHED_EVENT, payload);
}

fn resolve_search_roots(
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

fn validate_search_request(request: &WorkspaceSearchRequest) -> Result<(), AppError> {
    if request.search_id.trim().is_empty() {
        return Err(AppError::InvalidPath);
    }
    if request.query.is_empty() {
        return Err(AppError::Internal("search query is empty".to_string()));
    }
    if request.query.len() > MAX_SEARCH_QUERY_LEN {
        return Err(AppError::Internal("search query is too long".to_string()));
    }
    Ok(())
}

enum SearchMatcher {
    Regex {
        regex: Regex,
        filter_word_boundaries: bool,
    },
}

fn build_matcher(request: &WorkspaceSearchRequest) -> Result<SearchMatcher, AppError> {
    let (pattern, filter_word_boundaries) = if request.options.use_regex {
        let pattern = if request.options.whole_word {
            format!(r"\b(?:{})\b", request.query)
        } else {
            request.query.clone()
        };
        (pattern, false)
    } else {
        let escaped = regex::escape(&request.query);
        (escaped, request.options.whole_word)
    };

    let regex = regex::RegexBuilder::new(&pattern)
        .case_insensitive(!request.options.case_sensitive)
        .size_limit(REGEX_SIZE_LIMIT)
        .build()
        .map_err(|error| AppError::Internal(format!("invalid search pattern: {error}")))?;
    Ok(SearchMatcher::Regex {
        regex,
        filter_word_boundaries,
    })
}

fn build_path_matcher(glob: Option<&str>) -> Result<Option<GlobMatcher>, AppError> {
    let Some(pattern) = glob.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let glob = Glob::new(pattern)
        .map_err(|error| AppError::Internal(format!("invalid path glob: {error}")))?;
    Ok(Some(glob.compile_matcher()))
}

fn search_file(
    root_id: &str,
    root_path: &Path,
    file_path: &Path,
    relative_path: &str,
    matcher: &SearchMatcher,
    include_oversized: bool,
) -> Result<Option<Vec<SearchMatchDto>>, AppError> {
    let metadata = fs::metadata(file_path).map_err(|error| map_io_error(&error))?;
    if metadata.len() > DEFAULT_MAX_FILE_SIZE_BYTES && !include_oversized {
        return Ok(None);
    }

    let mut file = File::open(file_path).map_err(|error| map_io_error(&error))?;
    let mut sample = vec![0_u8; BINARY_SAMPLE_BYTES];
    let read_bytes = file
        .read(&mut sample)
        .map_err(|error| map_io_error(&error))?;
    sample.truncate(read_bytes);
    if is_probably_binary(&sample) {
        return Ok(None);
    }

    file.seek(SeekFrom::Start(0))
        .map_err(|error| map_io_error(&error))?;
    let reader = BufReader::new(file);
    let mut lines = Vec::new();
    for line_result in reader.lines() {
        let line = line_result.map_err(|error| map_io_error(&error))?;
        lines.push(line);
    }

    let canonical_path = file_path.to_str().ok_or(AppError::InvalidPath)?.to_string();
    let root_relative_path = root_relative_path(root_path, file_path)
        .unwrap_or_else(|| relative_path.replace('\\', "/"));

    let mut file_matches = Vec::new();
    for (line_index, line_text) in lines.iter().enumerate() {
        for (column, match_text) in find_matches(matcher, line_text) {
            let context_before = (line_index.saturating_sub(SEARCH_CONTEXT_LINES)..line_index)
                .map(|index| lines[index].clone())
                .collect();
            let context_after = ((line_index + 1)
                ..=(line_index + SEARCH_CONTEXT_LINES).min(lines.len().saturating_sub(1)))
                .map(|index| lines[index].clone())
                .collect();

            file_matches.push(SearchMatchDto {
                path: canonical_path.clone(),
                root_relative_path: root_relative_path.clone(),
                root_id: root_id.to_string(),
                line_number: u32::try_from(line_index + 1).unwrap_or(u32::MAX),
                column: u32::try_from(column + 1).unwrap_or(u32::MAX),
                match_text,
                line_text: line_text.clone(),
                context_before,
                context_after,
            });

            if file_matches.len() >= MAX_MATCHES_PER_FILE {
                return Ok(Some(file_matches));
            }
        }
    }

    if file_matches.is_empty() {
        Ok(None)
    } else {
        Ok(Some(file_matches))
    }
}

fn find_matches(matcher: &SearchMatcher, line: &str) -> Vec<(usize, String)> {
    let SearchMatcher::Regex {
        regex,
        filter_word_boundaries,
    } = matcher;

    regex
        .find_iter(line)
        .filter(|found| {
            !filter_word_boundaries || has_word_boundaries(line, found.start(), found.end())
        })
        .map(|found| (found.start(), found.as_str().to_string()))
        .collect()
}

fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

fn has_word_boundaries(line: &str, start: usize, end: usize) -> bool {
    let left_ok = start == 0
        || line[..start]
            .chars()
            .next_back()
            .is_none_or(|ch| !is_word_char(ch));
    let right_ok = end >= line.len()
        || line[end..]
            .chars()
            .next()
            .is_none_or(|ch| !is_word_char(ch));
    left_ok && right_ok
}

fn is_probably_binary(sample: &[u8]) -> bool {
    if sample.is_empty() {
        return false;
    }
    if sample.contains(&0) {
        return true;
    }
    let non_text = sample
        .iter()
        .filter(|&&byte| byte < 32 && byte != b'\t' && byte != b'\n' && byte != b'\r')
        .count();
    non_text * 10 > sample.len()
}

fn is_default_ignored(name: &str, is_dir: bool) -> bool {
    if !is_dir && name.starts_with('.') {
        return true;
    }
    DEFAULT_IGNORED_NAMES.contains(&name)
}

fn root_relative_path(root: &Path, file: &Path) -> Option<String> {
    file.strip_prefix(root)
        .ok()
        .and_then(|relative| relative.to_str())
        .map(|value| value.replace('\\', "/"))
}

fn map_io_error(error: &io::Error) -> AppError {
    match error.kind() {
        io::ErrorKind::NotFound => AppError::FileNotFound,
        io::ErrorKind::PermissionDenied => AppError::PermissionDenied,
        _ => AppError::ReadFailed,
    }
}

pub fn map_search_startup_error(error: AppError) -> AppErrorDto {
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
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-search-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    fn authorize(auth: &mut PathAuthService, path: &Path) {
        auth.grant_persistent_root_for_internal_use(path.to_str().expect("path"))
            .expect("authorize");
    }

    fn base_request(query: &str, options: WorkspaceSearchOptionsDto) -> WorkspaceSearchRequest {
        WorkspaceSearchRequest {
            search_id: "search-1".to_string(),
            query: query.to_string(),
            roots: None,
            options,
        }
    }

    fn default_options() -> WorkspaceSearchOptionsDto {
        WorkspaceSearchOptionsDto {
            use_regex: false,
            case_sensitive: false,
            whole_word: false,
            path_glob: None,
            include_oversized: false,
        }
    }

    #[test]
    fn rejects_invalid_regex() {
        let request = base_request(
            "[",
            WorkspaceSearchOptionsDto {
                use_regex: true,
                ..default_options()
            },
        );
        assert!(build_matcher(&request).is_err());
    }

    #[test]
    fn rejects_query_longer_than_limit() {
        let request = base_request(&"a".repeat(MAX_SEARCH_QUERY_LEN + 1), default_options());
        assert!(validate_search_request(&request).is_err());
    }

    #[test]
    fn rejects_overlong_query_at_startup() {
        let request = WorkspaceSearchRequest {
            search_id: "search-1".to_string(),
            query: "a".repeat(MAX_SEARCH_QUERY_LEN + 1),
            roots: None,
            options: default_options(),
        };
        assert!(validate_search_request(&request).is_err());
    }

    #[test]
    fn case_insensitive_literal_does_not_panic_on_turkish_case_fold() {
        let matcher = build_matcher(&base_request("i", default_options())).expect("matcher");
        let result = std::panic::catch_unwind(|| find_matches(&matcher, "İstanbul"));
        assert!(
            result.is_ok(),
            "case-insensitive literal search must not panic"
        );
    }

    #[test]
    fn case_insensitive_literal_handles_german_sharp_s() {
        let root = temp_dir("german");
        fs::write(root.join("notes.md"), "Die Straße ist lang\n").expect("write");
        let matcher = build_matcher(&base_request("straße", default_options())).expect("matcher");

        let file_matches = search_file(
            root.to_str().expect("root"),
            &root,
            &root.join("notes.md"),
            "notes.md",
            &matcher,
            false,
        )
        .expect("search")
        .expect("matches");
        assert_eq!(file_matches.len(), 1);
        assert_eq!(file_matches[0].match_text, "Straße");
    }

    #[test]
    fn finds_unicode_literal_matches() {
        let root = temp_dir("unicode");
        fs::write(root.join("notes.md"), "Привет мир\nещё строка").expect("write");
        let matcher = build_matcher(&base_request(
            "Привет",
            WorkspaceSearchOptionsDto {
                case_sensitive: true,
                ..default_options()
            },
        ))
        .expect("matcher");

        let file_matches = search_file(
            root.to_str().expect("root"),
            &root,
            &root.join("notes.md"),
            "notes.md",
            &matcher,
            false,
        )
        .expect("search")
        .expect("matches");
        assert_eq!(file_matches.len(), 1);
        assert_eq!(file_matches[0].match_text, "Привет");
    }

    #[test]
    fn skips_binary_files() {
        let root = temp_dir("binary");
        let mut bytes = vec![0_u8; 32];
        bytes.extend_from_slice(b"plain text after nul");
        fs::write(root.join("binary.bin"), bytes).expect("write");
        let matcher = build_matcher(&base_request("plain", default_options())).expect("matcher");
        let result = search_file(
            root.to_str().expect("root"),
            &root,
            &root.join("binary.bin"),
            "binary.bin",
            &matcher,
            false,
        )
        .expect("search");
        assert!(result.is_none());
    }

    #[test]
    fn ignores_dependency_directories() {
        let root = temp_dir("ignored");
        fs::create_dir_all(root.join("node_modules/pkg")).expect("node_modules");
        fs::write(root.join("node_modules/pkg/hidden.md"), "secret").expect("write");
        fs::write(root.join("visible.md"), "secret").expect("write");
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_search_roots(&auth, None).expect("roots");
        let matcher = build_matcher(&base_request("secret", default_options())).expect("matcher");

        let outcome = run_search(
            None,
            "search-1",
            &roots,
            &matcher,
            None,
            &default_options(),
            &Arc::new(AtomicBool::new(false)),
        );
        assert_eq!(outcome.total_matches, 1);
    }

    #[test]
    fn caps_huge_match_sets() {
        let root = temp_dir("huge");
        for index in 0..60 {
            fs::write(
                root.join(format!("file-{index}.md")),
                "needle\n".repeat(200),
            )
            .expect("write");
        }
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_search_roots(&auth, None).expect("roots");
        let matcher = build_matcher(&base_request("needle", default_options())).expect("matcher");

        let outcome = run_search(
            None,
            "search-1",
            &roots,
            &matcher,
            None,
            &default_options(),
            &Arc::new(AtomicBool::new(false)),
        );
        assert!(outcome.truncated);
        assert_eq!(outcome.total_matches, MAX_SEARCH_RESULTS);
    }

    #[test]
    fn cancellation_stops_scan_early() {
        let root = temp_dir("cancel");
        for index in 0..200 {
            fs::write(root.join(format!("file-{index}.md")), "needle").expect("write");
        }
        let mut auth = PathAuthService::new();
        authorize(&mut auth, &root);
        let roots = resolve_search_roots(&auth, None).expect("roots");
        let matcher = build_matcher(&base_request("needle", default_options())).expect("matcher");
        let cancel_token = Arc::new(AtomicBool::new(false));
        cancel_token.store(true, Ordering::SeqCst);

        let outcome = run_search(
            None,
            "search-1",
            &roots,
            &matcher,
            None,
            &default_options(),
            &cancel_token,
        );
        assert!(outcome.cancelled);
        assert_eq!(outcome.total_matches, 0);
    }
}
