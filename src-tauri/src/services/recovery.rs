use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::domain::errors::{AppError, AppErrorCode, AppErrorDto};
use crate::domain::recovery::{
    DeleteRecoverySnapshotRequest, ListRecoverySnapshotsRequest, ListRecoverySnapshotsResponse,
    OkResponse, ReadRecoverySnapshotRequest, RecoveryBlobChecksumPayload, RecoveryBlobDto,
    RecoveryBlobV1, RecoveryGeneration, RecoveryManifestEntryV1, RecoveryManifestV1,
    RecoverySnapshotSummaryDto, WriteRecoverySnapshotRequest, WriteRecoverySnapshotResponse,
    RECOVERY_RETENTION_DAYS_MAX, RECOVERY_RETENTION_DAYS_MIN, RECOVERY_SCHEMA_VERSION,
    RECOVERY_SOLE_RECENT_MS, RECOVERY_TOTAL_BUDGET_BYTES,
};
use crate::services::document_io::HARD_MAX_BYTES;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecoveryFailStage {
    AfterBlobTempWrite,
    BeforeBlobRename,
    AfterBlobRenameBeforeManifest,
    BeforeManifestRename,
    CleanupDeleteBlob,
}

#[derive(Debug, Clone, Default)]
pub struct RecoveryTestHooks {
    pub fail_stage: Option<RecoveryFailStage>,
}

pub struct RecoveryStore {
    root: PathBuf,
    hooks: RecoveryTestHooks,
    budget_bytes: u64,
}

impl RecoveryStore {
    pub fn new(root: PathBuf) -> Result<Self, AppError> {
        ensure_layout(&root)?;
        Ok(Self {
            root,
            hooks: RecoveryTestHooks::default(),
            budget_bytes: RECOVERY_TOTAL_BUDGET_BYTES,
        })
    }

    #[cfg(test)]
    pub fn with_hooks(root: PathBuf, hooks: RecoveryTestHooks) -> Result<Self, AppError> {
        ensure_layout(&root)?;
        Ok(Self {
            root,
            hooks,
            budget_bytes: RECOVERY_TOTAL_BUDGET_BYTES,
        })
    }

    #[cfg(test)]
    pub fn set_hooks(&mut self, hooks: RecoveryTestHooks) {
        self.hooks = hooks;
    }

