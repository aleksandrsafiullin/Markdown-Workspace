//! Sanitize build-time env values for About / `get_build_metadata`.
//! Std-only so `build.rs` can `#[path]` include this file.

/// Short hex commit (7–12 chars preferred) or `"unknown"`.
pub fn sanitize_git_commit(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() < 7 || trimmed.len() > 40 {
        return "unknown".to_string();
    }
    if !trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return "unknown".to_string();
    }
    if trimmed.len() > 12 {
        trimmed[..12].to_string()
    } else {
        trimmed.to_string()
    }
}

/// ISO-8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`) max 32 chars, else `"unknown"`.
pub fn sanitize_build_time_utc(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 32 {
        return "unknown".to_string();
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() != 20 {
        return "unknown".to_string();
    }
    // YYYY-MM-DDTHH:MM:SSZ
    let ok = bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[10] == b'T'
        && bytes[13] == b':'
        && bytes[16] == b':'
        && bytes[19] == b'Z'
        && bytes[0..4].iter().all(u8::is_ascii_digit)
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[8..10].iter().all(u8::is_ascii_digit)
        && bytes[11..13].iter().all(u8::is_ascii_digit)
        && bytes[14..16].iter().all(u8::is_ascii_digit)
        && bytes[17..19].iter().all(u8::is_ascii_digit);
    if ok {
        trimmed.to_string()
    } else {
        "unknown".to_string()
    }
}

/// Printable ASCII target-like string ≤64, else `"unknown"`.
pub fn sanitize_target_triple(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return "unknown".to_string();
    }
    if trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '/' | '-'))
    {
        trimmed.to_string()
    } else {
        "unknown".to_string()
    }
}

/// Allowlist: `dev` | `stable` | `beta` (case-sensitive). Else `dev`.
pub fn sanitize_update_channel(raw: &str) -> String {
    match raw.trim() {
        "dev" | "stable" | "beta" => raw.trim().to_string(),
        _ => "dev".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commit_rejects_paths_and_metacharacters() {
        assert_eq!(sanitize_git_commit("abcdef0"), "abcdef0");
        assert_eq!(sanitize_git_commit("ABCDEF0123456789"), "ABCDEF012345");
        assert_eq!(sanitize_git_commit("../x"), "unknown");
        assert_eq!(sanitize_git_commit("abc def"), "unknown");
        assert_eq!(sanitize_git_commit("short"), "unknown");
    }

    #[test]
    fn build_time_requires_iso_utc() {
        assert_eq!(
            sanitize_build_time_utc("2026-08-01T02:28:00Z"),
            "2026-08-01T02:28:00Z"
        );
        assert_eq!(sanitize_build_time_utc("not-a-time"), "unknown");
        assert_eq!(
            sanitize_build_time_utc("2026-08-01T02:28:00.123Z"),
            "unknown"
        );
    }

    #[test]
    fn channel_allowlist_is_case_sensitive() {
        assert_eq!(sanitize_update_channel("stable"), "stable");
        assert_eq!(sanitize_update_channel("Stable"), "dev");
        assert_eq!(sanitize_update_channel("nightly"), "dev");
    }

    #[test]
    fn target_rejects_spaces_and_overlong() {
        assert_eq!(
            sanitize_target_triple("aarch64-apple-darwin"),
            "aarch64-apple-darwin"
        );
        assert_eq!(sanitize_target_triple("bad triple!"), "unknown");
        assert_eq!(sanitize_target_triple(&"a".repeat(65)), "unknown");
    }
}
