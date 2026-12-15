use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager};

use crate::services::directory_enumeration::DirectoryListingService;
use crate::services::fingerprint_reconciler::SelfSaveLedger;
use crate::services::image_asset_write::ImageAssetRollbackAllowlist;
use crate::services::path_auth::{
    load_authorized_roots, save_authorized_roots, PathAuthService, AUTHORIZED_ROOTS_FILE,
};
use crate::services::recovery::RecoveryStore;
use crate::services::watcher::WatcherService;
use crate::services::workspace_file_index::WorkspaceFileIndexService;
use crate::services::workspace_search::WorkspaceSearchService;

pub struct AppState {
    pub path_auth: Arc<Mutex<PathAuthService>>,
    pub directory_listings: DirectoryListingService,
    pub workspace_search: Arc<WorkspaceSearchService>,
    pub workspace_file_index: Arc<WorkspaceFileIndexService>,
    pub self_save_ledger: Arc<Mutex<SelfSaveLedger>>,
    pub watcher: Arc<WatcherService>,
    pub recovery: Arc<Mutex<RecoveryStore>>,
    pub image_asset_rollback: Arc<Mutex<ImageAssetRollbackAllowlist>>,
}

impl AppState {
    pub fn new(app: &AppHandle) -> Result<Self, String> {
        let store_path = authorized_roots_path(app)?;
        let store = load_authorized_roots(&store_path).map_err(|error| error.message_key)?;
        let path_auth = Arc::new(Mutex::new(PathAuthService::from_store(store)));
        // Always rewrite the versioned store on startup. Legacy V1 roots are
        // intentionally discarded by `from_store` before this migration write.
        {
            let guard = path_auth
                .lock()
                .map_err(|_| "path auth lock poisoned".to_string())?;
            save_authorized_roots(&store_path, &guard.to_store())
                .map_err(|error| error.message_key)?;
        }
        let self_save_ledger = Arc::new(Mutex::new(SelfSaveLedger::new()));
        let watcher = Arc::new(WatcherService::new(
            Arc::clone(&path_auth),
            Arc::clone(&self_save_ledger),
        )?);
        let recovery_root = recovery_dir(app)?;
        let recovery = Arc::new(Mutex::new(
            RecoveryStore::new(recovery_root).map_err(|error| error.message_key().to_string())?,
        ));
        Ok(Self {
            path_auth,
            directory_listings: DirectoryListingService::default(),
            workspace_search: Arc::new(WorkspaceSearchService::default()),
            workspace_file_index: Arc::new(WorkspaceFileIndexService::default()),
            self_save_ledger,
            watcher,
            recovery,
            image_asset_rollback: Arc::new(Mutex::new(ImageAssetRollbackAllowlist::new())),
        })
    }

    pub fn persist_path_auth(&self, app: &AppHandle) -> Result<(), String> {
        let store_path = authorized_roots_path(app)?;
        let guard = self
            .path_auth
            .lock()
            .map_err(|_| "path auth lock poisoned".to_string())?;
        save_authorized_roots(&store_path, &guard.to_store()).map_err(|error| error.message_key)
    }
}

pub fn app_data_file(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join(file_name))
}

pub fn authorized_roots_path(app: &AppHandle) -> Result<PathBuf, String> {
    app_data_file(app, AUTHORIZED_ROOTS_FILE)
}

pub fn session_path(app: &AppHandle) -> Result<PathBuf, String> {
    app_data_file(app, crate::services::session_persistence::SESSION_FILE)
}

pub fn workspace_path(app: &AppHandle) -> Result<PathBuf, String> {
    app_data_file(app, crate::services::workspace_persistence::WORKSPACE_FILE)
}

pub fn recent_path(app: &AppHandle) -> Result<PathBuf, String> {
    app_data_file(app, crate::services::session_persistence::RECENT_FILE)
}

pub fn recovery_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("recovery");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    std::fs::create_dir_all(dir.join("blobs")).map_err(|error| error.to_string())?;
    Ok(dir)
}

pub fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

pub fn logs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app_data_dir(app)?.join("logs");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}
