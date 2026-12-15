import { describe, expect, it } from "vitest";
import {
  FILE_WATCH_RECONCILED_EVENT,
  isFileWatchReconciledBatch,
  isFileWatchReconciledEvent,
  isReconcileOutcome,
} from "./file-watch-reconcile";

describe("file-watch-reconcile domain", () => {
  it("exports reconciled event name", () => {
    expect(FILE_WATCH_RECONCILED_EVENT).toBe("file-watch://reconciled");
  });

  it("recognizes outcomes", () => {
    expect(isReconcileOutcome("externalChange")).toBe(true);
    expect(isReconcileOutcome("selfSaveIgnored")).toBe(true);
    expect(isReconcileOutcome("unchanged")).toBe(true);
    expect(isReconcileOutcome("externallyDeleted")).toBe(true);
    expect(isReconcileOutcome("externallyMoved")).toBe(true);
    expect(isReconcileOutcome("ExternalChange")).toBe(false);
  });

  it("validates reconciled event and batch", () => {
    const event = {
      subscriptionId: "s1",
      path: "/a.md",
      outcome: "externalChange",
      fingerprint: {
        byteLength: 3,
        modifiedAtMs: 1,
        contentHash: "abc",
      },
      observedAtMs: 10,
      readStatus: "ok",
      sourceKinds: ["modified"],
      previousPath: null,
      candidatePath: null,
    };
    expect(isFileWatchReconciledEvent(event)).toBe(true);
    expect(
      isFileWatchReconciledBatch({
        subscriptionId: "s1",
        events: [event],
      }),
    ).toBe(true);
    expect(isFileWatchReconciledEvent({ subscriptionId: "s1" })).toBe(false);
  });

  it("allows null fingerprint with failed read", () => {
    expect(
      isFileWatchReconciledEvent({
        subscriptionId: "s1",
        path: "/a.md",
        outcome: "externalChange",
        fingerprint: null,
        observedAtMs: 1,
        readStatus: "failed",
        sourceKinds: ["modified"],
        previousPath: null,
        candidatePath: null,
      }),
    ).toBe(true);
  });

  it("validates externallyMoved fields", () => {
    expect(
      isFileWatchReconciledEvent({
        subscriptionId: "s1",
        path: "/b.md",
        outcome: "externallyMoved",
        fingerprint: {
          byteLength: 1,
          modifiedAtMs: 1,
          contentHash: "x",
        },
        observedAtMs: 1,
        readStatus: "ok",
        sourceKinds: ["renamed"],
        previousPath: "/a.md",
        candidatePath: "/b.md",
      }),
    ).toBe(true);
  });
});
