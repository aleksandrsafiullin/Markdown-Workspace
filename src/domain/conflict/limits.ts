/** Shared conflict comparison / three-way merge input bounds (P6-04 / P6-05). */
export const MAX_CONFLICT_DIFF_LINES = 20_000;
export const MAX_MERGE_CHARS = 1_500_000;

/** True when any merge input exceeds line or char bounds (D7). */
export function isMergeInputTooLarge(
  baseText: string,
  localText: string,
  diskText: string,
): boolean {
  for (const text of [baseText, localText, diskText]) {
    if (text.length > MAX_MERGE_CHARS) {
      return true;
    }
    if (text.split("\n").length > MAX_CONFLICT_DIFF_LINES) {
      return true;
    }
  }
  return false;
}
