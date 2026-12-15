//! Self-save ledger and fingerprint reconciliation (P6-02).
//!
//! Matching is by `content_hash` (not debounce timing). `register` seeds
//! `last_content_hash` immediately; at most one token per path (latest overwrites).

#![allow(
    clippy::must_use_candidate,
    clippy::missing_errors_doc,
    clippy::significant_drop_tightening
)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::domain::document::DiskFingerprint;
use crate::domain::reconcile::{
    is_mw_save_temp_path, ReconcileOutcome, ReconcileReadStatus, SELF_SAVE_TOKEN_TTL_MS,
};
use crate::domain::watcher::NormalizedFileEventKind;
use crate::services::document_io::fingerprint_file;

#[derive(Debug, Clone)]
pub struct SelfSaveToken {
    pub canonical_path: PathBuf,
    pub content_hash: String,
    pub byte_length: u64,
    pub token_id: u64,
    pub registered_at_ms: u64,
    pub expires_at_ms: u64,
}

#[derive(Debug, Clone)]
struct PathLedgerEntry {
    last_content_hash: String,
    last_byte_length: u64,
    token: Option<SelfSaveToken>,
}

#[derive(Debug, Default)]
pub struct SelfSaveLedger {
    entries: HashMap<PathBuf, PathLedgerEntry>,
    next_token_id: u64,
}

impl SelfSaveLedger {
    pub fn new() -> Self {
        Self::default()
    }

    /// Register after a successful atomic save.
    ///
    /// Sets `last_content_hash` / `last_byte_length` immediately and stores exactly
    /// one token for the path (latest overwrites any prior token).
    pub fn register(&mut self, path: PathBuf, content_hash: String, byte_length: u64, now_ms: u64) {
        let token_id = self.next_token_id;
        self.next_token_id = self.next_token_id.saturating_add(1);
        let token = SelfSaveToken {
            canonical_path: path.clone(),
            content_hash: content_hash.clone(),
            byte_length,
            token_id,
            registered_at_ms: now_ms,
            expires_at_ms: now_ms.saturating_add(SELF_SAVE_TOKEN_TTL_MS),
        };
        self.entries.insert(
            path,
            PathLedgerEntry {
                last_content_hash: content_hash,
                last_byte_length: byte_length,
                token: Some(token),
            },
        );
    }

    /// Seed `last_content_hash` on files-mode watch start (no token).
    pub fn seed_last_hash(&mut self, path: PathBuf, content_hash: String, byte_length: u64) {
        match self.entries.get_mut(&path) {
            Some(entry) => {
                entry.last_content_hash = content_hash;
                entry.last_byte_length = byte_length;
            }
            None => {
                self.entries.insert(
                    path,
                    PathLedgerEntry {
                        last_content_hash: content_hash,
                        last_byte_length: byte_length,
                        token: None,
                    },
                );
            }
        }
    }

    pub fn has_active_token(&self, path: &Path, now_ms: u64) -> bool {
        self.entries
            .get(path)
            .and_then(|entry| entry.token.as_ref())
            .is_some_and(|token| token.expires_at_ms > now_ms)
    }

    pub fn last_content_hash(&self, path: &Path) -> Option<&str> {
        self.entries
            .get(path)
            .map(|entry| entry.last_content_hash.as_str())
    }

    pub fn token(&self, path: &Path) -> Option<&SelfSaveToken> {
        self.entries
            .get(path)
            .and_then(|entry| entry.token.as_ref())
    }

    /// Drop expired token only; preserve `last_content_hash`.
    pub fn drop_expired_token(&mut self, path: &Path, now_ms: u64) {
        if let Some(entry) = self.entries.get_mut(path) {
            if let Some(token) = &entry.token {
                if token.expires_at_ms <= now_ms {
                    entry.token = None;
                }
            }
        }
    }

    /// Clear the path's token after a completed observe classification.
    pub fn clear_token(&mut self, path: &Path) {
        if let Some(entry) = self.entries.get_mut(path) {
            entry.token = None;
        }
    }

    /// Test helper: force-expire the active token without clearing `last_content_hash`.
    #[cfg(test)]
    pub fn expire_token_now(&mut self, path: &Path, now_ms: u64) {
        if let Some(entry) = self.entries.get_mut(path) {
            if let Some(token) = &mut entry.token {
                token.expires_at_ms = now_ms.saturating_sub(1);
            }
        }
    }

