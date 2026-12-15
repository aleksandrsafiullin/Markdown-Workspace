//! Native startup-args queue for primary argv, secondary single-instance forwards,
//! and file-association / Opened path lists (P8-04).
//!
//! - [`enqueue_startup_paths`] — argv / plugin args (skips argv0 + flags)
//! - [`enqueue_opened_paths`] — association / `RunEvent::Opened` paths (**no** argv0 skip)

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{ser::SerializeStruct, Serialize, Serializer};
use tauri::{AppHandle, Emitter, Manager, Url};

use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::path_auth::PathAuthService;
use crate::state::AppState;

pub const STARTUP_ARGS_OPEN_EVENT: &str = "startup-args://open";

const MAX_PATHS_PER_BATCH: usize = 64;
const MAX_PATH_BYTES: usize = 4096;
const MAX_QUEUED_BATCHES: usize = 32;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartupArgsItemDto {
    pub grant_id: String,
    pub kind: String,
    pub display_name: String,
}

/// Internal startup batch. `paths` and `cwd` deliberately remain private to the
/// Rust queue. The custom serializer exposes only opaque grants and safe display
/// metadata to the renderer; raw filesystem paths never cross the IPC boundary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartupArgsBatchDto {
    #[allow(dead_code)]
    paths: Vec<String>,
    grant_ids: Vec<Option<String>>,
    cwd: Option<String>,
}

impl Serialize for StartupArgsBatchDto {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let items: Vec<StartupArgsItemDto> = self
            .paths
            .iter()
            .enumerate()
            .filter_map(|(index, path)| {
                let grant_id = self.grant_ids.get(index).and_then(Clone::clone)?;
                let path_ref = Path::new(path);
                let kind = if path_ref.is_dir() { "folder" } else { "file" };
                let display_name = path_ref
                    .file_name()
                    .and_then(|name| name.to_str())
                    .filter(|name| !name.is_empty())
                    .unwrap_or("Selected item")
                    .to_string();
                Some(StartupArgsItemDto {
                    grant_id,
                    kind: kind.to_string(),
                    display_name,
                })
            })
            .collect();
        let mut output = serializer.serialize_struct("StartupArgsBatchDto", 1)?;
        output.serialize_field("items", &items)?;
        output.end()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupArgsHandshakeResponse {
    pub batches: Vec<StartupArgsBatchDto>,
}

#[derive(Debug, Default)]
struct StartupArgsInner {
    queue: Vec<StartupArgsBatchDto>,
    frontend_ready: bool,
}

#[derive(Debug, Default)]
pub struct StartupArgsState {
    inner: Mutex<StartupArgsInner>,
}

impl StartupArgsState {
    /// Materialize grants only when the subscribed frontend is ready. Raw cold
    /// Opened paths may have arrived before Ready/setup created `AppState`, and
    /// issuing grants while queued would also start their TTL prematurely.
    pub fn handshake(
        &self,
        path_auth: &mut PathAuthService,
    ) -> Result<StartupArgsHandshakeResponse, AppError> {
        self.handshake_with(|batch| attach_trusted_grants(path_auth, batch))
    }

    fn handshake_with(
        &self,
        mut materialize: impl FnMut(StartupArgsBatchDto) -> StartupArgsBatchDto,
    ) -> Result<StartupArgsHandshakeResponse, AppError> {
        let queued = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| AppError::Internal("startup-queue-lock".into()))?;
            guard.frontend_ready = true;
            std::mem::take(&mut guard.queue)
        };
        // Native event callbacks enqueue synchronously. Never hold their queue
        // lock while a worker canonicalizes a potentially slow filesystem path.
        let batches = queued.into_iter().map(&mut materialize).collect();
        Ok(StartupArgsHandshakeResponse { batches })
    }

    /// Under the mutex: either enqueue (not ready) or return a clone for emit (ready).
    fn decide_enqueue_or_emit(&self, batch: StartupArgsBatchDto) -> Option<StartupArgsBatchDto> {
        let Ok(mut guard) = self.inner.lock() else {
            return None;
        };
        if guard.frontend_ready {
            return Some(batch);
        }
        if guard.queue.len() >= MAX_QUEUED_BATCHES {
            let _dropped = guard.queue.remove(0);
            eprintln!("startup-args queue overflow: dropped oldest batch");
        }
        guard.queue.push(batch);
        None
    }
}

