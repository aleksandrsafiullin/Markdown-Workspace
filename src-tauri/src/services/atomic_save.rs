use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::sync::Mutex;

use crate::domain::document::{
    LineEnding, SaveDocumentRequest, SaveDocumentResponse, SupportedEncoding,
};
use crate::domain::errors::AppError;
use crate::services::document_io::{
    fingerprint_file, fingerprint_from_bytes, fingerprints_equal, serialize_text, HARD_MAX_BYTES,
};
use crate::services::path_auth::{DocumentSaveBaseline, DocumentSaveLease, ResolvedPath};

// Serialize the final version check, publication and receipt across Save and
// Save As. Two requests must never both commit against the same old bytes.
// Encoding and temporary-file I/O stay outside this process-local lock.
static DOCUMENT_COMMIT: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy)]
pub enum AtomicSaveFailStage {
    AfterTempWrite,
    BeforeRename,
    AfterRename,
}

#[derive(Debug, Clone, Default)]
pub struct AtomicSaveTestHooks {
    pub fail_stage: Option<AtomicSaveFailStage>,
    #[cfg(test)]
    pub before_save_as_commit: Option<fn(&Path)>,
    #[cfg(test)]
    pub before_save_as_publish: Option<fn(&Path)>,
    #[cfg(test)]
    pub after_publish: Option<fn(&Path)>,
}

pub fn save_document_atomic(
    resolved: &ResolvedPath,
    request: &SaveDocumentRequest,
    hooks: &AtomicSaveTestHooks,
) -> Result<SaveDocumentResponse, AppError> {
    let baseline = request
        .expected_fingerprint
        .clone()
        .map_or(DocumentSaveBaseline::Absent, DocumentSaveBaseline::Existing);
    let bytes = serialize_text(
        &request.text,
        &request.encoding,
        &request.line_ending,
        request.had_final_newline,
    )?;
    // Recreate may only publish a new file. A name that reappeared belongs to
    // another writer, even if both metadata checks in the UI saw it missing.
    if matches!(baseline, DocumentSaveBaseline::Absent) {
        let parent = resolved.canonical.parent().ok_or(AppError::InvalidPath)?;
        fs::create_dir_all(parent).map_err(|_| AppError::WriteFailed)?;
    }
    save_bytes(&resolved.canonical, &baseline, &bytes, hooks)
}

pub fn save_document_as_atomic(
    lease: &DocumentSaveLease,
    text: &str,
    encoding: &SupportedEncoding,
    line_ending: &LineEnding,
    had_final_newline: bool,
    hooks: &AtomicSaveTestHooks,
) -> Result<SaveDocumentResponse, AppError> {
    let bytes = serialize_text(text, encoding, line_ending, had_final_newline)?;
    save_bytes(&lease.resolved.canonical, &lease.baseline, &bytes, hooks)
}

