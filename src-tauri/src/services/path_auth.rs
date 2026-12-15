use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::document::DiskFingerprint;
use crate::domain::errors::{AppError, AppErrorDto};
use crate::services::document_io::fingerprint_file;

pub const AUTHORIZED_ROOTS_FILE: &str = "authorized_roots.json";
pub const AUTHORIZED_ROOTS_SCHEMA_VERSION: u32 = 2;
const EPHEMERAL_GRANT_TTL_MS: u64 = 60_000;
const MAX_DOCUMENT_AUTHORITIES: usize = 16_384;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizedRootsStore {
    #[serde(default)]
    pub schema_version: u32,
    pub roots: Vec<String>,
}

impl Default for AuthorizedRootsStore {
    fn default() -> Self {
        Self {
            schema_version: AUTHORIZED_ROOTS_SCHEMA_VERSION,
            roots: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EphemeralGrantKind {
    TrustedPath,
    ReadFile,
    SaveLease,
}

#[derive(Debug, Clone)]
struct EphemeralGrant {
    canonical_path: PathBuf,
    kind: EphemeralGrantKind,
    operation: Option<String>,
    expires_at_ms: u64,
    target_identity: Option<(u64, u64)>,
    parent_identity: Option<(u64, u64)>,
    document_save_baseline: Option<DocumentSaveBaseline>,
}

/// Native-selected document destination state, never supplied by the renderer.
#[derive(Debug, Clone)]
pub enum DocumentSaveBaseline {
    Absent,
    Existing(DiskFingerprint),
}

#[derive(Debug, Clone)]
pub struct DocumentSaveLease {
    pub resolved: ResolvedPath,
    pub baseline: DocumentSaveBaseline,
}

/// Native-selected document continuation. The canonical pathname is exact;
/// parent identity prevents a renamed/replaced directory from inheriting access.
/// File identity may change through atomic saves and external replacements;
/// document writes continue to verify the expected disk fingerprint.
#[derive(Debug, Clone)]
struct DocumentAuthority {
    parent_identity: Option<(u64, u64)>,
}

/// Watcher-only snapshot keeps recursive workspace roots separate from exact
/// selected documents. An exact document never authorizes descendants.
#[derive(Debug, Clone)]
pub struct AuthorizedWatchScope {
    roots: Vec<PathBuf>,
    documents: HashSet<PathBuf>,
}

impl AuthorizedWatchScope {
    pub fn is_authorized(&self, path: &Path) -> bool {
        self.documents.contains(path)
            || self
                .roots
                .iter()
                .any(|root| is_path_within_root(path, root))
    }
}

#[derive(Debug, Clone)]
pub struct PathAuthService {
    roots: HashSet<PathBuf>,
    ephemeral_grants: HashMap<String, EphemeralGrant>,
    document_authorities: HashMap<PathBuf, DocumentAuthority>,
}

impl Default for PathAuthService {
    fn default() -> Self {
        Self::new()
    }
}

impl PathAuthService {
    pub fn new() -> Self {
        Self {
            roots: HashSet::new(),
            ephemeral_grants: HashMap::new(),
            document_authorities: HashMap::new(),
        }
    }

    pub fn from_store(store: AuthorizedRootsStore) -> Self {
        let mut service = Self::new();
        // V1 stored arbitrary renderer-minted roots without an authenticity proof.
        // Invalidate them rather than silently upgrading unproven authority.
        if store.schema_version != AUTHORIZED_ROOTS_SCHEMA_VERSION {
            return service;
        }
        for root in store.roots {
            if let Ok(canonical) = canonicalize_path(&root) {
                if let Ok(metadata) = fs::metadata(&canonical) {
                    if metadata.is_dir() && reject_special_file(&canonical, &metadata).is_ok() {
                        service.roots.insert(canonical);
                    }
                }
            }
        }
        service
    }

    pub fn grant_persistent_root(&mut self, path: &str) -> Result<String, AppError> {
        let canonical = canonicalize_existing_directory(path)?;
        self.roots.insert(canonical.clone());
        Ok(path_to_string(&canonical))
    }

    /// Record a path selected by a trusted native dialog/OS event. The ID is the
    /// only authority the renderer receives; the path remains in Rust memory.
    pub fn issue_trusted_path_grant(&mut self, path: &Path) -> Result<String, AppError> {
        let canonical = canonicalize_selected_path(path)?;
        let target_identity = metadata_identity(&canonical)?;
        Ok(self.insert_ephemeral_grant(
            canonical,
            EphemeralGrantKind::TrustedPath,
            None,
            target_identity,
            None,
            None,
        ))
    }

    pub fn issue_read_grant(&mut self, path: &Path) -> Result<String, AppError> {
        let canonical = canonicalize_existing_file(path)?;
        let target_identity = metadata_identity(&canonical)?;
        Ok(self.insert_ephemeral_grant(
            canonical,
            EphemeralGrantKind::ReadFile,
            None,
            target_identity,
            None,
            None,
        ))
    }

    pub fn issue_save_lease(&mut self, path: &Path, operation: &str) -> Result<String, AppError> {
        self.issue_save_lease_excluding(path, operation, None)
    }

    pub fn issue_save_lease_excluding(
        &mut self,
        path: &Path,
        operation: &str,
        forbidden_path: Option<&str>,
    ) -> Result<String, AppError> {
        validate_operation(operation)?;
        let canonical = canonicalize_save_destination(path)?;
        if let Some(forbidden_path) = forbidden_path {
            let forbidden = canonicalize_existing_file(Path::new(forbidden_path))?;
            if canonical == forbidden {
                return Err(AppError::InvalidPath);
            }
        }
        let target_identity = metadata_identity_if_present(&canonical)?;
        let parent_identity = canonical
            .parent()
            .ok_or(AppError::InvalidPath)
            .and_then(metadata_identity)?;
        let document_save_baseline = if operation == "document.saveAs" {
            Some(capture_document_save_baseline(&canonical)?)
        } else {
            None
        };
        Ok(self.insert_ephemeral_grant(
            canonical,
            EphemeralGrantKind::SaveLease,
            Some(operation.to_string()),
            target_identity,
            parent_identity,
            document_save_baseline,
        ))
    }

    pub fn consume_trusted_path_grant(&mut self, grant_id: &str) -> Result<ResolvedPath, AppError> {
        let grant = self.take_grant(grant_id, EphemeralGrantKind::TrustedPath, None)?;
        Ok(resolved_from_canonical(grant.canonical_path))
    }

    pub fn consume_read_grant(
        &mut self,
        path: &str,
        grant_id: &str,
    ) -> Result<ResolvedPath, AppError> {
        validate_path_input(path)?;
        let requested = canonicalize_existing_file(Path::new(path))?;
        let grant = self.take_grant(grant_id, EphemeralGrantKind::ReadFile, None)?;
        if grant.canonical_path != requested {
            return Err(AppError::OutsideAuthorizedScope);
        }
        Ok(resolved_from_canonical(grant.canonical_path))
    }

    pub fn consume_save_lease(
        &mut self,
        grant_id: &str,
        operation: &str,
    ) -> Result<ResolvedPath, AppError> {
        let grant = self.take_grant(grant_id, EphemeralGrantKind::SaveLease, Some(operation))?;
        Ok(resolved_from_canonical(grant.canonical_path))
    }

    pub fn consume_document_save_lease(
        &mut self,
        grant_id: &str,
    ) -> Result<DocumentSaveLease, AppError> {
        let grant = self.take_grant(
            grant_id,
            EphemeralGrantKind::SaveLease,
            Some("document.saveAs"),
        )?;
        let baseline = grant
            .document_save_baseline
            .ok_or(AppError::OutsideAuthorizedScope)?;
        Ok(DocumentSaveLease {
            resolved: resolved_from_canonical(grant.canonical_path),
            baseline,
        })
    }

    pub fn trusted_path(&mut self, grant_id: &str) -> Option<(PathBuf, bool)> {
        let grant = self.ephemeral_grants.get(grant_id)?.clone();
        if grant.expires_at_ms <= now_ms() {
            return None;
        }
        if Self::revalidate_grant(&grant).is_err() {
            self.ephemeral_grants.remove(grant_id);
            return None;
        }
        Some((grant.canonical_path.clone(), grant.canonical_path.is_dir()))
    }

    /// Drop a native selection that was declined or rejected before it can be
    /// presented to another operation. The renderer never receives the path.
    pub fn discard_trusted_path_grant(&mut self, grant_id: &str) {
        let _ = self.ephemeral_grants.remove(grant_id);
    }

    fn insert_ephemeral_grant(
        &mut self,
        canonical_path: PathBuf,
        kind: EphemeralGrantKind,
        operation: Option<String>,
        target_identity: Option<(u64, u64)>,
        parent_identity: Option<(u64, u64)>,
        document_save_baseline: Option<DocumentSaveBaseline>,
    ) -> String {
        self.prune_expired_grants();
        let grant_id = Uuid::new_v4().to_string();
        self.ephemeral_grants.insert(
            grant_id.clone(),
            EphemeralGrant {
                canonical_path,
                kind,
                operation,
                expires_at_ms: now_ms().saturating_add(EPHEMERAL_GRANT_TTL_MS),
                target_identity,
                parent_identity,
                document_save_baseline,
            },
        );
        grant_id
    }

    fn take_grant(
        &mut self,
        grant_id: &str,
        expected_kind: EphemeralGrantKind,
        expected_operation: Option<&str>,
    ) -> Result<EphemeralGrant, AppError> {
        self.prune_expired_grants();
        let grant = self
            .ephemeral_grants
            .remove(grant_id)
            .ok_or(AppError::OutsideAuthorizedScope)?;
        if grant.kind != expected_kind
            || grant.operation.as_deref() != expected_operation
            || grant.expires_at_ms <= now_ms()
        {
            return Err(AppError::OutsideAuthorizedScope);
        }
        Self::revalidate_grant(&grant)?;
        Ok(grant)
    }

    fn revalidate_grant(grant: &EphemeralGrant) -> Result<(), AppError> {
        match grant.kind {
            EphemeralGrantKind::TrustedPath | EphemeralGrantKind::ReadFile => {
                let current = canonicalize_selected_path(&grant.canonical_path)?;
                if current != grant.canonical_path
                    || metadata_identity(&current)? != grant.target_identity
                {
                    return Err(AppError::OutsideAuthorizedScope);
                }
                if grant.kind == EphemeralGrantKind::ReadFile && !current.is_file() {
                    return Err(AppError::InvalidPath);
                }
            }
            EphemeralGrantKind::SaveLease => {
                let parent = grant.canonical_path.parent().ok_or(AppError::InvalidPath)?;
                let current_parent = fs::canonicalize(parent).map_err(|_| AppError::InvalidPath)?;
                if current_parent != parent
                    || metadata_identity(&current_parent)? != grant.parent_identity
                {
                    return Err(AppError::OutsideAuthorizedScope);
                }
                let current = canonicalize_save_destination(&grant.canonical_path)?;
                if current != grant.canonical_path
                    || metadata_identity_if_present(&current)? != grant.target_identity
                {
                    return Err(AppError::OutsideAuthorizedScope);
                }
            }
        }
        Ok(())
    }

    fn prune_expired_grants(&mut self) {
        let now = now_ms();
        self.ephemeral_grants
            .retain(|_, grant| grant.expires_at_ms > now);
    }

    /// Test-only helper for seeding an in-memory authorization scope.
    #[cfg(test)]
    pub fn grant_persistent_root_for_internal_use(
        &mut self,
        path: &str,
    ) -> Result<String, AppError> {
        self.grant_persistent_root(path)
    }

    #[cfg(test)]
    pub fn grant_save_lease_for_internal_use(
        &mut self,
        path: &str,
        operation: &str,
    ) -> Result<String, AppError> {
        self.issue_save_lease(Path::new(path), operation)
    }

    pub fn consume_read_authorization(
        &mut self,
        path: &str,
        grant_id: Option<&str>,
    ) -> Result<ResolvedPath, AppError> {
        if let Some(grant_id) = grant_id {
            if path.trim().is_empty() {
                let resolved = self.consume_trusted_path_grant(grant_id)?;
                if !resolved.canonical.is_file() {
                    return Err(AppError::InvalidPath);
                }
                return Ok(resolved);
            }
            return self.consume_read_grant(path, grant_id);
        }
        self.resolve_authorized_path(path)
    }

    /// Rust-internal continuation after a successful native-granted document
    /// read or committed document Save As. Never exposed as a renderer command,
    /// never persisted, and never grants the containing directory.
    pub fn retain_document_authority(&mut self, selected: &Path) -> Result<(), AppError> {
        let canonical = canonicalize_existing_file(selected)?;
        if canonical != selected {
            return Err(AppError::OutsideAuthorizedScope);
        }
        if !self.document_authorities.contains_key(&canonical)
            && self.document_authorities.len() >= MAX_DOCUMENT_AUTHORITIES
        {
            return Err(AppError::Internal("document-authority-limit".into()));
        }
        let parent = canonical.parent().ok_or(AppError::InvalidPath)?;
        let authority = DocumentAuthority {
            parent_identity: metadata_identity(parent)?,
        };
        self.document_authorities.insert(canonical, authority);
        Ok(())
    }

    fn document_path_is_authorized(&self, canonical: &Path) -> bool {
        let Some(authority) = self.document_authorities.get(canonical) else {
            return false;
        };
        let Some(parent) = canonical.parent() else {
            return false;
        };
        if fs::canonicalize(parent).ok().as_deref() != Some(parent)
            || metadata_identity(parent).ok() != Some(authority.parent_identity)
        {
            return false;
        }
        match fs::symlink_metadata(canonical) {
            Ok(metadata) => metadata.is_file() && reject_special_file(canonical, &metadata).is_ok(),
            // The exact selected pathname can remain observable after removal;
            // explicit recreation still uses the document lifecycle/save gate.
            Err(error) => error.kind() == io::ErrorKind::NotFound,
        }
    }

    pub fn watch_scope(&self) -> AuthorizedWatchScope {
        AuthorizedWatchScope {
            roots: self
                .roots
                .iter()
                .filter_map(|root| fs::canonicalize(root).ok())
                .collect(),
            documents: self
                .document_authorities
                .keys()
                .filter(|path| self.document_path_is_authorized(path))
                .cloned()
                .collect(),
        }
    }

    fn path_is_authorized(&self, canonical: &Path) -> bool {
        self.document_path_is_authorized(canonical)
            || self
                .roots
                .iter()
                .any(|root| is_path_within_root(canonical, root))
    }

    pub fn is_authorized(&self, canonical_path: &Path) -> bool {
        self.path_is_authorized(canonical_path)
    }

    /// Resolve a persisted workspace path or a process-local exact document.
    /// Supports missing files when the parent directory is authorized.
    pub fn resolve_authorized_path(&self, path: &str) -> Result<ResolvedPath, AppError> {
        let canonical = canonicalize_for_access(path)?;
        if !self.path_is_authorized(&canonical) {
            return Err(AppError::OutsideAuthorizedScope);
        }
        validate_resolved_target(&canonical)?;
        Ok(resolved_from_canonical_with_display(canonical, path))
    }

    pub fn remove_authorized_root(&mut self, path: &str) -> Result<(), AppError> {
        let canonical = canonicalize_path(path)?;
        if self.roots.remove(&canonical) {
            return Ok(());
        }
        self.roots.retain(|root| root != &canonical);
        Ok(())
    }

    pub fn list_roots(&self) -> Vec<String> {
        let mut roots: Vec<String> = self
            .roots
            .iter()
            .filter_map(|path| path.to_str().map(str::to_string))
            .collect();
        roots.sort();
        roots
    }

    pub fn to_store(&self) -> AuthorizedRootsStore {
        AuthorizedRootsStore {
            schema_version: AUTHORIZED_ROOTS_SCHEMA_VERSION,
            roots: self
                .roots
                .iter()
                .filter_map(|path| path.to_str().map(str::to_string))
                .collect(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ResolvedPath {
    pub canonical: PathBuf,
    pub display: String,
}

pub fn validate_path_input(path: &str) -> Result<(), AppError> {
    if path.is_empty() || path.contains('\0') {
        return Err(AppError::InvalidPath);
    }
    let parsed = Path::new(path);
    for component in parsed.components() {
        if matches!(component, Component::ParentDir) {
            return Err(AppError::InvalidPath);
        }
    }
    Ok(())
}

pub fn canonicalize_path(path: &str) -> Result<PathBuf, AppError> {
    validate_path_input(path)?;
    let parsed = Path::new(path);
    if parsed.is_absolute() {
        fs::canonicalize(parsed).map_err(|_| AppError::InvalidPath)
    } else {
        let cwd = std::env::current_dir().map_err(|_| AppError::InvalidPath)?;
        fs::canonicalize(cwd.join(parsed)).map_err(|_| AppError::InvalidPath)
    }
}

fn canonicalize_existing_directory(path: &str) -> Result<PathBuf, AppError> {
    let canonical = canonicalize_path(path)?;
    let metadata = fs::metadata(&canonical).map_err(|error| map_io_error(&error, &canonical))?;
    if !metadata.is_dir() {
        return Err(AppError::InvalidPath);
    }
    reject_special_file(&canonical, &metadata)?;
    Ok(canonical)
}

fn canonicalize_existing_file(path: &Path) -> Result<PathBuf, AppError> {
    let path_string = path.to_str().ok_or(AppError::InvalidPath)?;
    let canonical = canonicalize_path(path_string)?;
    let metadata =
        fs::symlink_metadata(&canonical).map_err(|error| map_io_error(&error, &canonical))?;
    if !metadata.is_file() {
        return Err(AppError::InvalidPath);
    }
    reject_special_file(&canonical, &metadata)?;
    Ok(canonical)
}

fn canonicalize_selected_path(path: &Path) -> Result<PathBuf, AppError> {
    let path_string = path.to_str().ok_or(AppError::InvalidPath)?;
    let canonical = canonicalize_path(path_string)?;
    let metadata =
        fs::symlink_metadata(&canonical).map_err(|error| map_io_error(&error, &canonical))?;
    reject_special_file(&canonical, &metadata)?;
    Ok(canonical)
}

fn canonicalize_save_destination(path: &Path) -> Result<PathBuf, AppError> {
    let path_string = path.to_str().ok_or(AppError::InvalidPath)?;
    validate_path_input(path_string)?;
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|_| AppError::InvalidPath)?
            .join(path)
    };
    let file_name = absolute.file_name().ok_or(AppError::InvalidPath)?;
    let parent = absolute.parent().ok_or(AppError::InvalidPath)?;
    let parent_string = parent.to_str().ok_or(AppError::InvalidPath)?;
    let parent_canonical = canonicalize_existing_directory(parent_string)?;
    let candidate = parent_canonical.join(file_name);
    if candidate.exists() {
        let metadata =
            fs::symlink_metadata(&candidate).map_err(|error| map_io_error(&error, &candidate))?;
        reject_special_file(&candidate, &metadata)?;
        if !metadata.is_file() {
            return Err(AppError::InvalidPath);
        }
        return fs::canonicalize(&candidate).map_err(|_| AppError::InvalidPath);
    }
    Ok(candidate)
}

fn capture_document_save_baseline(path: &Path) -> Result<DocumentSaveBaseline, AppError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {
            fingerprint_file(path).map(DocumentSaveBaseline::Existing)
        }
        Ok(_) => Err(AppError::InvalidPath),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(DocumentSaveBaseline::Absent),
        Err(error) => Err(map_io_error(&error, path)),
    }
}

fn canonicalize_for_access(path: &str) -> Result<PathBuf, AppError> {
    validate_path_input(path)?;
    let parsed = Path::new(path);
    let absolute = if parsed.is_absolute() {
        parsed.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|_| AppError::InvalidPath)?
            .join(parsed)
    };
    if absolute.exists() {
        return canonicalize_path(path);
    }
    let file_name = absolute.file_name().ok_or(AppError::InvalidPath)?;
    let parent = absolute.parent().ok_or(AppError::InvalidPath)?;
    let parent_string = parent.to_str().ok_or(AppError::InvalidPath)?;
    Ok(canonicalize_existing_directory(parent_string)?.join(file_name))
}

fn metadata_identity(path: &Path) -> Result<Option<(u64, u64)>, AppError> {
    let metadata = fs::metadata(path).map_err(|error| map_io_error(&error, path))?;
    Ok(metadata_identity_from_metadata(&metadata))
}

fn metadata_identity_if_present(path: &Path) -> Result<Option<(u64, u64)>, AppError> {
    if path.exists() {
        metadata_identity(path)
    } else {
        Ok(None)
    }
}

#[cfg(unix)]
fn metadata_identity_from_metadata(metadata: &fs::Metadata) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    Some((metadata.dev(), metadata.ino()))
}

#[cfg(not(unix))]
fn metadata_identity_from_metadata(_metadata: &fs::Metadata) -> Option<(u64, u64)> {
    None
}

fn validate_resolved_target(canonical: &Path) -> Result<(), AppError> {
    if canonical.exists() {
        let metadata =
            fs::symlink_metadata(canonical).map_err(|error| map_io_error(&error, canonical))?;
        reject_special_file(canonical, &metadata)?;
    }
    Ok(())
}

fn resolved_from_canonical(canonical: PathBuf) -> ResolvedPath {
    let display = canonical
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| path_to_string(&canonical));
    ResolvedPath { canonical, display }
}

