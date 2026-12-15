use std::env;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[path = "src/services/build_env.rs"]
mod build_env;

use build_env::{
    sanitize_build_time_utc, sanitize_git_commit, sanitize_target_triple, sanitize_update_channel,
};

fn main() {
    tauri_build::build();
    emit_build_metadata();
}

fn emit_build_metadata() {
    let commit = sanitize_git_commit(&resolve_git_commit());
    let build_time = sanitize_build_time_utc(&resolve_build_time());
    let target = sanitize_target_triple(&env::var("TARGET").unwrap_or_default());
    let channel = sanitize_update_channel(
        &env::var("MW_UPDATE_CHANNEL").unwrap_or_else(|_| "dev".to_string()),
    );

    println!("cargo:rustc-env=MW_GIT_COMMIT={commit}");
    println!("cargo:rustc-env=MW_BUILD_TIME={build_time}");
    println!("cargo:rustc-env=MW_TARGET_TRIPLE={target}");
    println!("cargo:rustc-env=MW_UPDATE_CHANNEL={channel}");
    println!("cargo:rerun-if-env-changed=MW_GIT_COMMIT");
    println!("cargo:rerun-if-env-changed=MW_BUILD_TIME");
    println!("cargo:rerun-if-env-changed=MW_UPDATE_CHANNEL");
    println!("cargo:rerun-if-env-changed=TARGET");
}

fn resolve_git_commit() -> String {
    if let Ok(from_env) = env::var("MW_GIT_COMMIT") {
        if !from_env.trim().is_empty() {
            return from_env;
        }
    }
    let manifest_dir = env::var("CARGO_MANIFEST_DIR").unwrap_or_else(|_| ".".into());
    let output = Command::new("git")
        .args(["rev-parse", "--short=12", "HEAD"])
        .current_dir(&manifest_dir)
        .output();
    match output {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().to_string(),
        _ => "unknown".to_string(),
    }
}

fn resolve_build_time() -> String {
    if let Ok(from_env) = env::var("MW_BUILD_TIME") {
        if !from_env.trim().is_empty() {
            return from_env;
        }
    }
    match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(duration) => format_unix_utc(duration.as_secs()),
        Err(_) => "unknown".to_string(),
    }
}

/// Format Unix seconds as `YYYY-MM-DDTHH:MM:SSZ` (UTC) without chrono.
fn format_unix_utc(secs: u64) -> String {
    let days = secs / 86_400;
    let time_of_day = secs % 86_400;
    let hour = time_of_day / 3_600;
    let minute = (time_of_day % 3_600) / 60;
    let second = time_of_day % 60;
    let (year, month, day) = civil_from_days(i64::try_from(days).unwrap_or(0));
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

/// Howard Hinnant `civil_from_days` (proleptic Gregorian).
fn civil_from_days(days_since_epoch: i64) -> (i32, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = u64::try_from(z - era * 146_097).unwrap_or(0);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = i64::try_from(yoe).unwrap_or(0) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (
        i32::try_from(year).unwrap_or(1970),
        u32::try_from(m).unwrap_or(1),
        u32::try_from(d).unwrap_or(1),
    )
}
