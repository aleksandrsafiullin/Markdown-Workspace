import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeRecoveryProtectionAggregate,
  isRecoveryClaimingProtection,
} from "../../domain/recovery/recovery-protection-status";
import { RecoveryProtectionService } from "./recovery-protection";
import {
  RecoveryScheduler,
  RECOVERY_UNAVAILABLE_NOTIFICATION_ID,
} from "./recovery-scheduler";
import * as hashing from "../../domain/recovery/content-hash";
import type { RecoveryPort } from "../ports/recovery-port";
import type { DocumentSession } from "../../domain/document/types";
import { createNotificationCoordinator } from "../notifications/notification-coordinator";

function session(partial: Partial<DocumentSession> & { id: string }): DocumentSession {
  return {
    id: partial.id,
    displayName: partial.displayName ?? "note.md",
    location: partial.location ?? null,
    text: partial.text ?? "hello",
    baseText: partial.baseText ?? "hello",
    encoding: partial.encoding ?? "utf-8",
    lineEnding: partial.lineEnding ?? "lf",
    hadFinalNewline: partial.hadFinalNewline ?? true,
    isDirty: partial.isDirty ?? true,
    isReadOnly: false,
    editorVisible: true,
    previewVisible: false,
    diskFingerprint: partial.diskFingerprint ?? null,
    lastExplicitSaveAtMs: null,
    externalChange: { kind: "none" },
    recoveryRevision: partial.recoveryRevision ?? 1,
  };
}

