//! Durable JSONL diagnostics logger under `{app_data_dir}/logs/` (P8-08).

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};

use crate::domain::errors::AppErrorCode;
use crate::services::path_redaction::{redact_path, redact_path_str, scrub_path_substrings};

pub const ACTIVE_LOG_NAME: &str = "app.jsonl";
pub const MAX_ROTATED: u32 = 5;
pub const ROTATE_BYTES: u64 = 5 * 1024 * 1024;
pub const RETENTION_DAYS: u64 = 14;

/// Exact allowlist for bundle `includeLogs` and `logs_clear`.
pub const LOG_FILE_ALLOWLIST: &[&str] = &[
    "app.jsonl",
    "app.jsonl.1",
    "app.jsonl.2",
    "app.jsonl.3",
    "app.jsonl.4",
    "app.jsonl.5",
];

static GLOBAL: OnceLock<DiagnosticsLog> = OnceLock::new();

#[derive(Debug)]
pub struct DiagnosticsLog {
    logs_dir: PathBuf,
    lock: Mutex<()>,
}

#[derive(Debug, Clone)]
pub struct LogFileInfo {
    pub name: String,
    pub size_bytes: u64,
}

impl DiagnosticsLog {
    pub fn open(logs_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&logs_dir).map_err(|error| error.to_string())?;
        Ok(Self {
            logs_dir,
            lock: Mutex::new(()),
        })
    }

    pub fn logs_dir(&self) -> &Path {
        &self.logs_dir
    }

    pub fn emit(&self, level: &str, event: &str, fields: Map<String, Value>) {
        let _guard = self
            .lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Err(error) = self.emit_unlocked(level, event, fields) {
            // Best-effort only — never panic on logging failure.
            let _ = error;
        }
    }

    fn emit_unlocked(
        &self,
        level: &str,
        event: &str,
        fields: Map<String, Value>,
    ) -> Result<(), String> {
        self.rotate_if_needed_unlocked()?;
        let mut record = Map::new();
        record.insert("ts".into(), Value::String(utc_now_iso8601()));
        record.insert("level".into(), Value::String(level.to_string()));
        record.insert("event".into(), Value::String(event.to_string()));
        if !fields.is_empty() {
            record.insert("fields".into(), Value::Object(fields));
        }
        let line = serde_json::to_string(&Value::Object(record)).map_err(|e| e.to_string())?;
        let path = self.logs_dir.join(ACTIVE_LOG_NAME);
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|e| e.to_string())?;
        writeln!(file, "{line}").map_err(|e| e.to_string())?;
        let _ = file.flush();
        Ok(())
    }

    fn rotate_if_needed_unlocked(&self) -> Result<(), String> {
        let active = self.logs_dir.join(ACTIVE_LOG_NAME);
        let Ok(meta) = fs::metadata(&active) else {
            return Ok(());
        };
        if meta.len() < ROTATE_BYTES {
            return Ok(());
        }
        let oldest = self
            .logs_dir
            .join(format!("{ACTIVE_LOG_NAME}.{MAX_ROTATED}"));
        let _ = fs::remove_file(&oldest);
        for index in (1..MAX_ROTATED).rev() {
            let from = self.logs_dir.join(format!("{ACTIVE_LOG_NAME}.{index}"));
            let to = self
                .logs_dir
                .join(format!("{ACTIVE_LOG_NAME}.{}", index + 1));
            if from.exists() {
                let _ = fs::rename(&from, &to);
            }
        }
        let first = self.logs_dir.join(format!("{ACTIVE_LOG_NAME}.1"));
        fs::rename(&active, &first).map_err(|e| e.to_string())?;
        File::create(&active).map_err(|e| e.to_string())?;
        self.retention_sweep_unlocked();
        Ok(())
    }

    pub fn retention_sweep(&self) {
        let _guard = self
            .lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.retention_sweep_unlocked();
    }

    fn retention_sweep_unlocked(&self) {
        let cutoff = SystemTime::now()
            .checked_sub(Duration::from_secs(RETENTION_DAYS * 24 * 60 * 60))
            .unwrap_or(UNIX_EPOCH);
        let Ok(entries) = fs::read_dir(&self.logs_dir) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if !is_allowlisted_log_name(&name) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let Ok(modified) = meta.modified() else {
                continue;
            };
            if modified < cutoff {
                let _ = fs::remove_file(entry.path());
            }
        }
        // Also enforce max 6 allowlisted files (active + 5 rotated) by dropping highest indices.
        let mut present: Vec<String> = LOG_FILE_ALLOWLIST
            .iter()
            .filter(|name| self.logs_dir.join(name).exists())
            .map(|name| (*name).to_string())
            .collect();
        while present.len() > LOG_FILE_ALLOWLIST.len() {
            if let Some(last) = present.pop() {
                let _ = fs::remove_file(self.logs_dir.join(last));
            }
        }
    }

    pub fn clear_allowlisted(&self) -> u32 {
        let _guard = self
            .lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut cleared = 0_u32;
        for name in LOG_FILE_ALLOWLIST {
            let path = self.logs_dir.join(name);
            if path.exists() && fs::remove_file(&path).is_ok() {
                cleared = cleared.saturating_add(1);
            }
        }
        cleared
    }

    pub fn list_allowlisted(&self) -> Vec<LogFileInfo> {
        let mut out = Vec::new();
        for name in LOG_FILE_ALLOWLIST {
            let path = self.logs_dir.join(name);
            if let Ok(meta) = fs::metadata(&path) {
                if meta.is_file() {
                    out.push(LogFileInfo {
                        name: (*name).to_string(),
                        size_bytes: meta.len(),
                    });
                }
            }
        }
        out
    }

    /// Read concatenated allowlisted log bytes (for tests / preview sizes).
    pub fn read_allowlisted_concat(&self) -> Vec<u8> {
        let mut out = Vec::new();
        for name in LOG_FILE_ALLOWLIST {
            let path = self.logs_dir.join(name);
            if let Ok(mut bytes) = fs::read(&path) {
                out.append(&mut bytes);
            }
        }
        out
    }
}

