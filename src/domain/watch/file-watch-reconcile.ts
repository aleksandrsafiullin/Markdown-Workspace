import type { DiskFingerprint } from "../document/types";
import type { NormalizedFileEventKind } from "./file-watch";
import { isNormalizedFileEventKind } from "./file-watch";

export const FILE_WATCH_RECONCILED_EVENT = "file-watch://reconciled";

export type ReconcileOutcome =
  | "externalChange"
  | "selfSaveIgnored"
  | "unchanged"
  | "externallyDeleted"
  | "externallyMoved";
export type ReconcileReadStatus = "ok" | "failed" | "skipped";

export const RECONCILE_OUTCOMES: readonly ReconcileOutcome[] = [
  "externalChange",
  "selfSaveIgnored",
  "unchanged",
  "externallyDeleted",
  "externallyMoved",
] as const;

export const RECONCILE_READ_STATUSES: readonly ReconcileReadStatus[] = [
  "ok",
  "failed",
  "skipped",
] as const;

export interface FileWatchReconciledEvent {
  readonly subscriptionId: string;
  readonly path: string;
  readonly outcome: ReconcileOutcome;
  readonly fingerprint: DiskFingerprint | null;
  readonly observedAtMs: number;
  readonly readStatus: ReconcileReadStatus;
  readonly sourceKinds: readonly NormalizedFileEventKind[];
  /** For moved: previous canonical path. For deleted: missing path (may echo path). */
  readonly previousPath: string | null;
  /** For moved: destination canonical path. For deleted: null. */
  readonly candidatePath: string | null;
}

export interface FileWatchReconciledBatch {
  readonly subscriptionId: string;
  readonly events: readonly FileWatchReconciledEvent[];
}

function isDiskFingerprint(value: unknown): value is DiskFingerprint {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.byteLength === "number" &&
    typeof record.modifiedAtMs === "number" &&
    typeof record.contentHash === "string" &&
    (record.fileId === undefined || typeof record.fileId === "string")
  );
}

export function isReconcileOutcome(value: unknown): value is ReconcileOutcome {
  return (
    typeof value === "string" &&
    (RECONCILE_OUTCOMES as readonly string[]).includes(value)
  );
}

export function isReconcileReadStatus(value: unknown): value is ReconcileReadStatus {
  return (
    typeof value === "string" &&
    (RECONCILE_READ_STATUSES as readonly string[]).includes(value)
  );
}

function isNullableStringField(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

export function isFileWatchReconciledEvent(
  value: unknown,
): value is FileWatchReconciledEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.subscriptionId === "string" &&
    typeof record.path === "string" &&
    isReconcileOutcome(record.outcome) &&
    (record.fingerprint === null || isDiskFingerprint(record.fingerprint)) &&
    typeof record.observedAtMs === "number" &&
    isReconcileReadStatus(record.readStatus) &&
    Array.isArray(record.sourceKinds) &&
    record.sourceKinds.every(isNormalizedFileEventKind) &&
    isNullableStringField(record.previousPath) &&
    isNullableStringField(record.candidatePath)
  );
}

export function isFileWatchReconciledBatch(
  value: unknown,
): value is FileWatchReconciledBatch {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.subscriptionId === "string" &&
    Array.isArray(record.events) &&
    record.events.every(isFileWatchReconciledEvent)
  );
}