fn save_bytes(
    destination: &Path,
    baseline: &DocumentSaveBaseline,
    bytes: &[u8],
    hooks: &AtomicSaveTestHooks,
) -> Result<SaveDocumentResponse, AppError> {
    validate_destination(destination, baseline)?;
    if bytes.len() as u64 > HARD_MAX_BYTES {
        return Err(AppError::WriteFailed);
    }
    let parent = destination.parent().ok_or(AppError::InvalidPath)?;
    let temp_path = parent.join(format!(".mw-save-{}.tmp", uuid::Uuid::new_v4()));
    if temp_path == *destination {
        return Err(AppError::WriteFailed);
    }
    let expected = fingerprint_from_bytes(bytes, bytes.len() as u64, 0);
    let mut cleanup = write_temp_file(&temp_path, bytes, hooks)?;
    if matches!(hooks.fail_stage, Some(AtomicSaveFailStage::BeforeRename)) {
        return Err(AppError::AtomicReplaceFailed);
    }
    #[cfg(test)]
    if let Some(before_commit) = hooks.before_save_as_commit {
        before_commit(destination);
    }
    let _commit = DOCUMENT_COMMIT.lock().map_err(|_| AppError::WriteFailed)?;
    validate_destination(destination, baseline)?;
    #[cfg(test)]
    if let Some(before_publish) = hooks.before_save_as_publish {
        before_publish(destination);
    }
    match baseline {
        DocumentSaveBaseline::Existing(_) => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let original =
                    fs::symlink_metadata(destination).map_err(|_| AppError::DiskChanged)?;
                if !original.is_file() {
                    return Err(AppError::DiskChanged);
                }
                let mode = original.permissions().mode();
                cleanup
                    .file
                    .set_permissions(fs::Permissions::from_mode(mode & 0o777))
                    .map_err(|_| AppError::WriteFailed)?;
            }
            replace_file(&temp_path, destination)?;
            cleanup.owned = false;
        }
        DocumentSaveBaseline::Absent => {
            // Same-directory linking publishes the complete file atomically and
            // cannot replace a destination created after the last absence check.
            fs::hard_link(&temp_path, destination).map_err(|error| {
                if error.kind() == io::ErrorKind::AlreadyExists {
                    AppError::DiskChanged
                } else {
                    AppError::AtomicReplaceFailed
                }
            })?;
            sync_parent_directory(destination)?;
        }
    }
    if matches!(hooks.fail_stage, Some(AtomicSaveFailStage::AfterRename)) {
        return Err(AppError::AtomicReplaceFailed);
    }
    #[cfg(test)]
    if let Some(after_publish) = hooks.after_publish {
        after_publish(destination);
    }
    // A watcher must never suppress another writer's bytes as our own save.
    if !fs::symlink_metadata(destination).is_ok_and(|entry| entry.is_file()) {
        return Err(AppError::DiskChanged);
    }
    let fingerprint = fingerprint_file(destination).map_err(|error| match error {
        AppError::FileNotFound | AppError::InvalidPath => AppError::DiskChanged,
        other => other,
    })?;
    if fingerprint.byte_length != expected.byte_length
        || fingerprint.content_hash != expected.content_hash
    {
        return Err(AppError::DiskChanged);
    }
    Ok(SaveDocumentResponse {
        fingerprint,
        canonical_path: path_to_string(destination),
    })
}

fn validate_destination(path: &Path, baseline: &DocumentSaveBaseline) -> Result<(), AppError> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if matches!(baseline, DocumentSaveBaseline::Absent) {
                Ok(())
            } else {
                Err(AppError::DiskChanged)
            }
        }
        Ok(metadata) => match baseline {
            DocumentSaveBaseline::Existing(expected) if metadata.is_file() => {
                let current = fingerprint_file(path).map_err(|error| {
                    if matches!(error, AppError::FileNotFound) {
                        AppError::DiskChanged
                    } else {
                        error
                    }
                })?;
                if fingerprints_equal(expected, &current) {
                    Ok(())
                } else {
                    Err(AppError::DiskChanged)
                }
            }
            _ => Err(AppError::DiskChanged),
        },
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
            Err(AppError::PermissionDenied)
        }
        Err(_) => Err(AppError::ReadFailed),
    }
}

struct SaveTempCleanup<'a> {
    path: &'a Path,
    owned: bool,
    #[cfg(unix)]
    file: File,
}

impl Drop for SaveTempCleanup<'_> {
    fn drop(&mut self) {
        if self.owned {
            // Cleanup never removes the destination, including after publication.
            let _ = fs::remove_file(self.path);
        }
    }
}

fn write_temp_file<'a>(
    path: &'a Path,
    bytes: &[u8],
    hooks: &AtomicSaveTestHooks,
) -> Result<SaveTempCleanup<'a>, AppError> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path).map_err(|_| AppError::WriteFailed)?;
    let cleanup = SaveTempCleanup {
        path,
        owned: true,
        #[cfg(unix)]
        file,
    };
    #[cfg(unix)]
    let mut file = &cleanup.file;
    #[cfg(not(unix))]
    let mut file = file;
    file.write_all(bytes).map_err(|_| AppError::WriteFailed)?;
    file.flush().map_err(|_| AppError::WriteFailed)?;
    file.sync_all().map_err(|_| AppError::WriteFailed)?;

    if matches!(hooks.fail_stage, Some(AtomicSaveFailStage::AfterTempWrite)) {
        return Err(AppError::AtomicReplaceFailed);
    }
    Ok(cleanup)
}