    #[cfg(test)]
    pub fn set_budget_bytes(&mut self, budget_bytes: u64) {
        self.budget_bytes = budget_bytes;
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn write_snapshot(
        &mut self,
        request: &WriteRecoverySnapshotRequest,
    ) -> Result<WriteRecoverySnapshotResponse, AppErrorDto> {
        validate_write_request(request)?;
        let retention_days = clamp_retention_days(request.retention_days)?;
        let snapshot_id = Uuid::new_v4().to_string();
        let captured_at_ms = now_ms();
        let text_bytes = request.text.as_bytes();
        let content_hash = sha256_hex(text_bytes);
        let byte_length = text_bytes.len() as u64;

        let checksum_payload = RecoveryBlobChecksumPayload {
            schema_version: RECOVERY_SCHEMA_VERSION,
            snapshot_id: &snapshot_id,
            document_id: &request.document_id,
            display_name: &request.display_name,
            canonical_path: request.canonical_path.as_deref(),
            revision: request.revision,
            captured_at_ms,
            encoding: &request.encoding,
            line_ending: &request.line_ending,
            had_final_newline: request.had_final_newline,
            base_content_hash: request.base_content_hash.as_deref(),
            content_hash: &content_hash,
            text: &request.text,
        };
        let checksum = blob_checksum(&checksum_payload);

        let blob = RecoveryBlobV1 {
            schema_version: RECOVERY_SCHEMA_VERSION,
            snapshot_id: snapshot_id.clone(),
            document_id: request.document_id.clone(),
            display_name: request.display_name.clone(),
            canonical_path: request.canonical_path.clone(),
            revision: request.revision,
            captured_at_ms,
            encoding: request.encoding.clone(),
            line_ending: request.line_ending.clone(),
            had_final_newline: request.had_final_newline,
            base_content_hash: request.base_content_hash.clone(),
            content_hash: content_hash.clone(),
            text: request.text.clone(),
            checksum: checksum.clone(),
        };

        let blob_bytes = serde_json::to_vec(&blob).map_err(|_| recovery_unavailable_io())?;
        let blob_path = self.blob_path(&snapshot_id);
        self.write_blob_atomic(&blob_path, &blob_bytes)?;

        if matches!(
            self.hooks.fail_stage,
            Some(RecoveryFailStage::AfterBlobRenameBeforeManifest)
        ) {
            return Err(recovery_unavailable_io());
        }

        let mut manifest = self.load_manifest()?;
        let covered_before = documents_with_current(&manifest);
        let mut pending_blob_deletes = apply_generation_demote(&mut manifest, &request.document_id);

        let entry = RecoveryManifestEntryV1 {
            snapshot_id: snapshot_id.clone(),
            document_id: request.document_id.clone(),
            display_name: request.display_name.clone(),
            canonical_path: request.canonical_path.clone(),
            revision: request.revision,
            captured_at_ms,
            content_hash: content_hash.clone(),
            byte_length,
            encoding: request.encoding.clone(),
            line_ending: request.line_ending.clone(),
            had_final_newline: request.had_final_newline,
            base_content_hash: request.base_content_hash.clone(),
            generation: RecoveryGeneration::Current,
            blob_checksum: checksum,
        };
        manifest.entries.push(entry);

        let gc_deletes = run_gc(
            &mut manifest,
            &self.blobs_dir(),
            retention_days,
            captured_at_ms,
            Some(&snapshot_id),
            self.budget_bytes,
        )?;
        pending_blob_deletes.extend(gc_deletes);

        let deleted_document_ids = documents_losing_current_coverage(
            &covered_before,
            &manifest,
            Some(&request.document_id),
        );

        manifest.total_blob_bytes = sum_referenced_blob_bytes(&manifest, &self.blobs_dir());
        manifest.updated_at_ms = captured_at_ms;
        self.write_manifest_atomic(&manifest)?;
        // Blobs deleted only after durable manifest commit (H1).
        best_effort_delete_blobs(&self.blobs_dir(), &pending_blob_deletes);
        sweep_unreferenced_blobs(&manifest, &self.blobs_dir());

        Ok(WriteRecoverySnapshotResponse {
            snapshot_id,
            content_hash,
            captured_at_ms,
            generation: RecoveryGeneration::Current,
            total_blob_bytes: manifest.total_blob_bytes,
            deleted_document_ids,
        })
    }

    pub fn list_snapshots(
        &mut self,
        request: &ListRecoverySnapshotsRequest,
    ) -> Result<ListRecoverySnapshotsResponse, AppErrorDto> {
        let retention_days = clamp_retention_days(request.retention_days)?;
        let now = now_ms();
        let mut manifest = self.load_manifest()?;
        let covered_before = documents_with_current(&manifest);
        let pending_blob_deletes = run_gc(
            &mut manifest,
            &self.blobs_dir(),
            retention_days,
            now,
            None,
            self.budget_bytes,
        )?;
        let deleted_document_ids =
            documents_losing_current_coverage(&covered_before, &manifest, None);

        manifest.total_blob_bytes = sum_referenced_blob_bytes(&manifest, &self.blobs_dir());
        manifest.updated_at_ms = now;
        self.write_manifest_atomic(&manifest)?;
        best_effort_delete_blobs(&self.blobs_dir(), &pending_blob_deletes);
        sweep_unreferenced_blobs(&manifest, &self.blobs_dir());

        let snapshots: Vec<RecoverySnapshotSummaryDto> = manifest
            .entries
            .iter()
            .filter(|entry| {
                request
                    .document_id
                    .as_ref()
                    .is_none_or(|id| &entry.document_id == id)
            })
            .map(RecoverySnapshotSummaryDto::from)
            .collect();
        Ok(ListRecoverySnapshotsResponse {
            snapshots,
            deleted_document_ids,
        })
    }

    pub fn read_snapshot(
        &mut self,
        request: &ReadRecoverySnapshotRequest,
    ) -> Result<RecoveryBlobDto, AppErrorDto> {
        if request.snapshot_id.trim().is_empty() || Uuid::parse_str(&request.snapshot_id).is_err() {
            return Err(AppError::InvalidSettings.into());
        }
        let mut manifest = self.load_manifest()?;
        let Some(index) = manifest
            .entries
            .iter()
            .position(|entry| entry.snapshot_id == request.snapshot_id)
        else {
            return Err(AppError::FileNotFound.into());
        };

        match self.read_and_verify_blob(&request.snapshot_id) {
            Ok(blob) => Ok(blob.into()),
            Err(_) => {
                quarantine_blob(&self.blobs_dir(), &request.snapshot_id);
                manifest.entries.remove(index);
                manifest.total_blob_bytes = sum_referenced_blob_bytes(&manifest, &self.blobs_dir());
                manifest.updated_at_ms = now_ms();
                let _ = self.write_manifest_atomic(&manifest);
                Err(recovery_unavailable_corruption())
            }
        }
    }

    pub fn delete_snapshot(
        &mut self,
        request: &DeleteRecoverySnapshotRequest,
    ) -> Result<OkResponse, AppErrorDto> {
        let by_snapshot = request
            .snapshot_id
            .as_ref()
            .filter(|value| !value.trim().is_empty());
        let by_document = request
            .document_id
            .as_ref()
            .filter(|value| !value.trim().is_empty());
        match (by_snapshot, by_document) {
            (Some(snapshot_id), None) => {
                if Uuid::parse_str(snapshot_id).is_err() {
                    return Err(AppError::InvalidSettings.into());
                }
                self.delete_by_snapshot_id(snapshot_id)?;
            }
            (None, Some(document_id)) => {
                self.delete_by_document_id(document_id)?;
            }
            _ => return Err(AppError::InvalidSettings.into()),
        }
        Ok(OkResponse { ok: true })
    }

    pub fn clear_all(&mut self) -> Result<OkResponse, AppErrorDto> {
        let blobs = self.blobs_dir();
        if blobs.exists() {
            for entry in fs::read_dir(&blobs).map_err(|_| recovery_unavailable_io())? {
                let entry = entry.map_err(|_| recovery_unavailable_io())?;
                let path = entry.path();
                if path.is_file() {
                    delete_blob_file(&path, &self.hooks)?;
                }
            }
        }
        let manifest_path = self.manifest_path();
        if manifest_path.exists() {
            fs::remove_file(&manifest_path).map_err(|_| recovery_unavailable_io())?;
        }
        ensure_layout(&self.root).map_err(|_| recovery_unavailable_io())?;
        let empty = RecoveryManifestV1::empty(now_ms());
        self.write_manifest_atomic(&empty)?;
        Ok(OkResponse { ok: true })
    }

    fn delete_by_snapshot_id(&mut self, snapshot_id: &str) -> Result<(), AppErrorDto> {
        let mut manifest = self.load_manifest()?;
        let before = manifest.entries.len();
        manifest
            .entries
            .retain(|entry| entry.snapshot_id != snapshot_id);
        if manifest.entries.len() == before {
            return Ok(());
        }
        delete_blob_file(&self.blob_path(snapshot_id), &self.hooks)?;
        manifest.total_blob_bytes = sum_referenced_blob_bytes(&manifest, &self.blobs_dir());
        manifest.updated_at_ms = now_ms();
        self.write_manifest_atomic(&manifest)
    }

    fn delete_by_document_id(&mut self, document_id: &str) -> Result<(), AppErrorDto> {
        let mut manifest = self.load_manifest()?;
        let to_delete: Vec<String> = manifest
            .entries
            .iter()
            .filter(|entry| entry.document_id == document_id)
            .map(|entry| entry.snapshot_id.clone())
            .collect();
        manifest
            .entries
            .retain(|entry| entry.document_id != document_id);
        for snapshot_id in to_delete {
            delete_blob_file(&self.blob_path(&snapshot_id), &self.hooks)?;
        }
        manifest.total_blob_bytes = sum_referenced_blob_bytes(&manifest, &self.blobs_dir());
        manifest.updated_at_ms = now_ms();
        self.write_manifest_atomic(&manifest)
    }

    fn write_blob_atomic(&self, destination: &Path, bytes: &[u8]) -> Result<(), AppErrorDto> {
        let parent = destination.parent().ok_or_else(recovery_unavailable_io)?;
        fs::create_dir_all(parent).map_err(|_| recovery_unavailable_io())?;
        let stamp = unique_stamp();
        let file_name = destination
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("blob");
        let temp_path = parent.join(format!(".{file_name}.{stamp}.tmp"));
        write_temp_file(&temp_path, bytes)?;
        if matches!(
            self.hooks.fail_stage,
            Some(RecoveryFailStage::AfterBlobTempWrite)
        ) {
            let _ = fs::remove_file(&temp_path);
            return Err(recovery_unavailable_io());
        }
        if matches!(
            self.hooks.fail_stage,
            Some(RecoveryFailStage::BeforeBlobRename)
        ) {
            let _ = fs::remove_file(&temp_path);
            return Err(recovery_unavailable_io());
        }
        replace_file(&temp_path, destination)?;
        Ok(())
    }

    fn write_manifest_atomic(&self, manifest: &RecoveryManifestV1) -> Result<(), AppErrorDto> {
        let destination = self.manifest_path();
        let bytes = serde_json::to_vec_pretty(manifest).map_err(|_| recovery_unavailable_io())?;
        let stamp = unique_stamp();
        let temp_path = self.root.join(format!("manifest.{stamp}.tmp"));
        write_temp_file(&temp_path, &bytes)?;
        if matches!(
            self.hooks.fail_stage,
            Some(RecoveryFailStage::BeforeManifestRename)
        ) {
            let _ = fs::remove_file(&temp_path);
            return Err(recovery_unavailable_io());
        }
        replace_file(&temp_path, &destination)?;
        Ok(())
    }

    fn load_manifest(&self) -> Result<RecoveryManifestV1, AppErrorDto> {
        let path = self.manifest_path();
        if !path.exists() {
            return Ok(RecoveryManifestV1::empty(now_ms()));
        }
        match fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice::<RecoveryManifestV1>(&bytes) {
                Ok(manifest) if manifest.schema_version == RECOVERY_SCHEMA_VERSION => Ok(manifest),
                _ => {
                    quarantine_path(&path);
                    Ok(RecoveryManifestV1::empty(now_ms()))
                }
            },
            Err(_) => {
                quarantine_path(&path);
                Ok(RecoveryManifestV1::empty(now_ms()))
            }
        }
    }