/// Called on a blocking worker after the frontend listener is installed. A
/// missing native service fails without draining the queue or marking it ready.
pub fn handshake_startup_paths(
    app: &AppHandle,
) -> Result<StartupArgsHandshakeResponse, AppErrorDto> {
    let state = app
        .try_state::<StartupArgsState>()
        .ok_or_else(|| AppErrorDto::from(AppError::Internal("startup-state-unavailable".into())))?;
    let app_state = app
        .try_state::<AppState>()
        .ok_or_else(|| AppErrorDto::from(AppError::Internal("startup-auth-unavailable".into())))?;
    let mut path_auth = app_state
        .path_auth
        .lock()
        .map_err(|_| AppErrorDto::from(AppError::Internal("startup-auth-lock".into())))?;
    state.handshake(&mut path_auth).map_err(AppErrorDto::from)
}

/// Best-effort focus of the main window. Never panics.
pub fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Parse raw argv (or plugin args), filter, resolve, and enqueue or emit.
/// Uses `try_state` — missing managed state is a no-op (no panic).
pub fn enqueue_startup_paths(app: &AppHandle, raw_args: &[String], cwd: Option<&str>) {
    let Some(batch) = build_batch(raw_args, cwd) else {
        return;
    };
    enqueue_batch(app, batch);
}

/// Enqueue association / `RunEvent::Opened` filesystem paths (**no** argv0 skip).
/// Callers that need focus (warm Opened) should call [`focus_main_window`] first.
pub fn enqueue_opened_paths(app: &AppHandle, paths: &[PathBuf]) {
    let Some(batch) = build_opened_batch(paths) else {
        return;
    };
    enqueue_batch(app, batch);
}

/// Native drag/drop paths are captured by Rust before they are emitted to the
/// `WebView`. The frontend receives opaque grants, never a path it can exchange
/// for authority through a generic command.
pub fn enqueue_trusted_drop_paths(app: &AppHandle, paths: &[PathBuf]) {
    let Some(batch) = build_opened_batch(paths) else {
        return;
    };
    enqueue_batch(app, batch);
}

/// Convert Opened URLs to filesystem paths. Only `file:` schemes are accepted
/// (SEC-P8-04-001); `http:`/`https:`/etc. are dropped before `to_file_path`.
pub fn paths_from_opened_urls(urls: impl IntoIterator<Item = Url>) -> Vec<PathBuf> {
    urls.into_iter()
        .filter(|url| url.scheme().eq_ignore_ascii_case("file"))
        .filter_map(|url| url.to_file_path().ok())
        .collect()
}

fn enqueue_batch(app: &AppHandle, batch: StartupArgsBatchDto) {
    let Some(state) = app.try_state::<StartupArgsState>() else {
        return;
    };
    if let Some(to_emit) = state.decide_enqueue_or_emit(batch) {
        // Path canonicalization/metadata validation must not block the native
        // event loop. Before the handshake this work is deliberately deferred.
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || emit_trusted_batch(&app, to_emit));
    }
}

fn emit_trusted_batch(app: &AppHandle, batch: StartupArgsBatchDto) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Ok(mut guard) = state.path_auth.lock() else {
        return;
    };
    let batch = attach_trusted_grants(&mut guard, batch);
    if app.emit(STARTUP_ARGS_OPEN_EVENT, &batch).is_err() {
        // A failed event handoff must not retain unused native authority.
        discard_batch_grants(&mut guard, &batch);
        eprintln!("startup-args event handoff failed");
    }
}

fn discard_batch_grants(path_auth: &mut PathAuthService, batch: &StartupArgsBatchDto) {
    for grant_id in batch.grant_ids.iter().flatten() {
        path_auth.discard_trusted_path_grant(grant_id);
    }
}

fn attach_trusted_grants(
    path_auth: &mut PathAuthService,
    mut batch: StartupArgsBatchDto,
) -> StartupArgsBatchDto {
    batch.grant_ids = batch
        .paths
        .iter()
        .map(
            |path| match path_auth.issue_trusted_path_grant(Path::new(path)) {
                Ok(grant) => Some(grant),
                Err(error) => {
                    // Native diagnostic deliberately omits the private path.
                    eprintln!("startup-args path rejected: {}", error.message_key());
                    None
                }
            },
        )
        .collect();
    batch
}