fn resolved_from_canonical_with_display(canonical: PathBuf, original: &str) -> ResolvedPath {
    ResolvedPath {
        canonical,
        display: display_path(original),
    }
}

fn validate_operation(operation: &str) -> Result<(), AppError> {
    if matches!(
        operation,
        "document.saveAs" | "previewMedia.write" | "export.html"
    ) {
        Ok(())
    } else {
        Err(AppError::InvalidPath)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| {
            duration.as_millis().try_into().unwrap_or(u64::MAX)
        })
}

pub fn is_path_within_root(path: &Path, root: &Path) -> bool {
    path.starts_with(root)
}

pub fn display_path(path: &str) -> String {
    Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| path.to_string())
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

fn reject_special_file(path: &Path, metadata: &fs::Metadata) -> Result<(), AppError> {
    // Symlinks: follow and require a normal file/dir target.
    // Windows junctions / directory reparse points: `is_symlink()` is often false;
    // `fs::canonicalize` still resolves the final path, and PathAuth containment is
    // checked on that canonical path (SEC-MEDIA-05-005 / SEC-P8-01-005). Junction
    // vs symlink behavioral parity is proven on Windows dual-runner (P10-06) — do
    // not assume Unix symlink_metadata covers junctions.
    if metadata.file_type().is_symlink() {
        let target = fs::canonicalize(path).map_err(|_| AppError::InvalidPath)?;
        let meta = fs::metadata(&target).map_err(|_| AppError::InvalidPath)?;
        if !(meta.is_file() || meta.is_dir()) {
            return Err(AppError::InvalidPath);
        }
    }
    let file_type = metadata.file_type();
    if file_type.is_dir() || file_type.is_file() {
        return Ok(());
    }
    Err(AppError::InvalidPath)
}

