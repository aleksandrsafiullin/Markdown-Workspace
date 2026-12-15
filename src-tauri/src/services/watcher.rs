#![allow(
    clippy::too_many_lines,
    clippy::type_complexity,
    clippy::significant_drop_tightening,
    clippy::similar_names,
    clippy::needless_pass_by_value,
    clippy::option_if_let_else,
    clippy::manual_let_else,
    clippy::match_same_arms
)]

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use notify::event::{CreateKind, ModifyKind, RemoveKind, RenameMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

use crate::domain::errors::{AppError, AppErrorCode, AppErrorDto};
use crate::domain::reconcile::{
    is_mw_save_temp_path, FileWatchReconciledBatchDto, FileWatchReconciledEventDto,
    ReconcileOutcome, ReconcileReadStatus, FILE_WATCH_RECONCILED_EVENT, RECONCILE_BATCH_MAX_EVENTS,
};
use crate::domain::watcher::{
    FileWatchBatchDto, FileWatchErrorDto, FileWatchOverflowDto, NormalizedFileEventDto,
    NormalizedFileEventKind, StartFileWatchRequest, StartFileWatchResponse,
    StopAllFileWatchesResponse, StopFileWatchResponse, WatchMode, FILE_WATCH_BATCH_EVENT,
    FILE_WATCH_ERROR_EVENT, FILE_WATCH_OVERFLOW_EVENT, MAX_ACTIVE_SUBSCRIPTIONS, MAX_ROOTS_PER_SUB,
    MAX_SUBSCRIPTION_ID_LEN, MAX_WATCH_FILE_PATHS, MAX_WATCH_PATH_LEN, WATCH_BATCH_MAX_EVENTS,
    WATCH_COALESCE_WINDOW_MS, WATCH_DEBOUNCE_MS, WATCH_EMIT_INTERVAL_MS,
    WATCH_EVENT_QUEUE_CAPACITY,
};
use crate::services::document_io::fingerprint_file;
use crate::services::fingerprint_reconciler::{
    now_ms as reconcile_now_ms, observe_path, SelfSaveLedger,
};
use crate::services::path_auth::{
    canonicalize_path, is_path_within_root, validate_path_input, AuthorizedWatchScope,
    PathAuthService,
};

trait LiveWatchScope {
    fn contains_path(&self, path: &Path) -> bool;
}

impl LiveWatchScope for AuthorizedWatchScope {
    fn contains_path(&self, path: &Path) -> bool {
        self.is_authorized(path)
    }
}

#[cfg(test)]
impl LiveWatchScope for Vec<PathBuf> {
    fn contains_path(&self, path: &Path) -> bool {
        self.iter()
            .any(|root| crate::services::path_auth::is_path_within_root(path, root))
    }
}

/// Substitutable filesystem watcher backend (notify or test fake).
pub trait FsWatcherBackend: Send {
    /// Watch `path`. `recursive` selects recursive vs non-recursive mode.
    ///
    /// # Errors
    /// Returns a message when the OS watch cannot be registered.
    fn watch(&mut self, path: &Path, recursive: bool) -> Result<(), String>;

    /// Remove a previously registered watch.
    ///
    /// # Errors
    /// Returns a message when unwatch fails.
    fn unwatch(&mut self, path: &Path) -> Result<(), String>;
}

pub struct NotifyFsWatcherBackend {
    watcher: RecommendedWatcher,
}

impl NotifyFsWatcherBackend {
    /// Create a notify `RecommendedWatcher` that forwards events to `tx`.
    ///
    /// # Errors
    /// Returns when the platform watcher cannot be created.
    pub fn new(tx: Sender<Result<Event, notify::Error>>) -> Result<Self, String> {
        let watcher = RecommendedWatcher::new(
            move |res| {
                let _ = tx.send(res);
            },
            notify::Config::default(),
        )
        .map_err(|error| error.to_string())?;
        Ok(Self { watcher })
    }
}

impl FsWatcherBackend for NotifyFsWatcherBackend {
    fn watch(&mut self, path: &Path, recursive: bool) -> Result<(), String> {
        let mode = if recursive {
            RecursiveMode::Recursive
        } else {
            RecursiveMode::NonRecursive
        };
        self.watcher
            .watch(path, mode)
            .map_err(|error| error.to_string())
    }

    fn unwatch(&mut self, path: &Path) -> Result<(), String> {
        self.watcher
            .unwatch(path)
            .map_err(|error| error.to_string())
    }
}

#[derive(Debug, Clone)]
pub struct WatcherConfig {
    pub coalesce_window_ms: u64,
    pub debounce_ms: u64,
    pub event_queue_capacity: usize,
    pub batch_max_events: usize,
    pub emit_interval_ms: u64,
}

impl Default for WatcherConfig {
    fn default() -> Self {
        Self {
            coalesce_window_ms: WATCH_COALESCE_WINDOW_MS,
            debounce_ms: WATCH_DEBOUNCE_MS,
            event_queue_capacity: WATCH_EVENT_QUEUE_CAPACITY,
            batch_max_events: WATCH_BATCH_MAX_EVENTS,
            emit_interval_ms: WATCH_EMIT_INTERVAL_MS,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct CoalesceKey {
    subscription_id: String,
    path: String,
    kind: NormalizedFileEventKind,
}

#[derive(Debug, Clone)]
struct PendingCoalesce {
    event: NormalizedFileEventDto,
    last_raw_at: Instant,
}

struct DirWatchEntry {
    recursive: bool,
    ref_count: usize,
}

struct SubscriptionState {
    mode: WatchMode,
    /// Canonical file paths (files mode) or canonical roots (roots mode).
    paths: HashSet<PathBuf>,
    /// Parent directories watched for files mode.
    parent_dirs: HashSet<PathBuf>,
    stopped: Arc<AtomicBool>,
    outbound: VecDeque<NormalizedFileEventDto>,
    overflow_pending: bool,
    overflow_dropped: usize,
    overflow_episode_emitted: bool,
    pending: HashMap<CoalesceKey, PendingCoalesce>,
    /// Rename From half awaiting To within coalesce window.
    pending_rename_from: Option<(PathBuf, Instant, Option<bool>)>,
}

pub struct WatcherService {
    path_auth: Arc<Mutex<PathAuthService>>,
    ledger: Arc<Mutex<SelfSaveLedger>>,
    shared: Arc<Mutex<WatcherShared>>,
    /// Inject raw notify events in tests (clone of the backend channel sender).
    #[cfg_attr(not(test), allow(dead_code))]
    raw_tx: Sender<Result<Event, notify::Error>>,
    #[cfg_attr(not(test), allow(dead_code))]
    config: WatcherConfig,
}

struct WatcherShared {
    subscriptions: HashMap<String, SubscriptionState>,
    dir_watches: HashMap<PathBuf, DirWatchEntry>,
    backend: Box<dyn FsWatcherBackend>,
    app: Option<AppHandle>,
    /// Test sink when `AppHandle` is absent.
    test_batches: Vec<FileWatchBatchDto>,
    test_errors: Vec<FileWatchErrorDto>,
    test_overflows: Vec<FileWatchOverflowDto>,
    test_reconciled: Vec<FileWatchReconciledBatchDto>,
}

impl WatcherService {
    /// Construct with live `PathAuth` handle, self-save ledger, and default notify backend.
    ///
    /// # Errors
    /// Returns when the notify backend cannot be created.
    pub fn new(
        path_auth: Arc<Mutex<PathAuthService>>,
        ledger: Arc<Mutex<SelfSaveLedger>>,
    ) -> Result<Self, String> {
        Self::with_config(path_auth, ledger, WatcherConfig::default())
    }

    /// Construct with custom coalesce/queue config (storm tests).
    ///
    /// # Errors
    /// Returns when the notify backend cannot be created.
    pub fn with_config(
        path_auth: Arc<Mutex<PathAuthService>>,
        ledger: Arc<Mutex<SelfSaveLedger>>,
        config: WatcherConfig,
    ) -> Result<Self, String> {
        let (raw_tx, raw_rx) = mpsc::channel();
        let backend = Box::new(NotifyFsWatcherBackend::new(raw_tx.clone())?);
        Ok(Self::from_parts(
            path_auth, ledger, backend, raw_tx, raw_rx, config,
        ))
    }

    /// Construct with a substitutable backend (unit tests).
    pub fn with_backend(
        path_auth: Arc<Mutex<PathAuthService>>,
        ledger: Arc<Mutex<SelfSaveLedger>>,
        backend: Box<dyn FsWatcherBackend>,
        raw_tx: Sender<Result<Event, notify::Error>>,
        raw_rx: Receiver<Result<Event, notify::Error>>,
        config: WatcherConfig,
    ) -> Self {
        Self::from_parts(path_auth, ledger, backend, raw_tx, raw_rx, config)
    }

    fn from_parts(
        path_auth: Arc<Mutex<PathAuthService>>,
        ledger: Arc<Mutex<SelfSaveLedger>>,
        backend: Box<dyn FsWatcherBackend>,
        raw_tx: Sender<Result<Event, notify::Error>>,
        raw_rx: Receiver<Result<Event, notify::Error>>,
        config: WatcherConfig,
    ) -> Self {
        let shared = Arc::new(Mutex::new(WatcherShared {
            subscriptions: HashMap::new(),
            dir_watches: HashMap::new(),
            backend,
            app: None,
            test_batches: Vec::new(),
            test_errors: Vec::new(),
            test_overflows: Vec::new(),
            test_reconciled: Vec::new(),
        }));
        let service = Self {
            path_auth,
            ledger: Arc::clone(&ledger),
            shared: Arc::clone(&shared),
            raw_tx,
            config: config.clone(),
        };
        spawn_drain_thread(
            shared,
            raw_rx,
            service.path_auth.clone(),
            Arc::clone(&ledger),
            config,
        );
        service
    }

    pub fn ledger(&self) -> Arc<Mutex<SelfSaveLedger>> {
        Arc::clone(&self.ledger)
    }

    #[cfg(test)]
    pub fn inject_raw(&self, event: Event) {
        let _ = self.raw_tx.send(Ok(event));
    }

    #[cfg(test)]
    pub fn take_test_batches(&self) -> Vec<FileWatchBatchDto> {
        self.shared
            .lock()
            .map(|mut guard| std::mem::take(&mut guard.test_batches))
            .unwrap_or_default()
    }

    #[cfg(test)]
    pub fn take_test_reconciled(&self) -> Vec<FileWatchReconciledBatchDto> {
        self.shared
            .lock()
            .map(|mut guard| std::mem::take(&mut guard.test_reconciled))
            .unwrap_or_default()
    }

    #[cfg(test)]
    pub fn take_test_overflows(&self) -> Vec<FileWatchOverflowDto> {
        self.shared
            .lock()
            .map(|mut guard| std::mem::take(&mut guard.test_overflows))
            .unwrap_or_default()
    }

    #[cfg(test)]
    pub fn take_test_errors(&self) -> Vec<FileWatchErrorDto> {
        self.shared
            .lock()
            .map(|mut guard| std::mem::take(&mut guard.test_errors))
            .unwrap_or_default()
    }

    #[cfg(test)]
    fn subscription_queue_snapshot(&self, subscription_id: &str) -> Option<(usize, bool, usize)> {
        let guard = self.shared.lock().ok()?;
        let state = guard.subscriptions.get(subscription_id)?;
        Some((
            state.outbound.len(),
            state.overflow_pending,
            state.overflow_dropped,
        ))
    }

    #[cfg(test)]
    fn dir_watch_recursive(&self, path: &Path) -> Option<(bool, usize)> {
        let guard = self.shared.lock().ok()?;
        let entry = guard.dir_watches.get(path)?;
        Some((entry.recursive, entry.ref_count))
    }

    pub fn set_app_handle(&self, app: AppHandle) {
        if let Ok(mut guard) = self.shared.lock() {
            guard.app = Some(app);
        }
    }

    /// Start a file or root watch subscription.
    ///
    /// # Errors
    /// Cap / duplicate / auth / path validation failures.
    pub fn start(
        &self,
        request: StartFileWatchRequest,
    ) -> Result<StartFileWatchResponse, AppErrorDto> {
        validate_subscription_id(&request.subscription_id)?;
        match request.mode {
            WatchMode::Files => {
                if request.paths.len() > MAX_WATCH_FILE_PATHS {
                    return Err(AppError::watch_failed_cap("MAX_WATCH_FILE_PATHS"));
                }
            }
            WatchMode::Roots => {
                if request.paths.len() > MAX_ROOTS_PER_SUB {
                    return Err(AppError::watch_failed_cap("MAX_ROOTS_PER_SUB"));
                }
            }
        }
        for path in &request.paths {
            if path.len() > MAX_WATCH_PATH_LEN {
                return Err(AppError::watch_failed_cap("MAX_WATCH_PATH_LEN"));
            }
            validate_path_input(path).map_err(AppError::into_dto)?;
        }

        let authorized_paths = {
            let auth = self
                .path_auth
                .lock()
                .map_err(|_| AppError::WatchFailed.into_dto())?;
            resolve_authorized_paths(&auth, request.mode, &request.paths)?
        };

        // Seed ledger last_content_hash for existing files-mode paths (before watch insert).
        if matches!(request.mode, WatchMode::Files) {
            if let Ok(mut ledger) = self.ledger.lock() {
                for path in &authorized_paths {
                    if let Ok(fp) = fingerprint_file(path) {
                        ledger.seed_last_hash(path.clone(), fp.content_hash, fp.byte_length);
                    }
                }
            }
        }

        let mut guard = self
            .shared
            .lock()
            .map_err(|_| AppError::WatchFailed.into_dto())?;
        if guard.subscriptions.contains_key(&request.subscription_id) {
            return Err(AppError::watch_failed_cap("duplicate_subscription_id"));
        }
        if guard.subscriptions.len() >= MAX_ACTIVE_SUBSCRIPTIONS {
            return Err(AppError::watch_failed_cap("MAX_ACTIVE_SUBSCRIPTIONS"));
        }

        let mut parent_dirs = HashSet::new();
        let watch_targets: Vec<(PathBuf, bool)> = match request.mode {
            WatchMode::Files => {
                let mut targets = Vec::new();
                for file in &authorized_paths {
                    let parent = file
                        .parent()
                        .map(Path::to_path_buf)
                        .ok_or_else(|| AppError::InvalidPath.into_dto())?;
                    parent_dirs.insert(parent.clone());
                    targets.push((parent, false));
                }
                targets.sort_by(|a, b| a.0.cmp(&b.0));
                targets.dedup();
                targets
            }
            WatchMode::Roots => authorized_paths
                .iter()
                .map(|root| (root.clone(), true))
                .collect(),
        };

        let mut retained: Vec<(PathBuf, bool)> = Vec::new();
        for (path, recursive) in &watch_targets {
            if let Err(error) = retain_dir_watch(&mut guard, path, *recursive) {
                for (retained_path, retained_recursive) in retained.iter().rev() {
                    let _ = release_dir_watch(&mut guard, retained_path, *retained_recursive);
                }
                return Err(error);
            }
            retained.push((path.clone(), *recursive));
        }

        let state = SubscriptionState {
            mode: request.mode,
            paths: authorized_paths.into_iter().collect(),
            parent_dirs,
            stopped: Arc::new(AtomicBool::new(false)),
            outbound: VecDeque::new(),
            overflow_pending: false,
            overflow_dropped: 0,
            overflow_episode_emitted: false,
            pending: HashMap::new(),
            pending_rename_from: None,
        };
        guard
            .subscriptions
            .insert(request.subscription_id.clone(), state);

        Ok(StartFileWatchResponse {
            subscription_id: request.subscription_id,
            started: true,
        })
    }

    /// Stop a subscription. Idempotent for unknown ids.
    pub fn stop(&self, subscription_id: &str) -> StopFileWatchResponse {
        let Ok(mut guard) = self.shared.lock() else {
            return StopFileWatchResponse { stopped: false };
        };
        let Some(state) = guard.subscriptions.remove(subscription_id) else {
            return StopFileWatchResponse { stopped: false };
        };
        state.stopped.store(true, Ordering::SeqCst);
        let targets: Vec<(PathBuf, bool)> = match state.mode {
            WatchMode::Files => state.parent_dirs.into_iter().map(|p| (p, false)).collect(),
            WatchMode::Roots => state.paths.into_iter().map(|p| (p, true)).collect(),
        };
        for (path, recursive) in targets {
            let _ = release_dir_watch(&mut guard, &path, recursive);
        }
        StopFileWatchResponse { stopped: true }
    }

    /// Stop every active subscription (files + roots). Used after webview remount
    /// (Vite HMR) so orphaned Rust watches cannot steal reconciled emits.
    pub fn stop_all(&self) -> StopAllFileWatchesResponse {
        let Ok(mut guard) = self.shared.lock() else {
            return StopAllFileWatchesResponse { stopped_count: 0 };
        };
        let ids: Vec<String> = guard.subscriptions.keys().cloned().collect();
        let mut stopped_count = 0_u32;
        for subscription_id in ids {
            let Some(state) = guard.subscriptions.remove(&subscription_id) else {
                continue;
            };
            state.stopped.store(true, Ordering::SeqCst);
            let targets: Vec<(PathBuf, bool)> = match state.mode {
                WatchMode::Files => state.parent_dirs.into_iter().map(|p| (p, false)).collect(),
                WatchMode::Roots => state.paths.into_iter().map(|p| (p, true)).collect(),
            };
            for (path, recursive) in targets {
                let _ = release_dir_watch(&mut guard, &path, recursive);
            }
            stopped_count = stopped_count.saturating_add(1);
        }
        StopAllFileWatchesResponse { stopped_count }
    }
}

fn resolve_authorized_paths(
    auth: &PathAuthService,
    mode: WatchMode,
    paths: &[String],
) -> Result<Vec<PathBuf>, AppErrorDto> {
    let mut out = Vec::with_capacity(paths.len());
    match mode {
        WatchMode::Roots => {
            let roots: HashSet<String> = auth.list_roots().into_iter().collect();
            for path in paths {
                let canonical = canonicalize_path(path).map_err(AppError::into_dto)?;
                let as_str = path_to_string(&canonical)?;
                if !roots.contains(&as_str) {
                    return Err(AppError::OutsideAuthorizedScope.into_dto());
                }
                out.push(canonical);
            }
        }
        WatchMode::Files => {
            for path in paths {
                let canonical = canonicalize_path(path).map_err(AppError::into_dto)?;
                if !auth.is_authorized(&canonical) {
                    return Err(AppError::OutsideAuthorizedScope.into_dto());
                }
                out.push(canonical);
            }
        }
    }
    Ok(out)
}

fn validate_subscription_id(id: &str) -> Result<(), AppErrorDto> {
    if id.is_empty() || id.len() > MAX_SUBSCRIPTION_ID_LEN {
        return Err(AppError::watch_failed_cap("MAX_SUBSCRIPTION_ID_LEN"));
    }
    Ok(())
}

fn path_to_string(path: &Path) -> Result<String, AppErrorDto> {
    path.to_str()
        .map(str::to_string)
        .ok_or_else(|| AppError::InvalidPath.into_dto())
}

fn retain_dir_watch(
    shared: &mut WatcherShared,
    path: &Path,
    recursive: bool,
) -> Result<(), AppErrorDto> {
    let needs_upgrade = shared
        .dir_watches
        .get(path)
        .is_some_and(|entry| recursive && !entry.recursive);

    if needs_upgrade {
        shared
            .backend
            .unwatch(path)
            .map_err(|message| watch_runtime_error(&message))?;
        shared
            .backend
            .watch(path, true)
            .map_err(|message| watch_runtime_error(&message))?;
        if let Some(entry) = shared.dir_watches.get_mut(path) {
            entry.recursive = true;
            entry.ref_count = entry.ref_count.saturating_add(1);
        }
        return Ok(());
    }

    if let Some(entry) = shared.dir_watches.get_mut(path) {
        entry.ref_count = entry.ref_count.saturating_add(1);
        return Ok(());
    }

    shared
        .backend
        .watch(path, recursive)
        .map_err(|message| watch_runtime_error(&message))?;
    shared.dir_watches.insert(
        path.to_path_buf(),
        DirWatchEntry {
            recursive,
            ref_count: 1,
        },
    );
    Ok(())
}

fn release_dir_watch(shared: &mut WatcherShared, path: &Path, _recursive: bool) -> Result<(), ()> {
    let Some(entry) = shared.dir_watches.get_mut(path) else {
        return Ok(());
    };
    if entry.ref_count > 1 {
        entry.ref_count -= 1;
        return Ok(());
    }
    let _ = shared.backend.unwatch(path);
    shared.dir_watches.remove(path);
    Ok(())
}

fn watch_runtime_error(message: &str) -> AppErrorDto {
    let mut dto = AppError::WatchFailed.into_dto();
    let mut details = HashMap::new();
    details.insert(
        "reason".to_string(),
        serde_json::Value::String(message.chars().take(200).collect()),
    );
    dto.safe_details = Some(details);
    dto
}

fn spawn_drain_thread(
    shared: Arc<Mutex<WatcherShared>>,
    raw_rx: Receiver<Result<Event, notify::Error>>,
    path_auth: Arc<Mutex<PathAuthService>>,
    ledger: Arc<Mutex<SelfSaveLedger>>,
    config: WatcherConfig,
) {
    thread::Builder::new()
        .name("mw-file-watch-drain".into())
        .spawn(move || drain_loop(shared, raw_rx, path_auth, ledger, config))
        .ok();
}

fn drain_loop(
    shared: Arc<Mutex<WatcherShared>>,
    raw_rx: Receiver<Result<Event, notify::Error>>,
    path_auth: Arc<Mutex<PathAuthService>>,
    ledger: Arc<Mutex<SelfSaveLedger>>,
    config: WatcherConfig,
) {
    let emit_interval = Duration::from_millis(config.emit_interval_ms.max(1));
    let mut next_emit = Instant::now() + emit_interval;
    loop {
        let now = Instant::now();
        let timeout = next_emit.saturating_duration_since(now);
        match raw_rx.recv_timeout(timeout) {
            Ok(Ok(event)) => {
                process_raw_event(&shared, &path_auth, &ledger, &config, event);
            }
            Ok(Err(error)) => {
                emit_watch_runtime_failure(&shared, &error.to_string());
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        flush_due_coalesce(&shared, &ledger, &path_auth, &config);
        if Instant::now() >= next_emit {
            emit_pending_batches(&shared, &config);
            next_emit = Instant::now() + emit_interval;
        }
    }
}

fn process_raw_event(
    shared: &Arc<Mutex<WatcherShared>>,
    path_auth: &Arc<Mutex<PathAuthService>>,
    ledger: &Arc<Mutex<SelfSaveLedger>>,
    config: &WatcherConfig,
    event: Event,
) {
    let observed_at_ms = now_ms();
    let mapped = map_notify_event(&event, observed_at_ms);
    let Ok(mut guard) = shared.lock() else {
        return;
    };
    let auth_root_paths = match path_auth.lock() {
        Ok(auth) => auth.watch_scope(),
        Err(_) => {
            drop(guard);
            emit_watch_runtime_failure(shared, "path auth lock poisoned");
            return;
        }
    };
    let now = reconcile_now_ms();
    let active_token_paths: HashSet<PathBuf> = match ledger.lock() {
        Ok(ledger_guard) => {
            // Collect paths that have active tokens for interest filter.
            // We can't iterate private entries; check candidates from mapped events.
            let mut set = HashSet::new();
            for candidate in &mapped {
                for maybe in [&candidate.path, &candidate.previous_path] {
                    if let Some(p) = maybe.as_ref().and_then(|s| try_resolve_path(s)) {
                        if ledger_guard.has_active_token(&p, now) {
                            set.insert(p);
                        }
                    }
                }
            }
            set
        }
        Err(_) => HashSet::new(),
    };

    let subscription_ids: Vec<String> = guard.subscriptions.keys().cloned().collect();
    let files_subs: Vec<(String, HashSet<PathBuf>)> = guard
        .subscriptions
        .iter()
        .filter(|(_, s)| matches!(s.mode, WatchMode::Files) && !s.stopped.load(Ordering::SeqCst))
        .map(|(id, s)| (id.clone(), s.paths.clone()))
        .collect();

    for subscription_id in subscription_ids {
        let Some(state) = guard.subscriptions.get_mut(&subscription_id) else {
            continue;
        };
        if state.stopped.load(Ordering::SeqCst) {
            continue;
        }
        for candidate in &mapped {
            // Drop only when the *target* is `.mw-save-*.tmp`. Keep temp→dest
            // renames (previous=temp, path=dest) so atomic save destinations reconcile.
            let target_is_temp = candidate
                .path
                .as_ref()
                .and_then(|p| try_resolve_path(p))
                .is_some_and(|p| is_mw_save_temp_path(&p));
            if target_is_temp {
                continue;
            }
            // From-only rename of a temp (no dest yet) — drop.
            if candidate.path.is_none()
                && candidate
                    .previous_path
                    .as_ref()
                    .and_then(|p| try_resolve_path(p))
                    .is_some_and(|p| is_mw_save_temp_path(&p))
            {
                continue;
            }
            let mut candidate = candidate.clone();
            // Normalize temp→dest rename to Created on dest for coalesce/reconcile.
            if candidate
                .previous_path
                .as_ref()
                .and_then(|p| try_resolve_path(p))
                .is_some_and(|p| is_mw_save_temp_path(&p))
                && candidate.path.is_some()
            {
                candidate.kind = NormalizedFileEventKind::Created;
                candidate.previous_path = None;
            }
            if let Some(event) = filter_for_subscription(
                state,
                &candidate,
                &auth_root_paths,
                &subscription_id,
                &active_token_paths,
                &files_subs,
            ) {
                ingest_normalized(state, event, config);
            }
        }
        // Rename From/To pairing from notify Both already handled in map;
        // From-only tracked in state for later To.
        if let Some((from_path, from_at, is_dir)) = state.pending_rename_from.clone() {
            if from_at.elapsed() >= Duration::from_millis(config.coalesce_window_ms) {
                state.pending_rename_from = None;
                let removed = NormalizedFileEventDto {
                    subscription_id: subscription_id.clone(),
                    kind: NormalizedFileEventKind::Removed,
                    path: None,
                    previous_path: path_to_string(&from_path).ok(),
                    observed_at_ms,
                    is_directory: is_dir,
                };
                if let Some(event) = filter_for_subscription(
                    state,
                    &removed,
                    &auth_root_paths,
                    &subscription_id,
                    &active_token_paths,
                    &files_subs,
                ) {
                    ingest_normalized(state, event, config);
                }
            }
        }
    }
}

fn try_resolve_path(path: &str) -> Option<PathBuf> {
    if let Ok(canonical) = canonicalize_path(path) {
        return Some(canonical);
    }
    let parsed = PathBuf::from(path);
    if parsed.is_absolute() {
        Some(parsed)
    } else {
        None
    }
}

fn filter_for_subscription(
    state: &SubscriptionState,
    event: &NormalizedFileEventDto,
    auth_roots: &dyn LiveWatchScope,
    subscription_id: &str,
    active_token_paths: &HashSet<PathBuf>,
    files_subs: &[(String, HashSet<PathBuf>)],
) -> Option<NormalizedFileEventDto> {
    let resolved_path = event.path.as_ref().and_then(|p| try_resolve_path(p));
    let resolved_prev = event
        .previous_path
        .as_ref()
        .and_then(|p| try_resolve_path(p));
    let path_in_live = resolved_path
        .as_ref()
        .is_some_and(|p| is_in_live_scope(p, auth_roots));
    let prev_in_live = resolved_prev
        .as_ref()
        .is_some_and(|p| is_in_live_scope(p, auth_roots));

    let scope_ok = match event.kind {
        NormalizedFileEventKind::Removed | NormalizedFileEventKind::Renamed => {
            path_in_live || prev_in_live
        }
        _ => path_in_live,
    };
    if !scope_ok {
        return None;
    }

    let matches_sub = match state.mode {
        WatchMode::Files => {
            let path_match = resolved_path
                .as_ref()
                .is_some_and(|c| state.paths.contains(c));
            let prev_match = resolved_prev
                .as_ref()
                .is_some_and(|c| state.paths.contains(c));
            let token_match = resolved_path
                .as_ref()
                .is_some_and(|c| active_token_paths.contains(c))
                || resolved_prev
                    .as_ref()
                    .is_some_and(|c| active_token_paths.contains(c));
            if path_match || prev_match {
                true
            } else if token_match {
                // Token-only interest: admit into the single routed files-mode subscription.
                // Prefer sub whose paths contain the path; else exactly-one files sub;
                // else first files-mode sub sharing PathAuth scope with the path.
                let target = resolved_path.as_ref().or(resolved_prev.as_ref()).cloned();
                target.is_some_and(|path| {
                    resolve_reconcile_subscription_ids(files_subs, &path, auth_roots)
                        .iter()
                        .any(|id| id == subscription_id)
                })
            } else {
                false
            }
        }
        WatchMode::Roots => {
            let under = |maybe: &Option<PathBuf>| {
                maybe
                    .as_ref()
                    .is_some_and(|c| state.paths.iter().any(|root| is_path_within_root(c, root)))
            };
            under(&resolved_path) || under(&resolved_prev)
        }
    };
    if !matches_sub {
        return None;
    }

    let mut out = event.clone();
    out.subscription_id = subscription_id.to_string();
    out.path = resolved_path.and_then(|p| path_to_string(&p).ok());
    out.previous_path = resolved_prev.and_then(|p| path_to_string(&p).ok());
    Some(out)
}

/// Pick `subscriptionId`s for reconciled FE emit (D2).
///
/// Return **every** files-mode sub whose `paths` contain the canonical path.
/// Orphaned subs (e.g. Vite HMR without `stop`) must not steal emits from the
/// live FE listener — fan-out to all path matches.
///
/// Token-only race (no path match): if exactly one files-mode sub exists, use
/// it; else all active files-mode subs that share `PathAuth` scope / parent
/// with the path (same heuristics as before, but retaining multiples).
fn resolve_reconcile_subscription_ids(
    files_subs: &[(String, HashSet<PathBuf>)],
    path: &Path,
    auth_roots: &dyn LiveWatchScope,
) -> Vec<String> {
    let path_matches: Vec<String> = files_subs
        .iter()
        .filter(|(_, paths)| paths.contains(path))
        .map(|(id, _)| id.clone())
        .collect();
    if !path_matches.is_empty() {
        return path_matches;
    }
    if files_subs.len() == 1 {
        return files_subs
            .first()
            .map(|(id, _)| vec![id.clone()])
            .unwrap_or_default();
    }
    let scoped: Vec<String> = files_subs
        .iter()
        .filter(|(_, paths)| {
            paths
                .iter()
                .any(|p| is_in_live_scope(p, auth_roots) && is_in_live_scope(path, auth_roots))
                || paths
                    .iter()
                    .any(|p| p.parent().zip(path.parent()).is_some_and(|(a, b)| a == b))
        })
        .map(|(id, _)| id.clone())
        .collect();
    if !scoped.is_empty() {
        return scoped;
    }
    if is_in_live_scope(path, auth_roots) {
        return files_subs
            .first()
            .map(|(id, _)| vec![id.clone()])
            .unwrap_or_default();
    }
    Vec::new()
}

fn is_in_live_scope(path: &Path, auth_roots: &dyn LiveWatchScope) -> bool {
    auth_roots.contains_path(path)
}

fn ingest_normalized(
    state: &mut SubscriptionState,
    event: NormalizedFileEventDto,
    config: &WatcherConfig,
) {
    // Handle unpaired rename From/To at subscription level.
    if event.kind == NormalizedFileEventKind::Renamed
        && event.previous_path.is_some()
        && event.path.is_none()
    {
        if let Some(prev) = event
            .previous_path
            .as_ref()
            .and_then(|p| canonicalize_path(p).ok())
        {
            state.pending_rename_from = Some((prev, Instant::now(), event.is_directory));
            return;
        }
    }
    if event.kind == NormalizedFileEventKind::Created
        || (event.kind == NormalizedFileEventKind::Renamed
            && event.path.is_some()
            && event.previous_path.is_none())
    {
        if let Some((from_path, from_at, is_dir)) = state.pending_rename_from.take() {
            if from_at.elapsed() <= Duration::from_millis(config.coalesce_window_ms) {
                let renamed = NormalizedFileEventDto {
                    subscription_id: event.subscription_id.clone(),
                    kind: NormalizedFileEventKind::Renamed,
                    path: event.path.clone(),
                    previous_path: path_to_string(&from_path).ok(),
                    observed_at_ms: event.observed_at_ms,
                    is_directory: event.is_directory.or(is_dir),
                };
                coalesce_insert(state, renamed);
                return;
            }
            // Expired From → emit removed, then continue with current.
            let removed = NormalizedFileEventDto {
                subscription_id: event.subscription_id.clone(),
                kind: NormalizedFileEventKind::Removed,
                path: None,
                previous_path: path_to_string(&from_path).ok(),
                observed_at_ms: event.observed_at_ms,
                is_directory: is_dir,
            };
            coalesce_insert(state, removed);
        }
    }

    coalesce_insert(state, event);
}

fn coalesce_insert(state: &mut SubscriptionState, event: NormalizedFileEventDto) {
    let path_key = event
        .path
        .clone()
        .or_else(|| event.previous_path.clone())
        .unwrap_or_default();
    let key = CoalesceKey {
        subscription_id: event.subscription_id.clone(),
        path: path_key,
        kind: event.kind,
    };
    state.pending.insert(
        key,
        PendingCoalesce {
            event,
            last_raw_at: Instant::now(),
        },
    );
}

fn flush_due_coalesce(
    shared: &Arc<Mutex<WatcherShared>>,
    ledger: &Arc<Mutex<SelfSaveLedger>>,
    path_auth: &Arc<Mutex<PathAuthService>>,
    config: &WatcherConfig,
) {
    let Ok(mut guard) = shared.lock() else {
        return;
    };
    let debounce = Duration::from_millis(config.debounce_ms);
    let capacity = config.event_queue_capacity;
    let ids: Vec<String> = guard.subscriptions.keys().cloned().collect();
    let mut flushed_for_reconcile: Vec<(String, NormalizedFileEventDto)> = Vec::new();
    for id in ids {
        let Some(state) = guard.subscriptions.get_mut(&id) else {
            continue;
        };
        let due: Vec<CoalesceKey> = state
            .pending
            .iter()
            .filter(|(_, pending)| pending.last_raw_at.elapsed() >= debounce)
            .map(|(key, _)| key.clone())
            .collect();
        for key in due {
            if let Some(pending) = state.pending.remove(&key) {
                // Files-mode only: collect for fingerprint reconciliation.
                if matches!(state.mode, WatchMode::Files) {
                    flushed_for_reconcile.push((id.clone(), pending.event.clone()));
                }
                enqueue_outbound(state, pending.event, capacity);
            }
        }
    }
    drop(guard);

    if flushed_for_reconcile.is_empty() {
        return;
    }
    reconcile_flushed_events(shared, ledger, path_auth, &flushed_for_reconcile);
}

/// Group flushed files-mode events by path, re-fingerprint, emit `file-watch://reconciled`.
///
/// Rename pairs (`Renamed` with both previous + path) are extracted **before** `by_path`
/// aggregation (P6-07 D1.1). `PathAuth` gates `externallyMoved` (D1.3).
fn reconcile_flushed_events(
    shared: &Arc<Mutex<WatcherShared>>,
    ledger: &Arc<Mutex<SelfSaveLedger>>,
    path_auth: &Arc<Mutex<PathAuthService>>,
    flushed: &[(String, NormalizedFileEventDto)],
) {
    let auth_root_paths = match path_auth.lock() {
        Ok(auth) => auth.watch_scope(),
        Err(_) => return,
    };
    let auth_check = |path: &Path| -> bool { is_in_live_scope(path, &auth_root_paths) };

    let files_subs: Vec<(String, HashSet<PathBuf>)> = {
        let Ok(guard) = shared.lock() else {
            return;
        };
        guard
            .subscriptions
            .iter()
            .filter(|(_, s)| {
                matches!(s.mode, WatchMode::Files) && !s.stopped.load(Ordering::SeqCst)
            })
            .map(|(id, s)| (id.clone(), s.paths.clone()))
            .collect()
    };

    let now = reconcile_now_ms();
    let mut batches_by_sub: HashMap<String, Vec<FileWatchReconciledEventDto>> = HashMap::new();

    // D1.1: Extract paired renames before by_path aggregation.
    let mut consumed_indices: HashSet<usize> = HashSet::new();
    let mut rename_pairs: Vec<(String, PathBuf, PathBuf, u64, Vec<NormalizedFileEventKind>)> =
        Vec::new();

    for (index, (sub_id, event)) in flushed.iter().enumerate() {
        if event.kind != NormalizedFileEventKind::Renamed {
            continue;
        }
        let (Some(prev_str), Some(dest_str)) = (&event.previous_path, &event.path) else {
            continue;
        };
        let Some(prev) = try_resolve_path(prev_str) else {
            continue;
        };
        let Some(dest) = try_resolve_path(dest_str) else {
            continue;
        };
        if is_mw_save_temp_path(&prev) || is_mw_save_temp_path(&dest) {
            continue;
        }
        rename_pairs.push((
            sub_id.clone(),
            prev,
            dest,
            event.observed_at_ms,
            vec![NormalizedFileEventKind::Renamed],
        ));
        consumed_indices.insert(index);
    }

    let Ok(mut ledger_guard) = ledger.lock() else {
        return;
    };

    // Paths claimed by a successful externallyMoved emit (skip delete aggregation).
    let mut moved_claimed: HashSet<PathBuf> = HashSet::new();

    for (_flush_sub, prev, dest, observed_at_ms, kinds) in &rename_pairs {
        let prev_auth = auth_check(prev);
        let dest_auth = auth_check(dest);

        if !prev_auth || !dest_auth {
            // Unauthorized candidate → treat previous as durable delete when applicable.
            if prev_auth && !prev.exists() {
                push_deleted_reconcile(
                    &mut batches_by_sub,
                    &files_subs,
                    &auth_root_paths,
                    prev,
                    *observed_at_ms,
                    kinds,
                );
                moved_claimed.insert(prev.clone());
            }
            continue;
        }

        // Dest is directory → previous as deleted.
        if dest.exists() && dest.is_dir() {
            push_deleted_reconcile(
                &mut batches_by_sub,
                &files_subs,
                &auth_root_paths,
                prev,
                *observed_at_ms,
                kinds,
            );
            moved_claimed.insert(prev.clone());
            moved_claimed.insert(dest.clone());
            continue;
        }

        let fingerprint = if dest.exists() && dest.is_file() {
            fingerprint_file(dest).ok()
        } else {
            None
        };
        let read_status = if fingerprint.is_some() {
            ReconcileReadStatus::Ok
        } else {
            ReconcileReadStatus::Skipped
        };

        // Emit moved when previous is in files-sub interest (even if dest is not yet listed).
        let subscription_ids =
            resolve_reconcile_subscription_ids_for_move(&files_subs, prev, dest, &auth_root_paths);
        if subscription_ids.is_empty() {
            continue;
        }

        let Ok(prev_string) = path_to_string(prev) else {
            continue;
        };
        let Ok(dest_string) = path_to_string(dest) else {
            continue;
        };

        // Advance ledger for dest when we have a fingerprint so subsequent watches don't false-external.
        if let Some(ref fp) = fingerprint {
            ledger_guard.seed_last_hash(dest.clone(), fp.content_hash.clone(), fp.byte_length);
            ledger_guard.clear_token(prev);
        }

        for subscription_id in subscription_ids {
            let dto = FileWatchReconciledEventDto {
                subscription_id: subscription_id.clone(),
                path: dest_string.clone(),
                outcome: ReconcileOutcome::ExternallyMoved,
                fingerprint: fingerprint.clone(),
                observed_at_ms: *observed_at_ms,
                read_status,
                source_kinds: kinds.clone(),
                previous_path: Some(prev_string.clone()),
                candidate_path: Some(dest_string.clone()),
            };
            batches_by_sub.entry(subscription_id).or_default().push(dto);
        }
        moved_claimed.insert(prev.clone());
        moved_claimed.insert(dest.clone());
    }

    // Remaining non-paired events → by_path aggregation.
    let mut by_path: HashMap<PathBuf, (String, Vec<NormalizedFileEventKind>, u64)> = HashMap::new();
    for (index, (sub_id, event)) in flushed.iter().enumerate() {
        if consumed_indices.contains(&index) {
            continue;
        }
        let path_str = event.path.clone().or_else(|| event.previous_path.clone());
        let Some(path_str) = path_str else {
            continue;
        };
        let Some(canonical) = try_resolve_path(&path_str) else {
            continue;
        };
        if is_mw_save_temp_path(&canonical) {
            continue;
        }
        if moved_claimed.contains(&canonical) {
            continue;
        }
        if !is_in_live_scope(&canonical, &auth_root_paths) {
            continue;
        }
        let entry = by_path
            .entry(canonical)
            .or_insert_with(|| (sub_id.clone(), Vec::new(), event.observed_at_ms));
        if !entry.1.contains(&event.kind) {
            entry.1.push(event.kind);
        }
        entry.2 = entry.2.max(event.observed_at_ms);
    }

    for (path, (_flush_sub, kinds, observed_at_ms)) in by_path {
        if moved_claimed.contains(&path) {
            continue;
        }
        let Some(obs) = observe_path(&mut ledger_guard, &path, &kinds, now) else {
            continue;
        };
        if !obs.emit {
            continue;
        }

        let subscription_ids =
            resolve_reconcile_subscription_ids(&files_subs, &path, &auth_root_paths);
        if subscription_ids.is_empty() {
            continue;
        }

        let Ok(path_string) = path_to_string(&path) else {
            continue;
        };

        let (previous_path, candidate_path) = match obs.outcome {
            ReconcileOutcome::ExternallyDeleted => (Some(path_string.clone()), None),
            ReconcileOutcome::ExternallyMoved => (None, None), // moved only via pair extract
            _ => (None, None),
        };

        for subscription_id in subscription_ids {
            let dto = FileWatchReconciledEventDto {
                subscription_id: subscription_id.clone(),
                path: path_string.clone(),
                outcome: obs.outcome,
                fingerprint: obs.fingerprint.clone(),
                observed_at_ms,
                read_status: obs.read_status,
                source_kinds: kinds.clone(),
                previous_path: previous_path.clone(),
                candidate_path: candidate_path.clone(),
            };
            batches_by_sub.entry(subscription_id).or_default().push(dto);
        }
    }
    drop(ledger_guard);

    let mut batches: Vec<FileWatchReconciledBatchDto> = Vec::new();
    for (subscription_id, mut events) in batches_by_sub {
        while !events.is_empty() {
            let chunk: Vec<_> = events
                .drain(..events.len().min(RECONCILE_BATCH_MAX_EVENTS))
                .collect();
            batches.push(FileWatchReconciledBatchDto {
                subscription_id: subscription_id.clone(),
                events: chunk,
            });
        }
    }

    if batches.is_empty() {
        return;
    }

    let Ok(mut guard) = shared.lock() else {
        return;
    };
    let app = guard.app.clone();
    for batch in &batches {
        guard.test_reconciled.push(batch.clone());
    }
    drop(guard);
    if let Some(app) = app {
        for batch in batches {
            let _ = app.emit(FILE_WATCH_RECONCILED_EVENT, &batch);
        }
    }
}

fn push_deleted_reconcile(
    batches_by_sub: &mut HashMap<String, Vec<FileWatchReconciledEventDto>>,
    files_subs: &[(String, HashSet<PathBuf>)],
    auth_root_paths: &dyn LiveWatchScope,
    path: &Path,
    observed_at_ms: u64,
    kinds: &[NormalizedFileEventKind],
) {
    let subscription_ids = resolve_reconcile_subscription_ids(files_subs, path, auth_root_paths);
    if subscription_ids.is_empty() {
        return;
    }
    let Ok(path_string) = path_to_string(path) else {
        return;
    };
    for subscription_id in subscription_ids {
        let dto = FileWatchReconciledEventDto {
            subscription_id: subscription_id.clone(),
            path: path_string.clone(),
            outcome: ReconcileOutcome::ExternallyDeleted,
            fingerprint: None,
            observed_at_ms,
            read_status: ReconcileReadStatus::Skipped,
            source_kinds: kinds.to_vec(),
            previous_path: Some(path_string.clone()),
            candidate_path: None,
        };
        batches_by_sub.entry(subscription_id).or_default().push(dto);
    }
}

/// Prefer files-subs that watch `previous`; fall back to dest / scope rules.
fn resolve_reconcile_subscription_ids_for_move(
    files_subs: &[(String, HashSet<PathBuf>)],
    previous: &Path,
    dest: &Path,
    auth_roots: &dyn LiveWatchScope,
) -> Vec<String> {
    let previous_matches: Vec<String> = files_subs
        .iter()
        .filter(|(_, paths)| paths.contains(previous))
        .map(|(id, _)| id.clone())
        .collect();
    if !previous_matches.is_empty() {
        return previous_matches;
    }
    let mut ids = resolve_reconcile_subscription_ids(files_subs, dest, auth_roots);
    if ids.is_empty() {
        ids = resolve_reconcile_subscription_ids(files_subs, previous, auth_roots);
    }
    ids
}

fn enqueue_outbound(state: &mut SubscriptionState, event: NormalizedFileEventDto, capacity: usize) {
    if capacity == 0 {
        state.overflow_dropped = state.overflow_dropped.saturating_add(1);
        state.overflow_pending = true;
        return;
    }
    while state.outbound.len() >= capacity {
        let _ = state.outbound.pop_front();
        state.overflow_dropped = state.overflow_dropped.saturating_add(1);
        state.overflow_pending = true;
        state.overflow_episode_emitted = false;
    }
    state.outbound.push_back(event);
}

fn emit_pending_batches(shared: &Arc<Mutex<WatcherShared>>, config: &WatcherConfig) {
    let Ok(mut guard) = shared.lock() else {
        return;
    };
    let app = guard.app.clone();
    let ids: Vec<String> = guard.subscriptions.keys().cloned().collect();
    let mut batches = Vec::new();
    let mut overflows = Vec::new();
    for id in ids {
        let Some(state) = guard.subscriptions.get_mut(&id) else {
            continue;
        };
        if state.outbound.is_empty() && !state.overflow_pending {
            continue;
        }
        if state.overflow_pending && !state.overflow_episode_emitted {
            overflows.push(FileWatchOverflowDto {
                subscription_id: id.clone(),
                dropped_count: state.overflow_dropped,
            });
            state.overflow_episode_emitted = true;
        }
        while !state.outbound.is_empty() {
            let mut events = Vec::with_capacity(config.batch_max_events);
            while events.len() < config.batch_max_events {
                let Some(event) = state.outbound.pop_front() else {
                    break;
                };
                events.push(event);
            }
            if events.is_empty() {
                break;
            }
            let overflow_dropped = state.overflow_pending;
            state.overflow_pending = false;
            state.overflow_dropped = 0;
            batches.push(FileWatchBatchDto {
                subscription_id: id.clone(),
                events,
                overflow_dropped,
            });
        }
    }
    for overflow in &overflows {
        guard.test_overflows.push(overflow.clone());
    }
    for batch in &batches {
        guard.test_batches.push(batch.clone());
    }
    drop(guard);
    if let Some(app) = app {
        for overflow in overflows {
            let _ = app.emit(FILE_WATCH_OVERFLOW_EVENT, &overflow);
        }
        for batch in batches {
            let _ = app.emit(FILE_WATCH_BATCH_EVENT, &batch);
        }
    }
}

fn emit_watch_runtime_failure(shared: &Arc<Mutex<WatcherShared>>, message: &str) {
    let Ok(mut guard) = shared.lock() else {
        return;
    };
    let app = guard.app.clone();
    let ids: Vec<String> = guard.subscriptions.keys().cloned().collect();
    let error = watch_runtime_error(message);
    let mut payloads = Vec::new();
    for id in ids {
        payloads.push(FileWatchErrorDto {
            subscription_id: id,
            error: error.clone(),
        });
    }
    for payload in &payloads {
        guard.test_errors.push(FileWatchErrorDto {
            subscription_id: payload.subscription_id.clone(),
            error: payload.error.clone(),
        });
    }
    drop(guard);
    if let Some(app) = app {
        for payload in payloads {
            let _ = app.emit(FILE_WATCH_ERROR_EVENT, &payload);
        }
    }
}

fn map_notify_event(event: &Event, observed_at_ms: u64) -> Vec<NormalizedFileEventDto> {
    let is_directory = match &event.kind {
        EventKind::Create(CreateKind::Folder) | EventKind::Remove(RemoveKind::Folder) => Some(true),
        EventKind::Create(CreateKind::File) | EventKind::Remove(RemoveKind::File) => Some(false),
        _ => None,
    };
    match &event.kind {
        EventKind::Create(_) => single_mapped(
            NormalizedFileEventKind::Created,
            event.paths.first(),
            None,
            observed_at_ms,
            is_directory,
        ),
        EventKind::Remove(_) => {
            let path = event.paths.first();
            vec![NormalizedFileEventDto {
                subscription_id: String::new(),
                kind: NormalizedFileEventKind::Removed,
                path: None,
                previous_path: path.and_then(|p| p.to_str().map(str::to_string)),
                observed_at_ms,
                is_directory,
            }]
        }
        EventKind::Modify(ModifyKind::Data(_)) => single_mapped(
            NormalizedFileEventKind::Modified,
            event.paths.first(),
            None,
            observed_at_ms,
            is_directory,
        ),
        EventKind::Modify(ModifyKind::Metadata(_)) => single_mapped(
            NormalizedFileEventKind::MetadataChanged,
            event.paths.first(),
            None,
            observed_at_ms,
            is_directory,
        ),
        EventKind::Modify(ModifyKind::Name(RenameMode::Both)) => {
            let previous = event.paths.first();
            let next = event.paths.get(1);
            vec![NormalizedFileEventDto {
                subscription_id: String::new(),
                kind: NormalizedFileEventKind::Renamed,
                path: next.and_then(|p| p.to_str().map(str::to_string)),
                previous_path: previous.and_then(|p| p.to_str().map(str::to_string)),
                observed_at_ms,
                is_directory,
            }]
        }
        EventKind::Modify(ModifyKind::Name(RenameMode::From)) => {
            vec![NormalizedFileEventDto {
                subscription_id: String::new(),
                kind: NormalizedFileEventKind::Renamed,
                path: None,
                previous_path: event
                    .paths
                    .first()
                    .and_then(|p| p.to_str().map(str::to_string)),
                observed_at_ms,
                is_directory,
            }]
        }
        EventKind::Modify(ModifyKind::Name(RenameMode::To)) => single_mapped(
            NormalizedFileEventKind::Created,
            event.paths.first(),
            None,
            observed_at_ms,
            is_directory,
        ),
        EventKind::Modify(ModifyKind::Name(_) | ModifyKind::Any | ModifyKind::Other)
        | EventKind::Any => single_mapped(
            NormalizedFileEventKind::Modified,
            event.paths.first(),
            None,
            observed_at_ms,
            is_directory,
        ),
        EventKind::Access(_) | EventKind::Other => Vec::new(),
    }
}

fn single_mapped(
    kind: NormalizedFileEventKind,
    path: Option<&PathBuf>,
    previous: Option<&PathBuf>,
    observed_at_ms: u64,
    is_directory: Option<bool>,
) -> Vec<NormalizedFileEventDto> {
    vec![NormalizedFileEventDto {
        subscription_id: String::new(),
        kind,
        path: path.and_then(|p| p.to_str().map(str::to_string)),
        previous_path: previous.and_then(|p| p.to_str().map(str::to_string)),
        observed_at_ms,
        is_directory,
    }]
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn map_watch_startup_error(error: AppErrorDto) -> AppErrorDto {
    if error.code == AppErrorCode::Unknown {
        let mut dto = error;
        dto.code = AppErrorCode::WatchFailed;
        dto.message_key = "errors.watchFailed".to_string();
        return dto;
    }
    error
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used, clippy::panic)]
mod tests {
    use super::*;
    use notify::event::{DataChange, EventAttributes, ModifyKind};
    use std::fs;
    use std::sync::mpsc;
    use std::time::Duration;
    use tempfile::tempdir;

    struct FakeBackend {
        watched: Arc<Mutex<HashMap<PathBuf, bool>>>,
    }

    impl FsWatcherBackend for FakeBackend {
        fn watch(&mut self, path: &Path, recursive: bool) -> Result<(), String> {
            self.watched
                .lock()
                .expect("lock")
                .insert(path.to_path_buf(), recursive);
            Ok(())
        }

        fn unwatch(&mut self, path: &Path) -> Result<(), String> {
            self.watched.lock().expect("lock").remove(path);
            Ok(())
        }
    }

    fn authorize_temp(auth: &mut PathAuthService, dir: &Path) -> PathBuf {
        let canonical = auth
            .grant_persistent_root_for_internal_use(dir.to_str().expect("utf8"))
            .expect("authorize");
        PathBuf::from(canonical)
    }

    fn service_with_fake(
        auth: PathAuthService,
        config: WatcherConfig,
    ) -> (WatcherService, Arc<Mutex<HashMap<PathBuf, bool>>>) {
        let watched = Arc::new(Mutex::new(HashMap::new()));
        let (tx, rx) = mpsc::channel();
        let backend = Box::new(FakeBackend {
            watched: Arc::clone(&watched),
        });
        let path_auth = Arc::new(Mutex::new(auth));
        let ledger = Arc::new(Mutex::new(SelfSaveLedger::new()));
        let service = WatcherService::with_backend(path_auth, ledger, backend, tx, rx, config);
        (service, watched)
    }

    #[test]
    fn map_create_modify_remove_metadata_rename() {
        let create = Event {
            kind: EventKind::Create(CreateKind::File),
            paths: vec![PathBuf::from("/a/b.md")],
            attrs: EventAttributes::new(),
        };
        let mapped = map_notify_event(&create, 1);
        assert_eq!(mapped[0].kind, NormalizedFileEventKind::Created);

        let modify = Event {
            kind: EventKind::Modify(ModifyKind::Data(DataChange::Content)),
            paths: vec![PathBuf::from("/a/b.md")],
            attrs: EventAttributes::new(),
        };
        assert_eq!(
            map_notify_event(&modify, 1)[0].kind,
            NormalizedFileEventKind::Modified
        );

        let meta = Event {
            kind: EventKind::Modify(ModifyKind::Metadata(
                notify::event::MetadataKind::Permissions,
            )),
            paths: vec![PathBuf::from("/a/b.md")],
            attrs: EventAttributes::new(),
        };
        assert_eq!(
            map_notify_event(&meta, 1)[0].kind,
            NormalizedFileEventKind::MetadataChanged
        );

        let remove = Event {
            kind: EventKind::Remove(RemoveKind::File),
            paths: vec![PathBuf::from("/a/b.md")],
            attrs: EventAttributes::new(),
        };
        let removed = &map_notify_event(&remove, 1)[0];
        assert_eq!(removed.kind, NormalizedFileEventKind::Removed);
        assert!(removed.path.is_none());
        assert_eq!(removed.previous_path.as_deref(), Some("/a/b.md"));

        let rename = Event {
            kind: EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            paths: vec![PathBuf::from("/a/old.md"), PathBuf::from("/a/new.md")],
            attrs: EventAttributes::new(),
        };
        let renamed = &map_notify_event(&rename, 1)[0];
        assert_eq!(renamed.kind, NormalizedFileEventKind::Renamed);
        assert_eq!(renamed.previous_path.as_deref(), Some("/a/old.md"));
        assert_eq!(renamed.path.as_deref(), Some("/a/new.md"));
    }

    #[test]
    fn duplicate_subscription_id_rejects_with_watch_failed() {
        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let (service, _) = service_with_fake(auth, WatcherConfig::default());
        let file = root.join("a.md");
        fs::write(&file, "x").expect("write");

        let req = StartFileWatchRequest {
            subscription_id: "sub-1".into(),
            mode: WatchMode::Files,
            paths: vec![file.to_str().expect("utf8").to_string()],
        };
        assert!(service.start(req.clone()).is_ok());
        let err = service.start(req).expect_err("duplicate");
        assert_eq!(err.code, AppErrorCode::WatchFailed);
        assert_eq!(
            err.safe_details
                .as_ref()
                .and_then(|d| d.get("cap"))
                .and_then(serde_json::Value::as_str),
            Some("duplicate_subscription_id")
        );
        let _ = service.stop("sub-1");
    }

    #[test]
    fn standalone_document_watch_allows_exact_file_but_not_sibling_or_root() {
        let dir = tempdir().expect("temp");
        let root = fs::canonicalize(dir.path()).expect("canonical root");
        let file = root.join("opened.md");
        let sibling = root.join("unselected.md");
        fs::write(&file, "selected\n").expect("file");
        fs::write(&sibling, "private\n").expect("sibling");
        let mut auth = PathAuthService::new();
        let grant = auth
            .issue_trusted_path_grant(&file)
            .expect("native selection");
        let resolved = auth
            .consume_read_authorization("", Some(&grant))
            .expect("consume");
        crate::services::document_io::read_document(&resolved).expect("successful read");
        auth.retain_document_authority(&resolved.canonical)
            .expect("retain exact document");
        let scope = auth.watch_scope();
        assert!(auth.list_roots().is_empty());
        let (service, watched) = service_with_fake(auth, WatcherConfig::default());
        let request = StartFileWatchRequest {
            subscription_id: "standalone".into(),
            mode: WatchMode::Files,
            paths: vec![path_to_string(&file).expect("path")],
        };
        service.start(request.clone()).expect("exact file watch");
        assert_eq!(watched.lock().expect("watched").get(&root), Some(&false));
        let sibling_request = StartFileWatchRequest {
            subscription_id: "sibling".into(),
            paths: vec![path_to_string(&sibling).expect("path")],
            ..request
        };
        assert!(service.start(sibling_request).is_err());
        assert!(service
            .start(StartFileWatchRequest {
                subscription_id: "parent-root".into(),
                mode: WatchMode::Roots,
                paths: vec![path_to_string(&root).expect("path")],
            })
            .is_err());

        let guard = service.shared.lock().expect("shared");
        let state = guard.subscriptions.get("standalone").expect("subscription");
        let subscribers = vec![("standalone".to_string(), HashSet::from([file.clone()]))];
        let event = NormalizedFileEventDto {
            subscription_id: "standalone".into(),
            kind: NormalizedFileEventKind::Modified,
            path: Some(path_to_string(&file).expect("path")),
            previous_path: None,
            observed_at_ms: 1,
            is_directory: Some(false),
        };
        assert!(filter_for_subscription(
            state,
            &event,
            &scope,
            "standalone",
            &HashSet::new(),
            &subscribers
        )
        .is_some());
        let sibling_event = NormalizedFileEventDto {
            path: Some(path_to_string(&sibling).expect("path")),
            ..event
        };
        assert!(filter_for_subscription(
            state,
            &sibling_event,
            &scope,
            "standalone",
            &HashSet::new(),
            &subscribers
        )
        .is_none());
        drop(guard);
        let _ = service.stop("standalone");
    }

    #[test]
    fn cap_violations_return_watch_failed() {
        let err = AppError::watch_failed_cap("MAX_WATCH_FILE_PATHS");
        assert_eq!(err.code, AppErrorCode::WatchFailed);
        assert_eq!(err.message_key, "errors.watchFailed");
        assert_eq!(
            err.safe_details
                .as_ref()
                .and_then(|d| d.get("cap"))
                .and_then(|v| v.as_str()),
            Some("MAX_WATCH_FILE_PATHS")
        );

        assert!(validate_subscription_id("").is_err());
        assert!(validate_subscription_id(&"x".repeat(MAX_SUBSCRIPTION_ID_LEN + 1)).is_err());
    }

    #[test]
    fn unauthorized_roots_mode_rejected() {
        let dir = tempdir().expect("temp");
        let auth = PathAuthService::new();
        let err = resolve_authorized_paths(
            &auth,
            WatchMode::Roots,
            &[dir.path().to_str().expect("utf8").to_string()],
        );
        assert!(err.is_err());
        assert_eq!(
            err.expect_err("outside").code,
            AppErrorCode::OutsideAuthorizedScope
        );
    }

    #[test]
    fn live_scope_drop_and_null_path_rules() {
        let root = PathBuf::from("/authorized/root");
        let auth_roots = vec![root.clone()];
        let state = SubscriptionState {
            mode: WatchMode::Roots,
            paths: HashSet::from([root.clone()]),
            parent_dirs: HashSet::new(),
            stopped: Arc::new(AtomicBool::new(false)),
            outbound: VecDeque::new(),
            overflow_pending: false,
            overflow_dropped: 0,
            overflow_episode_emitted: false,
            pending: HashMap::new(),
            pending_rename_from: None,
        };

        // Outside scope modify dropped (path won't canonicalize in CI without real path —
        // use is_in_live_scope unit check instead).
        assert!(is_in_live_scope(&root.join("a.md"), &auth_roots));
        assert!(!is_in_live_scope(Path::new("/other/a.md"), &auth_roots));

        // Removed with previous_path in scope allowed via scope_ok logic
        let removed = NormalizedFileEventDto {
            subscription_id: "s".into(),
            kind: NormalizedFileEventKind::Removed,
            path: None,
            previous_path: Some(root.join("gone.md").to_string_lossy().into()),
            observed_at_ms: 1,
            is_directory: Some(false),
        };
        let path_in_live = false;
        let prev_in_live = removed
            .previous_path
            .as_ref()
            .map(PathBuf::from)
            .is_some_and(|p| is_in_live_scope(&p, &auth_roots));
        assert!(
            matches!(
                removed.kind,
                NormalizedFileEventKind::Removed | NormalizedFileEventKind::Renamed
            ) && (path_in_live || prev_in_live)
        );

        // Silence unused
        let _ = state;
    }

    #[test]
    fn coalesce_merges_same_key() {
        let mut state = SubscriptionState {
            mode: WatchMode::Files,
            paths: HashSet::new(),
            parent_dirs: HashSet::new(),
            stopped: Arc::new(AtomicBool::new(false)),
            outbound: VecDeque::new(),
            overflow_pending: false,
            overflow_dropped: 0,
            overflow_episode_emitted: false,
            pending: HashMap::new(),
            pending_rename_from: None,
        };
        let e1 = NormalizedFileEventDto {
            subscription_id: "s".into(),
            kind: NormalizedFileEventKind::Modified,
            path: Some("/a/b.md".into()),
            previous_path: None,
            observed_at_ms: 1,
            is_directory: Some(false),
        };
        let mut e2 = e1.clone();
        e2.observed_at_ms = 2;
        coalesce_insert(&mut state, e1);
        coalesce_insert(&mut state, e2);
        assert_eq!(state.pending.len(), 1);
        let pending = state.pending.values().next().expect("one");
        assert_eq!(pending.event.observed_at_ms, 2);
    }

    #[test]
    fn overflow_drops_oldest() {
        let mut state = SubscriptionState {
            mode: WatchMode::Files,
            paths: HashSet::new(),
            parent_dirs: HashSet::new(),
            stopped: Arc::new(AtomicBool::new(false)),
            outbound: VecDeque::new(),
            overflow_pending: false,
            overflow_dropped: 0,
            overflow_episode_emitted: false,
            pending: HashMap::new(),
            pending_rename_from: None,
        };
        for i in 0..5 {
            enqueue_outbound(
                &mut state,
                NormalizedFileEventDto {
                    subscription_id: "s".into(),
                    kind: NormalizedFileEventKind::Modified,
                    path: Some(format!("/a/{i}.md")),
                    previous_path: None,
                    observed_at_ms: i,
                    is_directory: Some(false),
                },
                2,
            );
        }
        assert_eq!(state.outbound.len(), 2);
        assert!(state.overflow_pending);
        assert!(state.overflow_dropped >= 3);
        assert_eq!(
            state.outbound.front().and_then(|e| e.path.as_deref()),
            Some("/a/3.md")
        );
    }

    #[test]
    fn fake_backend_stop_unregisters_watches() {
        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let (service, watched) = service_with_fake(auth, WatcherConfig::default());

        // Manually retain like start would
        {
            let mut guard = service.shared.lock().expect("lock");
            retain_dir_watch(&mut guard, &root, true).expect("watch");
            guard.subscriptions.insert(
                "root-sub".into(),
                SubscriptionState {
                    mode: WatchMode::Roots,
                    paths: HashSet::from([root.clone()]),
                    parent_dirs: HashSet::new(),
                    stopped: Arc::new(AtomicBool::new(false)),
                    outbound: VecDeque::new(),
                    overflow_pending: false,
                    overflow_dropped: 0,
                    overflow_episode_emitted: false,
                    pending: HashMap::new(),
                    pending_rename_from: None,
                },
            );
        }
        assert!(watched.lock().expect("lock").contains_key(&root));
        let stopped = service.stop("root-sub");
        assert!(stopped.stopped);
        assert!(!watched.lock().expect("lock").contains_key(&root));
    }

    #[test]
    fn host_os_tempfile_create_modify_remove() {
        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let path_auth = Arc::new(Mutex::new(auth));
        let config = WatcherConfig {
            coalesce_window_ms: 20,
            debounce_ms: 30,
            event_queue_capacity: 100,
            batch_max_events: 64,
            emit_interval_ms: 20,
        };
        let service = WatcherService::with_config(
            Arc::clone(&path_auth),
            Arc::new(Mutex::new(SelfSaveLedger::new())),
            config,
        )
        .expect("service");

        // Start roots watch without AppHandle (test sink)
        {
            let mut guard = service.shared.lock().expect("lock");
            retain_dir_watch(&mut guard, &root, true).expect("watch root");
            guard.subscriptions.insert(
                "host-sub".into(),
                SubscriptionState {
                    mode: WatchMode::Roots,
                    paths: HashSet::from([root.clone()]),
                    parent_dirs: HashSet::new(),
                    stopped: Arc::new(AtomicBool::new(false)),
                    outbound: VecDeque::new(),
                    overflow_pending: false,
                    overflow_dropped: 0,
                    overflow_episode_emitted: false,
                    pending: HashMap::new(),
                    pending_rename_from: None,
                },
            );
        }

        let file = root.join("watched.md");
        fs::write(&file, "one").expect("create");
        thread::sleep(Duration::from_millis(120));
        fs::write(&file, "two").expect("modify");
        thread::sleep(Duration::from_millis(120));
        fs::remove_file(&file).expect("remove");

        let deadline = Instant::now() + Duration::from_secs(4);
        let mut saw_create = false;
        let mut saw_modify = false;
        let mut saw_remove = false;
        while Instant::now() < deadline {
            thread::sleep(Duration::from_millis(40));
            // Force flush
            flush_due_coalesce(
                &service.shared,
                &service.ledger,
                &service.path_auth,
                &service.config,
            );
            emit_pending_batches(&service.shared, &service.config);
            for batch in service.take_test_batches() {
                for event in batch.events {
                    match event.kind {
                        NormalizedFileEventKind::Created => saw_create = true,
                        NormalizedFileEventKind::Modified => saw_modify = true,
                        NormalizedFileEventKind::Removed => saw_remove = true,
                        _ => {}
                    }
                }
            }
            if saw_create && saw_modify && saw_remove {
                break;
            }
        }
        assert!(saw_create, "expected distinct created event on host OS");
        assert!(saw_modify, "expected distinct modified event on host OS");
        assert!(saw_remove, "expected distinct removed event on host OS");
        let _ = service.stop("host-sub");
    }

    #[test]
    fn host_os_rename_best_effort() {
        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let path_auth = Arc::new(Mutex::new(auth));
        let config = WatcherConfig {
            coalesce_window_ms: 40,
            debounce_ms: 40,
            event_queue_capacity: 100,
            batch_max_events: 64,
            emit_interval_ms: 20,
        };
        let service = WatcherService::with_config(
            Arc::clone(&path_auth),
            Arc::new(Mutex::new(SelfSaveLedger::new())),
            config,
        )
        .expect("service");
        {
            let mut guard = service.shared.lock().expect("lock");
            retain_dir_watch(&mut guard, &root, true).expect("watch");
            guard.subscriptions.insert(
                "rename-sub".into(),
                SubscriptionState {
                    mode: WatchMode::Roots,
                    paths: HashSet::from([root.clone()]),
                    parent_dirs: HashSet::new(),
                    stopped: Arc::new(AtomicBool::new(false)),
                    outbound: VecDeque::new(),
                    overflow_pending: false,
                    overflow_dropped: 0,
                    overflow_episode_emitted: false,
                    pending: HashMap::new(),
                    pending_rename_from: None,
                },
            );
        }
        let from = root.join("old-name.md");
        let to = root.join("new-name.md");
        fs::write(&from, "x").expect("write");
        thread::sleep(Duration::from_millis(80));
        fs::rename(&from, &to).expect("rename");

        let deadline = Instant::now() + Duration::from_secs(3);
        let mut saw_rename = false;
        let mut saw_remove = false;
        let mut saw_create = false;
        while Instant::now() < deadline {
            thread::sleep(Duration::from_millis(40));
            flush_due_coalesce(
                &service.shared,
                &service.ledger,
                &service.path_auth,
                &service.config,
            );
            emit_pending_batches(&service.shared, &service.config);
            for batch in service.take_test_batches() {
                for event in batch.events {
                    match event.kind {
                        NormalizedFileEventKind::Renamed => saw_rename = true,
                        NormalizedFileEventKind::Removed => saw_remove = true,
                        NormalizedFileEventKind::Created => saw_create = true,
                        _ => {}
                    }
                }
            }
            if saw_rename || (saw_remove && saw_create) {
                break;
            }
        }
        assert!(
            saw_rename || saw_remove || saw_create,
            "host OS rename should surface as renamed or remove+create"
        );
        let _ = service.stop("rename-sub");
    }

    #[test]
    fn event_storm_overflow_with_low_capacity() {
        let mut state = SubscriptionState {
            mode: WatchMode::Files,
            paths: HashSet::new(),
            parent_dirs: HashSet::new(),
            stopped: Arc::new(AtomicBool::new(false)),
            outbound: VecDeque::new(),
            overflow_pending: false,
            overflow_dropped: 0,
            overflow_episode_emitted: false,
            pending: HashMap::new(),
            pending_rename_from: None,
        };
        for i in 0..1000 {
            enqueue_outbound(
                &mut state,
                NormalizedFileEventDto {
                    subscription_id: "storm".into(),
                    kind: NormalizedFileEventKind::Modified,
                    path: Some(format!("/a/{i}.md")),
                    previous_path: None,
                    observed_at_ms: i,
                    is_directory: Some(false),
                },
                8,
            );
        }
        assert!(state.outbound.len() <= 8);
        assert!(state.overflow_pending);
        assert!(state.overflow_dropped >= 992);
    }

    #[test]
    fn retain_dir_watch_upgrades_non_recursive_to_recursive() {
        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let (service, watched) = service_with_fake(auth, WatcherConfig::default());

        {
            let mut guard = service.shared.lock().expect("lock");
            retain_dir_watch(&mut guard, &root, false).expect("non-recursive");
        }
        assert_eq!(watched.lock().expect("lock").get(&root), Some(&false));
        assert_eq!(service.dir_watch_recursive(&root), Some((false, 1)));

        {
            let mut guard = service.shared.lock().expect("lock");
            retain_dir_watch(&mut guard, &root, true).expect("upgrade");
        }
        assert_eq!(watched.lock().expect("lock").get(&root), Some(&true));
        assert_eq!(service.dir_watch_recursive(&root), Some((true, 2)));
    }

    #[test]
    fn start_rolls_back_partial_retain_on_failure() {
        struct FailOnSecondBackend {
            watched: Arc<Mutex<HashMap<PathBuf, bool>>>,
            calls: Arc<Mutex<usize>>,
        }

        impl FsWatcherBackend for FailOnSecondBackend {
            fn watch(&mut self, path: &Path, recursive: bool) -> Result<(), String> {
                let mut calls = self.calls.lock().expect("lock");
                *calls += 1;
                if *calls >= 2 {
                    return Err("forced watch failure".into());
                }
                self.watched
                    .lock()
                    .expect("lock")
                    .insert(path.to_path_buf(), recursive);
                Ok(())
            }

            fn unwatch(&mut self, path: &Path) -> Result<(), String> {
                self.watched.lock().expect("lock").remove(path);
                Ok(())
            }
        }

        let dir_a = tempdir().expect("temp a");
        let dir_b = tempdir().expect("temp b");
        let mut auth = PathAuthService::new();
        let root_a = authorize_temp(&mut auth, dir_a.path());
        let root_b = authorize_temp(&mut auth, dir_b.path());
        let watched = Arc::new(Mutex::new(HashMap::new()));
        let (tx, rx) = mpsc::channel();
        let backend = Box::new(FailOnSecondBackend {
            watched: Arc::clone(&watched),
            calls: Arc::new(Mutex::new(0)),
        });
        let service = WatcherService::with_backend(
            Arc::new(Mutex::new(auth)),
            Arc::new(Mutex::new(SelfSaveLedger::new())),
            backend,
            tx,
            rx,
            WatcherConfig::default(),
        );

        let err = service
            .start(StartFileWatchRequest {
                subscription_id: "partial".into(),
                mode: WatchMode::Roots,
                paths: vec![
                    root_a.to_str().expect("utf8").to_string(),
                    root_b.to_str().expect("utf8").to_string(),
                ],
            })
            .expect_err("second watch should fail");
        assert_eq!(err.code, AppErrorCode::WatchFailed);
        assert!(
            watched.lock().expect("lock").is_empty(),
            "partial watches must roll back"
        );
        assert!(!service
            .shared
            .lock()
            .expect("lock")
            .subscriptions
            .contains_key("partial"));
    }

    #[test]
    fn host_os_event_storm_overflow_with_low_capacity() {
        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let path_auth = Arc::new(Mutex::new(auth));
        let config = WatcherConfig {
            coalesce_window_ms: 5,
            debounce_ms: 5,
            event_queue_capacity: 8,
            batch_max_events: 64,
            emit_interval_ms: 15,
        };
        let service = WatcherService::with_config(
            Arc::clone(&path_auth),
            Arc::new(Mutex::new(SelfSaveLedger::new())),
            config,
        )
        .expect("service");
        service
            .start(StartFileWatchRequest {
                subscription_id: "storm-host".into(),
                mode: WatchMode::Roots,
                paths: vec![root.to_str().expect("utf8").to_string()],
            })
            .expect("start roots watch");

        // Distinct paths so coalesce keys do not collapse the storm.
        for i in 0..400 {
            let path = root.join(format!("storm-{i}.md"));
            fs::write(&path, format!("payload-{i}")).expect("write");
        }

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut saw_overflow_event = false;
        let mut saw_overflow_flag = false;
        let mut max_outbound = 0usize;
        let mut max_dropped = 0usize;
        while Instant::now() < deadline {
            thread::sleep(Duration::from_millis(30));
            flush_due_coalesce(
                &service.shared,
                &service.ledger,
                &service.path_auth,
                &service.config,
            );
            emit_pending_batches(&service.shared, &service.config);
            if let Some((len, pending, dropped)) = service.subscription_queue_snapshot("storm-host")
            {
                max_outbound = max_outbound.max(len);
                max_dropped = max_dropped.max(dropped);
                if pending {
                    saw_overflow_flag = true;
                }
            }
            for overflow in service.take_test_overflows() {
                if overflow.subscription_id == "storm-host" && overflow.dropped_count > 0 {
                    saw_overflow_event = true;
                    max_dropped = max_dropped.max(overflow.dropped_count);
                }
            }
            for batch in service.take_test_batches() {
                if batch.subscription_id == "storm-host" && batch.overflow_dropped {
                    saw_overflow_flag = true;
                }
            }
            if (saw_overflow_event || saw_overflow_flag) && max_outbound <= 8 {
                // Keep polling briefly so drain can settle, then stop if bound holds.
                if max_dropped > 0 {
                    break;
                }
            }
        }

        // Final flush to observe bound after storm.
        flush_due_coalesce(
            &service.shared,
            &service.ledger,
            &service.path_auth,
            &service.config,
        );
        if let Some((len, pending, dropped)) = service.subscription_queue_snapshot("storm-host") {
            max_outbound = max_outbound.max(len);
            max_dropped = max_dropped.max(dropped);
            if pending {
                saw_overflow_flag = true;
            }
        }
        emit_pending_batches(&service.shared, &service.config);
        for overflow in service.take_test_overflows() {
            if overflow.subscription_id == "storm-host" && overflow.dropped_count > 0 {
                saw_overflow_event = true;
                max_dropped = max_dropped.max(overflow.dropped_count);
            }
        }
        for batch in service.take_test_batches() {
            if batch.subscription_id == "storm-host" && batch.overflow_dropped {
                saw_overflow_flag = true;
            }
        }

        assert!(
            max_outbound <= 8,
            "outbound queue must stay within capacity 8, saw {max_outbound}"
        );
        assert!(
            saw_overflow_flag || saw_overflow_event || max_dropped > 0,
            "expected overflow under host-OS storm (flag={saw_overflow_flag} event={saw_overflow_event} dropped={max_dropped})"
        );
        let _ = service.stop("storm-host");
    }

    #[test]
    fn reconcile_self_save_ignored_via_inject() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{DataChange, EventAttributes, ModifyKind};

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let file = root.join("note.md");
        fs::write(&file, b"saved-body").expect("write");
        let fp = fingerprint_file(&file).expect("fp");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );

        service
            .start(StartFileWatchRequest {
                subscription_id: "open-1".into(),
                mode: WatchMode::Files,
                paths: vec![file.to_str().expect("utf8").to_string()],
            })
            .expect("start");

        {
            let mut ledger = service.ledger.lock().expect("ledger");
            ledger.register(
                file.clone(),
                fp.content_hash.clone(),
                fp.byte_length,
                reconcile_now_ms(),
            );
        }

        service.inject_raw(Event {
            kind: EventKind::Modify(ModifyKind::Data(DataChange::Content)),
            paths: vec![file.clone()],
            attrs: EventAttributes::new(),
        });

        let deadline = Instant::now() + Duration::from_secs(2);
        let mut outcomes = Vec::new();
        while Instant::now() < deadline {
            thread::sleep(Duration::from_millis(30));
            flush_due_coalesce(
                &service.shared,
                &service.ledger,
                &service.path_auth,
                &service.config,
            );
            for batch in service.take_test_reconciled() {
                for event in batch.events {
                    outcomes.push(event.outcome);
                }
            }
            if !outcomes.is_empty() {
                break;
            }
        }

        assert!(
            outcomes.contains(&ReconcileOutcome::SelfSaveIgnored),
            "expected selfSaveIgnored, got {outcomes:?}"
        );
        assert!(!outcomes.contains(&ReconcileOutcome::ExternalChange));
        assert!(
            !service
                .ledger
                .lock()
                .expect("ledger")
                .has_active_token(&file, reconcile_now_ms()),
            "token must clear after observe"
        );
        let _ = service.stop("open-1");
    }

    #[test]
    fn reconcile_external_in_place_via_inject() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{DataChange, EventAttributes, ModifyKind};

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let file = root.join("note.md");
        fs::write(&file, b"v1").expect("write");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );

        service
            .start(StartFileWatchRequest {
                subscription_id: "open-2".into(),
                mode: WatchMode::Files,
                paths: vec![file.to_str().expect("utf8").to_string()],
            })
            .expect("start");

        fs::write(&file, b"external-v2").expect("external");
        service.inject_raw(Event {
            kind: EventKind::Modify(ModifyKind::Data(DataChange::Content)),
            paths: vec![file.clone()],
            attrs: EventAttributes::new(),
        });

        let deadline = Instant::now() + Duration::from_secs(2);
        let mut saw_external = false;
        while Instant::now() < deadline {
            thread::sleep(Duration::from_millis(30));
            flush_due_coalesce(
                &service.shared,
                &service.ledger,
                &service.path_auth,
                &service.config,
            );
            for batch in service.take_test_reconciled() {
                for event in batch.events {
                    if event.outcome == ReconcileOutcome::ExternalChange {
                        saw_external = true;
                    }
                }
            }
            if saw_external {
                break;
            }
        }
        assert!(saw_external, "expected externalChange for in-place write");
        let _ = service.stop("open-2");
    }

    #[test]
    fn reconcile_fans_out_external_to_all_matching_files_subs() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{DataChange, EventAttributes, ModifyKind};
        use std::collections::HashSet;

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let file = root.join("note.md");
        fs::write(&file, b"v1").expect("write");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );

        // Simulate Vite HMR orphan + live FE both watching the same open path.
        service
            .start(StartFileWatchRequest {
                subscription_id: "orphan-hmr".into(),
                mode: WatchMode::Files,
                paths: vec![file.to_str().expect("utf8").to_string()],
            })
            .expect("start orphan");
        service
            .start(StartFileWatchRequest {
                subscription_id: "live-fe".into(),
                mode: WatchMode::Files,
                paths: vec![file.to_str().expect("utf8").to_string()],
            })
            .expect("start live");

        fs::write(&file, b"external-v2").expect("external");
        service.inject_raw(Event {
            kind: EventKind::Modify(ModifyKind::Data(DataChange::Content)),
            paths: vec![file.clone()],
            attrs: EventAttributes::new(),
        });

        let deadline = Instant::now() + Duration::from_secs(2);
        let mut seen: HashSet<String> = HashSet::new();
        while Instant::now() < deadline {
            thread::sleep(Duration::from_millis(30));
            flush_due_coalesce(
                &service.shared,
                &service.ledger,
                &service.path_auth,
                &service.config,
            );
            for batch in service.take_test_reconciled() {
                for event in batch.events {
                    if event.outcome == ReconcileOutcome::ExternalChange {
                        seen.insert(event.subscription_id.clone());
                    }
                }
            }
            if seen.len() >= 2 {
                break;
            }
        }
        assert!(
            seen.contains("orphan-hmr") && seen.contains("live-fe"),
            "expected fan-out to both files-mode subs, got {seen:?}"
        );
        let _ = service.stop("orphan-hmr");
        let _ = service.stop("live-fe");
    }

    #[test]
    fn reconcile_repeated_register_keeps_latest_token_only() {
        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let file = root.join("note.md");
        fs::write(&file, b"a").expect("write");
        let (service, _) = service_with_fake(auth, WatcherConfig::default());
        let now = reconcile_now_ms();
        {
            let mut ledger = service.ledger.lock().expect("ledger");
            ledger.register(file.clone(), "h1".into(), 1, now);
            ledger.register(file.clone(), "h2".into(), 2, now + 1);
            assert_eq!(ledger.token_id(&file), Some(1));
            assert_eq!(ledger.last_content_hash(&file), Some("h2"));
        }
        let _ = root;
    }

    #[test]
    fn reconcile_temp_path_never_external() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{CreateKind, EventAttributes};

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let file = root.join("note.md");
        let temp = root.join(".mw-save-xyz.tmp");
        fs::write(&file, b"body").expect("write");
        fs::write(&temp, b"tmp").expect("temp");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );
        service
            .start(StartFileWatchRequest {
                subscription_id: "open-3".into(),
                mode: WatchMode::Files,
                paths: vec![file.to_str().expect("utf8").to_string()],
            })
            .expect("start");

        service.inject_raw(Event {
            kind: EventKind::Create(CreateKind::File),
            paths: vec![temp.clone()],
            attrs: EventAttributes::new(),
        });

        thread::sleep(Duration::from_millis(80));
        flush_due_coalesce(
            &service.shared,
            &service.ledger,
            &service.path_auth,
            &service.config,
        );
        let reconciled = service.take_test_reconciled();
        for batch in &reconciled {
            for event in &batch.events {
                assert_ne!(event.outcome, ReconcileOutcome::ExternalChange);
                assert!(!event.path.contains(".mw-save-"));
            }
        }
        let _ = service.stop("open-3");
    }

    #[test]
    fn reconcile_temp_to_dest_rename_both_self_save_ignored() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{EventAttributes, ModifyKind, RenameMode};

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let file = root.join("note.md");
        let temp = root.join(".mw-save-xyz.tmp");
        fs::write(&file, b"saved-body").expect("write");
        let fp = fingerprint_file(&file).expect("fp");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );
        service
            .start(StartFileWatchRequest {
                subscription_id: "open-rename".into(),
                mode: WatchMode::Files,
                paths: vec![file.to_str().expect("utf8").to_string()],
            })
            .expect("start");

        let now = reconcile_now_ms();
        {
            let mut ledger = service.ledger.lock().expect("ledger");
            ledger.register(file.clone(), fp.content_hash.clone(), fp.byte_length, now);
        }

        // Atomic save notify shape: Rename Both temp → dest
        fs::write(&temp, b"saved-body").expect("temp");
        service.inject_raw(Event {
            kind: EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            paths: vec![temp.clone(), file.clone()],
            attrs: EventAttributes::new(),
        });

        thread::sleep(Duration::from_millis(80));
        flush_due_coalesce(
            &service.shared,
            &service.ledger,
            &service.path_auth,
            &service.config,
        );
        let reconciled = service.take_test_reconciled();
        let outcomes: Vec<_> = reconciled
            .iter()
            .flat_map(|b| b.events.iter().map(|e| e.outcome))
            .collect();
        assert!(
            outcomes.contains(&ReconcileOutcome::SelfSaveIgnored),
            "expected selfSaveIgnored for temp→dest rename, got {outcomes:?}"
        );
        assert!(
            !service
                .ledger
                .lock()
                .expect("ledger")
                .has_active_token(&file, reconcile_now_ms()),
            "token must clear on observe"
        );
        let _ = service.stop("open-rename");
    }

    #[test]
    fn reconcile_token_only_interest_admits_path_outside_subscription_paths() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{DataChange, EventAttributes, ModifyKind};

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let watched = root.join("watched.md");
        let token_only = root.join("other.md");
        fs::write(&watched, b"a").expect("write");
        fs::write(&token_only, b"saved").expect("write");
        let fp = fingerprint_file(&token_only).expect("fp");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );
        service
            .start(StartFileWatchRequest {
                subscription_id: "open-token".into(),
                mode: WatchMode::Files,
                paths: vec![watched.to_str().expect("utf8").to_string()],
            })
            .expect("start");

        let now = reconcile_now_ms();
        {
            let mut ledger = service.ledger.lock().expect("ledger");
            ledger.register(
                token_only.clone(),
                fp.content_hash.clone(),
                fp.byte_length,
                now,
            );
        }

        service.inject_raw(Event {
            kind: EventKind::Modify(ModifyKind::Data(DataChange::Content)),
            paths: vec![token_only.clone()],
            attrs: EventAttributes::new(),
        });

        thread::sleep(Duration::from_millis(80));
        flush_due_coalesce(
            &service.shared,
            &service.ledger,
            &service.path_auth,
            &service.config,
        );
        let reconciled = service.take_test_reconciled();
        let hit = reconciled.iter().any(|b| {
            b.events.iter().any(|e| {
                e.path.contains("other.md") && e.outcome == ReconcileOutcome::SelfSaveIgnored
            })
        });
        assert!(
            hit,
            "token-only path must be admitted and classified; batches={reconciled:?}"
        );
        let _ = service.stop("open-token");
    }

    #[test]
    fn reconcile_paired_rename_emits_externally_moved() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{EventAttributes, ModifyKind, RenameMode};

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let src = root.join("old.md");
        let dest = root.join("new.md");
        fs::write(&src, b"body").expect("write");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );
        service
            .start(StartFileWatchRequest {
                subscription_id: "open-move".into(),
                mode: WatchMode::Files,
                paths: vec![src.to_str().expect("utf8").to_string()],
            })
            .expect("start");

        {
            let mut ledger = service.ledger.lock().expect("ledger");
            let fp = fingerprint_file(&src).expect("fp");
            ledger.seed_last_hash(src.clone(), fp.content_hash, fp.byte_length);
        }

        fs::rename(&src, &dest).expect("rename");
        service.inject_raw(Event {
            kind: EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            paths: vec![src.clone(), dest.clone()],
            attrs: EventAttributes::new(),
        });

        thread::sleep(Duration::from_millis(80));
        flush_due_coalesce(
            &service.shared,
            &service.ledger,
            &service.path_auth,
            &service.config,
        );
        let reconciled = service.take_test_reconciled();
        let moved = reconciled
            .iter()
            .flat_map(|b| b.events.iter())
            .find(|e| e.outcome == ReconcileOutcome::ExternallyMoved);
        assert!(
            moved.is_some(),
            "expected externallyMoved, got {reconciled:?}"
        );
        let event = moved.expect("moved");
        assert!(
            event
                .previous_path
                .as_ref()
                .is_some_and(|p| p.ends_with("old.md")),
            "previousPath={:?}",
            event.previous_path
        );
        assert!(
            event
                .candidate_path
                .as_ref()
                .is_some_and(|p| p.ends_with("new.md")),
            "candidatePath={:?}",
            event.candidate_path
        );
        assert!(
            !reconciled
                .iter()
                .flat_map(|b| b.events.iter())
                .any(|e| e.outcome == ReconcileOutcome::ExternallyDeleted),
            "paired rename must not also emit delete"
        );
        let _ = service.stop("open-move");
    }

    #[test]
    fn reconcile_remove_emits_externally_deleted() {
        use crate::domain::reconcile::ReconcileOutcome;
        use notify::event::{EventAttributes, RemoveKind};

        let dir = tempdir().expect("temp");
        let mut auth = PathAuthService::new();
        let root = authorize_temp(&mut auth, dir.path());
        let file = root.join("gone.md");
        fs::write(&file, b"body").expect("write");

        let (service, _) = service_with_fake(
            auth,
            WatcherConfig {
                coalesce_window_ms: 10,
                debounce_ms: 15,
                event_queue_capacity: 100,
                batch_max_events: 64,
                emit_interval_ms: 10,
            },
        );
        service
            .start(StartFileWatchRequest {
                subscription_id: "open-del".into(),
                mode: WatchMode::Files,
                paths: vec![file.to_str().expect("utf8").to_string()],
            })
            .expect("start");

        {
            let mut ledger = service.ledger.lock().expect("ledger");
            let fp = fingerprint_file(&file).expect("fp");
            ledger.seed_last_hash(file.clone(), fp.content_hash, fp.byte_length);
        }

        fs::remove_file(&file).expect("rm");
        service.inject_raw(Event {
            kind: EventKind::Remove(RemoveKind::File),
            paths: vec![file.clone()],
            attrs: EventAttributes::new(),
        });

        thread::sleep(Duration::from_millis(80));
        flush_due_coalesce(
            &service.shared,
            &service.ledger,
            &service.path_auth,
            &service.config,
        );
        let reconciled = service.take_test_reconciled();
        let deleted = reconciled
            .iter()
            .flat_map(|b| b.events.iter())
            .any(|e| e.outcome == ReconcileOutcome::ExternallyDeleted);
        assert!(deleted, "expected externallyDeleted, got {reconciled:?}");
        let _ = service.stop("open-del");
    }
}