fn build_batch(raw_args: &[String], cwd: Option<&str>) -> Option<StartupArgsBatchDto> {
    let candidates = filter_path_args(raw_args);
    if candidates.is_empty() {
        return None;
    }
    let base = resolve_cwd(cwd);
    let mut paths = Vec::with_capacity(candidates.len().min(MAX_PATHS_PER_BATCH));
    for candidate in candidates {
        if paths.len() >= MAX_PATHS_PER_BATCH {
            break;
        }
        let Some(normalized) = normalize_path_token(&candidate) else {
            continue;
        };
        if normalized.is_empty() || normalized.len() > MAX_PATH_BYTES {
            continue;
        }
        let resolved = resolve_candidate(&normalized, base.as_deref());
        if resolved.is_empty() || resolved.len() > MAX_PATH_BYTES {
            continue;
        }
        paths.push(resolved);
    }
    if paths.is_empty() {
        return None;
    }
    let path_count = paths.len();
    Some(StartupArgsBatchDto {
        paths,
        grant_ids: vec![None; path_count],
        cwd: cwd.map(str::to_string),
    })
}

fn build_opened_batch(paths: &[PathBuf]) -> Option<StartupArgsBatchDto> {
    let mut out = Vec::with_capacity(paths.len().min(MAX_PATHS_PER_BATCH));
    for path in paths {
        if out.len() >= MAX_PATHS_PER_BATCH {
            break;
        }
        let as_str = path_to_string(path);
        let Some(normalized) = normalize_path_token(&as_str) else {
            continue;
        };
        if normalized.is_empty() || normalized.len() > MAX_PATH_BYTES {
            continue;
        }
        out.push(normalized);
    }
    if out.is_empty() {
        return None;
    }
    let path_count = out.len();
    Some(StartupArgsBatchDto {
        paths: out,
        grant_ids: vec![None; path_count],
        cwd: None,
    })
}

fn filter_path_args(raw_args: &[String]) -> Vec<String> {
    raw_args
        .iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .cloned()
        .collect()
}

/// Normalize a path token: `file:` URLs → filesystem path; other URI schemes → skip; plain paths unchanged.
fn normalize_path_token(token: &str) -> Option<String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Byte-prefix check — never slice UTF-8 by char-unaware `[..5]` (CJK/Cyrillic panic).
    if trimmed
        .as_bytes()
        .get(..5)
        .is_some_and(|b| b.eq_ignore_ascii_case(b"file:"))
    {
        return Url::parse(trimmed)
            .ok()
            .and_then(|url| url.to_file_path().ok())
            .map(|path| path_to_string(&path));
    }

    if let Some(colon) = trimmed.find(':') {
        let scheme = &trimmed[..colon];
        let is_windows_drive = scheme.len() == 1
            && scheme
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic());
        if !is_windows_drive
            && !scheme.is_empty()
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
        {
            // http:, https:, mailto:, custom schemes — do not open as paths.
            return None;
        }
    }

    Some(trimmed.to_string())
}

fn resolve_cwd(cwd: Option<&str>) -> Option<PathBuf> {
    if let Some(cwd) = cwd {
        let path = Path::new(cwd);
        if path.is_absolute() {
            return Some(path.to_path_buf());
        }
    }
    std::env::current_dir().ok()
}

