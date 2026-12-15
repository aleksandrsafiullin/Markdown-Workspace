import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  APP_ERROR_CODES,
  FILE_WATCH_RECONCILED_EVENT,
  IPC_COMMANDS,
  isAppErrorDto,
  isFileWatchReconciledBatch,
} from "../../src/infrastructure/tauri/contracts";
import type {
  ReadDocumentResult,
  SessionStateV1,
} from "../../src/infrastructure/tauri/contracts";

const fixturesDir = join(import.meta.dirname, "fixtures");

function loadFixture<T>(name: string): T {
  const raw = readFileSync(join(fixturesDir, name), "utf8");
  return JSON.parse(raw) as T;
}

describe("IPC contract fixtures", () => {
  it("matches AppErrorDto shape", () => {
    const fixture = loadFixture<unknown>("app-error-dto.json");
    expect(isAppErrorDto(fixture)).toBe(true);
    if (isAppErrorDto(fixture)) {
      expect(APP_ERROR_CODES).toContain(fixture.code);
    }
  });

  it("matches ReadDocumentResponse shape", () => {
    const fixture = loadFixture<ReadDocumentResult>("read-document-response.json");
    expect(fixture.encoding).toBe("utf-8");
    expect(fixture.lineEnding).toBe("lf");
    expect(fixture.fingerprint.byteLength).toBeGreaterThan(0);
    expect(typeof fixture.canonicalPath).toBe("string");
  });

  it("matches SessionStateV1 shape without dirty text fields", () => {
    const fixture = loadFixture<SessionStateV1>("session-state-v1.json");
    expect(fixture.schemaVersion).toBe(1);
    expect(fixture.documents[0]?.documentId).toBe("doc-1");
    expect(Object.keys(fixture.documents[0] ?? {})).not.toContain("text");
    expect(Object.keys(fixture.documents[0] ?? {})).not.toContain("baseText");
  });

  it("matches FileWatchReconciledBatch shape", () => {
    const fixture = loadFixture<unknown>("file-watch-reconciled-batch.json");
    expect(isFileWatchReconciledBatch(fixture)).toBe(true);
    expect(FILE_WATCH_RECONCILED_EVENT).toBe("file-watch://reconciled");
  });

  it("lists all Phase 2 document and session commands", () => {
    expect(IPC_COMMANDS).toEqual(
      expect.arrayContaining([
        "read_document",
        "save_document_atomic",
        "session_read",
        "recent_write",
        "select_native_file",
        "select_save_lease",
        "list_authorized_roots",
        "canonicalize_authorized_path",
        "list_workspace_roots",
        "restore_workspace",
        "add_workspace_root_command",
        "remove_workspace_root_command",
        "reorder_workspace_roots_command",
        "list_directory_page_command",
        "cancel_directory_listing",
        "create_file",
        "create_folder",
        "rename_path",
        "move_path",
        "duplicate_path",
        "trash_path",
        "start_workspace_search",
        "cancel_workspace_search",
        "start_workspace_file_index",
        "cancel_workspace_file_index",
        "probe_authorized_paths",
        "start_file_watch",
        "stop_file_watch",
        "acknowledge_disk_content",
        "write_authorized_image_asset",
        "rollback_authorized_image_asset",
        "write_preview_media_file",
        "export_standalone_html",
        "startup_args_handshake",
        "menu_set_enabled",
        "menu_set_locale",
        "get_build_metadata",
      ]),
    );
  });
});