    fn read_and_verify_blob(&self, snapshot_id: &str) -> Result<RecoveryBlobV1, AppErrorDto> {
        let path = self.blob_path(snapshot_id);
        let bytes = fs::read(&path).map_err(|_| recovery_unavailable_io())?;
        let blob: RecoveryBlobV1 =
            serde_json::from_slice(&bytes).map_err(|_| recovery_unavailable_corruption())?;
        let payload = RecoveryBlobChecksumPayload {
            schema_version: blob.schema_version,
            snapshot_id: &blob.snapshot_id,
            document_id: &blob.document_id,
            display_name: &blob.display_name,
            canonical_path: blob.canonical_path.as_deref(),
            revision: blob.revision,
            captured_at_ms: blob.captured_at_ms,
            encoding: &blob.encoding,
            line_ending: &blob.line_ending,
            had_final_newline: blob.had_final_newline,
            base_content_hash: blob.base_content_hash.as_deref(),
            content_hash: &blob.content_hash,
            text: &blob.text,
        };
        let expected = blob_checksum(&payload);
        if expected != blob.checksum {
            return Err(recovery_unavailable_corruption());
        }
        Ok(blob)
    }

    fn manifest_path(&self) -> PathBuf {
        self.root.join("manifest.json")
    }

    fn blobs_dir(&self) -> PathBuf {
        self.root.join("blobs")
    }