fn resolve_candidate(candidate: &str, base: Option<&Path>) -> String {
    let path = Path::new(candidate);
    if path.is_absolute() {
        return candidate.to_string();
    }
    if let Some(base) = base {
        return path_to_string(&base.join(path));
    }
    candidate.to_string()
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Queue-only tests use identity materialization; grant tests below exercise
    // the actual delayed PathAuthService handoff with real temporary files.
    fn drain_without_grants(state: &StartupArgsState) -> StartupArgsHandshakeResponse {
        state
            .handshake_with(|batch| batch)
            .unwrap_or_else(|error| panic!("startup handshake failed: {error}"))
    }

    #[test]
    fn filter_skips_argv0_and_flags() {
        let args = vec![
            "/usr/bin/app".to_string(),
            "-psn_0_123".to_string(),
            "--flag".to_string(),
            "/tmp/note.md".to_string(),
            "relative.md".to_string(),
        ];
        let filtered = filter_path_args(&args);
        assert_eq!(filtered, vec!["/tmp/note.md", "relative.md"]);
    }

    #[test]
    fn build_batch_resolves_relative_against_cwd() {
        let args = vec!["app".to_string(), "note.md".to_string()];
        let batch = build_batch(&args, Some("/tmp/docs"));
        assert!(batch.is_some());
        let batch = batch.unwrap_or_else(|| StartupArgsBatchDto {
            paths: Vec::new(),
            grant_ids: Vec::new(),
            cwd: None,
        });
        assert_eq!(
            batch.paths,
            vec![PathBuf::from("/tmp/docs/note.md")
                .to_string_lossy()
                .to_string()]
        );
        assert_eq!(batch.cwd.as_deref(), Some("/tmp/docs"));
    }

    #[test]
    fn build_batch_empty_after_filter_returns_none() {
        let args = vec!["app".to_string(), "-psn_0_1".to_string()];
        assert!(build_batch(&args, None).is_none());
    }

    #[test]
    fn handshake_drains_queue_and_is_idempotent() {
        let state = StartupArgsState::default();
        let batch = StartupArgsBatchDto {
            paths: vec!["/tmp/a.md".to_string()],
            grant_ids: Vec::new(),
            cwd: None,
        };
        assert!(state.decide_enqueue_or_emit(batch.clone()).is_none());
        let first = drain_without_grants(&state);
        assert_eq!(first.batches.len(), 1);
        assert_eq!(first.batches[0].paths, batch.paths);
        let second = drain_without_grants(&state);
        assert!(second.batches.is_empty());
    }

    #[test]
    fn after_handshake_enqueue_returns_emit_clone() {
        let state = StartupArgsState::default();
        let _ = drain_without_grants(&state);
        let batch = StartupArgsBatchDto {
            paths: vec!["/tmp/b.md".to_string()],
            grant_ids: Vec::new(),
            cwd: Some("/tmp".to_string()),
        };
        let to_emit = state.decide_enqueue_or_emit(batch.clone());
        assert_eq!(
            to_emit.as_ref().map(|b| b.paths.as_slice()),
            Some(batch.paths.as_slice())
        );
        // Queue stays empty after ready-path emit decision.
        let drained = drain_without_grants(&state);
        assert!(drained.batches.is_empty());
    }

    #[test]
    fn native_enqueue_is_not_blocked_by_handshake_materialization() {
        use std::sync::{mpsc, Arc};
        use std::time::Duration;

        let state = Arc::new(StartupArgsState::default());
        let queued = StartupArgsBatchDto {
            paths: vec!["/tmp/cold.md".to_string()],
            grant_ids: Vec::new(),
            cwd: None,
        };
        assert!(state.decide_enqueue_or_emit(queued).is_none());
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let worker_state = Arc::clone(&state);
        let materializer = std::thread::spawn(move || {
            worker_state.handshake_with(|batch| {
                assert!(entered_tx.send(()).is_ok());
                assert!(release_rx.recv().is_ok());
                batch
            })
        });
        assert!(entered_rx.recv_timeout(Duration::from_secs(2)).is_ok());
        let warm = StartupArgsBatchDto {
            paths: vec!["/tmp/warm.md".to_string()],
            grant_ids: Vec::new(),
            cwd: None,
        };
        let (response_tx, response_rx) = mpsc::channel();
        let enqueue_state = Arc::clone(&state);
        let expected = warm.clone();
        let enqueue = std::thread::spawn(move || {
            assert!(response_tx
                .send(enqueue_state.decide_enqueue_or_emit(warm))
                .is_ok());
        });
        let response = response_rx.recv_timeout(Duration::from_secs(2));
        // Always release the worker before asserting, including on regression.
        assert!(release_tx.send(()).is_ok());
        assert!(enqueue.join().is_ok());
        assert!(materializer.join().is_ok_and(|result| result.is_ok()));
        assert_eq!(response.ok().flatten(), Some(expected));
    }

    #[test]
    fn serialized_startup_batch_contains_only_opaque_items() {
        let batch = StartupArgsBatchDto {
            paths: vec!["/private/secret.md".to_string()],
            grant_ids: vec![Some("opaque-grant".to_string())],
            cwd: Some("/private".to_string()),
        };
        let json = match serde_json::to_value(batch) {
            Ok(value) => value,
            Err(error) => panic!("serialize startup batch: {error}"),
        };
        assert!(json.get("paths").is_none());
        assert!(json.get("cwd").is_none());
        assert_eq!(json["items"][0]["grantId"], "opaque-grant");
        assert_eq!(json["items"][0]["displayName"], "secret.md");
    }

    #[test]
    fn opened_before_native_setup_is_granted_at_handshake() {
        let dir = tempfile::tempdir().unwrap_or_else(|error| panic!("temp dir: {error}"));
        let path = dir.path().join("first-click.md");
        std::fs::write(&path, "# Cold open\n")
            .unwrap_or_else(|error| panic!("write fixture: {error}"));
        let state = StartupArgsState::default();
        let batch = build_opened_batch(std::slice::from_ref(&path))
            .unwrap_or_else(|| panic!("opened batch missing"));
        assert!(batch.grant_ids.iter().all(Option::is_none));
        assert!(state.decide_enqueue_or_emit(batch).is_none());

        // AppState/path auth does not exist when the OS event is received.
        let mut auth = PathAuthService::new();
        let response = state
            .handshake(&mut auth)
            .unwrap_or_else(|error| panic!("handshake: {error}"));
        let json =
            serde_json::to_value(&response).unwrap_or_else(|error| panic!("serialize: {error}"));
        assert_eq!(
            json["batches"][0]["items"][0]["displayName"],
            "first-click.md"
        );
        assert_eq!(json["batches"][0]["items"][0]["kind"], "file");
        let grant = json["batches"][0]["items"][0]["grantId"]
            .as_str()
            .unwrap_or_else(|| panic!("opaque grant missing"));
        let canonical = std::fs::canonicalize(&path)
            .unwrap_or_else(|error| panic!("canonical fixture: {error}"));
        assert_eq!(auth.trusted_path(grant), Some((canonical, false)));
        assert!(!json.to_string().contains(&dir.path().display().to_string()));
        assert!(state
            .handshake(&mut auth)
            .unwrap_or_else(|error| panic!("second handshake: {error}"))
            .batches
            .is_empty());
    }

    #[test]
    fn delayed_grants_revalidate_paths_and_keep_other_requests() {
        let dir = tempfile::tempdir().unwrap_or_else(|error| panic!("temp dir: {error}"));
        let missing = dir.path().join("removed.md");
        let retained = dir.path().join("retained.md");
        std::fs::write(&missing, "removed")
            .unwrap_or_else(|error| panic!("write fixture: {error}"));
        std::fs::write(&retained, "retained")
            .unwrap_or_else(|error| panic!("write fixture: {error}"));
        let state = StartupArgsState::default();
        let batch = build_opened_batch(&[missing.clone(), retained])
            .unwrap_or_else(|| panic!("opened batch missing"));
        assert!(state.decide_enqueue_or_emit(batch).is_none());
        std::fs::remove_file(&missing).unwrap_or_else(|error| panic!("remove fixture: {error}"));

        let response = state
            .handshake(&mut PathAuthService::new())
            .unwrap_or_else(|error| panic!("handshake: {error}"));
        let json =
            serde_json::to_value(response).unwrap_or_else(|error| panic!("serialize: {error}"));
        assert_eq!(
            json["batches"][0]["items"].as_array().map(Vec::len),
            Some(1)
        );
        assert_eq!(json["batches"][0]["items"][0]["displayName"], "retained.md");
        assert!(!json.to_string().contains("removed.md"));
    }

    #[test]
    fn warm_open_materializes_and_failed_handoff_discards_grants() {
        let dir = tempfile::tempdir().unwrap_or_else(|error| panic!("temp dir: {error}"));
        let path = dir.path().join("warm.md");
        std::fs::write(&path, "warm").unwrap_or_else(|error| panic!("write fixture: {error}"));
        let state = StartupArgsState::default();
        let mut auth = PathAuthService::new();
        let _ = state
            .handshake(&mut auth)
            .unwrap_or_else(|error| panic!("handshake: {error}"));
        let raw = state
            .decide_enqueue_or_emit(
                build_opened_batch(std::slice::from_ref(&path))
                    .unwrap_or_else(|| panic!("opened batch missing")),
            )
            .unwrap_or_else(|| panic!("warm batch must emit"));
        let granted = attach_trusted_grants(&mut auth, raw);
        let grant = granted.grant_ids[0]
            .as_deref()
            .unwrap_or_else(|| panic!("warm grant missing"));
        assert!(auth.trusted_path(grant).is_some());
        discard_batch_grants(&mut auth, &granted);
        assert!(auth.trusted_path(grant).is_none());
    }

    #[test]
    fn overflow_drops_ungranted_paths_before_any_authority_is_issued() {
        let state = StartupArgsState::default();
        for index in 0..(MAX_QUEUED_BATCHES + 2) {
            let batch = build_opened_batch(&[PathBuf::from(format!("/tmp/{index}.md"))])
                .unwrap_or_else(|| panic!("opened batch missing"));
            assert!(state.decide_enqueue_or_emit(batch).is_none());
        }
        let drained = state
            .handshake_with(|batch| {
                assert!(batch.grant_ids.iter().all(Option::is_none));
                batch
            })
            .unwrap_or_else(|error| panic!("handshake: {error}"));
        assert_eq!(drained.batches.len(), MAX_QUEUED_BATCHES);
        assert_eq!(drained.batches[0].paths, vec!["/tmp/2.md"]);
    }

    #[test]
    fn drops_oversized_path_strings() {
        let huge = "x".repeat(MAX_PATH_BYTES + 1);
        let args = vec!["app".to_string(), huge, "/tmp/ok.md".to_string()];
        let batch = build_batch(&args, None);
        assert!(batch.is_some());
        let batch = batch.unwrap_or_else(|| StartupArgsBatchDto {
            paths: Vec::new(),
            grant_ids: Vec::new(),
            cwd: None,
        });
        assert_eq!(batch.paths, vec!["/tmp/ok.md"]);
    }

    #[test]
    fn queue_overflow_drops_oldest() {
        let state = StartupArgsState::default();
        for i in 0..(MAX_QUEUED_BATCHES + 2) {
            let batch = StartupArgsBatchDto {
                paths: vec![format!("/tmp/{i}.md")],
                grant_ids: Vec::new(),
                cwd: None,
            };
            assert!(state.decide_enqueue_or_emit(batch).is_none());
        }
        let drained = drain_without_grants(&state);
        assert_eq!(drained.batches.len(), MAX_QUEUED_BATCHES);
        assert_eq!(drained.batches[0].paths[0], "/tmp/2.md");
    }

    #[test]
    fn normalize_file_url_to_path() {
        let normalized = normalize_path_token("file:///tmp/assoc.md");
        assert_eq!(
            normalized.as_deref(),
            Some(PathBuf::from("/tmp/assoc.md").to_string_lossy().as_ref())
        );
    }

    #[test]
    fn normalize_skips_non_file_schemes() {
        assert_eq!(normalize_path_token("https://example.com/x.md"), None);
        assert_eq!(normalize_path_token("http://example.com/x.md"), None);
        assert_eq!(normalize_path_token("mailto:user@example.com"), None);
        assert_eq!(normalize_path_token("custom://payload"), None);
    }

    #[test]
    fn normalize_plain_path_unchanged() {
        assert_eq!(
            normalize_path_token("/tmp/plain.md").as_deref(),
            Some("/tmp/plain.md")
        );
        assert_eq!(
            normalize_path_token("relative.md").as_deref(),
            Some("relative.md")
        );
    }

    #[test]
    fn normalize_cjk_relative_path_does_not_panic() {
        // Multibyte UTF-8: byte-len ≥ 5 but `[..5]` would panic mid-codepoint.
        let token = "文档.md";
        assert!(token.len() >= 5);
        assert_eq!(normalize_path_token(token).as_deref(), Some("文档.md"));
    }

    #[test]
    fn paths_from_opened_urls_accepts_only_file_scheme() {
        let file = Url::parse("file:///tmp/opened.md").unwrap_or_else(|_| {
            panic!("file URL parse");
        });
        let https = Url::parse("https://evil.example/x.md").unwrap_or_else(|_| {
            panic!("https URL parse");
        });
        let http = Url::parse("http://evil.example/y.md").unwrap_or_else(|_| {
            panic!("http URL parse");
        });
        let paths = paths_from_opened_urls([file, https, http]);
        assert_eq!(paths, vec![PathBuf::from("/tmp/opened.md")]);
    }

    #[test]
    fn build_batch_normalizes_file_url_argv() {
        let args = vec![
            "app".to_string(),
            "file:///tmp/from-argv.md".to_string(),
            "https://evil.example/x.md".to_string(),
            "/tmp/plain.md".to_string(),
        ];
        let batch = build_batch(&args, None).unwrap_or_else(|| StartupArgsBatchDto {
            paths: Vec::new(),
            grant_ids: Vec::new(),
            cwd: None,
        });
        assert_eq!(
            batch.paths,
            vec![
                PathBuf::from("/tmp/from-argv.md")
                    .to_string_lossy()
                    .to_string(),
                "/tmp/plain.md".to_string(),
            ]
        );
    }

    #[test]
    fn build_opened_batch_keeps_first_path_no_argv0_skip() {
        let paths = vec![
            PathBuf::from("/tmp/first.md"),
            PathBuf::from("/tmp/second.markdown"),
        ];
        let batch = build_opened_batch(&paths).unwrap_or_else(|| StartupArgsBatchDto {
            paths: Vec::new(),
            grant_ids: Vec::new(),
            cwd: None,
        });
        assert_eq!(
            batch.paths,
            vec![
                "/tmp/first.md".to_string(),
                "/tmp/second.markdown".to_string(),
            ]
        );
        assert!(batch.cwd.is_none());
    }

    #[test]
    fn build_opened_batch_honors_bounds_and_skips_empty() {
        let mut paths = vec![PathBuf::from("")];
        for i in 0..(MAX_PATHS_PER_BATCH + 5) {
            paths.push(PathBuf::from(format!("/tmp/o{i}.md")));
        }
        let huge = PathBuf::from("x".repeat(MAX_PATH_BYTES + 1));
        paths.push(huge);
        let batch = build_opened_batch(&paths).unwrap_or_else(|| StartupArgsBatchDto {
            paths: Vec::new(),
            grant_ids: Vec::new(),
            cwd: None,
        });
        assert_eq!(batch.paths.len(), MAX_PATHS_PER_BATCH);
        assert_eq!(batch.paths[0], "/tmp/o0.md");
        assert!(!batch.paths.iter().any(|p| p.len() > MAX_PATH_BYTES));
    }

    #[test]
    fn opened_batch_shares_queue_handshake_parity_with_argv() {
        let state = StartupArgsState::default();
        let opened = build_opened_batch(&[PathBuf::from("/tmp/opened.md")]).unwrap_or_else(|| {
            StartupArgsBatchDto {
                paths: Vec::new(),
                grant_ids: Vec::new(),
                cwd: None,
            }
        });
        assert!(state.decide_enqueue_or_emit(opened.clone()).is_none());
        let drained = drain_without_grants(&state);
        assert_eq!(drained.batches, vec![opened]);

        let argv = build_batch(&["app".to_string(), "/tmp/argv.md".to_string()], None)
            .unwrap_or_else(|| StartupArgsBatchDto {
                paths: Vec::new(),
                grant_ids: Vec::new(),
                cwd: None,
            });
        let to_emit = state.decide_enqueue_or_emit(argv.clone());
        assert_eq!(to_emit, Some(argv));
    }

    #[test]
    fn tauri_conf_registers_markdown_file_associations() {
        let raw = include_str!("../../tauri.conf.json");
        let conf: serde_json::Value = match serde_json::from_str(raw) {
            Ok(value) => value,
            Err(error) => panic!("tauri.conf.json parse failed: {error}"),
        };
        let Some(associations) = conf
            .get("bundle")
            .and_then(|b| b.get("fileAssociations"))
            .and_then(serde_json::Value::as_array)
        else {
            panic!("bundle.fileAssociations missing");
        };
        assert_eq!(associations.len(), 1);
        let entry = &associations[0];
        let exts = entry
            .get("ext")
            .and_then(serde_json::Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(serde_json::Value::as_str)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        assert_eq!(exts, vec!["md", "markdown"]);
        assert_eq!(entry.get("role").and_then(|v| v.as_str()), Some("Editor"));
        assert_eq!(entry.get("rank").and_then(|v| v.as_str()), Some("Default"));
        assert_eq!(
            entry.get("mimeType").and_then(|v| v.as_str()),
            Some("text/markdown")
        );
        assert_ne!(entry.get("rank").and_then(|v| v.as_str()), Some("Owner"));
    }
}
