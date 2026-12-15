import type { RecoverySnapshotSummary } from "./recovery-types";

export function shouldOfferRecoveryStartup(
  snapshots: readonly RecoverySnapshotSummary[],
): boolean {
  return snapshots.length > 0;
}

export function sortRecoverySummaries(
  snapshots: readonly RecoverySnapshotSummary[],
): RecoverySnapshotSummary[] {
  return [...snapshots].sort((a, b) => b.capturedAtMs - a.capturedAtMs);
}

export interface FormatRecoveryRowLabelOptions {
  readonly untitledLabel?: string;
  readonly formatTime?: (capturedAtMs: number) => string;
}

/**
 * Distinguish same displayName/basename rows via path (or Untitled), short id, and time.
 */
export function formatRecoveryRowLabel(
  summary: RecoverySnapshotSummary,
  options?: FormatRecoveryRowLabelOptions,
): string {
  const untitledLabel = options?.untitledLabel ?? "Untitled";
  const shortId = summary.snapshotId.slice(0, 8);
  const time =
    options?.formatTime?.(summary.capturedAtMs) ??
    new Date(summary.capturedAtMs).toISOString();
  const pathOrUntitled = summary.canonicalPath ?? untitledLabel;
  return `${summary.displayName} · ${pathOrUntitled} · ${shortId} · ${time}`;
}

/** Cap inspect body so huge blobs do not freeze the gate UI. */
export const RECOVERY_INSPECT_CHAR_CAP = 1_500_000;

export function truncateRecoveryInspectText(text: string): {
  readonly text: string;
  readonly truncated: boolean;
} {
  if (text.length <= RECOVERY_INSPECT_CHAR_CAP) {
    return { text, truncated: false };
  }
  return {
    text: text.slice(0, RECOVERY_INSPECT_CHAR_CAP),
    truncated: true,
  };
}
