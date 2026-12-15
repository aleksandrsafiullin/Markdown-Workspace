#![forbid(unsafe_code)]

mod commands;
pub mod domain;
mod menu;
pub mod services;
mod state;

use commands::{
    assets, build_metadata, diagnostics, directory, document, export, file_operations,
    image_assets, menu_enablement, open_path, path_auth, path_probe, preview_media, quick_open,
    recovery, reveal, search, session, settings, startup_args, watcher, window_state, workspace,
};
#[cfg(target_os = "macos")]
use services::startup_args::{enqueue_opened_paths, paths_from_opened_urls};
use services::startup_args::{
    enqueue_startup_paths, enqueue_trusted_drop_paths, focus_main_window, StartupArgsState,
};
use state::AppState;
#[cfg(target_os = "macos")]
use tauri::AppHandle;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[allow(clippy::too_many_lines)]
pub fn run() {
    // Builder state is available to Opened events before Tauri's Ready event
    // invokes setup. Keep trusted paths here until the frontend handshake can
    // validate them through the AppState created below.
    let mut builder = tauri::Builder::default().manage(StartupArgsState::default());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            focus_main_window(app);
            enqueue_startup_paths(app, &args, Some(cwd.as_str()));
        }));
    }

    match builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                // The sole signed feed is for stable releases. A manual beta must
                // never contact it, even if an older profile enabled checks.
                if env!("MW_UPDATE_CHANNEL") != "beta" {
                    app.handle()
                        .plugin(tauri_plugin_updater::Builder::new().build())?;
                }
                app.handle().plugin(tauri_plugin_process::init())?;
            }

            let app_state = AppState::new(app.handle())?;
            app.manage(app_state);
            if let Some(window) = app.get_webview_window("main") {
                let app_handle = window.app_handle().clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop {
                        paths, ..
                    }) = event
                    {
                        enqueue_trusted_drop_paths(&app_handle, paths);
                    }
                });
            }
            match state::logs_dir(app.handle()) {
                Ok(dir) => {
                    if let Err(error) = services::diagnostics_log::init_global(dir) {
                        eprintln!("diagnostics log init failed: {error}");
                    }
                }
                Err(error) => {
                    eprintln!("diagnostics logs dir unavailable: {error}");
                }
            }
            menu::build_menu(app.handle())?;
            window_state::restore_main_window(app.handle())?;
            window_state::attach_window_listeners(app.handle());

            // Primary cold-start argv → same native queue as secondary forwards / Opened.
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir()
                .ok()
                .map(|path| path.to_string_lossy().into_owned());
            enqueue_startup_paths(app.handle(), &args, cwd.as_deref());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::settings_read,
            settings::settings_write,
            settings::settings_reset,
            build_metadata::get_build_metadata,
            window_state::window_state_read,
            window_state::window_state_save,
            path_auth::select_native_file,
            path_auth::select_save_lease,
            path_auth::list_authorized_roots,
            path_auth::canonicalize_authorized_path,
            path_probe::probe_authorized_paths,
            document::read_document,
            document::get_document_metadata,
            document::save_document_atomic,
            document::save_document_as_atomic,
            assets::read_authorized_asset_command,
            assets::open_external_url,
            reveal::reveal_in_file_manager,
            open_path::open_authorized_path,
            image_assets::write_authorized_image_asset,
            image_assets::rollback_authorized_image_asset,
            preview_media::write_preview_media_file,
            export::export_standalone_html,
            session::session_read,
            session::session_write,
            session::recent_read,
            session::recent_write,
            workspace::list_workspace_roots,
            workspace::restore_workspace,
            workspace::add_workspace_root_command,
            workspace::confirm_workspace_root_command,
            workspace::remove_workspace_root_command,
            workspace::reorder_workspace_roots_command,
            directory::list_directory_page_command,
            directory::cancel_directory_listing,
            file_operations::create_file,
            file_operations::create_folder,
            file_operations::rename_path,
            file_operations::move_path,
            file_operations::duplicate_path,
            file_operations::trash_path,
            search::start_workspace_search,
            search::cancel_workspace_search,
            quick_open::start_workspace_file_index,
            quick_open::cancel_workspace_file_index,
            watcher::start_file_watch,
            watcher::stop_file_watch,
            watcher::stop_all_file_watches,
            watcher::acknowledge_disk_content,
            recovery::write_recovery_snapshot,
            recovery::list_recovery_snapshots,
            recovery::read_recovery_snapshot,
            recovery::delete_recovery_snapshot,
            recovery::clear_recovery_snapshots,
            startup_args::startup_args_handshake,
            menu_enablement::menu_set_enabled,
            menu_enablement::menu_set_locale,
            diagnostics::logs_open_directory,
            diagnostics::logs_clear,
            diagnostics::diagnostics_preview,
            diagnostics::diagnostics_export_bundle,
        ])
        .build(tauri::generate_context!())
    {
        Ok(app) => {
            app.run(|app_handle, event| {
                #[cfg(target_os = "macos")]
                handle_macos_run_event(app_handle, event);
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = (app_handle, event);
                }
            });
        }
        Err(error) => {
            eprintln!("error while running tauri application: {error}");
            std::process::exit(1);
        }
    }
}

/// macOS Finder / Open With → shared startup-args queue (P8-04). Prefer `enqueue_opened_paths`
/// (no argv0 skip); do not route Opened URLs through [`enqueue_startup_paths`].
#[cfg(target_os = "macos")]
fn handle_macos_run_event(app_handle: &AppHandle, event: tauri::RunEvent) {
    if let tauri::RunEvent::Opened { urls } = event {
        focus_main_window(app_handle);
        // SEC-P8-04-001: scheme gate inside `paths_from_opened_urls` (file: only).
        let paths = paths_from_opened_urls(urls);
        enqueue_opened_paths(app_handle, &paths);
    }
}