    #[cfg(test)]
    pub fn token_id(&self, path: &Path) -> Option<u64> {
        self.token(path).map(|t| t.token_id)
    }
}

#[derive(Debug, Clone)]
pub struct ReconcileObservation {
    pub outcome: ReconcileOutcome,
    pub fingerprint: Option<DiskFingerprint>,
    pub read_status: ReconcileReadStatus,
    /// When false, skip FE reconciled emit (e.g. removed with no recreate).
    pub emit: bool,
}

/// Classify a path observation after re-fingerprint.
///
/// Algorithm (D3):
/// 1. Drop expired tokens (keep `last_content_hash`)
/// 2. Read disk fingerprint (caller supplies result)
/// 3. Active token hash match → `selfSaveIgnored`
/// 4. `disk.content_hash == last_content_hash` → `unchanged` (incl. late-after-TTL)
/// 5. Else → `externalChange` (do not advance `last_content_hash`)
pub fn classify_observation(
    ledger: &mut SelfSaveLedger,
    path: &Path,
    disk: Option<DiskFingerprint>,
    read_status: ReconcileReadStatus,
    now_ms: u64,
) -> ReconcileObservation {
    ledger.drop_expired_token(path, now_ms);

    match read_status {
        ReconcileReadStatus::Skipped => {
            ledger.clear_token(path);
            ReconcileObservation {
                outcome: ReconcileOutcome::Unchanged,
                fingerprint: None,
                read_status: ReconcileReadStatus::Skipped,
                emit: false,
            }
        }
        ReconcileReadStatus::Failed => {
            // Transient IO/lock after own save must not false-external.
            if ledger.has_active_token(path, now_ms) || ledger.last_content_hash(path).is_some() {
                return ReconcileObservation {
                    outcome: ReconcileOutcome::SelfSaveIgnored,
                    fingerprint: None,
                    read_status: ReconcileReadStatus::Failed,
                    emit: false,
                };
            }
            ledger.clear_token(path);
            ReconcileObservation {
                outcome: ReconcileOutcome::ExternalChange,
                fingerprint: None,
                read_status: ReconcileReadStatus::Failed,
                emit: true,
            }
        }
        ReconcileReadStatus::Ok => {
            let Some(disk_fp) = disk else {
                ledger.clear_token(path);
                return ReconcileObservation {
                    outcome: ReconcileOutcome::Unchanged,
                    fingerprint: None,
                    read_status: ReconcileReadStatus::Skipped,
                    emit: false,
                };
            };

            // Active token match (content_hash primary; byte_length cheap prefilter).
            let token_match = ledger.token(path).is_some_and(|token| {
                token.expires_at_ms > now_ms
                    && token.byte_length == disk_fp.byte_length
                    && token.content_hash == disk_fp.content_hash
            });
            if token_match {
                ledger.clear_token(path);
                return ReconcileObservation {
                    outcome: ReconcileOutcome::SelfSaveIgnored,
                    fingerprint: Some(disk_fp),
                    read_status: ReconcileReadStatus::Ok,
                    emit: true,
                };
            }

            // Also match token when lengths differ but hash matches (prefilter miss).
            let token_hash_match = ledger.token(path).is_some_and(|token| {
                token.expires_at_ms > now_ms && token.content_hash == disk_fp.content_hash
            });
            if token_hash_match {
                ledger.clear_token(path);
                return ReconcileObservation {
                    outcome: ReconcileOutcome::SelfSaveIgnored,
                    fingerprint: Some(disk_fp),
                    read_status: ReconcileReadStatus::Ok,
                    emit: true,
                };
            }

            if ledger.last_content_hash(path) == Some(disk_fp.content_hash.as_str()) {
                ledger.clear_token(path);
                return ReconcileObservation {
                    outcome: ReconcileOutcome::Unchanged,
                    fingerprint: Some(disk_fp),
                    read_status: ReconcileReadStatus::Ok,
                    emit: true,
                };
            }

            ledger.clear_token(path);
            ReconcileObservation {
                outcome: ReconcileOutcome::ExternalChange,
                fingerprint: Some(disk_fp),
                read_status: ReconcileReadStatus::Ok,
                emit: true,
            }
        }
    }
}

