import type { AppErrorDto } from "../errors/app-error";
import { isAppErrorDto } from "../errors/app-error";

export const WATCH_COALESCE_WINDOW_MS = 75;
export const WATCH_DEBOUNCE_MS = 100;
export const WATCH_EVENT_QUEUE_CAPACITY = 10_000;
export const WATCH_BATCH_MAX_EVENTS = 64;
export const WATCH_EMIT_INTERVAL_MS = 50;
export const MAX_WATCH_FILE_PATHS = 512;
export const MAX_ROOTS_PER_SUB = 16;
export const MAX_WATCH_PATH_LEN = 4096;
export const MAX_ACTIVE_SUBSCRIPTIONS = 64;
export const MAX_SUBSCRIPTION_ID_LEN = 128;

export const FILE_WATCH_BATCH_EVENT = "file-watch://batch";
export const FILE_WATCH_ERROR_EVENT = "file-watch://error";
export const FILE_WATCH_OVERFLOW_EVENT = "file-watch://overflow";

export type NormalizedFileEventKind =
  "created" | "modified" | "removed" | "renamed" | "metadataChanged";

export const NORMALIZED_FILE_EVENT_KINDS: readonly NormalizedFileEventKind[] = [
  "created",
  "modified",
  "removed",
  "renamed",
  "metadataChanged",
] as const;

export type WatchMode = "files" | "roots";

export interface NormalizedFileEvent {
  readonly subscriptionId: string;
  readonly kind: NormalizedFileEventKind;
  /** Canonical path when available; null when OS omitted / unresolvable */
  readonly path: string | null;
  /** Previous path for reliable renames; null otherwise */
  readonly previousPath: string | null;
  /** Unix epoch milliseconds when the service observed/normalized the event */
  readonly observedAtMs: number;
  /** Directory hint when known from notify metadata; null if unknown */
  readonly isDirectory: boolean | null;
}

export interface NormalizedFileEventBatch {
  readonly subscriptionId: string;
  readonly events: readonly NormalizedFileEvent[];
  readonly overflowDropped: boolean;
}

export interface FileWatchErrorEvent {
  readonly subscriptionId: string;
  readonly error: AppErrorDto;
}

export interface FileWatchOverflowEvent {
  readonly subscriptionId: string;
  readonly droppedCount: number;
}

export interface StartFileWatchRequest {
  readonly subscriptionId: string;
  readonly mode: WatchMode;
  readonly paths: readonly string[];
}

export interface StartFileWatchResponse {
  readonly subscriptionId: string;
  readonly started: boolean;
}

export interface StopFileWatchResponse {
  readonly stopped: boolean;
}

export function isNormalizedFileEventKind(
  value: unknown,
): value is NormalizedFileEventKind {
  return (
    typeof value === "string" &&
    (NORMALIZED_FILE_EVENT_KINDS as readonly string[]).includes(value)
  );
}

export function isNormalizedFileEvent(value: unknown): value is NormalizedFileEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.subscriptionId === "string" &&
    isNormalizedFileEventKind(record.kind) &&
    (record.path === null || typeof record.path === "string") &&
    (record.previousPath === null || typeof record.previousPath === "string") &&
    typeof record.observedAtMs === "number" &&
    (record.isDirectory === null || typeof record.isDirectory === "boolean")
  );
}

export function isNormalizedFileEventBatch(
  value: unknown,
): value is NormalizedFileEventBatch {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.subscriptionId === "string" &&
    Array.isArray(record.events) &&
    record.events.every(isNormalizedFileEvent) &&
    typeof record.overflowDropped === "boolean"
  );
}

export function isFileWatchErrorEvent(value: unknown): value is FileWatchErrorEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.subscriptionId === "string" && isAppErrorDto(record.error);
}

export function isFileWatchOverflowEvent(
  value: unknown,
): value is FileWatchOverflowEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.subscriptionId === "string" && typeof record.droppedCount === "number"
  );
}

export function isStartFileWatchResponse(
  value: unknown,
): value is StartFileWatchResponse {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.subscriptionId === "string" && record.started === true;
}