    fn blob_path(&self, snapshot_id: &str) -> PathBuf {
        self.blobs_dir().join(format!("{snapshot_id}.json"))
    }
}

/// Single source of truth for blob integrity hashing (D2.3).
pub fn blob_checksum(payload: &RecoveryBlobChecksumPayload<'_>) -> String {
    let bytes = serde_json::to_vec(payload).unwrap_or_default();
    sha256_hex(&bytes)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex::encode(digest)
}

fn ensure_layout(root: &Path) -> Result<(), AppError> {
    fs::create_dir_all(root).map_err(|_| AppError::WriteFailed)?;
    fs::create_dir_all(root.join("blobs")).map_err(|_| AppError::WriteFailed)?;
    Ok(())
}

fn validate_write_request(request: &WriteRecoverySnapshotRequest) -> Result<(), AppErrorDto> {
    if request.document_id.trim().is_empty() {
        return Err(AppError::InvalidSettings.into());
    }
    if request.display_name.trim().is_empty() {
        return Err(AppError::InvalidSettings.into());
    }
    if request.text.len() as u64 > HARD_MAX_BYTES {
        return Err(AppError::WriteFailed.into());
    }
    Ok(())
}

fn clamp_retention_days(days: u32) -> Result<u32, AppErrorDto> {
    if days == 0 {
        return Err(AppError::InvalidSettings.into());
    }
    Ok(days.clamp(RECOVERY_RETENTION_DAYS_MIN, RECOVERY_RETENTION_DAYS_MAX))
}

/// Demote existing `current` → `previous` and drop older `previous`.
/// Returns blob snapshot IDs to delete **after** the manifest is committed.
fn apply_generation_demote(manifest: &mut RecoveryManifestV1, document_id: &str) -> Vec<String> {
    let mut to_delete: Vec<String> = Vec::new();
    for entry in &mut manifest.entries {
        if entry.document_id != document_id {
            continue;
        }
        match entry.generation {
            RecoveryGeneration::Previous => {
                to_delete.push(entry.snapshot_id.clone());
            }
            RecoveryGeneration::Current => {
                entry.generation = RecoveryGeneration::Previous;
            }
        }
    }
    manifest
        .entries
        .retain(|entry| !to_delete.contains(&entry.snapshot_id));
    to_delete
}

/// GC retention/budget in memory only. Returns blob IDs to delete after manifest commit.
fn run_gc(
    manifest: &mut RecoveryManifestV1,
    blobs_dir: &Path,
    retention_days: u32,
    now_ms: u64,
    protect_snapshot_id: Option<&str>,
    budget_bytes: u64,
) -> Result<Vec<String>, AppErrorDto> {
    let mut pending: Vec<String> = Vec::new();

    let retention_cutoff = now_ms.saturating_sub(u64::from(retention_days) * 86_400_000);
    let expired: Vec<String> = manifest
        .entries
        .iter()
        .filter(|entry| entry.captured_at_ms < retention_cutoff)
        .filter(|entry| protect_snapshot_id != Some(entry.snapshot_id.as_str()))
        .map(|entry| entry.snapshot_id.clone())
        .collect();
    pending.extend(remove_entries_from_manifest(manifest, &expired));

    while sum_referenced_blob_bytes(manifest, blobs_dir) > budget_bytes {
        if let Some(victim) = pick_previous_oldest(manifest, protect_snapshot_id) {
            pending.extend(remove_entries_from_manifest(manifest, &[victim]));
            continue;
        }
        if let Some(victim) = pick_current_oldest_for_budget(manifest, now_ms, protect_snapshot_id)?
        {
            pending.extend(remove_entries_from_manifest(manifest, &[victim]));
            continue;
        }
        return Err(recovery_unavailable_budget());
    }
    Ok(pending)
}

fn documents_with_current(manifest: &RecoveryManifestV1) -> std::collections::HashSet<String> {
    manifest
        .entries
        .iter()
        .filter(|entry| entry.generation == RecoveryGeneration::Current)
        .map(|entry| entry.document_id.clone())
        .collect()
}