fn replace_file(temp_path: &Path, destination: &Path) -> Result<(), AppError> {
    // INV-1 / SEC-P6-002: never delete-then-rename. Modern Windows and Unix both
    // replace an existing destination via rename; delete-first creates a window
    // where the last valid on-disk version is gone if rename fails.
    fs::rename(temp_path, destination).map_err(|_| AppError::AtomicReplaceFailed)?;
    sync_parent_directory(destination)?;
    Ok(())
}

fn sync_parent_directory(path: &Path) -> Result<(), AppError> {
    let parent = path.parent().ok_or(AppError::WriteFailed)?;
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::services::document_io::read_bytes_from_path;
    use crate::services::path_auth::{display_path, PathAuthService};
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_workspace(name: &str) -> (PathBuf, ResolvedPath) {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let root = std::env::temp_dir().join(format!("mw-atomic-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("dir");
        let file = root.join("doc.md");
        fs::write(&file, "original\n").expect("write");
        let canonical = fs::canonicalize(&file).expect("canon");
        (
            root,
            ResolvedPath {
                canonical,
                display: display_path(file.to_str().expect("utf8")),
            },
        )
    }

    fn select_save_as_destination(
        contents: Option<&[u8]>,
    ) -> (tempfile::TempDir, PathAuthService, String, PathBuf) {
        let dir = tempfile::tempdir().expect("temp directory");
        let destination = dir.path().join("selected.md");
        if let Some(contents) = contents {
            fs::write(&destination, contents).expect("selected contents");
        }
        let mut auth = PathAuthService::new();
        let lease = auth
            .issue_save_lease(&destination, "document.saveAs")
            .expect("native selected lease");
        (dir, auth, lease, destination)
    }

    fn write_selected_document(
        lease: &DocumentSaveLease,
        hooks: &AtomicSaveTestHooks,
    ) -> Result<SaveDocumentResponse, AppError> {
        save_document_as_atomic(
            lease,
            "Новый текст",
            &SupportedEncoding::Utf8,
            &LineEnding::Lf,
            true,
            hooks,
        )
    }

    fn assert_no_save_temp_files(parent: &Path) {
        assert!(fs::read_dir(parent).expect("list fixture").all(|entry| {
            !entry
                .expect("entry")
                .file_name()
                .to_string_lossy()
                .starts_with(".mw-save-")
        }));
    }

    #[test]
    fn save_as_existing_baseline_detects_same_inode_changes_after_selection() {
        for after_consumption in [false, true] {
            let (dir, mut auth, lease_id, destination) =
                select_save_as_destination(Some(b"confirmed original"));
            #[cfg(unix)]
            let before = fs::metadata(&destination).expect("metadata");
            let consumed = after_consumption.then(|| {
                auth.consume_document_save_lease(&lease_id)
                    .expect("consume unchanged selection")
            });
            fs::write(&destination, "external same-inode edit").expect("external edit");
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                assert_eq!(
                    before.ino(),
                    fs::metadata(&destination).expect("metadata").ino()
                );
            }
            let lease = consumed.unwrap_or_else(|| {
                auth.consume_document_save_lease(&lease_id)
                    .expect("same identity, changed content")
            });
            assert!(matches!(
                write_selected_document(&lease, &AtomicSaveTestHooks::default()),
                Err(AppError::DiskChanged)
            ));
            assert_eq!(
                fs::read(&destination).expect("disk"),
                b"external same-inode edit"
            );
            assert!(auth.consume_document_save_lease(&lease_id).is_err());
            assert!(!auth.is_authorized(&destination));
            assert_no_save_temp_files(dir.path());
        }
    }

    #[test]
    fn save_as_existing_baseline_is_rechecked_after_temp_write() {
        let (dir, mut auth, lease_id, destination) =
            select_save_as_destination(Some(b"confirmed original"));
        let lease = auth
            .consume_document_save_lease(&lease_id)
            .expect("consume");
        let hooks = AtomicSaveTestHooks {
            before_save_as_commit: Some(|path| {
                fs::write(path, "external while writing temp").expect("external edit");
            }),
            ..AtomicSaveTestHooks::default()
        };
        assert!(matches!(
            write_selected_document(&lease, &hooks),
            Err(AppError::DiskChanged)
        ));
        assert_eq!(
            fs::read(&destination).expect("disk"),
            b"external while writing temp"
        );
        assert_no_save_temp_files(dir.path());
    }

    #[test]
    fn save_as_absent_baseline_protects_file_created_after_selection() {
        let (dir, mut auth, lease_id, destination) = select_save_as_destination(None);
        fs::write(&destination, "external before consumption").expect("external new file");
        // Unix rejects the changed identity at consumption. On platforms without
        // inode identities, the trusted absence baseline still rejects the write.
        if let Ok(lease) = auth.consume_document_save_lease(&lease_id) {
            assert!(matches!(
                write_selected_document(&lease, &AtomicSaveTestHooks::default()),
                Err(AppError::DiskChanged)
            ));
        }
        assert_eq!(
            fs::read(&destination).expect("disk"),
            b"external before consumption"
        );
        assert!(auth.consume_document_save_lease(&lease_id).is_err());
        assert_no_save_temp_files(dir.path());
    }

    #[test]
    fn save_as_absent_baseline_protects_file_created_after_consumption() {
        let (dir, mut auth, lease_id, destination) = select_save_as_destination(None);
        let lease = auth
            .consume_document_save_lease(&lease_id)
            .expect("consume");
        fs::write(&destination, "external before temp").expect("external new file");
        assert!(matches!(
            write_selected_document(&lease, &AtomicSaveTestHooks::default()),
            Err(AppError::DiskChanged)
        ));
        assert_eq!(
            fs::read(&destination).expect("disk"),
            b"external before temp"
        );
        assert_no_save_temp_files(dir.path());
    }

    #[test]
    fn save_as_absent_baseline_is_rechecked_after_temp_write() {
        let (dir, mut auth, lease_id, destination) = select_save_as_destination(None);
        let lease = auth
            .consume_document_save_lease(&lease_id)
            .expect("consume");
        let hooks = AtomicSaveTestHooks {
            before_save_as_commit: Some(|path| {
                fs::write(path, "external before commit").expect("external new file");
            }),
            ..AtomicSaveTestHooks::default()
        };
        assert!(matches!(
            write_selected_document(&lease, &hooks),
            Err(AppError::DiskChanged)
        ));
        assert_eq!(
            fs::read(&destination).expect("disk"),
            b"external before commit"
        );
        assert_no_save_temp_files(dir.path());
    }

    #[test]
    fn save_as_absent_publish_cannot_clobber_file_created_after_final_check() {
        let (dir, mut auth, lease_id, destination) = select_save_as_destination(None);
        let lease = auth
            .consume_document_save_lease(&lease_id)
            .expect("consume");
        let hooks = AtomicSaveTestHooks {
            before_save_as_publish: Some(|path| {
                fs::write(path, "external at publication").expect("external new file");
            }),
            ..AtomicSaveTestHooks::default()
        };
        assert!(matches!(
            write_selected_document(&lease, &hooks),
            Err(AppError::DiskChanged)
        ));
        assert_eq!(
            fs::read(&destination).expect("disk"),
            b"external at publication"
        );
        assert!(!auth.is_authorized(&destination));
        assert_no_save_temp_files(dir.path());
    }

    #[test]
    fn save_as_writes_new_destination_and_replaces_unchanged_confirmed_bytes() {
        for original in [None, Some(&[0xff, 0xfe, 0x41][..])] {
            let (dir, mut auth, lease_id, destination) = select_save_as_destination(original);
            let lease = auth
                .consume_document_save_lease(&lease_id)
                .expect("consume");
            let response = write_selected_document(&lease, &AtomicSaveTestHooks::default())
                .expect("atomic Save As");
            assert_eq!(
                fs::read(&destination).expect("disk"),
                "Новый текст\n".as_bytes()
            );
            assert_eq!(
                response.fingerprint,
                fingerprint_file(&destination).expect("fingerprint")
            );
            assert_eq!(
                response.canonical_path,
                path_to_string(&lease.resolved.canonical)
            );
            assert!(auth.consume_document_save_lease(&lease_id).is_err());
            assert!(!auth.is_authorized(&destination));
            assert_no_save_temp_files(dir.path());
        }
    }

    #[test]
    fn save_as_temp_cleanup_never_deletes_the_published_destination() {
        let (dir, mut auth, lease_id, destination) = select_save_as_destination(None);
        let lease = auth
            .consume_document_save_lease(&lease_id)
            .expect("consume");
        let hooks = AtomicSaveTestHooks {
            fail_stage: Some(AtomicSaveFailStage::AfterRename),
            ..AtomicSaveTestHooks::default()
        };
        assert!(matches!(
            write_selected_document(&lease, &hooks),
            Err(AppError::AtomicReplaceFailed)
        ));
        assert_eq!(
            fs::read(&destination).expect("disk"),
            "Новый текст\n".as_bytes()
        );
        assert_no_save_temp_files(dir.path());
    }

    #[test]
    fn atomic_save_updates_content_and_fingerprint() {
        let (_root, resolved) = temp_workspace("happy");
        let original = fs::read(resolved.canonical.clone()).expect("read original bytes");
        let current = read_bytes_from_path(&resolved.canonical).expect("read");
        let hash_before = current.fingerprint.content_hash.clone();
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: "updated\n".to_string(),
            expected_fingerprint: Some(current.fingerprint),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: true,
        };
        let response = save_document_atomic(&resolved, &request, &AtomicSaveTestHooks::default())
            .expect("save");
        let on_disk = fs::read_to_string(&resolved.canonical).expect("read saved");
        assert_eq!(on_disk, "updated\n");
        assert_ne!(response.fingerprint.content_hash, hash_before);
        let _ = original;
    }

    #[test]
    fn failure_after_temp_write_preserves_original() {
        let (root, resolved) = temp_workspace("fail-temp");
        let before = fs::read_to_string(&resolved.canonical).expect("before");
        let current = read_bytes_from_path(&resolved.canonical).expect("read");
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: "broken\n".to_string(),
            expected_fingerprint: Some(current.fingerprint),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: true,
        };
        let hooks = AtomicSaveTestHooks {
            fail_stage: Some(AtomicSaveFailStage::AfterTempWrite),
            ..AtomicSaveTestHooks::default()
        };
        assert!(save_document_atomic(&resolved, &request, &hooks).is_err());
        let after = fs::read_to_string(&resolved.canonical).expect("after");
        assert_eq!(before, after);
        assert_no_save_temp_files(&root);
    }

    #[test]
    fn failure_before_rename_preserves_original() {
        let (root, resolved) = temp_workspace("fail-rename");
        let before = fs::read_to_string(&resolved.canonical).expect("before");
        let current = read_bytes_from_path(&resolved.canonical).expect("read");
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: "broken\n".to_string(),
            expected_fingerprint: Some(current.fingerprint),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: true,
        };
        let hooks = AtomicSaveTestHooks {
            fail_stage: Some(AtomicSaveFailStage::BeforeRename),
            ..AtomicSaveTestHooks::default()
        };
        assert!(save_document_atomic(&resolved, &request, &hooks).is_err());
        let after = fs::read_to_string(&resolved.canonical).expect("after");
        assert_eq!(before, after);
        assert_no_save_temp_files(&root);
    }

    #[test]
    fn rejects_save_when_fingerprint_changed() {
        let (_root, resolved) = temp_workspace("changed");
        let stale = crate::domain::document::DiskFingerprint {
            byte_length: 1,
            modified_at_ms: 1,
            content_hash: "stale".to_string(),
            file_id: None,
        };
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: "new\n".to_string(),
            expected_fingerprint: Some(stale),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: true,
        };
        assert!(matches!(
            save_document_atomic(&resolved, &request, &AtomicSaveTestHooks::default()),
            Err(AppError::DiskChanged)
        ));
    }

    /// Documents replace-over-existing without delete-first (SEC-P6-002 / INV-1).
    /// Exercised on the host OS; Windows uses the same `fs::rename` path.
    #[test]
    fn replace_file_overwrites_existing_without_delete_first() {
        let (_root, resolved) = temp_workspace("replace-existing");
        let before = fs::read_to_string(&resolved.canonical).expect("before");
        assert_eq!(before, "original\n");
        let current = read_bytes_from_path(&resolved.canonical).expect("read");
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: "replaced\n".to_string(),
            expected_fingerprint: Some(current.fingerprint),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: true,
        };
        save_document_atomic(&resolved, &request, &AtomicSaveTestHooks::default()).expect("save");
        let after = fs::read_to_string(&resolved.canonical).expect("after");
        assert_eq!(after, "replaced\n");
        // Destination must still exist continuously via rename-replace (no delete-first gap).
        assert!(resolved.canonical.exists());
    }

    #[test]
    fn rejects_save_payload_over_hard_max_bytes() {
        let (_root, resolved) = temp_workspace("oversize");
        let current = read_bytes_from_path(&resolved.canonical).expect("read");
        let oversized = "x".repeat((HARD_MAX_BYTES as usize) + 1);
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: oversized,
            expected_fingerprint: Some(current.fingerprint),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: false,
        };
        assert!(matches!(
            save_document_atomic(&resolved, &request, &AtomicSaveTestHooks::default()),
            Err(AppError::WriteFailed)
        ));
        let after = fs::read_to_string(&resolved.canonical).expect("after");
        assert_eq!(after, "original\n");
    }

    #[test]
    fn recreate_cannot_replace_a_file_that_reappears_at_publication() {
        let (root, resolved) = temp_workspace("reappeared");
        fs::remove_file(&resolved.canonical).expect("missing");
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: "local".into(),
            expected_fingerprint: None,
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: false,
        };
        let hooks = AtomicSaveTestHooks {
            before_save_as_publish: Some(|path| fs::write(path, "external").expect("reappear")),
            ..AtomicSaveTestHooks::default()
        };
        assert!(matches!(
            save_document_atomic(&resolved, &request, &hooks),
            Err(AppError::DiskChanged)
        ));
        assert_eq!(fs::read(&resolved.canonical).expect("disk"), b"external");
        assert_no_save_temp_files(&root);
        fs::remove_file(&resolved.canonical).expect("missing again");
        save_document_atomic(&resolved, &request, &AtomicSaveTestHooks::default())
            .expect("recreate");
        assert_eq!(fs::read(&resolved.canonical).expect("disk"), b"local");
        assert_no_save_temp_files(&root);
    }

    #[test]
    fn never_acknowledges_another_writers_bytes() {
        let (dir, mut auth, lease_id, path) = select_save_as_destination(Some(b"original"));
        let lease = auth.consume_document_save_lease(&lease_id).expect("lease");
        let hooks = AtomicSaveTestHooks {
            after_publish: Some(|path| fs::write(path, "theirs\r\n").expect("edit")),
            ..AtomicSaveTestHooks::default()
        };
        assert!(matches!(
            save_document_as_atomic(
                &lease,
                "ours!!",
                &SupportedEncoding::Utf8,
                &LineEnding::Crlf,
                true,
                &hooks
            ),
            Err(AppError::DiskChanged)
        ));
        assert_eq!(fs::read(path).expect("disk"), b"theirs\r\n");
        assert_no_save_temp_files(dir.path());
    }

    #[cfg(unix)]
    #[test]
    fn replacement_preserves_private_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, mut auth, lease_id, path) = select_save_as_destination(Some(b"private"));
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).expect("private");
        let lease = auth.consume_document_save_lease(&lease_id).expect("lease");
        write_selected_document(&lease, &AtomicSaveTestHooks::default()).expect("replace");
        assert_eq!(
            fs::metadata(path).expect("mode").permissions().mode() & 0o777,
            0o600
        );
    }

    #[test]
    fn stale_save_does_not_recreate_a_deleted_document() {
        let (root, resolved) = temp_workspace("deleted-before-save");
        let request = SaveDocumentRequest {
            path: path_to_string(&resolved.canonical),
            text: "changed".into(),
            expected_fingerprint: Some(fingerprint_file(&resolved.canonical).expect("original")),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: false,
        };
        fs::remove_file(&resolved.canonical).expect("external deletion");
        assert!(matches!(
            save_document_atomic(&resolved, &request, &AtomicSaveTestHooks::default()),
            Err(AppError::DiskChanged)
        ));
        assert!(!resolved.canonical.exists());
        assert_no_save_temp_files(&root);
    }

    #[test]
    fn save_and_save_as_share_one_version_check() {
        let (dir, mut auth, lease_id, destination) = select_save_as_destination(Some(b"original"));
        let lease = auth.consume_document_save_lease(&lease_id).expect("lease");
        let request = SaveDocumentRequest {
            path: path_to_string(&destination),
            text: "ordinary save".into(),
            expected_fingerprint: Some(fingerprint_file(&destination).expect("original")),
            encoding: SupportedEncoding::Utf8,
            line_ending: LineEnding::Lf,
            had_final_newline: false,
        };
        let barrier = std::sync::Barrier::new(2);
        let (ordinary, save_as) = std::thread::scope(|scope| {
            let writer = scope.spawn(|| {
                barrier.wait();
                save_document_atomic(&lease.resolved, &request, &AtomicSaveTestHooks::default())
            });
            barrier.wait();
            let selected = write_selected_document(&lease, &AtomicSaveTestHooks::default());
            (writer.join().expect("writer"), selected)
        });
        let expected = match (ordinary, save_as) {
            (Ok(receipt), Err(AppError::DiskChanged)) => (receipt, "ordinary save"),
            (Err(AppError::DiskChanged), Ok(receipt)) => (receipt, "Новый текст\n"),
            results => panic!("exactly one save must win: {results:?}"),
        };
        assert_eq!(fs::read_to_string(&destination).expect("disk"), expected.1);
        assert_eq!(
            fingerprint_file(&destination).expect("disk"),
            expected.0.fingerprint
        );
        assert_no_save_temp_files(dir.path());
    }

    /// P10-02 chaos: two concurrent saves sharing the same expected fingerprint —
    /// exactly one wins; the loser gets `DiskChanged`; destination remains valid UTF-8.
    #[test]
    fn concurrent_saves_same_fingerprint_one_wins() {
        use std::sync::{Arc, Barrier};
        use std::thread;

        let (root, resolved) = temp_workspace("concurrent-fp");
        let current = read_bytes_from_path(&resolved.canonical).expect("read");
        let path = path_to_string(&resolved.canonical);
        let fp = current.fingerprint.clone();
        let barrier = Arc::new(Barrier::new(2));
        let resolved_a = resolved.clone();
        let resolved_b = resolved.clone();
        let path_a = path.clone();
        let path_b = path;
        let fp_a = fp.clone();
        let fp_b = fp;

        let barrier_a = Arc::clone(&barrier);
        let handle_a = thread::spawn(move || {
            barrier_a.wait();
            save_document_atomic(
                &resolved_a,
                &SaveDocumentRequest {
                    path: path_a,
                    text: "writer-a\n".to_string(),
                    expected_fingerprint: Some(fp_a),
                    encoding: SupportedEncoding::Utf8,
                    line_ending: LineEnding::Lf,
                    had_final_newline: true,
                },
                &AtomicSaveTestHooks::default(),
            )
        });
        let barrier_b = Arc::clone(&barrier);
        let handle_b = thread::spawn(move || {
            barrier_b.wait();
            save_document_atomic(
                &resolved_b,
                &SaveDocumentRequest {
                    path: path_b,
                    text: "writer-b\n".to_string(),
                    expected_fingerprint: Some(fp_b),
                    encoding: SupportedEncoding::Utf8,
                    line_ending: LineEnding::Lf,
                    had_final_newline: true,
                },
                &AtomicSaveTestHooks::default(),
            )
        });

        let result_a = handle_a.join().expect("join a");
        let result_b = handle_b.join().expect("join b");
        let wins = usize::from(result_a.is_ok()) + usize::from(result_b.is_ok());
        assert_eq!(
            wins, 1,
            "exactly one concurrent save should succeed: {result_a:?} / {result_b:?}"
        );
        let (receipt, expected_text) = match (result_a, result_b) {
            (Ok(receipt), Err(AppError::DiskChanged)) => (receipt, "writer-a\n"),
            (Err(AppError::DiskChanged), Ok(receipt)) => (receipt, "writer-b\n"),
            results => panic!("stale save must report a conflict: {results:?}"),
        };
        let after = fs::read_to_string(&resolved.canonical).expect("after");
        assert_eq!(after, expected_text);
        assert_eq!(
            fingerprint_file(&resolved.canonical).expect("disk"),
            receipt.fingerprint
        );
        assert_no_save_temp_files(&root);
    }
}
