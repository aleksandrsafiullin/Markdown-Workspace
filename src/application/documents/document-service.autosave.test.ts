import { describe, expect, it, vi } from "vitest";
import { DocumentService } from "./document-service";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import { updateDocument } from "../../domain/document/document-collection";
import { reduceDocumentSession } from "../../domain/document/lifecycle";
import type { DocumentCollection } from "../../domain/document/document-collection";
import type { DocumentId } from "../../domain/document/types";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import type { RecoveryPort } from "../ports/recovery-port";
import type { NotificationCoordinator } from "../notifications/notification-coordinator";

const sampleFile = {
  text: "hello",
  encoding: "utf-8" as const,
  lineEnding: "lf" as const,
  hadFinalNewline: true,
  fingerprint: {
    byteLength: 5,
    modifiedAtMs: 1,
    contentHash: "hash",
  },
  canonicalPath: "/tmp/readme.md",
  displayPath: "readme.md",
  softSizeWarning: false,
  isReadOnly: false,
};

function mockRecovery(): RecoveryPort {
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
  };
}

function forceMissing(service: DocumentService, documentId: DocumentId): void {
  const next = updateDocument(service.getCollection(), documentId, (doc) =>
    reduceDocumentSession(doc, {
      kind: "mark_externally_deleted",
      lastKnownPath: doc.location?.canonicalPath ?? "/tmp/readme.md",
    }),
  );
  (
    service as unknown as { setCollection: (c: DocumentCollection) => void }
  ).setCollection(next);
}

function forceConflict(service: DocumentService, documentId: DocumentId): void {
  const session = service.getCollection().documents.find((d) => d.id === documentId);
  if (!session) {
    throw new Error("missing document");
  }
  (
    service as unknown as { setCollection: (c: DocumentCollection) => void }
  ).setCollection(
    updateDocument(service.getCollection(), documentId, (doc) =>
      reduceDocumentSession(doc, {
        kind: "apply_external_change",
        event: {
          kind: "conflict_detected",
          baseText: session.baseText,
          localText: session.text,
          diskText: "disk",
          diskFingerprint: {
            byteLength: 4,
            modifiedAtMs: 2,
            contentHash: "disk-hash",
          },
        },
      }),
    ),
  );
}

function forceSuppress(service: DocumentService, documentId: DocumentId): void {
  const suppressed = Reflect.get(
    service.getAutosaveScheduler(),
    "suppressed",
  ) as Set<string>;
  suppressed.add(documentId);
}

