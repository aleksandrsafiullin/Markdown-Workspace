use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::domain::errors::AppError;
use crate::services::asset_io::MAX_ASSET_BYTES;
use crate::services::document_io::HARD_MAX_BYTES;
use crate::services::path_auth::{PathAuthService, ResolvedPath};

/// Same bound as document hard max (32 MiB).
pub const MAX_EXPORT_HTML_BYTES: u64 = HARD_MAX_BYTES;
pub const MAX_EXPORT_ASSET_COPIES: usize = 500;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetCopyRequest {
    pub source_path: String,
    pub relative_dest: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportStandaloneHtmlRequest {
    /// Internal-only canonical destination; the renderer uses the lease DTO below.
    pub destination_path: String,
    pub html: String,
    pub asset_copies: Vec<AssetCopyRequest>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportStandaloneHtmlIpcRequest {
    pub lease_id: String,
    pub html: String,
    pub asset_copies: Vec<AssetCopyRequest>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportStandaloneHtmlResponse {
    pub canonical_path: String,
    pub bytes_written: u64,
    pub assets_copied: u32,
    pub warnings: Vec<String>,
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

fn unique_stamp() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| duration.as_nanos())
}

fn is_html_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| {
            let lower = ext.to_ascii_lowercase();
            lower == "html" || lower == "htm"
        })
}

/// A planned destination must be exactly `{htmlStem}-assets/<fileName>` relative to the
/// HTML parent: one fixed directory segment and one file segment. Nested segments are
/// rejected so the only directory this service ever creates is the assets directory itself.
fn validate_relative_dest(relative: &str, html_stem: &str) -> Result<PathBuf, AppError> {
    if relative.is_empty() || Path::new(relative).is_absolute() {
        return Err(AppError::InvalidPath);
    }
    let normalized = relative.replace('\\', "/");
    if normalized.contains('\0') || normalized.starts_with('/') {
        return Err(AppError::InvalidPath);
    }
    let path = Path::new(&normalized);
    let mut components = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => components.push(part.to_os_string()),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::InvalidPath);
            }
        }
    }
    let [dir, file] = components.as_slice() else {
        return Err(AppError::InvalidPath);
    };
    if *dir != std::ffi::OsString::from(format!("{html_stem}-assets")) {
        return Err(AppError::InvalidPath);
    }
    let file_name = file.to_string_lossy();
    if file_name.is_empty() || file_name == "." || file_name == ".." {
        return Err(AppError::InvalidPath);
    }
    Ok(PathBuf::from(dir).join(file))
}

fn write_temp_then_rename(parent: &Path, dest: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let temp_path = parent.join(format!(".mw-export-{}.tmp", unique_stamp()));
    let write_result = (|| -> Result<(), AppError> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)
            .map_err(|_| AppError::ExportFailed)?;
        file.write_all(bytes).map_err(|_| AppError::ExportFailed)?;
        file.flush().map_err(|_| AppError::ExportFailed)?;
        file.sync_all().map_err(|_| AppError::ExportFailed)?;
        Ok(())
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp_path);
        return Err(error);
    }
    if let Err(error) = fs::rename(&temp_path, dest) {
        let _ = fs::remove_file(&temp_path);
        let _ = error;
        return Err(AppError::ExportFailed);
    }
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

