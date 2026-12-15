import { LARGE_FILE_CHAR_THRESHOLD } from "../diagnostics/link-diagnostics";
import type { RecoveryProtectionAggregate } from "../recovery/recovery-protection-status";
import type { ViewMode } from "../document/types";

export { LARGE_FILE_CHAR_THRESHOLD };

/** Selection length in characters (`to - from`); 0 when empty/caret. */
export function selectionLengthFromRange(from: number, to: number): number {
  return Math.max(0, to - from);
}

/** Large-file chip when soft open warning or character threshold exceeded. */
export function isLargeFileDocument(
  charLength: number,
  softSizeWarning = false,
): boolean {
  return softSizeWarning || charLength > LARGE_FILE_CHAR_THRESHOLD;
}

export type StatusRecoveryChip = "pending" | "protected" | "unavailable";

/** Compact status chip; omit clean/disabled so the bar stays quiet. */
export function recoveryChipFromAggregate(
  kind: RecoveryProtectionAggregate["kind"],
): StatusRecoveryChip | null {
  if (kind === "pending" || kind === "protected" || kind === "unavailable") {
    return kind;
  }
  return null;
}

export function isViewMode(value: unknown): value is ViewMode {
  return value === "read" || value === "split" || value === "edit";
}