describe("DocumentService.autosaveDocument", () => {
  it("eligible save clears dirty and invokes recovery clear", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const recovery = mockRecovery();
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      recovery,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 30_000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "autosaved");

    const result = await service.autosaveDocument(id);
    expect(result).toEqual({ kind: "saved" });
    expect(service.getActiveDocument()?.isDirty).toBe(false);
    expect((await io.read("/tmp/readme.md")).text).toBe("autosaved");
    expect(recovery.deleteSnapshot).toHaveBeenCalledWith({ documentId: id });
  });

  it("untitled never opens dialog and never writes", async () => {
    const io = new FakeDocumentIoPort();
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/should-not.md");
    const saveSpy = vi.spyOn(io, "saveAtomic");
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 1000 }),
    });
    service.createUntitled();
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "draft");

    const saveAsSpy = vi.spyOn(service, "saveDocumentAs");
    const saveSpyDoc = vi.spyOn(service, "saveDocument");
    const result = await service.autosaveDocument(id);
    expect(result).toEqual({ kind: "skipped", reason: "ineligible" });
    expect(saveSpy).not.toHaveBeenCalled();
    expect(saveAsSpy).not.toHaveBeenCalled();
    expect(saveSpyDoc).not.toHaveBeenCalled();
  });

  it("Missing never recreates via autosave", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 1000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceMissing(service, id);

    const recreateSpy = vi.spyOn(service, "recreateDeletedDocument");
    const saveSpy = vi.spyOn(service, "saveDocument");
    const result = await service.autosaveDocument(id);
    expect(result).toEqual({ kind: "skipped", reason: "ineligible" });
    expect(recreateSpy).not.toHaveBeenCalled();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it("never routes through saveDocument/saveDocumentAs", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 1000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "x");

    const saveSpy = vi.spyOn(service, "saveDocument");
    const saveAsSpy = vi.spyOn(service, "saveDocumentAs");
    await service.autosaveDocument(id);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(saveAsSpy).not.toHaveBeenCalled();
  });

  it("DISK_CHANGED → conflict + suppressed via scheduler flush", async () => {
    vi.useFakeTimers();
    try {
      const io = new FakeDocumentIoPort();
      io.seed("/tmp/readme.md", {
        ...sampleFile,
        text: "disk-now",
        fingerprint: {
          byteLength: 8,
          modifiedAtMs: 9,
          contentHash: "disk-now",
        },
      });
      io.saveAtomic = async () => {
        throw new TauriInvokeError({
          code: "DISK_CHANGED",
          messageKey: "errors.diskChanged",
          retryable: true,
        });
      };
      const shown: string[] = [];
      const notifications: NotificationCoordinator = {
        show: (payload) => {
          shown.push(payload.message);
        },
        dismiss: () => undefined,
        clear: () => undefined,
      };
      const service = new DocumentService({
        io,
        dialogs: new FakeDialogPort(),
        session: new FakeSessionPort(),
        testOnlyResolvePath: async (path) => path,
        notifications,
        translate: (key, opts) => `${key}:${String(opts?.name ?? "")}`,
        getAutosaveSettings: () => ({ enabled: true, idleMs: 50 }),
      });
      await service.openPath("/tmp/readme.md");
      const id = service.getActiveDocument()!.id;
      service.applyChange(id, "local");

      await vi.advanceTimersByTimeAsync(50);
      expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
      expect(service.getAutosaveScheduler().isSuppressed(id)).toBe(true);
      expect(shown.some((m) => m.includes("diskChangedNotification"))).toBe(true);
      expect((await io.read("/tmp/readme.md")).text).toBe("disk-now");
    } finally {
      vi.useRealTimers();
    }
  });

  it("race with explicit save (saveInFlight) → skip", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      await gate;
      return originalSave(request);
    };
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 30_000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "racing");

    const explicit = service.saveDocument(id);
    const auto = await service.autosaveDocument(id);
    expect(auto).toEqual({ kind: "skipped", reason: "in_flight" });
    release();
    expect(await explicit).toBe(true);
  });

  it("B4 stress: repeated explicit save vs autosave — no double-write corruption", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 30_000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;

    for (let i = 0; i < 8; i += 1) {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const originalSave = io.saveAtomic.bind(io);
      let inFlightSaves = 0;
      let maxInFlight = 0;
      io.saveAtomic = async (request) => {
        inFlightSaves += 1;
        maxInFlight = Math.max(maxInFlight, inFlightSaves);
        await gate;
        try {
          return await originalSave(request);
        } finally {
          inFlightSaves -= 1;
        }
      };

      service.applyChange(id, `race-${i}`);
      const explicit = service.saveDocument(id);
      const auto = await service.autosaveDocument(id);
      expect(auto.kind).toBe("skipped");
      release();
      expect(await explicit).toBe(true);
      expect(maxInFlight).toBeLessThanOrEqual(1);
      expect(service.getActiveDocument()?.isDirty).toBe(false);
      expect((await io.read("/tmp/readme.md")).text).toBe(`race-${i}`);
    }
  });

  it("in-flight autosave → explicit save wins → autosave error → skipped:stale", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const originalSave = io.saveAtomic.bind(io);
    let releaseAutosave!: () => void;
    let saveCalls = 0;
    io.saveAtomic = async (request) => {
      saveCalls += 1;
      if (saveCalls === 1) {
        await new Promise<void>((resolve) => {
          releaseAutosave = resolve;
        });
        throw new TauriInvokeError({
          code: "WRITE_FAILED",
          messageKey: "errors.writeFailed",
          retryable: true,
        });
      }
      return originalSave(request);
    };
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 30_000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");

    const autosavePromise = service.autosaveDocument(id);
    await vi.waitFor(() => {
      expect(saveCalls).toBe(1);
    });

    expect(await service.saveDocument(id)).toBe(true);
    releaseAutosave();
    await expect(autosavePromise).resolves.toEqual({
      kind: "skipped",
      reason: "stale",
    });
    expect(service.getAutosaveScheduler().isSuppressed(id)).toBe(false);
  });

  it("startup recovery/probing → no autosave", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 50 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "x");
    service.beginStartup();
    expect(service.getStartupPhase()).toBe("probing");

    const result = await service.autosaveDocument(id);
    expect(result).toEqual({ kind: "skipped", reason: "not_ready" });
  });

  it("default settings OFF → disabled skip", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "x");
    expect(await service.autosaveDocument(id)).toEqual({
      kind: "skipped",
      reason: "disabled",
    });
  });

  it("explicit save clears suppression; applyChange does not", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async () => {
      throw new TauriInvokeError({
        code: "PERMISSION_DENIED",
        messageKey: "errors.permission",
        retryable: false,
      });
    };
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 30_000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");

    const scheduler = service.getAutosaveScheduler();
    await scheduler.flushDocument(id);
    expect(scheduler.isSuppressed(id)).toBe(true);

    service.applyChange(id, "more typing");
    expect(scheduler.isSuppressed(id)).toBe(true);

    io.saveAtomic = originalSave;
    expect(await service.saveDocument(id)).toBe(true);
    expect(scheduler.isSuppressed(id)).toBe(false);
  });

  it("Keep local and applyMergedResolution clear suppression", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 1000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);
    forceSuppress(service, id);
    expect(service.getAutosaveScheduler().isSuppressed(id)).toBe(true);

    expect(service.applyMergedResolution(id, "merged")).toBe(true);
    expect(service.getAutosaveScheduler().isSuppressed(id)).toBe(false);

    forceConflict(service, id);
    forceSuppress(service, id);
    expect(await service.resolveConflictKeepLocal(id)).toBe(true);
    expect(service.getAutosaveScheduler().isSuppressed(id)).toBe(false);
  });

  it("Save elsewhere clears suppression", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/elsewhere.md");
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 1000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);
    forceSuppress(service, id);
    expect(await service.resolveConflictSaveElsewhere(id)).toBe(true);
    expect(service.getAutosaveScheduler().isSuppressed(id)).toBe(false);
  });

  it("closeDocument clears suppression", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      getAutosaveSettings: () => ({ enabled: true, idleMs: 1000 }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    forceSuppress(service, id);
    service.closeDocument(id);
    expect(service.getAutosaveScheduler().isSuppressed(id)).toBe(false);
  });
});