/// Copy each planned asset into `{htmlStem}-assets/`. Individual failures degrade to warnings
/// so the already-written HTML is still delivered (FR-EXPORT-006).
fn copy_planned_assets(
    auth: &PathAuthService,
    parent: &Path,
    html_stem: &str,
    planned: Vec<(ResolvedPath, PathBuf)>,
    warnings: &mut Vec<String>,
) -> u32 {
    if planned.is_empty() {
        return 0;
    }
    let assets_dir = parent.join(format!("{html_stem}-assets"));
    // ONLY mkdir {htmlStem}-assets/ when copies are needed.
    if fs::create_dir_all(&assets_dir).is_err() {
        warnings.push("assetsDirCreateFailed".to_string());
        return 0;
    }
    // The assets directory can pre-exist as a symlink; re-resolve it and require containment
    // under the authorized HTML parent before writing into it.
    let Some(assets_canonical) = fs::canonicalize(&assets_dir)
        .ok()
        .filter(|canonical| canonical.starts_with(parent) || auth.is_authorized(canonical))
    else {
        warnings.push("assetsDirCreateFailed".to_string());
        return 0;
    };

    let mut copied = 0_u32;
    for (source, relative) in planned {
        // W1: overwrite the exact planned `relativeDest`. The HTML `img[src]` values are
        // already fixed, so a new basename must never be invented here even when a file
        // already exists at that path.
        let Some(file_name) = relative.file_name() else {
            warnings.push("assetCopyFailed".to_string());
            continue;
        };
        // SEC-P8-01-009: a missing, non-file, or oversize source degrades this one copy to a
        // warning. The HTML is already on disk, so the export must not be turned into a hard
        // failure and the remaining assets must still be copied.
        let Ok(meta) = fs::metadata(&source.canonical) else {
            warnings.push("assetCopyFailed".to_string());
            continue;
        };
        if !meta.is_file() || meta.len() > MAX_ASSET_BYTES {
            warnings.push("assetCopyFailed".to_string());
            continue;
        }
        let dest_file = assets_canonical.join(file_name);
        match fs::read(&source.canonical) {
            Ok(bytes) if write_temp_then_rename(&assets_canonical, &dest_file, &bytes).is_ok() => {
                copied = copied.saturating_add(1);
            }
            _ => warnings.push("assetCopyFailed".to_string()),
        }
    }
    copied
}

pub fn export_standalone_html(
    auth: &PathAuthService,
    request: &ExportStandaloneHtmlRequest,
) -> Result<ExportStandaloneHtmlResponse, AppError> {
    let resolved_dest = auth.resolve_authorized_path(&request.destination_path)?;
    export_standalone_html_at(auth, &resolved_dest, request)
}

