import { describe, expect, it } from "vitest";
import { APP_ERROR_CODES, IPC_COMMANDS } from "./contracts";

describe("IPC contract parity", () => {
  it("exports all AppErrorCode values used by Rust DTO", () => {
    expect(APP_ERROR_CODES).toContain("DISK_CHANGED");
    expect(APP_ERROR_CODES).toContain("OUTSIDE_AUTHORIZED_SCOPE");
    expect(APP_ERROR_CODES.length).toBeGreaterThanOrEqual(16);
  });

  it("lists document and session IPC commands", () => {
    expect(IPC_COMMANDS).toContain("read_document");
    expect(IPC_COMMANDS).toContain("save_document_atomic");
    expect(IPC_COMMANDS).toContain("session_read");
    expect(IPC_COMMANDS).toContain("list_workspace_roots");
    expect(IPC_COMMANDS).toContain("restore_workspace");
    expect(IPC_COMMANDS).toContain("add_workspace_root_command");
    expect(IPC_COMMANDS).toContain("remove_workspace_root_command");
    expect(IPC_COMMANDS).toContain("reorder_workspace_roots_command");
    expect(IPC_COMMANDS).toContain("list_directory_page_command");
    expect(IPC_COMMANDS).toContain("cancel_directory_listing");
    expect(IPC_COMMANDS).toContain("start_workspace_search");
    expect(IPC_COMMANDS).toContain("cancel_workspace_search");
    expect(IPC_COMMANDS).toContain("start_workspace_file_index");
    expect(IPC_COMMANDS).toContain("cancel_workspace_file_index");
    expect(IPC_COMMANDS).toContain("probe_authorized_paths");
    expect(IPC_COMMANDS).toContain("start_file_watch");
    expect(IPC_COMMANDS).toContain("stop_file_watch");
    expect(IPC_COMMANDS).toContain("stop_all_file_watches");
    expect(IPC_COMMANDS).toContain("acknowledge_disk_content");
    expect(IPC_COMMANDS).toContain("write_recovery_snapshot");
    expect(IPC_COMMANDS).toContain("list_recovery_snapshots");
    expect(IPC_COMMANDS).toContain("read_recovery_snapshot");
    expect(IPC_COMMANDS).toContain("delete_recovery_snapshot");
    expect(IPC_COMMANDS).toContain("clear_recovery_snapshots");
    expect(IPC_COMMANDS).toContain("write_authorized_image_asset");
    expect(IPC_COMMANDS).toContain("rollback_authorized_image_asset");
    expect(IPC_COMMANDS).toContain("write_preview_media_file");
    expect(IPC_COMMANDS).toContain("export_standalone_html");
    expect(IPC_COMMANDS).toContain("startup_args_handshake");
    expect(IPC_COMMANDS).toContain("menu_set_enabled");
    expect(IPC_COMMANDS).toContain("menu_set_locale");
    expect(IPC_COMMANDS).toContain("window_state_read");
    expect(IPC_COMMANDS).toContain("window_state_save");
    expect(IPC_COMMANDS).toContain("open_external_url");
    expect(IPC_COMMANDS).toContain("reveal_in_file_manager");
    expect(IPC_COMMANDS).toContain("open_authorized_path");
    expect(IPC_COMMANDS).toContain("get_build_metadata");
    expect(IPC_COMMANDS).toContain("logs_open_directory");
    expect(IPC_COMMANDS).toContain("logs_clear");
    expect(IPC_COMMANDS).toContain("diagnostics_preview");
    expect(IPC_COMMANDS).toContain("diagnostics_export_bundle");
    expect(IPC_COMMANDS).not.toContain("diagnostics_append_event");
  });

  it("includes WATCH_FAILED in AppErrorCode union", () => {
    expect(APP_ERROR_CODES).toContain("WATCH_FAILED");
  });
});
