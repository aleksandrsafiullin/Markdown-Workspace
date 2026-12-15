//! Privacy-preserving diagnostics ZIP bundle (P8-08 / FR-SET-008).

use std::fs::{self, File, OpenOptions};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Map, Value};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::domain::errors::AppError;
use crate::services::build_env::{
    sanitize_build_time_utc, sanitize_git_commit, sanitize_target_triple, sanitize_update_channel,
};
use crate::services::diagnostics_log::{
    is_allowlisted_log_name, DiagnosticsLog, LOG_FILE_ALLOWLIST,
};
use crate::services::path_redaction::{redact_path_str, scrub_path_substrings, sha256_prefix12};

pub const MAX_BUNDLE_UNCOMPRESSED_BYTES: u64 = 32 * 1024 * 1024;
pub const DIAGNOSTICS_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsPreviewDto {
    pub included_by_default: Vec<PreviewMember>,
    pub always_excluded: Vec<String>,
    pub logs: Vec<PreviewLogFile>,
    pub include_logs_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewMember {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewLogFile {
    pub name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsExportResponse {
    pub destination_path: String,
    pub bytes_written: u64,
    pub include_logs: bool,
    pub member_count: u32,
}

#[derive(Debug)]
pub struct BundleInputs {
    pub settings: Value,
    pub workspace_root_paths: Vec<String>,
    pub recent_paths: Vec<String>,
    pub app_data_dir: PathBuf,
    pub logs: Option<DiagnosticsLog>,
}

fn unique_stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
}

fn is_zip_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

fn is_under_dir(path: &Path, root: &Path) -> bool {
    path.starts_with(root)
}

/// Save-As resolve: parent canonicalize + join leaf; existing paths canonicalize fully.
/// Mirrors SEC-P8-01-001: post-canonicalize `.zip`, exists-not-file, symlink-to-non-zip.
pub fn resolve_diagnostics_destination(
    destination_path: &str,
    app_data_dir: &Path,
) -> Result<PathBuf, AppError> {
    let input = Path::new(destination_path);
    if destination_path.is_empty() || destination_path.contains('\0') {
        return Err(AppError::InvalidPath);
    }
    let leaf = input
        .file_name()
        .filter(|name| !name.is_empty())
        .ok_or(AppError::InvalidPath)?;

    let parent = input
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or(AppError::InvalidPath)?;
    if !parent.is_dir() {
        return Err(AppError::InvalidPath);
    }
    let parent_canon = fs::canonicalize(parent).map_err(|_| AppError::InvalidPath)?;

    let final_path = if input.exists() {
        let canon = fs::canonicalize(input).map_err(|_| AppError::InvalidPath)?;
        let meta = fs::metadata(&canon).map_err(|_| AppError::InvalidPath)?;
        if !meta.is_file() {
            // exists-not-file (dir/device)
            return Err(AppError::InvalidPath);
        }
        if !is_zip_extension(&canon) {
            // symlink → non-zip (or any non-zip target)
            return Err(AppError::InvalidPath);
        }
        canon
    } else {
        let joined = parent_canon.join(leaf);
        if !is_zip_extension(&joined) {
            return Err(AppError::InvalidPath);
        }
        joined
    };

    // Reject destination under entire app_data_dir tree.
    let app_data_canon =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    if is_under_dir(&parent_canon, &app_data_canon) || is_under_dir(&final_path, &app_data_canon) {
        return Err(AppError::InvalidPath);
    }

    Ok(final_path)
}

pub fn build_preview(logs: Option<&DiagnosticsLog>) -> DiagnosticsPreviewDto {
    let log_files = logs
        .map(DiagnosticsLog::list_allowlisted)
        .unwrap_or_default()
        .into_iter()
        .map(|info| PreviewLogFile {
            name: info.name,
            size_bytes: info.size_bytes,
        })
        .collect();

    DiagnosticsPreviewDto {
        included_by_default: vec![
            PreviewMember {
                id: "build-metadata.json".into(),
                label: "build-metadata.json".into(),
            },
            PreviewMember {
                id: "platform.json".into(),
                label: "platform.json".into(),
            },
            PreviewMember {
                id: "config-summary.json".into(),
                label: "config-summary.json".into(),
            },
            PreviewMember {
                id: "logs/".into(),
                label: "logs/ (optional)".into(),
            },
        ],
        always_excluded: vec![
            "recovery/**".into(),
            "destination under {app_data_dir}".into(),
            "document contents".into(),
            "search queries".into(),
            "search hit/snippet text".into(),
            "full personal paths".into(),
            "custom CSS source".into(),
            "session buffers".into(),
            "logs/.bundle-staging/**".into(),
        ],
        logs: log_files,
        include_logs_default: true,
    }
}

pub fn build_config_summary(
    settings: &Value,
    workspace_root_paths: &[String],
    recent_paths: &[String],
) -> Value {
    let mut summary = Map::new();
    summary.insert("schemaVersion".into(), json!(DIAGNOSTICS_SCHEMA_VERSION));

    if let Some(obj) = settings.as_object() {
        for (key, value) in obj {
            if key == "preview" {
                summary.insert("preview".into(), redact_preview_section(value));
            } else {
                summary.insert(key.clone(), value.clone());
            }
        }
    }

    let roots: Vec<Value> = workspace_root_paths
        .iter()
        .map(|path| {
            let redacted = redact_path_str(path);
            json!({
                "pathBasename": redacted.path_basename,
                "pathHash12": redacted.path_hash12,
            })
        })
        .collect();
    summary.insert("workspaceRootCount".into(), json!(roots.len()));
    summary.insert("workspaceRoots".into(), Value::Array(roots));

    let recent: Vec<Value> = recent_paths
        .iter()
        .map(|path| {
            let redacted = redact_path_str(path);
            json!({
                "pathBasename": redacted.path_basename,
                "pathHash12": redacted.path_hash12,
            })
        })
        .collect();
    summary.insert("recent".into(), Value::Array(recent));

    let mut value = Value::Object(summary);
    scrub_value_paths(&mut value);
    value
}

fn redact_preview_section(preview: &Value) -> Value {
    let mut out = Map::new();
    if let Some(obj) = preview.as_object() {
        for (key, value) in obj {
            if key == "customCss" {
                let css = value.as_str().unwrap_or("");
                out.insert(
                    "customCss".into(),
                    json!({
                        "length": css.len(),
                        "sha256Prefix12": sha256_prefix12(css.as_bytes()),
                    }),
                );
            } else {
                out.insert(key.clone(), value.clone());
            }
        }
    }
    Value::Object(out)
}

fn scrub_value_paths(value: &mut Value) {
    match value {
        Value::String(s) => {
            *s = scrub_path_substrings(s);
        }
        Value::Array(items) => {
            for item in items {
                scrub_value_paths(item);
            }
        }
        Value::Object(map) => {
            for (key, item) in map.iter_mut() {
                if key == "pathBasename" || key == "pathHash12" || key == "sha256Prefix12" {
                    continue;
                }
                scrub_value_paths(item);
            }
        }
        _ => {}
    }
}

fn build_metadata_json() -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "gitCommit": sanitize_git_commit(option_env!("MW_GIT_COMMIT").unwrap_or("unknown")),
        "buildTimeUtc": sanitize_build_time_utc(option_env!("MW_BUILD_TIME").unwrap_or("unknown")),
        "targetTriple": sanitize_target_triple(option_env!("MW_TARGET_TRIPLE").unwrap_or("unknown")),
        "updateChannel": sanitize_update_channel(option_env!("MW_UPDATE_CHANNEL").unwrap_or("dev")),
    })
}

