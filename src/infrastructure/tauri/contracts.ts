export type { AppErrorCode, AppErrorDto } from "../../domain/errors/app-error";
export {
  APP_ERROR_CODES,
  isAppErrorCode,
  isAppErrorDto,
} from "../../domain/errors/app-error";

export type {
  DiskFingerprint,
  DocumentLocation,
  DocumentSession,
  FileMetadataResult,
  LineEnding,
  ReadDocumentResult,
  SaveDocumentRequest,
  SaveDocumentAsRequest,
  SaveDocumentResult,
  SupportedEncoding,
  ViewMode,
} from "../../domain/document/types";

export interface CanonicalizePathResponse {
  readonly canonicalPath: string;
  readonly displayPath: string;
}

export interface NativeFileSelectionResponse {
  /** Safe display metadata; the read authority is the opaque grant. */
  readonly displayName: string;
  readonly grantId: string;
}

export interface SaveLeaseResponse {
  readonly displayPath: string;
  readonly leaseId: string;
}

export type StartupArgsItemKind = "file" | "folder";

export interface StartupArgsItemDto {
  readonly grantId: string;
  readonly kind: StartupArgsItemKind;
  readonly displayName: string;
}

export interface StartupArgsBatchDto {
  readonly items: readonly StartupArgsItemDto[];
}

export interface AuthorizedRootsResponse {
  readonly roots: readonly string[];
}

export type {
  RecentItemV1,
  RecentItemsV1,
  SessionDocumentEntryV1,
  SessionStateV1,
} from "../../domain/session/session-state-v1";

export type {
  WorkspaceRoot,
  WorkspaceRootId,
  WorkspaceSession,
} from "../../domain/workspace/types";

export type {
  DirectoryListing,
  DirectoryNode,
  DirectoryNodeId,
  ListDirectoryPageRequest,
} from "../../domain/workspace/directory";

export type {
  SearchFinished,
  SearchMatch,
  SearchResultBatch,
  StartWorkspaceSearchResponse,
  WorkspaceSearchOptions,
  WorkspaceSearchRequest,
} from "../../domain/search/workspace-search";

export {
  SEARCH_BATCH_EVENT,
  SEARCH_FINISHED_EVENT,
} from "../../domain/search/workspace-search";

export type {
  QuickOpenFileEntry,
  StartWorkspaceFileIndexResponse,
  WorkspaceFileIndexBatch,
  WorkspaceFileIndexFinished,
  WorkspaceFileIndexRequest,
} from "../../domain/search/quick-open";

export {
  FILE_INDEX_BATCH_EVENT,
  FILE_INDEX_FINISHED_EVENT,
} from "../../domain/search/quick-open";

export type {
  PathProbeResult,
  PathProbeStatus,
} from "../../domain/diagnostics/link-diagnostics";

export type {
  FileWatchErrorEvent,
  FileWatchOverflowEvent,
  NormalizedFileEvent,
  NormalizedFileEventBatch,
  NormalizedFileEventKind,
  StartFileWatchRequest,
  StartFileWatchResponse,
  StopFileWatchResponse,
  WatchMode,
} from "../../domain/watch/file-watch";

export {
  FILE_WATCH_BATCH_EVENT,
  FILE_WATCH_ERROR_EVENT,
  FILE_WATCH_OVERFLOW_EVENT,
} from "../../domain/watch/file-watch";

export type {
  FileWatchReconciledBatch,
  FileWatchReconciledEvent,
  ReconcileOutcome,
  ReconcileReadStatus,
} from "../../domain/watch/file-watch-reconcile";

export {
  FILE_WATCH_RECONCILED_EVENT,
  isFileWatchReconciledBatch,
  isFileWatchReconciledEvent,
} from "../../domain/watch/file-watch-reconcile";

export interface ProbeAuthorizedPathsRequest {
  readonly paths: readonly string[];
}

export const STARTUP_ARGS_OPEN_EVENT = "startup-args://open" as const;

export interface StartupArgsHandshakeResponse {
  readonly batches: readonly StartupArgsBatchDto[];
}

export const IPC_COMMANDS = [
  "select_native_file",
  "select_save_lease",
  "list_authorized_roots",
  "canonicalize_authorized_path",
  "probe_authorized_paths",
  "read_document",
  "get_document_metadata",
  "save_document_atomic",
  "save_document_as_atomic",
  "session_read",
  "session_write",
  "recent_read",
  "recent_write",
  "list_workspace_roots",
  "restore_workspace",
  "add_workspace_root_command",
  "confirm_workspace_root_command",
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
  "start_file_watch",
  "stop_file_watch",
  "stop_all_file_watches",
  "acknowledge_disk_content",
  "write_recovery_snapshot",
  "list_recovery_snapshots",
  "read_recovery_snapshot",
  "delete_recovery_snapshot",
  "clear_recovery_snapshots",
  "write_authorized_image_asset",
  "rollback_authorized_image_asset",
  "write_preview_media_file",
  "export_standalone_html",
  "startup_args_handshake",
  "menu_set_enabled",
  "menu_set_locale",
  "window_state_read",
  "window_state_save",
  "open_external_url",
  "reveal_in_file_manager",
  "open_authorized_path",
  "get_build_metadata",
  "logs_open_directory",
  "logs_clear",
  "diagnostics_preview",
  "diagnostics_export_bundle",
] as const;

export type IpcCommand = (typeof IPC_COMMANDS)[number];
