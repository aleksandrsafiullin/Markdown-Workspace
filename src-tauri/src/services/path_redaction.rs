//! Path redaction for diagnostics logs and config summaries (P8-08 / T-10).

use std::path::Path;

use serde::Serialize;
use sha2::{Digest, Sha256};

/// Basename + 12-hex SHA-256 of the UTF-8 path string used for hashing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactedPath {
    pub path_basename: String,
    pub path_hash12: String,
}

/// Hash input: canonical UTF-8 path when available, else the display string as given.
pub fn path_hash12(path_utf8: &str) -> String {
    let digest = Sha256::digest(path_utf8.as_bytes());
    hex::encode(&digest[..6])
}

pub fn basename_of(path: &Path) -> String {
    // Normalize Windows separators so fixtures work on Unix hosts too.
    let as_str = path.to_string_lossy().replace('\\', "/");
    as_str
        .rsplit('/')
        .find(|segment| !segment.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| "unknown".to_string())
}

pub fn redact_path_str(path_utf8: &str) -> RedactedPath {
    let path = Path::new(path_utf8);
    RedactedPath {
        path_basename: basename_of(path),
        path_hash12: path_hash12(path_utf8),
    }
}

pub fn redact_path(path: &Path) -> RedactedPath {
    let as_str = path
        .to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    RedactedPath {
        path_basename: basename_of(path),
        path_hash12: path_hash12(&as_str),
    }
}

/// Replace absolute / home-looking path substrings with `[path]` for free-form OS strings.
pub fn scrub_path_substrings(input: &str) -> String {
    // Windows drive paths, UNC, Unix absolute with ≥2 segments, /Users/…, /home/…
    let patterns: &[&str] = &[
        r#"(?i)[A-Za-z]:\\(?:[^\s"'<>|*?]+\\)+[^\s"'<>|*?]+"#,
        r#"(?i)\\\\[^\s"'<>|*?]+\\[^\s"'<>|*?]+(?:\\[^\s"'<>|*?]+)*"#,
        r#"/Users/[^\s"'<>|]+"#,
        r#"/home/[^\s"'<>|]+"#,
        r#"(?:/[^\s"'<>|*?]+){3,}"#,
    ];
    let mut out = input.to_string();
    for pattern in patterns {
        if let Ok(re) = regex::Regex::new(pattern) {
            out = re.replace_all(&out, "[path]").into_owned();
        }
    }
    out
}

pub fn sha256_prefix12(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex::encode(&digest[..6])
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn unix_home_path_redacts_to_basename_and_hash() {
        let redacted = redact_path_str("/Users/alice/Documents/notes.md");
        assert_eq!(redacted.path_basename, "notes.md");
        assert_eq!(redacted.path_hash12.len(), 12);
        assert!(!redacted.path_basename.contains("alice"));
        let json = serde_json::to_string(&redacted).expect("json");
        assert!(!json.contains("/Users"));
        assert!(!json.contains("alice"));
    }

    #[test]
    fn windows_user_path_fixture() {
        let redacted = redact_path_str(r"C:\Users\Bob\Documents\work\readme.md");
        assert_eq!(redacted.path_basename, "readme.md");
        assert_eq!(redacted.path_hash12.len(), 12);
        let json = serde_json::to_string(&redacted).expect("json");
        assert!(!json.contains(r"C:\Users"));
        assert!(!json.contains("Bob"));
    }

    #[test]
    fn basename_only_keeps_name() {
        let redacted = redact_path_str("local.md");
        assert_eq!(redacted.path_basename, "local.md");
        assert_eq!(redacted.path_hash12, path_hash12("local.md"));
    }

    #[test]
    fn scrub_replaces_home_looking_substrings() {
        let scrubbed = scrub_path_substrings(
            "failed to open /Users/alice/secret/file.md and C:\\Users\\Bob\\x.md",
        );
        assert!(!scrubbed.contains("alice"));
        assert!(!scrubbed.contains("Bob"));
        assert!(scrubbed.contains("[path]"));
    }

    #[test]
    fn path_buf_redaction_matches_str() {
        let path = PathBuf::from("/home/dev/project/a.md");
        let a = redact_path(&path);
        let b = redact_path_str("/home/dev/project/a.md");
        assert_eq!(a.path_basename, b.path_basename);
        assert_eq!(a.path_basename, "a.md");
    }
}
