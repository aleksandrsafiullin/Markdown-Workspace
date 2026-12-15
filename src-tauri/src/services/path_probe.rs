use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::path_auth::{is_path_within_root, PathAuthService};

/// Maximum length of a single probe path (bytes/chars of the IPC string).
pub const MAX_PROBE_PATH_LEN: usize = 4096;

/// Maximum number of paths accepted in one `probe_authorized_paths` call.
pub const MAX_PROBE_BATCH: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PathProbeStatus {
    Exists,
    Missing,
    OutsideScope,
    Invalid,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathProbeResult {
    pub path: String,
    pub status: PathProbeStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canonical_path: Option<String>,
    pub case_mismatch: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeAuthorizedPathsRequest {
    pub paths: Vec<String>,
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

/// Lexically normalize a path (resolve `.` / `..`, keep root prefix).
/// Does **not** touch the filesystem.
pub fn lexical_normalize(path: &str) -> Option<PathBuf> {
    if path.is_empty() || path.contains('\0') || path.len() > MAX_PROBE_PATH_LEN {
        return None;
    }

    let parsed = Path::new(path);
    let mut normalized = PathBuf::new();
    let mut has_root = false;

    for component in parsed.components() {
        match component {
            Component::Prefix(prefix) => {
                normalized.push(prefix.as_os_str());
                has_root = true;
            }
            Component::RootDir => {
                normalized.push(component.as_os_str());
                has_root = true;
            }
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized.pop() && !has_root {
                    // Escape above a relative base — treat as invalid for probing.
                    return None;
                }
            }
            Component::Normal(part) => {
                normalized.push(part);
            }
        }
    }

    if normalized.as_os_str().is_empty() {
        return None;
    }

    Some(normalized)
}

fn is_lexically_within_roots(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| is_path_within_root(path, root))
}

fn paths_differ_only_by_case(request: &str, canonical: &str) -> bool {
    if request == canonical {
        return false;
    }
    request.eq_ignore_ascii_case(canonical)
}

/// Probe a single path. **Scope is checked before any filesystem query on the target.**
pub fn probe_path(auth: &PathAuthService, path: &str) -> PathProbeResult {
    let invalid = || PathProbeResult {
        path: path.to_string(),
        status: PathProbeStatus::Invalid,
        canonical_path: None,
        case_mismatch: false,
    };

    let Some(normalized) = lexical_normalize(path) else {
        return invalid();
    };

    let roots: Vec<PathBuf> = auth
        .list_roots()
        .into_iter()
        .filter_map(|root| lexical_normalize(&root))
        .collect();

    if roots.is_empty() || !is_lexically_within_roots(&normalized, &roots) {
        return PathProbeResult {
            path: path.to_string(),
            status: PathProbeStatus::OutsideScope,
            canonical_path: None,
            case_mismatch: false,
        };
    }

    // Only now may we touch the filesystem for this target.
    if !normalized.exists() {
        return PathProbeResult {
            path: path.to_string(),
            status: PathProbeStatus::Missing,
            canonical_path: None,
            case_mismatch: false,
        };
    }

    let Ok(canonical) = fs::canonicalize(&normalized) else {
        return PathProbeResult {
            path: path.to_string(),
            status: PathProbeStatus::Invalid,
            canonical_path: None,
            case_mismatch: false,
        };
    };

    if !auth.is_authorized(&canonical) {
        return PathProbeResult {
            path: path.to_string(),
            status: PathProbeStatus::OutsideScope,
            canonical_path: None,
            case_mismatch: false,
        };
    }

    let canonical_str = path_to_string(&canonical);
    let case_mismatch = paths_differ_only_by_case(&path_to_string(&normalized), &canonical_str)
        || paths_differ_only_by_case(path, &canonical_str);

    PathProbeResult {
        path: path.to_string(),
        status: PathProbeStatus::Exists,
        canonical_path: Some(canonical_str),
        case_mismatch,
    }
}

pub fn probe_paths(
    auth: &PathAuthService,
    paths: &[String],
) -> Result<Vec<PathProbeResult>, ProbeBatchError> {
    if paths.len() > MAX_PROBE_BATCH {
        return Err(ProbeBatchError::BatchTooLarge);
    }

    Ok(paths.iter().map(|path| probe_path(auth, path)).collect())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProbeBatchError {
    BatchTooLarge,
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-path-probe-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    #[test]
    fn rejects_overlong_and_nul_as_invalid() {
        let auth = PathAuthService::new();
        let overlong = "a".repeat(MAX_PROBE_PATH_LEN + 1);
        assert_eq!(
            probe_path(&auth, &overlong).status,
            PathProbeStatus::Invalid
        );
        assert_eq!(probe_path(&auth, "a\0b").status, PathProbeStatus::Invalid);
    }

    #[test]
    fn outside_scope_does_not_require_target_to_exist() {
        let root = temp_dir("root");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize");

        let outside = temp_dir("outside").join("secret.md");
        // Intentionally do not create `outside` file — outside_scope must not FS-query it.
        // We still need a lexical absolute path under a different prefix.
        let outside_path = path_to_string(&outside);

        let result = probe_path(&auth, &outside_path);
        assert_eq!(result.status, PathProbeStatus::OutsideScope);
        assert!(!outside.exists());
    }

    #[test]
    fn reports_missing_in_scope_without_creating_file() {
        let root = temp_dir("missing-root");
        let mut auth = PathAuthService::new();
        let root_canonical = auth
            .grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize");

        let missing = PathBuf::from(&root_canonical).join("Gone.md");
        let result = probe_path(&auth, &path_to_string(&missing));
        assert_eq!(result.status, PathProbeStatus::Missing);
        assert!(!missing.exists());
    }

    #[test]
    fn reports_exists_for_in_scope_file() {
        let root = temp_dir("exists-root");
        let mut auth = PathAuthService::new();
        let root_canonical = auth
            .grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize");

        let file = PathBuf::from(&root_canonical).join("note.md");
        fs::write(&file, "ok").expect("write");

        let result = probe_path(&auth, &path_to_string(&file));
        assert_eq!(result.status, PathProbeStatus::Exists);
        assert!(result.canonical_path.is_some());
        assert!(!result.case_mismatch);
    }

    #[test]
    fn batch_cap_rejects_oversized_requests() {
        let auth = PathAuthService::new();
        let paths: Vec<String> = (0..=MAX_PROBE_BATCH)
            .map(|index| format!("/tmp/{index}.md"))
            .collect();
        assert_eq!(
            probe_paths(&auth, &paths),
            Err(ProbeBatchError::BatchTooLarge)
        );
    }

    #[test]
    fn lexical_normalize_collapses_dot_segments() {
        let normalized = lexical_normalize("/workspace/docs/../img/a.png").expect("norm");
        assert_eq!(normalized, PathBuf::from("/workspace/img/a.png"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn case_mismatch_on_case_insensitive_volume() {
        let root = temp_dir("case-root");
        let mut auth = PathAuthService::new();
        let root_canonical = auth
            .grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("authorize");

        let file = PathBuf::from(&root_canonical).join("foo.png");
        fs::write(&file, "img").expect("write");

        let mismatched = PathBuf::from(&root_canonical).join("Foo.PNG");
        let result = probe_path(&auth, &path_to_string(&mismatched));
        assert_eq!(result.status, PathProbeStatus::Exists);
        assert!(result.case_mismatch);
    }
}