/// Export to the exact destination consumed from an operation-bound Rust lease.
pub fn export_standalone_html_at(
    auth: &PathAuthService,
    resolved_dest: &ResolvedPath,
    request: &ExportStandaloneHtmlRequest,
) -> Result<ExportStandaloneHtmlResponse, AppError> {
    let html_bytes = request.html.as_bytes();
    if html_bytes.len() as u64 > MAX_EXPORT_HTML_BYTES {
        return Err(AppError::ExportFailed);
    }
    if request.asset_copies.len() > MAX_EXPORT_ASSET_COPIES {
        return Err(AppError::ExportFailed);
    }

    let dest_input = Path::new(&request.destination_path);
    if !is_html_extension(dest_input) {
        return Err(AppError::InvalidPath);
    }

    // Parent must already exist — never mkdir missing HTML parents (D5).
    let parent_for_check = if dest_input.is_absolute() {
        dest_input
            .parent()
            .ok_or(AppError::InvalidPath)?
            .to_path_buf()
    } else {
        let cwd = std::env::current_dir().map_err(|_| AppError::InvalidPath)?;
        cwd.join(dest_input)
            .parent()
            .ok_or(AppError::InvalidPath)?
            .to_path_buf()
    };
    if !parent_for_check.is_dir() {
        return Err(AppError::InvalidPath);
    }

    let dest_path = resolved_dest.canonical.clone();
    // SEC-P8-01-001: after PathAuth canonicalize, the *target* must still be HTML.
    // A pre-canonical `export.html` symlink whose target is `notes.md` would otherwise
    // overwrite the Markdown file (IPC trust boundary — do not trust the request suffix).
    if !is_html_extension(&dest_path) {
        return Err(AppError::InvalidPath);
    }
    let parent = dest_path
        .parent()
        .ok_or(AppError::InvalidPath)?
        .to_path_buf();
    if !parent.is_dir() {
        return Err(AppError::InvalidPath);
    }
    // The exact parent was selected by the Rust Save lease. It need not be a
    // persisted workspace root, but it must remain the canonical parent.
    let dest_canonical = path_to_string(&dest_path);

    let html_stem = dest_path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("Untitled")
        .to_string();

    // Only trust violations abort before the HTML write: a malformed `relativeDest` shape or
    // an unauthorized source means the request itself cannot be honoured. Per-file I/O
    // problems (missing / non-file / oversize) are decided inside `copy_planned_assets` so
    // they degrade to `assetCopyFailed` warnings instead of losing the export (D2 / D5.6).
    let mut validated_copies: Vec<(ResolvedPath, PathBuf)> = Vec::new();
    for copy in &request.asset_copies {
        let relative = validate_relative_dest(&copy.relative_dest, &html_stem)?;
        let source = auth.resolve_authorized_path(&copy.source_path)?;
        validated_copies.push((source, relative));
    }

    write_temp_then_rename(&parent, &dest_path, html_bytes)?;

    let mut warnings = Vec::new();
    let assets_copied =
        copy_planned_assets(auth, &parent, &html_stem, validated_copies, &mut warnings);

    Ok(ExportStandaloneHtmlResponse {
        canonical_path: dest_canonical,
        bytes_written: html_bytes.len() as u64,
        assets_copied,
        warnings,
    })
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-html-export-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("mkdir");
        fs::canonicalize(&path).expect("canonicalize")
    }

    /// Mirrors production: the frontend authorizes the destination parent before invoking.
    fn authorized(root: &Path) -> PathAuthService {
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(root))
            .expect("auth");
        auth
    }

    #[test]
    fn happy_path_atomic_write() {
        let root = temp_dir("happy");
        let dest = root.join("out.html");
        let auth = authorized(&root);
        let response = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html>ok</html>".into(),
                asset_copies: vec![],
            },
        )
        .expect("export");
        assert!(dest.exists());
        assert_eq!(fs::read_to_string(&dest).expect("read"), "<html>ok</html>");
        assert_eq!(response.bytes_written, 15);
        assert!(!root.join("out-assets").exists());
    }

    #[test]
    fn missing_html_parent_errors_without_creating() {
        let root = temp_dir("missing-parent");
        let missing_parent = root.join("nope").join("nested");
        let dest = missing_parent.join("out.html");
        assert!(!missing_parent.exists());
        let auth = authorized(&root);
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![],
            },
        )
        .expect_err("must fail");
        assert!(matches!(
            err,
            AppError::InvalidPath | AppError::ExportFailed | AppError::PermissionDenied
        ));
        assert!(!missing_parent.exists());
    }

    #[test]
    fn empty_copies_does_not_create_assets_dir() {
        let root = temp_dir("no-assets");
        let dest = root.join("note.html");
        let auth = authorized(&root);
        export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![],
            },
        )
        .expect("export");
        assert!(!root.join("note-assets").exists());
    }

    #[test]
    fn linked_copy_creates_stem_assets_dir() {
        let root = temp_dir("linked");
        let img = root.join("photo.png");
        fs::write(&img, [1, 2, 3, 4]).expect("img");
        let dest = root.join("doc.html");
        let auth = authorized(&root);
        let response = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html><img src=\"doc-assets/photo.png\"/></html>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&img),
                    relative_dest: "doc-assets/photo.png".into(),
                }],
            },
        )
        .expect("export");
        assert_eq!(response.assets_copied, 1);
        assert!(response.warnings.is_empty());
        assert_eq!(
            fs::read(root.join("doc-assets").join("photo.png")).expect("copy"),
            vec![1, 2, 3, 4]
        );
    }

    /// W1: the planned `relativeDest` is authoritative because the HTML `img[src]` is already
    /// fixed. A pre-existing file at that exact path is replaced, and no `name-2` variant is
    /// invented on disk.
    #[test]
    fn linked_copy_overwrites_exact_relative_dest() {
        let root = temp_dir("linked-overwrite");
        let img = root.join("photo.png");
        fs::write(&img, [1, 2, 3, 4]).expect("img");
        let assets = root.join("doc-assets");
        fs::create_dir_all(&assets).expect("assets");
        fs::write(assets.join("photo.png"), [9]).expect("existing");

        let dest = root.join("doc.html");
        let auth = authorized(&root);
        let response = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html><img src=\"doc-assets/photo.png\"/></html>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&img),
                    relative_dest: "doc-assets/photo.png".into(),
                }],
            },
        )
        .expect("export");
        assert_eq!(response.assets_copied, 1);
        assert_eq!(
            fs::read(assets.join("photo.png")).expect("overwritten"),
            vec![1, 2, 3, 4]
        );
        assert!(
            !assets.join("photo-2.png").exists(),
            "Rust must not invent a new basename after the HTML src is fixed"
        );
    }

    /// SEC-P8-01-009: an oversize asset must not destroy the export. The HTML is written and
    /// the single failing copy is reported as `assetCopyFailed`.
    #[test]
    fn oversize_asset_degrades_to_warning() {
        let root = temp_dir("oversize-asset");
        let big = root.join("big.png");
        let file = File::create(&big).expect("create");
        file.set_len(MAX_ASSET_BYTES + 1).expect("set_len");
        drop(file);
        let dest = root.join("doc.html");
        let auth = authorized(&root);
        let response = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&big),
                    relative_dest: "doc-assets/big.png".into(),
                }],
            },
        )
        .expect("soft success");
        assert!(dest.exists(), "HTML must still be written");
        assert_eq!(response.assets_copied, 0);
        assert_eq!(response.warnings, vec!["assetCopyFailed".to_string()]);
        assert!(!root.join("doc-assets").join("big.png").exists());
    }

    #[test]
    fn missing_asset_source_degrades_to_warning() {
        let root = temp_dir("missing-asset");
        let dest = root.join("doc.html");
        let auth = authorized(&root);
        let response = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&root.join("gone.png")),
                    relative_dest: "doc-assets/gone.png".into(),
                }],
            },
        )
        .expect("soft success");
        assert!(dest.exists());
        assert_eq!(response.assets_copied, 0);
        assert_eq!(response.warnings, vec!["assetCopyFailed".to_string()]);
    }

    #[test]
    fn directory_asset_source_degrades_to_warning() {
        let root = temp_dir("dir-asset");
        let dir_source = root.join("notafile.png");
        fs::create_dir_all(&dir_source).expect("mkdir");
        let dest = root.join("doc.html");
        let auth = authorized(&root);
        let response = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&dir_source),
                    relative_dest: "doc-assets/notafile.png".into(),
                }],
            },
        )
        .expect("soft success");
        assert!(dest.exists());
        assert_eq!(response.assets_copied, 0);
        assert_eq!(response.warnings, vec!["assetCopyFailed".to_string()]);
    }

    /// One bad asset must not stop the remaining planned copies.
    #[test]
    fn bad_asset_does_not_block_sibling_copies() {
        let root = temp_dir("mixed-assets");
        let good = root.join("ok.png");
        fs::write(&good, [5, 6, 7]).expect("img");
        let dest = root.join("doc.html");
        let auth = authorized(&root);
        let response = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![
                    AssetCopyRequest {
                        source_path: path_to_string(&root.join("gone.png")),
                        relative_dest: "doc-assets/gone.png".into(),
                    },
                    AssetCopyRequest {
                        source_path: path_to_string(&good),
                        relative_dest: "doc-assets/ok.png".into(),
                    },
                ],
            },
        )
        .expect("soft success");
        assert_eq!(response.assets_copied, 1);
        assert_eq!(response.warnings, vec!["assetCopyFailed".to_string()]);
        assert_eq!(
            fs::read(root.join("doc-assets").join("ok.png")).expect("copy"),
            vec![5, 6, 7]
        );
    }

    /// Trust violations still fail hard *before* the HTML write: a malformed `relativeDest`
    /// shape means the request cannot be honoured at all.
    #[test]
    fn rejects_nested_relative_dest() {
        let root = temp_dir("nested");
        let dest = root.join("x.html");
        let img = root.join("a.png");
        fs::write(&img, [1]).expect("img");
        let auth = authorized(&root);
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&img),
                    relative_dest: "x-assets/nested/a.png".into(),
                }],
            },
        )
        .expect_err("nested");
        assert!(matches!(err, AppError::InvalidPath));
        assert!(!root.join("x-assets").exists());
    }

    #[test]
    fn rejects_unauthorized_destination() {
        let root = temp_dir("unauthorized");
        let dest = root.join("out.html");
        let auth = PathAuthService::new();
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![],
            },
        )
        .expect_err("unauthorized");
        assert!(matches!(
            err,
            AppError::PermissionDenied | AppError::OutsideAuthorizedScope
        ));
        assert!(!dest.exists());
    }

    #[test]
    fn rejects_unauthorized_asset_source() {
        let root = temp_dir("unauthorized-asset");
        let outside = temp_dir("unauthorized-asset-outside");
        let img = outside.join("secret.png");
        fs::write(&img, [7]).expect("img");
        let dest = root.join("doc.html");
        let auth = authorized(&root);
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&img),
                    relative_dest: "doc-assets/secret.png".into(),
                }],
            },
        )
        .expect_err("unauthorized source");
        assert!(matches!(
            err,
            AppError::PermissionDenied | AppError::OutsideAuthorizedScope
        ));
        assert!(!dest.exists());
        assert!(!root.join("doc-assets").exists());
    }

    #[test]
    fn rejects_path_traversal_in_relative_dest() {
        let root = temp_dir("trav");
        let dest = root.join("x.html");
        let img = root.join("a.png");
        fs::write(&img, [1]).expect("img");
        let auth = authorized(&root);
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![AssetCopyRequest {
                    source_path: path_to_string(&img),
                    relative_dest: "x-assets/../../etc/passwd".into(),
                }],
            },
        )
        .expect_err("trav");
        assert!(matches!(err, AppError::InvalidPath));
    }

    #[test]
    fn failure_does_not_modify_sibling_markdown() {
        let root = temp_dir("md-safe");
        let md = root.join("source.md");
        fs::write(&md, "sacred\n").expect("md");
        let before = fs::read(&md).expect("before");
        let dest = root.join("nope").join("out.html");
        let auth = authorized(&root);
        let _ = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![],
            },
        );
        assert_eq!(fs::read(&md).expect("after"), before);
    }

    #[test]
    fn oversize_html_rejected() {
        let root = temp_dir("oversize");
        let dest = root.join("big.html");
        let auth = authorized(&root);
        let huge = "x".repeat((MAX_EXPORT_HTML_BYTES as usize) + 1);
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: huge,
                asset_copies: vec![],
            },
        )
        .expect_err("oversize");
        assert!(matches!(err, AppError::ExportFailed));
        assert!(!dest.exists());
    }

    #[test]
    fn rejects_non_html_extension() {
        let root = temp_dir("ext");
        let dest = root.join("out.md");
        let auth = authorized(&root);
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&dest),
                html: "<html/>".into(),
                asset_copies: vec![],
            },
        )
        .expect_err("ext");
        assert!(matches!(err, AppError::InvalidPath));
    }

    /// SEC-P8-01-001: `export.html` → symlink → `notes.md` must not overwrite Markdown.
    #[test]
    #[cfg(unix)]
    fn rejects_html_symlink_to_markdown_target() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("symlink-html-to-md");
        let md_target = root.join("notes.md");
        fs::write(&md_target, "sacred markdown\n").expect("write md");
        let before = fs::read(&md_target).expect("before");
        let link = root.join("export.html");
        symlink(&md_target, &link).expect("symlink");

        let auth = authorized(&root);
        let err = export_standalone_html(
            &auth,
            &ExportStandaloneHtmlRequest {
                destination_path: path_to_string(&link),
                html: "<html>overwrite</html>".into(),
                asset_copies: vec![],
            },
        )
        .expect_err("symlink to md");
        assert!(matches!(err, AppError::InvalidPath));
        assert_eq!(fs::read(&md_target).expect("after"), before);
        assert!(
            !fs::read_to_string(&md_target)
                .expect("read")
                .contains("overwrite"),
            "markdown target must remain unchanged"
        );
    }
}