fn documents_losing_current_coverage(
    covered_before: &std::collections::HashSet<String>,
    after: &RecoveryManifestV1,
    exclude_document_id: Option<&str>,
) -> Vec<String> {
    let covered_after = documents_with_current(after);
    let mut lost: Vec<String> = covered_before
        .iter()
        .filter(|id| !covered_after.contains(*id))
        .filter(|id| exclude_document_id != Some(id.as_str()))
        .cloned()
        .collect();
    lost.sort();
    lost.dedup();
    lost
}

fn best_effort_delete_blobs(blobs_dir: &Path, snapshot_ids: &[String]) {
    for snapshot_id in snapshot_ids {
        let path = blobs_dir.join(format!("{snapshot_id}.json"));
        let _ = fs::remove_file(path);
    }
}

fn sweep_unreferenced_blobs(manifest: &RecoveryManifestV1, blobs_dir: &Path) {
    let referenced: std::collections::HashSet<&str> = manifest
        .entries
        .iter()
        .map(|entry| entry.snapshot_id.as_str())
        .collect();
    let Ok(entries) = fs::read_dir(blobs_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        if stem.starts_with('.') {
            continue;
        }
        if !referenced.contains(stem) {
            let _ = fs::remove_file(path);
        }
    }
}

fn pick_previous_oldest(
    manifest: &RecoveryManifestV1,
    protect_snapshot_id: Option<&str>,
) -> Option<String> {
    manifest
        .entries
        .iter()
        .filter(|entry| entry.generation == RecoveryGeneration::Previous)
        .filter(|entry| protect_snapshot_id != Some(entry.snapshot_id.as_str()))
        .min_by_key(|entry| entry.captured_at_ms)
        .map(|entry| entry.snapshot_id.clone())
}

fn pick_current_oldest_for_budget(
    manifest: &RecoveryManifestV1,
    now_ms: u64,
    protect_snapshot_id: Option<&str>,
) -> Result<Option<String>, AppErrorDto> {
    let mut candidates: Vec<&RecoveryManifestEntryV1> = manifest
        .entries
        .iter()
        .filter(|entry| entry.generation == RecoveryGeneration::Current)
        .filter(|entry| protect_snapshot_id != Some(entry.snapshot_id.as_str()))
        .collect();
    candidates.sort_by_key(|entry| entry.captured_at_ms);

    let Some(entry) = candidates.first() else {
        return Ok(None);
    };
    let has_previous = manifest.entries.iter().any(|other| {
        other.document_id == entry.document_id && other.generation == RecoveryGeneration::Previous
    });
    let recent = now_ms.saturating_sub(entry.captured_at_ms) < RECOVERY_SOLE_RECENT_MS;
    if !has_previous && recent {
        return Err(recovery_unavailable_budget());
    }
    Ok(Some(entry.snapshot_id.clone()))
}

fn remove_entries_from_manifest(
    manifest: &mut RecoveryManifestV1,
    snapshot_ids: &[String],
) -> Vec<String> {
    let mut removed = Vec::new();
    for snapshot_id in snapshot_ids {
        let before = manifest.entries.len();
        manifest
            .entries
            .retain(|entry| entry.snapshot_id != *snapshot_id);
        if manifest.entries.len() < before {
            removed.push(snapshot_id.clone());
        }
    }
    removed
}

fn sum_referenced_blob_bytes(manifest: &RecoveryManifestV1, blobs_dir: &Path) -> u64 {
    manifest.entries.iter().fold(0_u64, |acc, entry| {
        let path = blobs_dir.join(format!("{}.json", entry.snapshot_id));
        let len = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
        acc.saturating_add(len)
    })
}

fn delete_blob_file(path: &Path, hooks: &RecoveryTestHooks) -> Result<(), AppErrorDto> {
    if matches!(hooks.fail_stage, Some(RecoveryFailStage::CleanupDeleteBlob)) {
        return Err(recovery_unavailable_io());
    }
    if path.exists() {
        fs::remove_file(path).map_err(|_| recovery_unavailable_io())?;
    }
    Ok(())
}

fn write_temp_file(path: &Path, bytes: &[u8]) -> Result<(), AppErrorDto> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|_| recovery_unavailable_io())?;
    file.write_all(bytes)
        .map_err(|_| recovery_unavailable_io())?;
    file.flush().map_err(|_| recovery_unavailable_io())?;
    file.sync_all().map_err(|_| recovery_unavailable_io())?;
    Ok(())
}

fn replace_file(temp_path: &Path, destination: &Path) -> Result<(), AppErrorDto> {
    #[cfg(unix)]
    {
        fs::rename(temp_path, destination).map_err(|_| recovery_unavailable_io())?;
    }
    #[cfg(windows)]
    {
        if destination.exists() {
            fs::remove_file(destination).map_err(|_| recovery_unavailable_io())?;
        }
        fs::rename(temp_path, destination).map_err(|_| recovery_unavailable_io())?;
    }
    if let Some(parent) = destination.parent() {
        if let Ok(dir) = File::open(parent) {
            let _ = dir.sync_all();
        }
    }
    Ok(())
}

fn quarantine_path(path: &Path) {
    let stamp = unique_stamp();
    let corrupt = path.with_file_name(format!(
        "{}.corrupt.{stamp}",
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("manifest.json")
    ));
    let _ = fs::rename(path, corrupt);
}

