import { describe, expect, it, vi, afterEach } from "vitest";
import { DocumentService } from "./document-service";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import type { RecoveryPort } from "../ports/recovery-port";
import type {
  RecoverySnapshot,
  RecoverySnapshotSummary,
} from "../../domain/recovery/recovery-types";
import { sha256HexUtf8 } from "../../domain/recovery/content-hash";
import { createNotificationCoordinator } from "../notifications/notification-coordinator";

function summary(
  partial: Partial<RecoverySnapshotSummary> & { snapshotId: string },
): RecoverySnapshotSummary {
  return {
    snapshotId: partial.snapshotId,
    documentId: partial.documentId ?? "doc-1",
    displayName: partial.displayName ?? "note.md",
    canonicalPath: partial.canonicalPath ?? null,
    revision: partial.revision ?? 2,
    capturedAtMs: partial.capturedAtMs ?? 1000,
    contentHash: partial.contentHash ?? "hash",
    byteLength: partial.byteLength ?? 12,
    encoding: partial.encoding ?? "utf-8",
    lineEnding: partial.lineEnding ?? "lf",
    hadFinalNewline: partial.hadFinalNewline ?? true,
    baseContentHash: partial.baseContentHash ?? null,
    generation: partial.generation ?? "current",
  };
}

function blob(
  partial: Partial<RecoverySnapshot> & { snapshotId: string; text: string },
): RecoverySnapshot {
  return {
    schemaVersion: 1,
    snapshotId: partial.snapshotId,
    documentId: partial.documentId ?? "doc-1",
    displayName: partial.displayName ?? "note.md",
    canonicalPath: partial.canonicalPath ?? null,
    revision: partial.revision ?? 2,
    capturedAtMs: partial.capturedAtMs ?? 1000,
    encoding: partial.encoding ?? "utf-8",
    lineEnding: partial.lineEnding ?? "lf",
    hadFinalNewline: partial.hadFinalNewline ?? true,
    baseContentHash: partial.baseContentHash ?? null,
    contentHash: partial.contentHash ?? "hash",
    text: partial.text,
    checksum: partial.checksum ?? "checksum",
  };
}

