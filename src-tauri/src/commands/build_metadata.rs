use serde::Serialize;

use crate::domain::errors::AppErrorDto;
use crate::services::build_env::{
    sanitize_build_time_utc, sanitize_git_commit, sanitize_target_triple, sanitize_update_channel,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildMetadataDto {
    pub version: String,
    pub git_commit: String,
    pub build_time_utc: String,
    pub target_triple: String,
    pub update_channel: String,
}

/// Read-only sanitized build metadata for the About dialog (FR-HELP-003).
#[tauri::command]
#[allow(clippy::unnecessary_wraps)]
pub fn get_build_metadata() -> Result<BuildMetadataDto, AppErrorDto> {
    Ok(BuildMetadataDto {
        version: env!("CARGO_PKG_VERSION").to_string(),
        git_commit: sanitize_git_commit(option_env!("MW_GIT_COMMIT").unwrap_or("unknown")),
        build_time_utc: sanitize_build_time_utc(option_env!("MW_BUILD_TIME").unwrap_or("unknown")),
        target_triple: sanitize_target_triple(option_env!("MW_TARGET_TRIPLE").unwrap_or("unknown")),
        update_channel: sanitize_update_channel(option_env!("MW_UPDATE_CHANNEL").unwrap_or("dev")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dto_fields_are_sanitized() {
        let dto = BuildMetadataDto {
            version: "0.1.0-beta.1".into(),
            git_commit: sanitize_git_commit("../nope"),
            build_time_utc: sanitize_build_time_utc("later"),
            target_triple: sanitize_target_triple("bad!"),
            update_channel: sanitize_update_channel("nightly"),
        };
        assert_eq!(dto.git_commit, "unknown");
        assert_eq!(dto.build_time_utc, "unknown");
        assert_eq!(dto.target_triple, "unknown");
        assert_eq!(dto.update_channel, "dev");
    }
}