fn map_io_error(error: &io::Error, _path: &Path) -> AppError {
    match error.kind() {
        io::ErrorKind::NotFound => AppError::FileNotFound,
        io::ErrorKind::PermissionDenied => AppError::PermissionDenied,
        _ => AppError::ReadFailed,
    }
}

pub fn load_authorized_roots(path: &Path) -> Result<AuthorizedRootsStore, AppErrorDto> {
    if !path.exists() {
        return Ok(AuthorizedRootsStore::default());
    }
    let bytes = fs::read(path).map_err(|_| AppError::ReadFailed)?;
    serde_json::from_slice(&bytes).map_err(|_| AppError::InvalidSettings.into())
}

pub fn save_authorized_roots(path: &Path, store: &AuthorizedRootsStore) -> Result<(), AppErrorDto> {
    let parent = path.parent().ok_or(AppError::WriteFailed)?;
    fs::create_dir_all(parent).map_err(|_| AppError::WriteFailed)?;
    let serialized = serde_json::to_string_pretty(store).map_err(|_| AppError::WriteFailed)?;
    let temp = parent.join(format!(".authorized_roots.{}.tmp", unique_stamp()));
    fs::write(&temp, serialized).map_err(|_| AppError::WriteFailed)?;
    fs::rename(&temp, path).map_err(|error| {
        let _ = fs::remove_file(&temp);
        let _ = error;
        AppError::WriteFailed
    })?;
    Ok(())
}