pub fn is_allowlisted_log_name(name: &str) -> bool {
    LOG_FILE_ALLOWLIST.contains(&name)
}

pub fn init_global(logs_dir: PathBuf) -> Result<(), String> {
    let log = DiagnosticsLog::open(logs_dir)?;
    log.retention_sweep();
    crate::domain::errors::install_cause_logger(log_cause_id);
    GLOBAL
        .set(log)
        .map_err(|_| "diagnostics log already initialized".to_string())?;
    if let Some(log) = GLOBAL.get() {
        log.emit(
            "info",
            "app.start",
            Map::from_iter([
                (
                    "version".into(),
                    Value::String(env!("CARGO_PKG_VERSION").to_string()),
                ),
                ("os".into(), Value::String(std::env::consts::OS.to_string())),
                (
                    "arch".into(),
                    Value::String(std::env::consts::ARCH.to_string()),
                ),
            ]),
        );
    }
    Ok(())
}

pub fn global() -> Option<&'static DiagnosticsLog> {
    GLOBAL.get()
}

fn log_cause_id(cause_id: &str, code: AppErrorCode) {
    let Some(log) = GLOBAL.get() else {
        return;
    };
    let mut fields = Map::new();
    fields.insert("causeId".into(), Value::String(cause_id.to_string()));
    if let Ok(code_value) = serde_json::to_value(code) {
        fields.insert("code".into(), code_value);
    }
    log.emit("error", "error.cause", fields);
}

pub fn emit_global(level: &str, event: &str, fields: Map<String, Value>) {
    if let Some(log) = GLOBAL.get() {
        log.emit(level, event, fields);
    }
}

pub fn byte_length_bucket(len: u64) -> &'static str {
    match len {
        0 => "0",
        1..=4096 => "1-4k",
        4097..=65_536 => "4k-64k",
        65_537..=1_048_576 => "64k-1M",
        1_048_577..=8_388_608 => "1M-8M",
        _ => "8M+",
    }
}

/// Production document I/O outcome logger — never accepts document text.
pub fn log_document_io_outcome(
    log: &DiagnosticsLog,
    op: &str,
    path: &Path,
    outcome: &str,
    byte_length: Option<u64>,
    duration_ms: u64,
) {
    let redacted = redact_path(path);
    let mut fields = Map::new();
    fields.insert("op".into(), Value::String(op.to_string()));
    fields.insert("outcome".into(), Value::String(outcome.to_string()));
    fields.insert("pathBasename".into(), Value::String(redacted.path_basename));
    fields.insert("pathHash12".into(), Value::String(redacted.path_hash12));
    fields.insert("durationMs".into(), json!(duration_ms));
    if let Some(len) = byte_length {
        fields.insert(
            "byteLengthBucket".into(),
            Value::String(byte_length_bucket(len).to_string()),
        );
    }
    log.emit("info", "document.io", fields);
}

/// Production search lifecycle logger — never accepts query or hit/snippet text.
pub fn log_search_lifecycle(
    log: &DiagnosticsLog,
    phase: &str,
    outcome: &str,
    duration_ms: Option<u64>,
    match_count: Option<usize>,
) {
    let mut fields = Map::new();
    fields.insert("op".into(), Value::String(format!("search.{phase}")));
    fields.insert("outcome".into(), Value::String(outcome.to_string()));
    if let Some(ms) = duration_ms {
        fields.insert("durationMs".into(), json!(ms));
    }
    if let Some(count) = match_count {
        fields.insert("matchCount".into(), json!(count));
    }
    log.emit("info", "search.lifecycle", fields);
}

pub fn log_document_io_global(
    op: &str,
    path: &Path,
    outcome: &str,
    byte_length: Option<u64>,
    duration_ms: u64,
) {
    if let Some(log) = GLOBAL.get() {
        log_document_io_outcome(log, op, path, outcome, byte_length, duration_ms);
    }
}

pub fn log_search_lifecycle_global(
    phase: &str,
    outcome: &str,
    duration_ms: Option<u64>,
    match_count: Option<usize>,
) {
    if let Some(log) = GLOBAL.get() {
        log_search_lifecycle(log, phase, outcome, duration_ms, match_count);
    }
}