function mockPort(overrides: Partial<RecoveryPort> = {}): RecoveryPort {
  return {
    writeSnapshot: vi.fn(async () => ({
      snapshotId: "snap-1",
      contentHash: "abc",
      capturedAtMs: 1,
      generation: "current" as const,
      totalBlobBytes: 10,
      deletedDocumentIds: [],
    })),
    listSnapshots: vi.fn(async () => ({
      snapshots: [],
      deletedDocumentIds: [],
    })),
    readSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(async () => undefined),
    clearAll: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("computeRecoveryProtectionAggregate", () => {
  it("applies precedence disabled > unavailable > pending > protected > clean", () => {
    const perDoc = new Map([
      [
        "a",
        {
          lastOkAtMs: null,
          lastOkRevision: null,
          lastOkContentHash: null,
          lastError: { reason: "io" as const, retryable: true },
        },
      ],
    ]);
    expect(
      computeRecoveryProtectionAggregate({
        enabled: false,
        dirtyDocs: [{ documentId: "a", recoveryRevision: 1 }],
        perDoc,
      }).kind,
    ).toBe("disabled");

    expect(
      computeRecoveryProtectionAggregate({
        enabled: true,
        dirtyDocs: [{ documentId: "a", recoveryRevision: 1 }],
        perDoc,
      }).kind,
    ).toBe("unavailable");

    expect(
      computeRecoveryProtectionAggregate({
        enabled: true,
        dirtyDocs: [
          { documentId: "a", recoveryRevision: 2 },
          { documentId: "b", recoveryRevision: 1 },
        ],
        perDoc: new Map([
          [
            "a",
            {
              lastOkAtMs: 1,
              lastOkRevision: 1,
              lastOkContentHash: "x",
              lastError: null,
            },
          ],
          [
            "b",
            {
              lastOkAtMs: 1,
              lastOkRevision: 1,
              lastOkContentHash: "y",
              lastError: null,
            },
          ],
        ]),
      }).kind,
    ).toBe("pending");

    const protectedAgg = computeRecoveryProtectionAggregate({
      enabled: true,
      dirtyDocs: [{ documentId: "a", recoveryRevision: 1 }],
      perDoc: new Map([
        [
          "a",
          {
            lastOkAtMs: 1,
            lastOkRevision: 1,
            lastOkContentHash: "x",
            lastError: null,
          },
        ],
      ]),
    });
    expect(protectedAgg.kind).toBe("protected");
    expect(isRecoveryClaimingProtection(protectedAgg)).toBe(true);

    expect(
      computeRecoveryProtectionAggregate({
        enabled: true,
        dirtyDocs: [],
        perDoc: new Map(),
      }).kind,
    ).toBe("clean");
    expect(isRecoveryClaimingProtection({ kind: "pending", documentIds: ["a"] })).toBe(
      false,
    );
  });
});

describe("RecoveryScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces rapid edits into one write of latest text", async () => {
    const writeSnapshot = vi.fn(
      async (input: { text: string; retentionDays: number }) => {
        const data = new TextEncoder().encode(input.text);
        const digest = await crypto.subtle.digest("SHA-256", data);
        const contentHash = [...new Uint8Array(digest)]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        return {
          snapshotId: "snap",
          contentHash,
          capturedAtMs: Date.now(),
          generation: "current" as const,
          totalBlobBytes: 1,
          deletedDocumentIds: [],
        };
      },
    );
    const port = mockPort({ writeSnapshot });
    const docs = new Map<string, DocumentSession>();
    docs.set("d1", session({ id: "d1", text: "a", recoveryRevision: 1 }));

    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 2000, retentionDays: 14 }),
      (id) => docs.get(id) ?? null,
      () => [...docs.values()].filter((doc) => doc.isDirty),
    );

    scheduler.onDocumentsChanged([...docs.values()]);
    docs.set("d1", session({ id: "d1", text: "ab", recoveryRevision: 2 }));
    scheduler.onDocumentsChanged([...docs.values()]);
    docs.set("d1", session({ id: "d1", text: "abc", recoveryRevision: 3 }));
    scheduler.onDocumentsChanged([...docs.values()]);

    await scheduler.flushDocument("d1");
    expect(writeSnapshot).toHaveBeenCalledTimes(1);
    expect(writeSnapshot.mock.calls[0]![0].text).toBe("abc");
    expect(writeSnapshot.mock.calls[0]![0].retentionDays).toBe(14);
  });

  it("skips IPC when content hash unchanged", async () => {
    const text = "stable";
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", data);
    const hash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const writeSnapshot = vi.fn(async () => ({
      snapshotId: "snap",
      contentHash: hash,
      capturedAtMs: 1,
      generation: "current" as const,
      totalBlobBytes: 1,
      deletedDocumentIds: [],
    }));

    const port = mockPort({ writeSnapshot });
    const docs = new Map<string, DocumentSession>();
    docs.set("d1", session({ id: "d1", text, recoveryRevision: 1 }));
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 100, retentionDays: 14 }),
      (id) => docs.get(id) ?? null,
      () => [...docs.values()].filter((doc) => doc.isDirty),
    );
    await scheduler.flushDocument("d1");
    expect(writeSnapshot).toHaveBeenCalledTimes(1);

    docs.set("d1", session({ id: "d1", text, recoveryRevision: 2 }));
    await scheduler.flushDocument("d1");
    expect(writeSnapshot).toHaveBeenCalledTimes(1);
  });

  it("trailing debounce eventually flushes after idle", async () => {
    const writeSnapshot = vi.fn(async () => ({
      snapshotId: "snap",
      contentHash: "h",
      capturedAtMs: 1,
      generation: "current" as const,
      totalBlobBytes: 1,
      deletedDocumentIds: [],
    }));
    const port = mockPort({ writeSnapshot });
    const docs = new Map<string, DocumentSession>();
    docs.set("d1", session({ id: "d1", text: "debounce", recoveryRevision: 1 }));
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 2000, retentionDays: 14 }),
      (id) => docs.get(id) ?? null,
      () => [...docs.values()].filter((doc) => doc.isDirty),
    );
    scheduler.onDocumentsChanged([...docs.values()]);
    expect(writeSnapshot).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    await vi.waitFor(() => {
      expect(writeSnapshot).toHaveBeenCalledTimes(1);
    });
  });
  it("does not claim protected when one of two dirty docs is pending", () => {
    const protection = new RecoveryProtectionService();
    protection.setEnabled(true);
    protection.setDirtyDocs([
      { documentId: "a", recoveryRevision: 1 },
      { documentId: "b", recoveryRevision: 1 },
    ]);
    protection.markWriteSuccess("a", 1, "hash-a");
    expect(protection.getAggregate().kind).toBe("pending");
    expect(protection.isClaimingProtection()).toBe(false);
  });

  it("notifies on first unavailable transition", async () => {
    const notifications = createNotificationCoordinator(() => undefined);
    const { TauriInvokeError } = await import("../../infrastructure/tauri/invoke");
    const port = mockPort({
      writeSnapshot: vi.fn(async () => {
        throw new TauriInvokeError({
          code: "RECOVERY_UNAVAILABLE",
          messageKey: "errors.recoveryUnavailable",
          safeDetails: { reason: "io" },
          retryable: true,
        });
      }),
    });

    const docs = new Map<string, DocumentSession>();
    docs.set("d1", session({ id: "d1", text: "x", recoveryRevision: 1 }));
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 50, retentionDays: 14 }),
      (id) => docs.get(id) ?? null,
      () => [...docs.values()].filter((doc) => doc.isDirty),
      notifications,
      (key) => key,
    );
    scheduler.onDocumentsChanged([...docs.values()]);
    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => {
      expect(
        notifications
          .getNotifications()
          .some((n) => n.id === RECOVERY_UNAVAILABLE_NOTIFICATION_ID),
      ).toBe(true);
    });
    expect(scheduler.protection.getAggregate().kind).toBe("unavailable");
  });

  it("lets the native writer compute the checksum if browser hashing is unavailable", async () => {
    const hash = vi
      .spyOn(hashing, "sha256HexUtf8")
      .mockRejectedValueOnce(new Error("unavailable"));
    const port = mockPort();
    const doc = session({ id: "file" });
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 100, retentionDays: 14 }),
      () => doc,
      () => [doc],
    );
    try {
      await scheduler.flushAll({ reason: "lifecycle" });
      expect(port.writeSnapshot).toHaveBeenCalledOnce();
    } finally {
      hash.mockRestore();
    }
  });

  it("never persists a superseded revision after hashing finishes late", async () => {
    vi.useRealTimers();
    let done!: (hash: string) => void;
    const hash = vi.spyOn(hashing, "sha256HexUtf8").mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          done = resolve;
        }),
    );
    const port = mockPort();
    let doc = session({ id: "d", text: "old" });
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 100, retentionDays: 14 }),
      () => doc,
      () => [doc],
    );
    try {
      const old = scheduler.flushDocument("d");
      await vi.waitFor(() => expect(hash).toHaveBeenCalledTimes(1));
      doc = session({ id: "d", text: "new", recoveryRevision: 2 });
      const latest = scheduler.flushDocument("d");
      done("old hash");
      await Promise.all([old, latest]);
      expect(port.writeSnapshot).toHaveBeenCalledTimes(1);
      expect(port.writeSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({ text: "new" }),
      );
    } finally {
      hash.mockRestore();
    }
  });

  it("waits for undo cleanup during quit even after recovery is disabled", async () => {
    vi.useRealTimers();
    const events: string[] = [];
    let finish!: () => void;
    const hold = new Promise<void>((r) => {
      finish = r;
    });
    const port = mockPort({
      writeSnapshot: vi.fn(async (input) => {
        events.push("write");
        await hold;
        return mockPort().writeSnapshot(input);
      }),
      deleteSnapshot: vi.fn(async () => {
        events.push("delete");
      }),
    });
    let doc = session({ id: "d", text: "changed" });
    let enabled = true;
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled, idleMs: 100, retentionDays: 14 }),
      () => doc,
      () => (doc.isDirty ? [doc] : []),
    );
    const writing = scheduler.flushDocument("d");
    await vi.waitFor(() => expect(events).toEqual(["write"]));
    doc = session({ id: "d", isDirty: false });
    const clear = scheduler.clearDocument("d");
    enabled = false;
    const quitting = scheduler
      .flushAll({ reason: "lifecycle" })
      .then(() => events.push("quit"));
    await Promise.resolve();
    finish();
    await Promise.all([writing, clear, quitting]);
    expect(events).toEqual(["write", "delete", "quit"]);
  });

  it("clearDocument awaits in-flight write and does not mark success after clear", async () => {
    vi.useRealTimers();
    let resolveWrite!: (value: {
      snapshotId: string;
      contentHash: string;
      capturedAtMs: number;
      generation: "current";
      totalBlobBytes: number;
      deletedDocumentIds: readonly string[];
    }) => void;
    const writeSnapshot = vi.fn(
      () =>
        new Promise<{
          snapshotId: string;
          contentHash: string;
          capturedAtMs: number;
          generation: "current";
          totalBlobBytes: number;
          deletedDocumentIds: readonly string[];
        }>((resolve) => {
          resolveWrite = resolve;
        }),
    );
    const deleteSnapshot = vi.fn(async () => undefined);
    const port = mockPort({ writeSnapshot, deleteSnapshot });
    const docs = new Map<string, DocumentSession>();
    docs.set("d1", session({ id: "d1", text: "inflight", recoveryRevision: 1 }));
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 2000, retentionDays: 14 }),
      (id) => docs.get(id) ?? null,
      () => [...docs.values()].filter((doc) => doc.isDirty),
    );

    const flush = scheduler.flushDocument("d1");
    await vi.waitFor(() => {
      expect(writeSnapshot).toHaveBeenCalledTimes(1);
    });

    const clear = scheduler.clearDocument("d1");
    resolveWrite({
      snapshotId: "snap",
      contentHash: "hash-late",
      capturedAtMs: 1,
      generation: "current",
      totalBlobBytes: 1,
      deletedDocumentIds: [],
    });
    await flush;
    await clear;

    expect(deleteSnapshot).toHaveBeenCalledWith({ documentId: "d1" });
    expect(scheduler.protection.getPerDocState("d1")).toBeNull();
    expect(scheduler.protection.isClaimingProtection()).toBe(false);
  });

  it("invalidates GC'd docs so aggregate is not protected", async () => {
    vi.useRealTimers();
    const writeSnapshot = vi.fn(async () => ({
      snapshotId: "snap-b",
      contentHash: "hash-b",
      capturedAtMs: 1,
      generation: "current" as const,
      totalBlobBytes: 1,
      deletedDocumentIds: ["doc-a"],
    }));
    const port = mockPort({ writeSnapshot });
    const docs = new Map<string, DocumentSession>();
    docs.set("doc-a", session({ id: "doc-a", text: "a", recoveryRevision: 1 }));
    docs.set("doc-b", session({ id: "doc-b", text: "b", recoveryRevision: 1 }));
    const scheduler = new RecoveryScheduler(
      port,
      () => ({ enabled: true, idleMs: 2000, retentionDays: 14 }),
      (id) => docs.get(id) ?? null,
      () => [...docs.values()].filter((doc) => doc.isDirty),
    );
    scheduler.protection.setEnabled(true);
    scheduler.protection.setDirtyDocs([
      { documentId: "doc-a", recoveryRevision: 1 },
      { documentId: "doc-b", recoveryRevision: 1 },
    ]);
    scheduler.protection.markWriteSuccess("doc-a", 1, "hash-a");

    await scheduler.flushDocument("doc-b");

    expect(scheduler.protection.getPerDocState("doc-a")?.lastOkRevision).toBeNull();
    expect(scheduler.protection.getAggregate().kind).toBe("pending");
    expect(scheduler.protection.isClaimingProtection()).toBe(false);
  });
});