fn unique_stamp() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| duration.as_nanos())
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic, clippy::assertions_on_constants)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-path-auth-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    #[test]
    fn rejects_parent_dir_traversal_in_input() {
        assert!(validate_path_input("../secret").is_err());
    }

    #[test]
    fn authorizes_and_contains_nested_paths() {
        let root = temp_dir("root");
        let nested = root.join("docs");
        fs::create_dir_all(&nested).expect("nested");
        let file = nested.join("note.md");
        fs::write(&file, "hello").expect("write");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize");

        let resolved = auth
            .resolve_authorized_path(&path_to_string(&file))
            .expect("resolve");
        assert!(resolved.canonical.ends_with("note.md"));
    }

    #[test]
    fn rejects_paths_outside_authorized_roots() {
        let root = temp_dir("allowed");
        let outside = temp_dir("outside");
        let file = outside.join("secret.md");
        fs::write(&file, "secret").expect("write");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize");

        assert!(auth
            .resolve_authorized_path(&path_to_string(&file))
            .is_err());
    }

    #[test]
    fn native_selected_document_can_save_twice_without_authorizing_parent_or_siblings() {
        use crate::domain::document::SaveDocumentRequest;
        use crate::services::atomic_save::{save_document_atomic, AtomicSaveTestHooks};
        use crate::services::document_io::{get_metadata, read_document};

        let dir = tempfile::tempdir().expect("temp");
        let file = dir.path().join("opened.md");
        let sibling = dir.path().join("private.md");
        fs::write(&file, "original\n").expect("write");
        fs::write(&sibling, "unselected\n").expect("sibling");
        let mut auth = PathAuthService::new();
        let grant = auth.issue_trusted_path_grant(&file).expect("native select");
        let resolved = auth
            .consume_read_authorization("", Some(&grant))
            .expect("read grant");
        let opened = read_document(&resolved).expect("document read");
        assert!(!auth.is_authorized(&resolved.canonical));
        // The successful native read command records this exact continuation.
        auth.retain_document_authority(&resolved.canonical)
            .expect("retain document");
        assert!(auth.consume_read_authorization("", Some(&grant)).is_err());

        let mut fingerprint = opened.fingerprint;
        for text in ["first preview edit\n", "second preview edit\n"] {
            let resolved = auth
                .resolve_authorized_path(file.to_str().expect("utf8"))
                .expect("exact save");
            let response = save_document_atomic(
                &resolved,
                &SaveDocumentRequest {
                    path: path_to_string(&resolved.canonical),
                    text: text.to_string(),
                    expected_fingerprint: Some(fingerprint),
                    encoding: opened.encoding.clone(),
                    line_ending: opened.line_ending.clone(),
                    had_final_newline: true,
                },
                &AtomicSaveTestHooks::default(),
            )
            .expect("atomic save");
            fingerprint = response.fingerprint;
            assert_eq!(fs::read_to_string(&file).expect("disk"), text);
            assert!(
                get_metadata(
                    &auth
                        .resolve_authorized_path(file.to_str().expect("utf8"))
                        .expect("metadata access")
                )
                .expect("metadata")
                .exists
            );
        }
        assert!(auth
            .resolve_authorized_path(sibling.to_str().expect("utf8"))
            .is_err());
        assert!(auth
            .resolve_authorized_path(dir.path().to_str().expect("utf8"))
            .is_err());
        assert!(auth
            .resolve_authorized_path(dir.path().join("new.md").to_str().expect("utf8"))
            .is_err());
        assert!(auth.list_roots().is_empty());
        assert!(auth.to_store().roots.is_empty());
        let restarted = PathAuthService::from_store(auth.to_store());
        assert!(restarted
            .resolve_authorized_path(file.to_str().expect("utf8"))
            .is_err());
    }

    #[test]
    fn workspace_read_does_not_convert_revocable_root_into_exact_document_authority() {
        let dir = tempfile::tempdir().expect("temp");
        let root = fs::canonicalize(dir.path()).expect("canonical root");
        let file = root.join("workspace.md");
        let separately_selected = root.join("native-selection.md");
        fs::write(&file, "workspace").expect("file");
        fs::write(&separately_selected, "native selection").expect("selected");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root(&path_to_string(&root))
            .expect("confirmed workspace");
        let resolved = auth
            .consume_read_authorization(&path_to_string(&file), None)
            .expect("workspace read authority");
        crate::services::document_io::read_document(&resolved).expect("read workspace");
        assert!(auth.document_authorities.is_empty());
        let grant = auth
            .issue_trusted_path_grant(&separately_selected)
            .expect("independent native selection");
        let selected = auth
            .consume_read_authorization("", Some(&grant))
            .expect("consume selection");
        crate::services::document_io::read_document(&selected).expect("read selection");
        auth.retain_document_authority(&selected.canonical)
            .expect("independent exact authority");

        auth.remove_authorized_root(&path_to_string(&root))
            .expect("revoke root");
        assert!(auth
            .resolve_authorized_path(&path_to_string(&file))
            .is_err());
        assert!(!auth.watch_scope().is_authorized(&file));
        assert!(auth
            .resolve_authorized_path(&path_to_string(&selected.canonical))
            .is_ok());
        assert!(auth.watch_scope().is_authorized(&selected.canonical));
        assert!(auth.list_roots().is_empty());
        assert!(auth.to_store().roots.is_empty());
    }

    #[test]
    fn committed_document_save_as_retains_only_its_exact_destination() {
        use crate::domain::document::{LineEnding, SupportedEncoding};
        use crate::services::atomic_save::{save_document_as_atomic, AtomicSaveTestHooks};
        let dir = tempfile::tempdir().expect("temp");
        let destination = dir.path().join("saved-as.md");
        let mut auth = PathAuthService::new();
        let lease = auth
            .issue_save_lease(&destination, "document.saveAs")
            .expect("lease");
        let save_lease = auth.consume_document_save_lease(&lease).expect("consume");
        let resolved = &save_lease.resolved;
        assert!(!auth.is_authorized(&resolved.canonical));
        let response = save_document_as_atomic(
            &save_lease,
            "Saved As\n",
            &SupportedEncoding::Utf8,
            &LineEnding::Lf,
            true,
            &AtomicSaveTestHooks::default(),
        )
        .expect("write");
        auth.retain_document_authority(&resolved.canonical)
            .expect("successful document continuation");
        assert!(auth
            .resolve_authorized_path(&response.canonical_path)
            .is_ok());
        assert!(auth.consume_save_lease(&lease, "document.saveAs").is_err());
        assert!(auth
            .resolve_authorized_path(dir.path().to_str().expect("utf8"))
            .is_err());
        assert!(auth
            .resolve_authorized_path(dir.path().join("other.md").to_str().expect("utf8"))
            .is_err());
        assert!(auth.to_store().roots.is_empty());
    }

    #[test]
    fn exact_document_authority_rejects_directory_replacement_and_descendants() {
        let dir = tempfile::tempdir().expect("temp");
        let file = fs::canonicalize(dir.path())
            .expect("canonical root")
            .join("note.md");
        fs::write(&file, "document").expect("write");
        let mut auth = PathAuthService::new();
        auth.retain_document_authority(&file)
            .expect("native continuation");
        let scope = auth.watch_scope();
        assert!(scope.is_authorized(&file));
        assert!(!scope.is_authorized(&file.join("child.md")));
        fs::remove_file(&file).expect("remove");
        fs::create_dir(&file).expect("replace with directory");
        fs::write(file.join("child.md"), "unselected").expect("child");
        assert!(!auth.is_authorized(&file));
        assert!(auth
            .resolve_authorized_path(file.to_str().expect("utf8"))
            .is_err());
        assert!(auth
            .resolve_authorized_path(file.join("child.md").to_str().expect("utf8"))
            .is_err());
        assert!(!auth.watch_scope().is_authorized(&file));
    }

    #[cfg(unix)]
    #[test]
    fn exact_document_authority_rejects_symlink_escape_and_replaced_parent() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().expect("temp");
        let parent = fs::canonicalize(dir.path())
            .expect("canonical root")
            .join("selected");
        fs::create_dir(&parent).expect("parent");
        let file = parent.join("note.md");
        let outside = dir.path().join("unselected.md");
        fs::write(&file, "selected").expect("write");
        fs::write(&outside, "outside").expect("outside");
        let mut auth = PathAuthService::new();
        auth.retain_document_authority(&file)
            .expect("native continuation");
        fs::remove_file(&file).expect("remove");
        symlink(&outside, &file).expect("symlink");
        assert!(auth
            .resolve_authorized_path(file.to_str().expect("utf8"))
            .is_err());
        assert!(!auth.watch_scope().is_authorized(&file));
        fs::rename(&parent, parent.with_file_name("old-selected")).expect("rename parent");
        fs::create_dir(&parent).expect("replacement parent");
        fs::write(&file, "other file").expect("new file");
        assert!(auth
            .resolve_authorized_path(file.to_str().expect("utf8"))
            .is_err());
        assert!(!auth.watch_scope().is_authorized(&file));
    }

    #[test]
    fn save_lease_is_exact_and_single_use() {
        let root = temp_dir("parent");
        let file = root.join("child.md");
        fs::write(&file, "x").expect("write");

        let mut auth = PathAuthService::new();
        let lease = auth
            .issue_save_lease(&file, "document.saveAs")
            .expect("issue lease");

        let file_canonical = canonicalize_path(&path_to_string(&file)).expect("canon");
        let resolved = auth
            .consume_save_lease(&lease, "document.saveAs")
            .expect("consume lease");
        assert_eq!(resolved.canonical, file_canonical);
        assert!(auth.consume_save_lease(&lease, "document.saveAs").is_err());
    }

    #[test]
    fn save_lease_supports_nonexistent_child_without_granting_parent() {
        let root = temp_dir("parent-missing");
        let missing = root.join("new-note.md");
        assert!(!missing.exists());

        let mut auth = PathAuthService::new();
        let lease = auth
            .issue_save_lease(&missing, "document.saveAs")
            .expect("issue lease of missing file");

        let root_canonical = canonicalize_path(&path_to_string(&root)).expect("root");
        let expected = root_canonical.join("new-note.md");
        let resolved = auth
            .consume_save_lease(&lease, "document.saveAs")
            .expect("consume lease");
        assert_eq!(resolved.canonical, expected);
        assert!(!auth.is_authorized(&expected));
        assert!(!resolved.canonical.exists());
    }

    #[cfg(unix)]
    #[test]
    fn read_grant_rejects_replaced_file_before_consume() {
        let root = temp_dir("read-replaced");
        let file = root.join("note.md");
        fs::write(&file, "original").expect("write");
        let mut auth = PathAuthService::new();
        let grant = auth.issue_read_grant(&file).expect("issue");
        fs::rename(&file, root.join("old.md")).expect("rename");
        fs::write(&file, "replacement").expect("replacement");
        assert!(auth
            .consume_read_grant(&path_to_string(&file), &grant)
            .is_err());
    }

    #[cfg(unix)]
    #[test]
    fn save_lease_rejects_replaced_parent_before_consume() {
        let root = temp_dir("save-parent-replaced");
        let child = root.join("new.md");
        let mut auth = PathAuthService::new();
        let lease = auth
            .issue_save_lease(&child, "document.saveAs")
            .expect("issue");
        let moved = root.with_file_name(format!(
            "{}-moved",
            root.file_name().expect("temp root name").to_string_lossy()
        ));
        fs::rename(&root, &moved).expect("rename parent");
        fs::create_dir_all(&root).expect("replacement parent");
        assert!(auth.consume_save_lease(&lease, "document.saveAs").is_err());
    }

    #[test]
    fn resolve_authorized_path_supports_missing_file_under_authorized_parent() {
        let root = temp_dir("resolve-missing");
        let missing = root.join("brand-new.md");
        assert!(!missing.exists());

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize root");

        let resolved = auth
            .resolve_authorized_path(&path_to_string(&missing))
            .expect("resolve missing under authorized parent");
        let root_canonical = canonicalize_path(&path_to_string(&root)).expect("root");
        assert_eq!(resolved.canonical, root_canonical.join("brand-new.md"));
        assert!(!resolved.canonical.exists());
    }

    #[test]
    fn persists_and_reloads_roots() {
        let dir = temp_dir("persist");
        let store_path = dir.join("roots.json");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&dir))
            .expect("authorize");
        let store = auth.to_store();
        save_authorized_roots(&store_path, &store).expect("save");
        let loaded = load_authorized_roots(&store_path).expect("load");
        let restored = PathAuthService::from_store(loaded);
        assert!(restored.is_authorized(&canonicalize_path(&path_to_string(&dir)).expect("canon")));
    }

    #[test]
    fn legacy_store_is_fail_closed() {
        let dir = temp_dir("legacy");
        let legacy = AuthorizedRootsStore {
            schema_version: 0,
            roots: vec![path_to_string(&dir)],
        };
        let restored = PathAuthService::from_store(legacy);
        assert!(!restored.is_authorized(&canonicalize_path(&path_to_string(&dir)).expect("canon")));
    }

    #[test]
    fn read_grant_is_exact_and_single_use() {
        let root = temp_dir("read-grant");
        let file = root.join("note.md");
        let sibling = root.join("sibling.md");
        fs::write(&file, "hello").expect("write");
        fs::write(&sibling, "sibling").expect("write");
        let mut auth = PathAuthService::new();
        let grant = auth.issue_read_grant(&file).expect("issue grant");
        assert!(auth
            .consume_read_grant(&path_to_string(&sibling), &grant)
            .is_err());
        // A mismatched attempt does not make the grant reusable for another path.
        assert!(auth
            .consume_read_grant(&path_to_string(&file), &grant)
            .is_err());
    }

    #[test]
    fn rejects_root_home_and_sibling_outside_selected_scope() {
        let root = temp_dir("scope-boundary");
        let sibling = temp_dir("scope-sibling");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize root");

        assert!(auth.resolve_authorized_path("/").is_err());
        if let Ok(home) = std::env::var("HOME") {
            if Path::new(&home).exists() {
                assert!(auth.resolve_authorized_path(&home).is_err());
            }
        }
        assert!(auth
            .resolve_authorized_path(&path_to_string(&sibling))
            .is_err());
    }

    #[test]
    fn save_lease_rejects_operation_mismatch_and_replay() {
        let root = temp_dir("lease-operation");
        let file = root.join("export.html");
        let mut auth = PathAuthService::new();
        let lease = auth
            .issue_save_lease(&file, "export.html")
            .expect("issue export lease");

        assert!(auth.consume_save_lease(&lease, "document.saveAs").is_err());
        assert!(auth.consume_save_lease(&lease, "export.html").is_err());
    }

    #[test]
    fn revoking_root_immediately_blocks_access() {
        let root = temp_dir("revoke");
        let file = root.join("note.md");
        fs::write(&file, "x").expect("write");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize root");
        auth.remove_authorized_root(&path_to_string(&root))
            .expect("revoke root");
        assert!(auth
            .resolve_authorized_path(&path_to_string(&file))
            .is_err());
    }

    #[test]
    fn expired_grant_is_pruned_and_cannot_be_replayed() {
        let root = temp_dir("expired");
        let file = root.join("note.md");
        fs::write(&file, "x").expect("write");
        let mut auth = PathAuthService::new();
        let grant = auth.issue_read_grant(&file).expect("issue grant");
        auth.ephemeral_grants
            .get_mut(&grant)
            .expect("grant exists")
            .expires_at_ms = 0;
        assert!(auth
            .consume_read_grant(&path_to_string(&file), &grant)
            .is_err());
        assert!(auth.trusted_path(&grant).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn symlink_escape_is_not_within_persisted_scope() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("symlink-root");
        let outside = temp_dir("symlink-outside");
        let target = outside.join("secret.md");
        let link = root.join("link.md");
        fs::write(&target, "secret").expect("write target");
        symlink(&target, &link).expect("create symlink");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize root");
        assert!(auth
            .resolve_authorized_path(&path_to_string(&link))
            .is_err());
    }
}