fn quarantine_blob(blobs_dir: &Path, snapshot_id: &str) {
    let path = blobs_dir.join(format!("{snapshot_id}.json"));
    quarantine_path(&path);
}

fn unique_stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_nanos())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis() as u64)
}

fn recovery_unavailable_io() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::RecoveryUnavailable,
        message_key: "errors.recoveryUnavailable".to_string(),
        safe_details: Some(std::collections::HashMap::from([(
            "reason".to_string(),
            serde_json::Value::String("io".to_string()),
        )])),
        retryable: true,
        cause_id: None,
    }
}

fn recovery_unavailable_corruption() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::RecoveryUnavailable,
        message_key: "errors.recoveryUnavailable".to_string(),
        safe_details: Some(std::collections::HashMap::from([(
            "reason".to_string(),
            serde_json::Value::String("corruption".to_string()),
        )])),
        retryable: true,
        cause_id: None,
    }
}

fn recovery_unavailable_budget() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::RecoveryUnavailable,
        message_key: "errors.recoveryUnavailable".to_string(),
        safe_details: Some(std::collections::HashMap::from([
            (
                "reason".to_string(),
                serde_json::Value::String("budget".to_string()),
            ),
            (
                "wouldDeleteRecentSole".to_string(),
                serde_json::Value::Bool(true),
            ),
        ])),
        retryable: true,
        cause_id: None,
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use crate::domain::document::{LineEnding, SupportedEncoding};
    use std::sync::{Arc, Mutex};
    use std::thread;

    fn sample_request(document_id: &str, text: &str) -> WriteRecoverySnapshotRequest {
        WriteRecoverySnapshotRequest {
            document_id: document_id.to_string(),
            display_name: "note.md".to_string(),
            canonical_path: Some("/tmp/note.md".to_string()),
            revision: 1,
            text: text.to_string(),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: true,
            base_content_hash: None,
            retention_days: 14,
        }
    }

    fn temp_store(hooks: RecoveryTestHooks) -> (tempfile::TempDir, RecoveryStore) {
        let dir = tempfile::tempdir().unwrap();
        let store = RecoveryStore::with_hooks(dir.path().to_path_buf(), hooks).unwrap();
        (dir, store)
    }

    #[test]
    fn write_creates_blob_and_manifest_without_touching_original() {
        let original = tempfile::NamedTempFile::new().unwrap();
        let original_bytes = b"original-on-disk";
        std::fs::write(original.path(), original_bytes).unwrap();
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        let response = store
            .write_snapshot(&sample_request("doc-1", "dirty text"))
            .unwrap();
        assert!(!response.snapshot_id.is_empty());
        assert!(store.blob_path(&response.snapshot_id).exists());
        assert!(store.manifest_path().exists());
        assert_eq!(
            std::fs::read(original.path()).unwrap(),
            original_bytes.as_slice()
        );
    }

    #[test]
    fn blob_checksum_mismatch_quarantines_on_read() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        let response = store
            .write_snapshot(&sample_request("doc-1", "hello"))
            .unwrap();
        let path = store.blob_path(&response.snapshot_id);
        let mut blob: RecoveryBlobV1 =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        blob.checksum = "deadbeef".to_string();
        std::fs::write(&path, serde_json::to_vec(&blob).unwrap()).unwrap();

        let err = store
            .read_snapshot(&ReadRecoverySnapshotRequest {
                snapshot_id: response.snapshot_id.clone(),
            })
            .unwrap_err();
        assert_eq!(err.code, AppErrorCode::RecoveryUnavailable);
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: None,
                retention_days: 14,
            })
            .unwrap();
        assert!(list.snapshots.is_empty());
    }

    #[test]
    fn fail_after_blob_temp_write_leaves_no_manifest_entry() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        {
            let mut store = RecoveryStore::with_hooks(
                root.clone(),
                RecoveryTestHooks {
                    fail_stage: Some(RecoveryFailStage::AfterBlobTempWrite),
                },
            )
            .unwrap();
            let err = store
                .write_snapshot(&sample_request("doc-1", "x"))
                .unwrap_err();
            assert_eq!(err.code, AppErrorCode::RecoveryUnavailable);
        }
        // A1: reopen after mid-write fail — no protected claim for that write
        let mut store = RecoveryStore::with_hooks(root, RecoveryTestHooks::default()).unwrap();
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: None,
                retention_days: 14,
            })
            .unwrap();
        assert!(list.snapshots.is_empty());
    }

    #[test]
    fn fail_before_blob_rename_no_success() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks {
            fail_stage: Some(RecoveryFailStage::BeforeBlobRename),
        });
        assert!(store.write_snapshot(&sample_request("doc-1", "x")).is_err());
    }

    #[test]
    fn fail_after_blob_before_manifest_leaves_orphan_swept_later() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks {
            fail_stage: Some(RecoveryFailStage::AfterBlobRenameBeforeManifest),
        });
        assert!(store
            .write_snapshot(&sample_request("doc-1", "orphan"))
            .is_err());
        store.set_hooks(RecoveryTestHooks::default());
        let _ = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: None,
                retention_days: 14,
            })
            .unwrap();
        let blobs = std::fs::read_dir(store.blobs_dir()).unwrap();
        let remaining: Vec<_> = blobs
            .flatten()
            .filter(|entry| entry.path().extension().and_then(|ext| ext.to_str()) == Some("json"))
            .collect();
        assert!(remaining.is_empty());
    }

    #[test]
    fn fail_before_manifest_rename_surfaces_error() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks {
            fail_stage: Some(RecoveryFailStage::BeforeManifestRename),
        });
        assert!(store.write_snapshot(&sample_request("doc-1", "x")).is_err());
    }

    #[test]
    fn demote_does_not_delete_blobs_before_manifest_commit() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        let mut r1 = sample_request("doc-1", "rev-1");
        r1.revision = 1;
        let first = store.write_snapshot(&r1).unwrap();
        let mut r2 = sample_request("doc-1", "rev-2");
        r2.revision = 2;
        let second = store.write_snapshot(&r2).unwrap();

        assert!(store.blob_path(&first.snapshot_id).exists());
        assert!(store.blob_path(&second.snapshot_id).exists());

        store.set_hooks(RecoveryTestHooks {
            fail_stage: Some(RecoveryFailStage::BeforeManifestRename),
        });
        let mut r3 = sample_request("doc-1", "rev-3");
        r3.revision = 3;
        assert!(store.write_snapshot(&r3).is_err());

        // Prior manifest entries' blobs must survive a failed third write (H1).
        assert!(
            store.blob_path(&first.snapshot_id).exists(),
            "previous-gen blob must remain when manifest rename fails"
        );
        assert!(
            store.blob_path(&second.snapshot_id).exists(),
            "current-gen blob must remain when manifest rename fails"
        );

        store.set_hooks(RecoveryTestHooks::default());
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: Some("doc-1".to_string()),
                retention_days: 14,
            })
            .unwrap();
        assert_eq!(list.snapshots.len(), 2);
        let ids: Vec<_> = list
            .snapshots
            .iter()
            .map(|item| item.snapshot_id.as_str())
            .collect();
        assert!(ids.contains(&first.snapshot_id.as_str()));
        assert!(ids.contains(&second.snapshot_id.as_str()));
    }

    #[test]
    fn budget_gc_reports_deleted_document_ids() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        store.set_budget_bytes(4_000);
        store
            .write_snapshot(&sample_request("doc-old", &"o".repeat(800)))
            .unwrap();
        // Age the sole current out of the 24h sole-recent window by rewriting capturedAt via second small doc + force GC victim.
        // Use a non-recent sole by writing then manually... Instead: write previous+current for doc-old so budget can drop previous,
        // then squeeze with a large new doc that forces dropping doc-old current when not sole-recent.
        // Simpler path: two docs each with a current; raise pressure so older current (non-recent) is dropped.
        // Mark doc-old as non-recent by editing captured_at_ms in manifest.
        {
            let mut manifest = store.load_manifest().unwrap();
            for entry in &mut manifest.entries {
                if entry.document_id == "doc-old" {
                    entry.captured_at_ms = 1;
                }
            }
            store.write_manifest_atomic(&manifest).unwrap();
        }
        let response = store
            .write_snapshot(&sample_request("doc-new", &"n".repeat(3_200)))
            .unwrap();
        assert!(
            response
                .deleted_document_ids
                .iter()
                .any(|id| id == "doc-old"),
            "expected doc-old in deleted_document_ids, got {:?}",
            response.deleted_document_ids
        );
    }

    #[test]
    fn cleanup_delete_fail_does_not_claim_cleared() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        let response = store
            .write_snapshot(&sample_request("doc-1", "keep"))
            .unwrap();
        store.set_hooks(RecoveryTestHooks {
            fail_stage: Some(RecoveryFailStage::CleanupDeleteBlob),
        });
        let err = store
            .delete_snapshot(&DeleteRecoverySnapshotRequest {
                snapshot_id: Some(response.snapshot_id),
                document_id: None,
            })
            .unwrap_err();
        assert_eq!(err.code, AppErrorCode::RecoveryUnavailable);
    }

    #[test]
    fn generations_bounded_to_two_per_document() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        for revision in 1..=4 {
            let mut request = sample_request("doc-1", &format!("rev-{revision}"));
            request.revision = revision;
            store.write_snapshot(&request).unwrap();
        }
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: Some("doc-1".to_string()),
                retention_days: 14,
            })
            .unwrap();
        assert_eq!(list.snapshots.len(), 2);
        assert!(list
            .snapshots
            .iter()
            .any(|item| item.generation == RecoveryGeneration::Current));
        assert!(list
            .snapshots
            .iter()
            .any(|item| item.generation == RecoveryGeneration::Previous));
    }

    #[test]
    fn clear_all_empties_store() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        store.write_snapshot(&sample_request("doc-1", "a")).unwrap();
        store.clear_all().unwrap();
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: None,
                retention_days: 14,
            })
            .unwrap();
        assert!(list.snapshots.is_empty());
    }

    #[test]
    fn overlapping_writes_serialize_under_mutex() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Mutex::new(
            RecoveryStore::with_hooks(dir.path().to_path_buf(), RecoveryTestHooks::default())
                .unwrap(),
        ));
        let mut handles = Vec::new();
        for index in 0..8 {
            let store = Arc::clone(&store);
            handles.push(thread::spawn(move || {
                let mut guard = store.lock().unwrap();
                let mut request = sample_request(&format!("doc-{index}"), &format!("text-{index}"));
                request.revision = 1;
                guard.write_snapshot(&request).unwrap();
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        let mut guard = store.lock().unwrap();
        let list = guard
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: None,
                retention_days: 14,
            })
            .unwrap();
        assert_eq!(list.snapshots.len(), 8);
        let manifest: RecoveryManifestV1 =
            serde_json::from_slice(&std::fs::read(guard.manifest_path()).unwrap()).unwrap();
        assert_eq!(manifest.entries.len(), 8);
    }

    #[test]
    fn budget_sole_recent_blocks_write() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        store.set_budget_bytes(2_048);
        store
            .write_snapshot(&sample_request("doc-big", &"x".repeat(1_200)))
            .unwrap();
        let err = store
            .write_snapshot(&sample_request("doc-new", &"y".repeat(1_200)))
            .unwrap_err();
        assert_eq!(err.code, AppErrorCode::RecoveryUnavailable);
        let details = err.safe_details.unwrap();
        assert_eq!(
            details.get("reason"),
            Some(&serde_json::Value::String("budget".to_string()))
        );
        assert_eq!(
            details.get("wouldDeleteRecentSole"),
            Some(&serde_json::Value::Bool(true))
        );
    }

    #[test]
    fn delete_by_document_clears_entries() {
        let (_dir, mut store) = temp_store(RecoveryTestHooks::default());
        store.write_snapshot(&sample_request("doc-1", "a")).unwrap();
        store.write_snapshot(&sample_request("doc-1", "b")).unwrap();
        store
            .delete_snapshot(&DeleteRecoverySnapshotRequest {
                snapshot_id: None,
                document_id: Some("doc-1".to_string()),
            })
            .unwrap();
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: Some("doc-1".to_string()),
                retention_days: 14,
            })
            .unwrap();
        assert!(list.snapshots.is_empty());
    }

    /// A6 — durable write → drop store → reopen same root → list+read intact
    /// (simulates process death after successful snapshot).
    #[test]
    fn durable_write_survives_store_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let text = "durable-after-crash";
        let written = {
            let mut store =
                RecoveryStore::with_hooks(root.clone(), RecoveryTestHooks::default()).unwrap();
            store
                .write_snapshot(&sample_request("doc-1", text))
                .unwrap()
        };

        let mut store = RecoveryStore::with_hooks(root, RecoveryTestHooks::default()).unwrap();
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: Some("doc-1".to_string()),
                retention_days: 14,
            })
            .unwrap();
        assert_eq!(list.snapshots.len(), 1);
        assert_eq!(list.snapshots[0].snapshot_id, written.snapshot_id);
        assert_eq!(list.snapshots[0].content_hash, written.content_hash);
        assert_eq!(list.snapshots[0].generation, RecoveryGeneration::Current);

        let blob = store
            .read_snapshot(&ReadRecoverySnapshotRequest {
                snapshot_id: written.snapshot_id.clone(),
            })
            .unwrap();
        assert_eq!(blob.text, text);
        assert_eq!(blob.content_hash, written.content_hash);
        assert_eq!(blob.snapshot_id, written.snapshot_id);
    }

    /// A7 — current + previous gens both readable after reopen (≤2 gens).
    #[test]
    fn two_generations_survive_store_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let (first_id, second_id) = {
            let mut store =
                RecoveryStore::with_hooks(root.clone(), RecoveryTestHooks::default()).unwrap();
            let mut r1 = sample_request("doc-1", "gen-previous");
            r1.revision = 1;
            let first = store.write_snapshot(&r1).unwrap();
            let mut r2 = sample_request("doc-1", "gen-current");
            r2.revision = 2;
            let second = store.write_snapshot(&r2).unwrap();
            (first.snapshot_id, second.snapshot_id)
        };

        let mut store = RecoveryStore::with_hooks(root, RecoveryTestHooks::default()).unwrap();
        let list = store
            .list_snapshots(&ListRecoverySnapshotsRequest {
                document_id: Some("doc-1".to_string()),
                retention_days: 14,
            })
            .unwrap();
        assert_eq!(list.snapshots.len(), 2);
        assert!(list
            .snapshots
            .iter()
            .any(|item| item.generation == RecoveryGeneration::Current
                && item.snapshot_id == second_id));
        assert!(list
            .snapshots
            .iter()
            .any(|item| item.generation == RecoveryGeneration::Previous
                && item.snapshot_id == first_id));

        let previous = store
            .read_snapshot(&ReadRecoverySnapshotRequest {
                snapshot_id: first_id.clone(),
            })
            .unwrap();
        let current = store
            .read_snapshot(&ReadRecoverySnapshotRequest {
                snapshot_id: second_id.clone(),
            })
            .unwrap();
        assert_eq!(previous.text, "gen-previous");
        assert_eq!(current.text, "gen-current");
    }
}
