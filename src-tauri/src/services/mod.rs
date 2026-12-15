#![allow(
    clippy::must_use_candidate,
    clippy::missing_errors_doc,
    clippy::map_unwrap_or,
    clippy::cast_possible_truncation,
    clippy::unnecessary_wraps,
    clippy::redundant_closure_for_method_calls,
    clippy::single_match_else
)]

pub mod asset_io;
pub mod atomic_save;
pub mod build_env;
pub mod diagnostics_bundle;
pub mod diagnostics_log;
pub mod directory_enumeration;
pub mod document_io;
pub mod file_operations;
pub mod fingerprint_reconciler;
pub mod html_export_write;
pub mod image_asset_write;
pub mod path_auth;
pub mod path_probe;
pub mod path_redaction;
pub mod preview_media_write;
pub mod recovery;
pub mod session_persistence;
pub mod startup_args;
pub mod watcher;
pub mod workspace_file_index;
pub mod workspace_persistence;
pub mod workspace_search;