fn build_platform_json() -> Value {
    json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "family": std::env::consts::FAMILY,
        "targetTriple": sanitize_target_triple(option_env!("MW_TARGET_TRIPLE").unwrap_or("unknown")),
    })
}

fn utc_stamp() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".into())
}

#[allow(clippy::too_many_lines)]
pub fn export_diagnostics_bundle(
    destination_path: &str,
    include_logs: bool,
    inputs: &BundleInputs,
) -> Result<DiagnosticsExportResponse, AppError> {
    let dest = resolve_diagnostics_destination(destination_path, &inputs.app_data_dir)?;
    let parent = dest.parent().ok_or(AppError::InvalidPath)?;
    if !parent.is_dir() {
        return Err(AppError::InvalidPath);
    }

    let config_summary = build_config_summary(
        &inputs.settings,
        &inputs.workspace_root_paths,
        &inputs.recent_paths,
    );
    let build_meta = build_metadata_json();
    let platform = build_platform_json();

    let mut members: Vec<String> = vec![
        "manifest.json".into(),
        "build-metadata.json".into(),
        "platform.json".into(),
        "config-summary.json".into(),
    ];

    let mut log_members: Vec<(String, Vec<u8>)> = Vec::new();
    if include_logs {
        if let Some(log) = &inputs.logs {
            for name in LOG_FILE_ALLOWLIST {
                if !is_allowlisted_log_name(name) {
                    continue;
                }
                let path = log.logs_dir().join(name);
                if let Ok(bytes) = fs::read(&path) {
                    let zip_name = format!("logs/{name}");
                    members.push(zip_name.clone());
                    log_members.push((zip_name, bytes));
                }
            }
        }
    }

    let manifest = json!({
        "schemaVersion": DIAGNOSTICS_SCHEMA_VERSION,
        "generatedAtUtc": utc_stamp(),
        "appVersion": env!("CARGO_PKG_VERSION"),
        "includeLogs": include_logs,
        "members": members,
    });

    let mut uncompressed: u64 = 0;
    let mut add_size = |bytes: &[u8]| -> Result<(), AppError> {
        uncompressed = uncompressed.saturating_add(bytes.len() as u64);
        if uncompressed > MAX_BUNDLE_UNCOMPRESSED_BYTES {
            return Err(AppError::ExportFailed);
        }
        Ok(())
    };

    let manifest_bytes =
        serde_json::to_vec_pretty(&manifest).map_err(|_| AppError::ExportFailed)?;
    let build_bytes = serde_json::to_vec_pretty(&build_meta).map_err(|_| AppError::ExportFailed)?;
    let platform_bytes =
        serde_json::to_vec_pretty(&platform).map_err(|_| AppError::ExportFailed)?;
    let config_bytes =
        serde_json::to_vec_pretty(&config_summary).map_err(|_| AppError::ExportFailed)?;
    add_size(&manifest_bytes)?;
    add_size(&build_bytes)?;
    add_size(&platform_bytes)?;
    add_size(&config_bytes)?;
    for (_, bytes) in &log_members {
        add_size(bytes)?;
    }

    let tmp_path = parent.join(format!(".mw-diagnostics-{}.tmp", unique_stamp()));
    let write_result = (|| -> Result<u64, AppError> {
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|_| AppError::ExportFailed)?;
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        zip.start_file("manifest.json", options)
            .map_err(|_| AppError::ExportFailed)?;
        zip.write_all(&manifest_bytes)
            .map_err(|_| AppError::ExportFailed)?;
        zip.start_file("build-metadata.json", options)
            .map_err(|_| AppError::ExportFailed)?;
        zip.write_all(&build_bytes)
            .map_err(|_| AppError::ExportFailed)?;
        zip.start_file("platform.json", options)
            .map_err(|_| AppError::ExportFailed)?;
        zip.write_all(&platform_bytes)
            .map_err(|_| AppError::ExportFailed)?;
        zip.start_file("config-summary.json", options)
            .map_err(|_| AppError::ExportFailed)?;
        zip.write_all(&config_bytes)
            .map_err(|_| AppError::ExportFailed)?;

        for (name, bytes) in &log_members {
            zip.start_file(name.as_str(), options)
                .map_err(|_| AppError::ExportFailed)?;
            zip.write_all(bytes).map_err(|_| AppError::ExportFailed)?;
        }

        let file = zip.finish().map_err(|_| AppError::ExportFailed)?;
        file.sync_all().map_err(|_| AppError::ExportFailed)?;
        let len = fs::metadata(&tmp_path).map(|m| m.len()).unwrap_or(0);
        Ok(len)
    })();

    let bytes_written = match write_result {
        Ok(len) => len,
        Err(error) => {
            let _ = fs::remove_file(&tmp_path);
            return Err(error);
        }
    };

    if let Err(error) = fs::rename(&tmp_path, &dest) {
        let _ = fs::remove_file(&tmp_path);
        let _ = error;
        return Err(AppError::ExportFailed);
    }
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }

    Ok(DiagnosticsExportResponse {
        destination_path: path_to_string(&dest),
        bytes_written,
        include_logs,
        member_count: u32::try_from(members.len()).unwrap_or(u32::MAX),
    })
}