function mockRecovery(overrides: Partial<RecoveryPort> = {}): RecoveryPort & {
  writes: unknown[];
  deletes: unknown[];
} {
  const writes: unknown[] = [];
  const deletes: unknown[] = [];
  return {
    writes,
    deletes,
    writeSnapshot: vi.fn(async (input) => {
      writes.push(input);
      const contentHash = await sha256HexUtf8(input.text);
      return {
        snapshotId: `new-${input.documentId}`,
        contentHash,
        capturedAtMs: Date.now(),
        generation: "current" as const,
        totalBlobBytes: input.text.length,
        deletedDocumentIds: [],
      };
    }),
    listSnapshots: vi.fn(async () => ({
      snapshots: [] as RecoverySnapshotSummary[],
      deletedDocumentIds: [],
    })),
    readSnapshot: vi.fn(),
    deleteSnapshot: vi.fn(async (sel) => {
      deletes.push(sel);
    }),
    clearAll: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("DocumentService recovery startup (P6-09)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("clears only the reverted document and keeps a rapid redo behind pending cleanup", async () => {
    let finishDelete!: () => void;
    const deleted = new Promise<void>((resolve) => {
      finishDelete = resolve;
    });
    const recovery = mockRecovery({ deleteSnapshot: vi.fn(() => deleted) });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      getRecoverySettings: () => ({ enabled: true, idleMs: 2000, retentionDays: 14 }),
    });
    service.createUntitled();
    const id = service.getActiveDocument()!.id;
    const scheduler = service.getRecoveryScheduler()!;
    service.applyChange(id, "word");
    await scheduler.flushDocument(id);
    expect(recovery.writes).toHaveLength(1);
    service.applyChange(id, "");
    expect(service.getActiveDocument()?.isDirty).toBe(false);
    await vi.waitFor(() =>
      expect(recovery.deleteSnapshot).toHaveBeenCalledWith({ documentId: id }),
    );
    expect(recovery.clearAll).not.toHaveBeenCalled();
    service.applyChange(id, "word");
    const redo = scheduler.flushDocument(id);
    await Promise.resolve();
    expect(recovery.writes).toHaveLength(1);
    finishDelete();
    await redo;
    expect(recovery.writes).toHaveLength(2);
    expect(recovery.deleteSnapshot).toHaveBeenCalledTimes(1);
    expect(scheduler.protection.getAggregate().kind).toBe("protected");
  });

  it("skips gate when list is empty and restores session", async () => {
    const session = new FakeSessionPort();
    const recovery = mockRecovery();
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session,
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    const gated = await service.probeRecoveryStartup();
    expect(gated).toBe(false);
    expect(recovery.listSnapshots).toHaveBeenCalledWith({ retentionDays: 14 });
    await service.completeRecoveryStartup();
    expect(service.getStartupPhase()).toBe("ready");
    expect(service.getCollection().documents).toHaveLength(0);
    expect(service.getActiveDocument()).toBeNull();
  });

  it("offers gate for snapshots and passes live retentionDays", async () => {
    const snaps = [
      summary({ snapshotId: "s1", capturedAtMs: 2, generation: "current" }),
      summary({
        snapshotId: "s2",
        capturedAtMs: 1,
        generation: "previous",
        documentId: "doc-1",
      }),
    ];
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: snaps,
        deletedDocumentIds: [],
      })),
    });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: false,
        idleMs: 100,
        retentionDays: 7,
      }),
    });
    service.beginStartup();
    const gated = await service.probeRecoveryStartup();
    expect(gated).toBe(true);
    expect(service.getStartupPhase()).toBe("recovery");
    expect(recovery.listSnapshots).toHaveBeenCalledWith({ retentionDays: 7 });
    expect(service.getPendingRecoverySnapshots().map((s) => s.snapshotId)).toEqual([
      "s1",
      "s2",
    ]);
  });

  it("skips gate and notifies when list throws", async () => {
    const shown: string[] = [];
    const notifications = createNotificationCoordinator(() => undefined);
    const originalShow = notifications.show.bind(notifications);
    notifications.show = (payload) => {
      shown.push(payload.message);
      originalShow(payload);
    };
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      notifications,
      translate: (key) => key,
      testOnlyResolvePath: async (path) => path,
    });
    service.beginStartup();
    expect(await service.probeRecoveryStartup()).toBe(false);
    expect(shown).toContain("files.recovery.unavailableNotification");
    expect(
      notifications.getNotifications().filter((n) => n.id === "recovery-unavailable"),
    ).toHaveLength(1);
    expect(
      notifications
        .getNotifications()
        .some((n) => n.id === "recovery-unavailable-startup"),
    ).toBe(false);
    expect(service.getStartupPhase()).toBe("probing");
    await service.completeRecoveryStartup();
    expect(service.getStartupPhase()).toBe("ready");
  });

  it("dedupes probe + scheduler unavailable toasts under one id", async () => {
    vi.useFakeTimers();
    const notifications = createNotificationCoordinator(() => undefined);
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => {
        throw new Error("list boom");
      }),
      writeSnapshot: vi.fn(async () => {
        throw new Error("write boom");
      }),
    });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      notifications,
      translate: (key) => key,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 50,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    expect(await service.probeRecoveryStartup()).toBe(false);
    await service.completeRecoveryStartup();
    expect(service.getStartupPhase()).toBe("ready");

    service.createUntitled();
    const active = service.getActiveDocument();
    expect(active).toBeTruthy();
    service.applyChange(active!.id, "dirty after probe fail");

    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => {
      expect(service.getRecoveryScheduler()?.protection.getAggregate().kind).toBe(
        "unavailable",
      );
    });

    const unavailable = notifications
      .getNotifications()
      .filter((n) => n.id === "recovery-unavailable");
    expect(unavailable).toHaveLength(1);
    expect(unavailable[0]?.message).toBe("files.recovery.unavailableNotification");
  });

  it("restores untitled dirty snapshot with forced write then delete", async () => {
    const text = "recovered body";
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [summary({ snapshotId: "snap-u", canonicalPath: null })],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async () =>
        blob({ snapshotId: "snap-u", text, canonicalPath: null }),
      ),
    });
    const sessionPort = new FakeSessionPort();
    const saveSession = vi.spyOn(sessionPort, "saveSession");
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: sessionPort,
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: false,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    await service.probeRecoveryStartup();
    expect(saveSession).not.toHaveBeenCalled();

    const ok = await service.restoreFromRecoverySnapshot("snap-u");
    expect(ok).toBe(true);
    expect(recovery.writeSnapshot).toHaveBeenCalled();
    expect(recovery.deletes).toEqual([{ snapshotId: "snap-u" }]);
    expect(saveSession).not.toHaveBeenCalled();

    const active = service.getActiveDocument();
    expect(active?.text).toBe(text);
    expect(active?.isDirty).toBe(true);
    expect(active?.location).toBeNull();
    expect(service.getPendingRecoverySnapshots()).toHaveLength(0);

    await service.completeRecoveryStartup();
    expect(saveSession).toHaveBeenCalled();
    expect(service.getCollection().documents.some((d) => d.text === text)).toBe(true);
  });

  it("keeps old snapshot when forced write fails", async () => {
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [summary({ snapshotId: "snap-fail" })],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async () =>
        blob({ snapshotId: "snap-fail", text: "x", canonicalPath: null }),
      ),
      writeSnapshot: vi.fn(async () => {
        throw new Error("disk full");
      }),
    });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    await service.probeRecoveryStartup();
    const ok = await service.restoreFromRecoverySnapshot("snap-fail");
    expect(ok).toBe(false);
    expect(recovery.deletes).toHaveLength(0);
    expect(service.getPendingRecoverySnapshots()).toHaveLength(1);
    // Scoped rollback: only the failed restore session is removed
    expect(service.getCollection().documents).toHaveLength(0);
  });

  it("scoped rollback keeps sibling restored tab on write failure", async () => {
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [
          summary({
            snapshotId: "snap-ok",
            documentId: "doc-a",
            capturedAtMs: 2,
          }),
          summary({
            snapshotId: "snap-fail",
            documentId: "doc-b",
            capturedAtMs: 1,
          }),
        ],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async (id: string) =>
        blob({
          snapshotId: id,
          documentId: id === "snap-ok" ? "doc-a" : "doc-b",
          text: id === "snap-ok" ? "kept-body" : "fail-body",
          canonicalPath: null,
        }),
      ),
      writeSnapshot: vi.fn(async (input) => {
        if (input.documentId === "doc-b" || input.text === "fail-body") {
          throw new Error("disk full");
        }
        const contentHash = await sha256HexUtf8(input.text);
        return {
          snapshotId: `rewrite-${input.documentId}`,
          contentHash,
          capturedAtMs: Date.now(),
          generation: "current" as const,
          totalBlobBytes: input.text.length,
          deletedDocumentIds: [],
        };
      }),
    });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    await service.probeRecoveryStartup();
    expect(await service.restoreFromRecoverySnapshot("snap-ok")).toBe(true);
    expect(service.getCollection().documents).toHaveLength(1);
    expect(service.getActiveDocument()?.text).toBe("kept-body");

    expect(await service.restoreFromRecoverySnapshot("snap-fail")).toBe(false);
    const docs = service.getCollection().documents;
    expect(docs).toHaveLength(1);
    expect(docs[0]?.text).toBe("kept-body");
    expect(docs.some((d) => d.text === "fail-body")).toBe(false);
    expect(service.getPendingRecoverySnapshots().map((s) => s.snapshotId)).toEqual([
      "snap-fail",
    ]);
  });

  it("restoring current gen uses new documentId so previous sibling stays readable", async () => {
    const store = new Map<string, RecoverySnapshot>([
      [
        "snap-current",
        blob({
          snapshotId: "snap-current",
          documentId: "shared-doc",
          text: "current-body",
          canonicalPath: null,
          revision: 3,
        }),
      ],
      [
        "snap-previous",
        blob({
          snapshotId: "snap-previous",
          documentId: "shared-doc",
          text: "previous-body",
          canonicalPath: null,
          revision: 2,
        }),
      ],
    ]);
    const deletedIds: string[] = [];
    const writtenDocIds: string[] = [];
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [
          summary({
            snapshotId: "snap-current",
            documentId: "shared-doc",
            generation: "current",
            capturedAtMs: 200,
            revision: 3,
          }),
          summary({
            snapshotId: "snap-previous",
            documentId: "shared-doc",
            generation: "previous",
            capturedAtMs: 100,
            revision: 2,
          }),
        ],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async (id: string) => {
        const snap = store.get(id);
        if (!snap) {
          throw new Error(`missing ${id}`);
        }
        return snap;
      }),
      writeSnapshot: vi.fn(async (input) => {
        writtenDocIds.push(input.documentId);
        const contentHash = await sha256HexUtf8(input.text);
        return {
          snapshotId: `rewrite-${input.documentId}`,
          contentHash,
          capturedAtMs: Date.now(),
          generation: "current" as const,
          totalBlobBytes: input.text.length,
          deletedDocumentIds: [],
        };
      }),
      deleteSnapshot: vi.fn(async (sel) => {
        if ("snapshotId" in sel) {
          deletedIds.push(sel.snapshotId);
          store.delete(sel.snapshotId);
        }
      }),
    });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    await service.probeRecoveryStartup();

    const ok = await service.restoreFromRecoverySnapshot("snap-current");
    expect(ok).toBe(true);
    expect(deletedIds).toEqual(["snap-current"]);
    expect(deletedIds).not.toContain("snap-previous");
    // Force-write must not target the crash documentId while sibling pending
    expect(writtenDocIds).toHaveLength(1);
    expect(writtenDocIds[0]).not.toBe("shared-doc");
    expect(service.getActiveDocument()?.id).not.toBe("shared-doc");
    expect(service.getActiveDocument()?.text).toBe("current-body");

    // Previous sibling still listable / readable
    expect(service.getPendingRecoverySnapshots().map((s) => s.snapshotId)).toEqual([
      "snap-previous",
    ]);
    const previous = await recovery.readSnapshot("snap-previous");
    expect(previous.text).toBe("previous-body");
    expect(previous.documentId).toBe("shared-doc");
  });

  it("queues openPath during recovery and drains on ready", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/queued.md", {
      text: "queued",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: {
        byteLength: 6,
        modifiedAtMs: 1,
        contentHash: "q",
      },
      canonicalPath: "/tmp/queued.md",
      displayPath: "queued.md",
      softSizeWarning: false,
      isReadOnly: false,
    });
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [summary({ snapshotId: "snap-q", canonicalPath: null })],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async () =>
        blob({ snapshotId: "snap-q", text: "rec", canonicalPath: null }),
      ),
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
    });
    service.beginStartup();
    await service.probeRecoveryStartup();
    const opened = await service.openPath("/tmp/queued.md");
    expect(opened).toBeNull();
    expect(
      service
        .getCollection()
        .documents.some((d) => d.location?.canonicalPath === "/tmp/queued.md"),
    ).toBe(false);

    await service.discardRecoverySnapshot("snap-q");
    await service.completeRecoveryStartup();
    expect(
      service
        .getCollection()
        .documents.some((d) => d.location?.canonicalPath === "/tmp/queued.md"),
    ).toBe(true);
  });

  it("seeds restoreSession from recovered tabs without wipe or duplicate", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/same.md", {
      text: "disk-version",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: {
        byteLength: 12,
        modifiedAtMs: 1,
        contentHash: "disk",
      },
      canonicalPath: "/tmp/same.md",
      displayPath: "same.md",
      softSizeWarning: false,
      isReadOnly: false,
    });
    const sessionPort = new FakeSessionPort();
    sessionPort.seedSession({
      schemaVersion: 1,
      activeDocumentId: "doc-1",
      documents: [
        {
          documentId: "doc-1",
          canonicalPath: "/tmp/same.md",
          displayName: "same.md",
          viewMode: "split",
          isActive: true,
        },
      ],
    });
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [
          summary({
            snapshotId: "snap-same",
            documentId: "doc-1",
            canonicalPath: "/tmp/same.md",
            displayName: "same.md",
          }),
        ],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async () =>
        blob({
          snapshotId: "snap-same",
          documentId: "doc-1",
          text: "recovered-dirty",
          canonicalPath: "/tmp/same.md",
          displayName: "same.md",
        }),
      ),
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: sessionPort,
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    await service.probeRecoveryStartup();
    await service.restoreFromRecoverySnapshot("snap-same");
    expect(service.getActiveDocument()?.text).toBe("recovered-dirty");
    expect(service.getActiveDocument()?.isDirty).toBe(true);

    await service.completeRecoveryStartup();
    const docs = service.getCollection().documents;
    expect(docs).toHaveLength(1);
    expect(docs[0]?.text).toBe("recovered-dirty");
    expect(docs[0]?.isDirty).toBe(true);
  });

  it("discards immediately and Save As deletes after durable write", async () => {
    const io = new FakeDocumentIoPort();
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/saved-as.md");
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [
          summary({ snapshotId: "snap-d", documentId: "d1" }),
          summary({ snapshotId: "snap-s", documentId: "d2" }),
        ],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async (id: string) =>
        blob({
          snapshotId: id,
          documentId: id === "snap-d" ? "d1" : "d2",
          text: id === "snap-d" ? "discard-me" : "save-me",
          canonicalPath: null,
        }),
      ),
    });
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
    });
    service.beginStartup();
    await service.probeRecoveryStartup();
    expect(await service.discardRecoverySnapshot("snap-d")).toBe(true);
    expect(recovery.deletes).toContainEqual({ snapshotId: "snap-d" });

    expect(await service.saveAsFromRecoverySnapshot("snap-s")).toBe(true);
    expect(recovery.deletes).toContainEqual({ snapshotId: "snap-s" });
    expect(
      service
        .getCollection()
        .documents.some(
          (d) => d.location?.canonicalPath === "/tmp/saved-as.md" && !d.isDirty,
        ),
    ).toBe(true);
  });

  it("marks corrupt rows and still allows discard", async () => {
    const recovery = mockRecovery({
      listSnapshots: vi.fn(async () => ({
        snapshots: [summary({ snapshotId: "bad" })],
        deletedDocumentIds: [],
      })),
      readSnapshot: vi.fn(async () => {
        throw new Error("corrupt");
      }),
    });
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
    });
    service.beginStartup();
    await service.probeRecoveryStartup();
    const inspected = await service.inspectRecoverySnapshot("bad");
    expect(inspected.ok).toBe(false);
    expect(service.getRecoveryRowErrors().get("bad")).toBe(
      "files.recovery.startup.corrupt",
    );
    expect(await service.discardRecoverySnapshot("bad")).toBe(true);
  });

  it("A8: kill before forced write completes — old snapshotId still listable", async () => {
    const { FakeRecoveryStore } = await import("../../test/fakes/fake-recovery-store");
    const store = new FakeRecoveryStore();
    const contentHash = await sha256HexUtf8("survive-me");
    store.seed({
      schemaVersion: 1,
      snapshotId: "snap-a8",
      documentId: "doc-a8",
      displayName: "note.md",
      canonicalPath: null,
      revision: 1,
      capturedAtMs: 1,
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      baseContentHash: null,
      contentHash,
      text: "survive-me",
      checksum: contentHash,
    });
    const { release } = store.armWriteGate();

    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery: store,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service.beginStartup();
    await service.probeRecoveryStartup();

    let done = false;
    void service.restoreFromRecoverySnapshot("snap-a8").finally(() => {
      done = true;
    });
    await vi.waitFor(() => {
      // write gate is holding; restore not finished
      expect(done).toBe(false);
    });

    // Simulated process death: do not await restore; second lifetime sees old id.
    const service2 = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery: store,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 2000,
        retentionDays: 14,
      }),
    });
    service2.beginStartup();
    expect(await service2.probeRecoveryStartup()).toBe(true);
    expect(
      service2.getPendingRecoverySnapshots().some((s) => s.snapshotId === "snap-a8"),
    ).toBe(true);
    expect((await store.readSnapshot("snap-a8")).text).toBe("survive-me");

    release();
  });
});