/// Helper for free-form error strings that may contain paths.
pub fn scrubbed_field(key: &str, raw: &str) -> (String, Value) {
    (key.to_string(), Value::String(scrub_path_substrings(raw)))
}

pub fn redact_path_fields(path_utf8: &str) -> Map<String, Value> {
    let redacted = redact_path_str(path_utf8);
    Map::from_iter([
        ("pathBasename".into(), Value::String(redacted.path_basename)),
        ("pathHash12".into(), Value::String(redacted.path_hash12)),
    ])
}

fn utc_now_iso8601() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let secs = now.as_secs();
    let millis = now.subsec_millis();
    // Rough UTC formatting without chrono — good enough for diagnostics.
    let days = secs / 86_400;
    let time_of_day = secs % 86_400;
    let hours = time_of_day / 3600;
    let minutes = (time_of_day % 3600) / 60;
    let seconds = time_of_day % 60;
    let (year, month, day) = civil_from_days(i64::try_from(days).unwrap_or(0));
    format!("{year:04}-{month:02}-{day:02}T{hours:02}:{minutes:02}:{seconds:02}.{millis:03}Z")
}

/// Howard Hinnant `civil_from_days` (days since Unix epoch).
fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (
        i32::try_from(y).unwrap_or(1970),
        u32::try_from(m).unwrap_or(1),
        u32::try_from(d).unwrap_or(1),
    )
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_logs(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-diag-log-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("mkdir");
        path
    }

    #[test]
    fn rotation_triggers_at_size_threshold() {
        let dir = temp_logs("rotate");
        let log = DiagnosticsLog::open(dir.clone()).expect("open");
        let active = dir.join(ACTIVE_LOG_NAME);
        // Write just under threshold via direct file, then emit to trigger rotate check.
        let chunk = vec![b'x'; (ROTATE_BYTES as usize) - 10];
        fs::write(&active, &chunk).expect("seed");
        log.emit("info", "rotate.probe", Map::new());
        // After emit, either still growing active or rotated — force over threshold:
        let mut big = fs::read(&active).unwrap_or_default();
        while (big.len() as u64) < ROTATE_BYTES {
            big.extend_from_slice(b"yyyyyyyyyy\n");
        }
        fs::write(&active, &big).expect("oversize");
        log.emit("info", "rotate.trigger", Map::new());
        assert!(dir.join("app.jsonl.1").exists());
        assert!(dir.join(ACTIVE_LOG_NAME).exists());
        let active_len = fs::metadata(dir.join(ACTIVE_LOG_NAME)).expect("meta").len();
        assert!(active_len < ROTATE_BYTES);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn clear_only_touches_allowlisted_log_files() {
        let dir = temp_logs("clear");
        let log = DiagnosticsLog::open(dir.clone()).expect("open");
        fs::write(dir.join("app.jsonl"), b"{}\n").expect("write");
        fs::write(dir.join("app.jsonl.1"), b"{}\n").expect("write");
        fs::write(dir.join("staging.tmp"), b"nope").expect("write");
        fs::write(dir.join("other.log"), b"nope").expect("write");
        let recovery_marker = dir.parent().unwrap().join("recovery-marker");
        fs::write(&recovery_marker, b"keep").expect("marker");
        let cleared = log.clear_allowlisted();
        assert_eq!(cleared, 2);
        assert!(!dir.join("app.jsonl").exists());
        assert!(!dir.join("app.jsonl.1").exists());
        assert!(dir.join("staging.tmp").exists());
        assert!(dir.join("other.log").exists());
        assert!(recovery_marker.exists());
        let _ = fs::remove_file(&recovery_marker);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn real_emit_sentinels_absent_from_jsonl() {
        let dir = temp_logs("sentinel");
        let log = DiagnosticsLog::open(dir.clone()).expect("open");

        let doc_text = "DOC_SENTINEL_body_9f3a";
        let query = "QUERY_SENTINEL_find_me";
        let hit = "HIT_SENTINEL_match_line";
        let personal = PathBuf::from("/Users/alice/Documents/secret.md");

        // Production document emitter — text is in scope but must not be logged.
        let _ = (doc_text, query, hit);
        log_document_io_outcome(
            &log,
            "document.read",
            &personal,
            "ok",
            Some(doc_text.len() as u64),
            12,
        );
        // Production search emitters — query/hit in scope, never passed.
        log_search_lifecycle(&log, "start", "ok", None, None);
        log_search_lifecycle(&log, "finish", "ok", Some(40), Some(1));

        let bytes = log.read_allowlisted_concat();
        let text = String::from_utf8_lossy(&bytes);
        assert!(!text.contains("DOC_SENTINEL"));
        assert!(!text.contains("QUERY_SENTINEL"));
        assert!(!text.contains("HIT_SENTINEL"));
        assert!(!text.contains("/Users/alice"));
        // Basename is allowed:
        assert!(text.contains("secret.md"));
        assert!(text.contains("pathHash12"));
        let _ = fs::remove_dir_all(&dir);
    }
}
