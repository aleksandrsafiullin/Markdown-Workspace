import { describe, expect, it } from "vitest";
import {
  formatRecoveryRowLabel,
  shouldOfferRecoveryStartup,
  sortRecoverySummaries,
  truncateRecoveryInspectText,
  RECOVERY_INSPECT_CHAR_CAP,
} from "./recovery-startup";
import type { RecoverySnapshotSummary } from "./recovery-types";

function summary(
  partial: Partial<RecoverySnapshotSummary> & {
    snapshotId: string;
    capturedAtMs: number;
  },
): RecoverySnapshotSummary {
  return {
    snapshotId: partial.snapshotId,
    documentId: partial.documentId ?? "doc-1",
    displayName: partial.displayName ?? "note.md",
    canonicalPath: partial.canonicalPath ?? null,
    revision: partial.revision ?? 1,
    capturedAtMs: partial.capturedAtMs,
    contentHash: partial.contentHash ?? "hash",
    byteLength: partial.byteLength ?? 10,
    encoding: partial.encoding ?? "utf-8",
    lineEnding: partial.lineEnding ?? "lf",
    hadFinalNewline: partial.hadFinalNewline ?? true,
    baseContentHash: partial.baseContentHash ?? null,
    generation: partial.generation ?? "current",
  };
}

describe("recovery-startup helpers", () => {
  it("offers startup only when snapshots exist", () => {
    expect(shouldOfferRecoveryStartup([])).toBe(false);
    expect(
      shouldOfferRecoveryStartup([summary({ snapshotId: "a", capturedAtMs: 1 })]),
    ).toBe(true);
  });

  it("sorts by capturedAtMs descending", () => {
    const sorted = sortRecoverySummaries([
      summary({ snapshotId: "old", capturedAtMs: 10 }),
      summary({ snapshotId: "new", capturedAtMs: 30 }),
      summary({ snapshotId: "mid", capturedAtMs: 20 }),
    ]);
    expect(sorted.map((s) => s.snapshotId)).toEqual(["new", "mid", "old"]);
  });

  it("formats distinguishable labels for same displayName", () => {
    const a = formatRecoveryRowLabel(
      summary({
        snapshotId: "abcdef12zzzz",
        displayName: "note.md",
        canonicalPath: "/tmp/a/note.md",
        capturedAtMs: 1_700_000_000_000,
      }),
      { formatTime: () => "T1" },
    );
    const b = formatRecoveryRowLabel(
      summary({
        snapshotId: "99999999zzzz",
        displayName: "note.md",
        canonicalPath: null,
        capturedAtMs: 1_700_000_000_001,
      }),
      { untitledLabel: "Без имени", formatTime: () => "T2" },
    );
    expect(a).toContain("note.md");
    expect(a).toContain("/tmp/a/note.md");
    expect(a).toContain("abcdef12");
    expect(a).toContain("T1");
    expect(b).toContain("Без имени");
    expect(b).toContain("99999999");
    expect(b).toContain("T2");
  });

  it("truncates inspect text at cap", () => {
    const huge = "x".repeat(RECOVERY_INSPECT_CHAR_CAP + 10);
    const result = truncateRecoveryInspectText(huge);
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(RECOVERY_INSPECT_CHAR_CAP);
    expect(truncateRecoveryInspectText("small").truncated).toBe(false);
  });
});