/// Re-fingerprint `path` and classify. Drops `.mw-save-*.tmp` without emit.
pub fn observe_path(
    ledger: &mut SelfSaveLedger,
    path: &Path,
    source_kinds: &[NormalizedFileEventKind],
    now_ms: u64,
) -> Option<ReconcileObservation> {
    let _ = source_kinds;
    if is_mw_save_temp_path(path) {
        return None;
    }

    // Directory at path (file→dir replace) → durable delete (P6-07).
    if path.exists() && path.is_dir() {
        ledger.drop_expired_token(path, now_ms);
        ledger.clear_token(path);
        return Some(ReconcileObservation {
            outcome: ReconcileOutcome::ExternallyDeleted,
            fingerprint: None,
            read_status: ReconcileReadStatus::Skipped,
            emit: true,
        });
    }

    // Removed-only with no recreate: emit durable delete when no self-save token.
    // Hold token while active so atomic replace (remove→create) can still
    // classify as selfSaveIgnored when the dest recreates.
    let only_removed_or_meta = !source_kinds.is_empty()
        && source_kinds.iter().all(|k| {
            matches!(
                k,
                NormalizedFileEventKind::Removed | NormalizedFileEventKind::MetadataChanged
            )
        })
        && source_kinds
            .iter()
            .any(|k| matches!(k, NormalizedFileEventKind::Removed));
    if only_removed_or_meta && !path.exists() {
        ledger.drop_expired_token(path, now_ms);
        if ledger.has_active_token(path, now_ms) {
            // Hold for possible atomic recreate within TTL.
            return Some(ReconcileObservation {
                outcome: ReconcileOutcome::Unchanged,
                fingerprint: None,
                read_status: ReconcileReadStatus::Skipped,
                emit: false,
            });
        }
        ledger.clear_token(path);
        return Some(ReconcileObservation {
            outcome: ReconcileOutcome::ExternallyDeleted,
            fingerprint: None,
            read_status: ReconcileReadStatus::Skipped,
            emit: true,
        });
    }

    match fingerprint_file(path) {
        Ok(fp) => Some(classify_observation(
            ledger,
            path,
            Some(fp),
            ReconcileReadStatus::Ok,
            now_ms,
        )),
        Err(_) => {
            if path.exists() {
                // Non-file existing path (e.g. special) — treat as deleted for safety.
                if path.is_dir() {
                    ledger.drop_expired_token(path, now_ms);
                    ledger.clear_token(path);
                    return Some(ReconcileObservation {
                        outcome: ReconcileOutcome::ExternallyDeleted,
                        fingerprint: None,
                        read_status: ReconcileReadStatus::Skipped,
                        emit: true,
                    });
                }
                Some(classify_observation(
                    ledger,
                    path,
                    None,
                    ReconcileReadStatus::Failed,
                    now_ms,
                ))
            } else {
                ledger.drop_expired_token(path, now_ms);
                if ledger.has_active_token(path, now_ms) {
                    return Some(ReconcileObservation {
                        outcome: ReconcileOutcome::Unchanged,
                        fingerprint: None,
                        read_status: ReconcileReadStatus::Skipped,
                        emit: false,
                    });
                }
                ledger.clear_token(path);
                // Missing path after non-remove kinds (e.g. failed read) → durable delete.
                let has_removed = source_kinds
                    .iter()
                    .any(|k| matches!(k, NormalizedFileEventKind::Removed));
                if has_removed || source_kinds.is_empty() {
                    return Some(ReconcileObservation {
                        outcome: ReconcileOutcome::ExternallyDeleted,
                        fingerprint: None,
                        read_status: ReconcileReadStatus::Skipped,
                        emit: true,
                    });
                }
                Some(ReconcileObservation {
                    outcome: ReconcileOutcome::Unchanged,
                    fingerprint: None,
                    read_status: ReconcileReadStatus::Skipped,
                    emit: false,
                })
            }
        }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used, clippy::panic)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn register_seeds_hash_and_one_token_overwrite() {
        let mut ledger = SelfSaveLedger::new();
        let path = PathBuf::from("/a/note.md");
        ledger.register(path.clone(), "hash-a".into(), 3, 1000);
        assert_eq!(ledger.last_content_hash(&path), Some("hash-a"));
        assert_eq!(ledger.token_id(&path), Some(0));
        ledger.register(path.clone(), "hash-b".into(), 4, 1001);
        assert_eq!(ledger.last_content_hash(&path), Some("hash-b"));
        assert_eq!(ledger.token_id(&path), Some(1));
        assert!(ledger.has_active_token(&path, 1001));
    }

    #[test]
    fn clear_token_on_observe_preserves_last_hash() {
        let mut ledger = SelfSaveLedger::new();
        let path = PathBuf::from("/a/note.md");
        ledger.register(path.clone(), "h".into(), 1, 1000);
        ledger.clear_token(&path);
        assert!(!ledger.has_active_token(&path, 1000));
        assert_eq!(ledger.last_content_hash(&path), Some("h"));
    }

    #[test]
    fn self_save_ignored_when_token_matches() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("a.md");
        fs::write(&path, b"hello").expect("write");
        let fp = fingerprint_file(&path).expect("fp");
        let mut ledger = SelfSaveLedger::new();
        let now = now_ms();
        ledger.register(path.clone(), fp.content_hash.clone(), fp.byte_length, now);
        let obs = observe_path(
            &mut ledger,
            &path,
            &[NormalizedFileEventKind::Modified],
            now,
        )
        .expect("obs");
        assert_eq!(obs.outcome, ReconcileOutcome::SelfSaveIgnored);
        assert!(obs.emit);
        assert!(!ledger.has_active_token(&path, now));
    }

    #[test]
    fn in_place_external_write() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("a.md");
        fs::write(&path, b"v1").expect("write");
        let fp1 = fingerprint_file(&path).expect("fp1");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), fp1.content_hash.clone(), fp1.byte_length);
        fs::write(&path, b"v2-external").expect("external");
        let now = now_ms();
        let obs = observe_path(
            &mut ledger,
            &path,
            &[NormalizedFileEventKind::Modified],
            now,
        )
        .expect("obs");
        assert_eq!(obs.outcome, ReconcileOutcome::ExternalChange);
        let fp2 = obs.fingerprint.expect("fp");
        assert_ne!(fp2.content_hash, fp1.content_hash);
        assert_eq!(
            ledger.last_content_hash(&path),
            Some(fp1.content_hash.as_str())
        );
    }

    #[test]
    fn same_timestamp_content_change_still_external() {
        // Content-hash drives classification; identical mtime must not hide a change.
        let path = PathBuf::from("/a/note.md");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), "hash-old".into(), 3);
        let disk = DiskFingerprint {
            byte_length: 3,
            modified_at_ms: 42,
            content_hash: "hash-new".into(),
            file_id: None,
        };
        let prior_mtime = 42_u64;
        assert_eq!(disk.modified_at_ms, prior_mtime);
        let obs = classify_observation(
            &mut ledger,
            &path,
            Some(disk),
            ReconcileReadStatus::Ok,
            1000,
        );
        assert_eq!(obs.outcome, ReconcileOutcome::ExternalChange);
    }

    #[test]
    fn external_atomic_replace_new_bytes() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("a.md");
        fs::write(&path, b"original").expect("write");
        let fp1 = fingerprint_file(&path).expect("fp1");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), fp1.content_hash.clone(), fp1.byte_length);
        let temp = dir.path().join(".ext-replace.tmp");
        fs::write(&temp, b"replaced-new").expect("temp");
        fs::rename(&temp, &path).expect("rename");
        let obs = observe_path(
            &mut ledger,
            &path,
            &[
                NormalizedFileEventKind::Removed,
                NormalizedFileEventKind::Created,
            ],
            now_ms(),
        )
        .expect("obs");
        assert_eq!(obs.outcome, ReconcileOutcome::ExternalChange);
    }

    #[test]
    fn external_atomic_replace_same_content_unchanged() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("a.md");
        let content = b"same-bytes";
        fs::write(&path, content).expect("write");
        let fp1 = fingerprint_file(&path).expect("fp1");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), fp1.content_hash.clone(), fp1.byte_length);
        let temp = dir.path().join(".ext-replace.tmp");
        fs::write(&temp, content).expect("temp");
        fs::rename(&temp, &path).expect("rename");
        let obs = observe_path(
            &mut ledger,
            &path,
            &[
                NormalizedFileEventKind::Removed,
                NormalizedFileEventKind::Created,
            ],
            now_ms(),
        )
        .expect("obs");
        assert_eq!(obs.outcome, ReconcileOutcome::Unchanged);
    }

    #[test]
    fn late_after_ttl_same_bytes_unchanged() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("a.md");
        fs::write(&path, b"saved").expect("write");
        let fp = fingerprint_file(&path).expect("fp");
        let mut ledger = SelfSaveLedger::new();
        let now = now_ms();
        ledger.register(path.clone(), fp.content_hash.clone(), fp.byte_length, now);
        ledger.expire_token_now(&path, now);
        assert!(!ledger.has_active_token(&path, now));
        let obs = observe_path(
            &mut ledger,
            &path,
            &[NormalizedFileEventKind::Modified],
            now,
        )
        .expect("obs");
        assert_eq!(obs.outcome, ReconcileOutcome::Unchanged);
        assert_ne!(obs.outcome, ReconcileOutcome::ExternalChange);
    }

    #[test]
    fn metadata_only_unchanged() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("a.md");
        fs::write(&path, b"stable").expect("write");
        let fp = fingerprint_file(&path).expect("fp");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), fp.content_hash.clone(), fp.byte_length);
        let obs = observe_path(
            &mut ledger,
            &path,
            &[NormalizedFileEventKind::MetadataChanged],
            now_ms(),
        )
        .expect("obs");
        assert_eq!(obs.outcome, ReconcileOutcome::Unchanged);
    }

    #[test]
    fn read_failure_with_active_token_does_not_external() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("locked.md");
        fs::write(&path, b"body").expect("write");
        let fp = fingerprint_file(&path).expect("fp");
        let mut ledger = SelfSaveLedger::new();
        let now = now_ms();
        ledger.register(path.clone(), fp.content_hash.clone(), fp.byte_length, now);

        let obs = classify_observation(&mut ledger, &path, None, ReconcileReadStatus::Failed, now);
        assert_eq!(obs.outcome, ReconcileOutcome::SelfSaveIgnored);
        assert!(!obs.emit);
        assert_ne!(obs.outcome, ReconcileOutcome::ExternalChange);
    }

    #[test]
    fn temp_path_ignored() {
        let path = PathBuf::from("/tmp/.mw-save-abc.tmp");
        let mut ledger = SelfSaveLedger::new();
        assert!(observe_path(
            &mut ledger,
            &path,
            &[NormalizedFileEventKind::Created],
            now_ms()
        )
        .is_none());
    }

    #[test]
    fn removed_only_emits_externally_deleted() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("gone.md");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), "h".into(), 1);
        let obs = observe_path(
            &mut ledger,
            &path,
            &[NormalizedFileEventKind::Removed],
            now_ms(),
        )
        .expect("obs");
        assert!(obs.emit);
        assert_eq!(obs.outcome, ReconcileOutcome::ExternallyDeleted);
    }

    #[test]
    fn removed_only_with_active_token_suppresses_emit() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("gone.md");
        let mut ledger = SelfSaveLedger::new();
        let now = now_ms();
        ledger.register(path.clone(), "h".into(), 1, now);
        let obs = observe_path(&mut ledger, &path, &[NormalizedFileEventKind::Removed], now)
            .expect("obs");
        assert!(!obs.emit);
        assert_eq!(obs.outcome, ReconcileOutcome::Unchanged);
    }

    #[test]
    fn directory_at_path_emits_externally_deleted() {
        let dir = tempdir().expect("temp");
        let path = dir.path().join("was-file");
        fs::create_dir(&path).expect("mkdir");
        let mut ledger = SelfSaveLedger::new();
        ledger.seed_last_hash(path.clone(), "h".into(), 1);
        let obs = observe_path(
            &mut ledger,
            &path,
            &[NormalizedFileEventKind::Modified],
            now_ms(),
        )
        .expect("obs");
        assert!(obs.emit);
        assert_eq!(obs.outcome, ReconcileOutcome::ExternallyDeleted);
    }
}