/// Test helper: read a zip member as UTF-8 string.
pub fn read_zip_member_string(zip_path: &Path, member: &str) -> Result<String, String> {
    let bytes = fs::read(zip_path).map_err(|e| e.to_string())?;
    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| e.to_string())?;
    let mut file = archive.by_name(member).map_err(|e| e.to_string())?;
    let mut out = String::new();
    file.read_to_string(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn zip_member_names(zip_path: &Path) -> Result<Vec<String>, String> {
    let bytes = fs::read(zip_path).map_err(|e| e.to_string())?;
    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    for i in 0..archive.len() {
        let file = archive.by_index(i).map_err(|e| e.to_string())?;
        names.push(file.name().map_err(|e| e.to_string())?.into_owned());
    }
    Ok(names)
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::services::diagnostics_log::{
        log_document_io_outcome, log_search_lifecycle, DiagnosticsLog,
    };

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-diag-bundle-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("mkdir");
        fs::canonicalize(&path).expect("canon")
    }

    #[test]
    fn rejects_non_zip_extension_after_resolve() {
        let root = temp_dir("ext");
        let app_data = root.join("appdata");
        fs::create_dir_all(&app_data).unwrap();
        let dest = root.join("out.txt");
        let err = resolve_diagnostics_destination(&path_to_string(&dest), &app_data);
        assert!(matches!(err, Err(AppError::InvalidPath)));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_exists_not_file() {
        let root = temp_dir("notfile");
        let app_data = root.join("appdata");
        fs::create_dir_all(&app_data).unwrap();
        let dest = root.join("folder.zip");
        fs::create_dir_all(&dest).unwrap();
        let err = resolve_diagnostics_destination(&path_to_string(&dest), &app_data);
        assert!(matches!(err, Err(AppError::InvalidPath)));
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_to_non_zip() {
        use std::os::unix::fs::symlink;
        let root = temp_dir("symlink");
        let app_data = root.join("appdata");
        fs::create_dir_all(&app_data).unwrap();
        let target = root.join("notes.md");
        fs::write(&target, b"# hi").unwrap();
        let link = root.join("export.zip");
        symlink(&target, &link).expect("symlink");
        let err = resolve_diagnostics_destination(&path_to_string(&link), &app_data);
        assert!(matches!(err, Err(AppError::InvalidPath)));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_dest_under_app_data_dir() {
        let root = temp_dir("under");
        let app_data = root.join("appdata");
        fs::create_dir_all(app_data.join("logs")).unwrap();
        let dest = app_data.join("leak.zip");
        let err = resolve_diagnostics_destination(&path_to_string(&dest), &app_data);
        assert!(matches!(err, Err(AppError::InvalidPath)));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn include_logs_allowlist_only_and_no_staging() {
        let root = temp_dir("allow");
        let app_data = root.join("appdata");
        let logs_dir = app_data.join("logs");
        fs::create_dir_all(&logs_dir).unwrap();
        let log = DiagnosticsLog::open(logs_dir.clone()).unwrap();
        fs::write(logs_dir.join("app.jsonl"), b"{\"event\":\"ok\"}\n").unwrap();
        fs::write(logs_dir.join("app.jsonl.1"), b"{}\n").unwrap();
        fs::write(logs_dir.join(".bundle-staging"), b"SECRET_STAGING").unwrap();
        fs::write(logs_dir.join("extra.tmp"), b"TMP_SECRET").unwrap();
        fs::write(logs_dir.join("other.log"), b"OTHER").unwrap();

        let dest = root.join("diag.zip");
        let response = export_diagnostics_bundle(
            &path_to_string(&dest),
            true,
            &BundleInputs {
                settings: json!({
                    "schemaVersion": 1,
                    "preview": { "customCss": "body { color: red; }", "syncScroll": true }
                }),
                workspace_root_paths: vec!["/Users/alice/Notes".into()],
                recent_paths: vec!["/Users/alice/Notes/a.md".into()],
                app_data_dir: app_data.clone(),
                logs: Some(log),
            },
        )
        .expect("export");
        assert!(response.include_logs);
        let names = zip_member_names(&dest).expect("names");
        assert!(names.iter().any(|n| n == "logs/app.jsonl"));
        assert!(names.iter().any(|n| n == "logs/app.jsonl.1"));
        assert!(!names.iter().any(|n| n.contains("staging")));
        assert!(!names.iter().any(|n| n.contains("extra.tmp")));
        assert!(!names.iter().any(|n| n.contains("other.log")));

        let all_bytes = fs::read(&dest).unwrap();
        let blob = String::from_utf8_lossy(&all_bytes);
        assert!(!blob.contains("SECRET_STAGING"));
        assert!(!blob.contains("TMP_SECRET"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn config_summary_has_no_css_source_or_personal_paths() {
        let root = temp_dir("config");
        let app_data = root.join("appdata");
        fs::create_dir_all(app_data.join("logs")).unwrap();
        let css = "body { background: #ff00aa; content: 'CSS_SENTINEL_source'; }";
        let dest = root.join("diag.zip");
        export_diagnostics_bundle(
            &path_to_string(&dest),
            false,
            &BundleInputs {
                settings: json!({
                    "schemaVersion": 1,
                    "locale": "en",
                    "preview": {
                        "customCss": css,
                        "syncScroll": true
                    },
                    "files": { "recoveryEnabled": true }
                }),
                workspace_root_paths: vec!["/Users/alice/Personal/vault".into()],
                recent_paths: vec![r"C:\Users\Bob\docs\x.md".into()],
                app_data_dir: app_data,
                logs: None,
            },
        )
        .expect("export");

        let config = read_zip_member_string(&dest, "config-summary.json").expect("member");
        assert!(!config.contains("CSS_SENTINEL"));
        assert!(!config.contains("#ff00aa"));
        assert!(!config.contains("/Users/alice"));
        assert!(!config.contains(r"C:\Users\Bob"));
        assert!(!config.contains("Personal/vault"));
        assert!(config.contains("sha256Prefix12"));
        assert!(config.contains("pathBasename"));
        // length present
        assert!(
            config.contains(&format!("\"length\": {}", css.len())) || config.contains("length")
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn real_emit_sentinels_absent_from_zip_logs() {
        let root = temp_dir("sentinel-zip");
        let app_data = root.join("appdata");
        let logs_dir = app_data.join("logs");
        fs::create_dir_all(&logs_dir).unwrap();
        let log = DiagnosticsLog::open(logs_dir).unwrap();

        let doc_text = "DOC_SENTINEL_zip_body";
        let query = "QUERY_SENTINEL_zip_q";
        let hit = "HIT_SENTINEL_zip_hit";
        let _ = (query, hit);
        log_document_io_outcome(
            &log,
            "document.read",
            Path::new("/Users/alice/doc.md"),
            "ok",
            Some(doc_text.len() as u64),
            5,
        );
        log_search_lifecycle(&log, "start", "ok", None, None);
        log_search_lifecycle(&log, "finish", "ok", Some(9), Some(2));

        let dest = root.join("diag.zip");
        export_diagnostics_bundle(
            &path_to_string(&dest),
            true,
            &BundleInputs {
                settings: json!({ "schemaVersion": 1, "preview": { "customCss": "" } }),
                workspace_root_paths: vec![],
                recent_paths: vec![],
                app_data_dir: app_data,
                logs: Some(log),
            },
        )
        .expect("export");

        let log_member = read_zip_member_string(&dest, "logs/app.jsonl").expect("log");
        assert!(!log_member.contains("DOC_SENTINEL"));
        assert!(!log_member.contains("QUERY_SENTINEL"));
        assert!(!log_member.contains("HIT_SENTINEL"));
        assert!(!log_member.contains("/Users/alice"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_as_parent_canonicalize_join_leaf() {
        let root = temp_dir("saveas");
        let app_data = root.join("appdata");
        fs::create_dir_all(&app_data).unwrap();
        let dest = root.join("new-bundle.zip");
        let resolved =
            resolve_diagnostics_destination(&path_to_string(&dest), &app_data).expect("resolve");
        assert_eq!(resolved.file_name().unwrap(), "new-bundle.zip");
        assert_eq!(resolved.parent(), Some(root.as_path()));
        assert!(is_zip_extension(&resolved));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sha_prefix_helper_stable() {
        use sha2::{Digest, Sha256};
        let a = sha256_prefix12(b"hello");
        let b = hex::encode(&Sha256::digest(b"hello")[..6]);
        assert_eq!(a, b);
        assert_eq!(a.len(), 12);
    }
}
