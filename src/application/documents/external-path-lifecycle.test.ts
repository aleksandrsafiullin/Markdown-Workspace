import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentService } from "./document-service";
import { EXTERNAL_RELOAD_COALESCE_MS } from "./external-reload";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import { createNotificationCoordinator } from "../notifications/notification-coordinator";
import type { FileWatchReconciledEvent } from "../../domain/watch/file-watch-reconcile";
import type { DiskFingerprint } from "../../domain/document/types";
import type { FileWatchService } from "../watch/file-watch-service";
import type { NotificationPayload } from "../notifications/notification-coordinator";

const path = "/tmp/readme.md";

const baseFp: DiskFingerprint = {
  byteLength: 5,
  modifiedAtMs: 1,
  contentHash: "hash-v1",
};

const sampleFile = {
  text: "hello",
  encoding: "utf-8" as const,
  lineEnding: "lf" as const,
  hadFinalNewline: true,
  fingerprint: baseFp,
  canonicalPath: path,
  displayPath: "readme.md",
  softSizeWarning: false,
  isReadOnly: false,
};

function makeEvent(
  overrides: Partial<FileWatchReconciledEvent> = {},
): FileWatchReconciledEvent {
  return {
    subscriptionId: "sub-1",
    path,
    outcome: "externallyDeleted",
    fingerprint: null,
    observedAtMs: 2,
    readStatus: "skipped",
    sourceKinds: ["removed"],
    previousPath: path,
    candidatePath: null,
    ...overrides,
  };
}

async function flushCoalesce(): Promise<void> {
  await vi.advanceTimersByTimeAsync(EXTERNAL_RELOAD_COALESCE_MS + 5);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function deleteFakeFile(io: FakeDocumentIoPort, filePath: string): void {
  const port = io as unknown as { files: Map<string, unknown> };
  port.files.delete(filePath);
}

describe("ExternalPathLifecycleController (P6-07)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function openAndStart(options?: {
    canonicalizeAuthorizedPath?: (p: string) => Promise<{
      canonicalPath: string;
      displayPath: string;
    }>;
  }) {
    const io = new FakeDocumentIoPort();
    io.seed(path, sampleFile);
    const notifications: NotificationPayload[] = [];
    const coordinator = createNotificationCoordinator((items) => {
      notifications.length = 0;
      notifications.push(...items);
    });

    let reconcileListener:
      | ((batch: {
          subscriptionId: string;
          events: readonly FileWatchReconciledEvent[];
        }) => void)
      | null = null;

    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (p) => p,
      notifications: coordinator,
      translate: (key) => key,
      acknowledgeDiskContent: async () => undefined,
      canonicalizeAuthorizedPath:
        options?.canonicalizeAuthorizedPath ??
        (async (p) => ({
          canonicalPath: p,
          displayPath: p.split("/").pop() ?? p,
        })),
      fileWatch: {
        watchFiles: async () => ({
          subscriptionId: "sub-1",
          events: (async function* () {
            /* empty */
          })(),
        }),
        unwatch: async () => undefined,
        stopAll: async () => ({ stoppedCount: 0 }),
      } as unknown as FileWatchService,
      fileWatchReconcile: {
        subscribeReconciled: async (listener) => {
          reconcileListener = listener;
          return () => {
            reconcileListener = null;
          };
        },
      },
    });

    service.startExternalChangeHandling();
    await service.openPath(path);
    for (let i = 0; i < 20 && !reconcileListener; i += 1) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(reconcileListener).not.toBeNull();

    const emit = (event: FileWatchReconciledEvent) => {
      reconcileListener?.({
        subscriptionId: "sub-1",
        events: [event],
      });
    };

    const docId = service.getActiveDocument()!.id;
    return { service, io, notifications, emit, docId };
  }

  it("clean delete → Missing + dirty + retained text", async () => {
    const { service, emit, docId } = await openAndStart();
    emit(makeEvent());
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("deleted");
    expect(session.isDirty).toBe(true);
    expect(session.text).toBe("hello");
    expect(session.location?.canonicalPath).toBe(path);
  });

  it("dirty delete retains local edits", async () => {
    const { service, emit, docId } = await openAndStart();
    service.applyChange(docId, "local-edit");
    emit(makeEvent());
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("deleted");
    expect(session.text).toBe("local-edit");
    expect(session.isDirty).toBe(true);
  });

  it("recreate creates file and clears Missing", async () => {
    const { service, io, emit, docId } = await openAndStart();
    emit(makeEvent());
    await flushCoalesce();
    deleteFakeFile(io, path);

    const ok = await service.recreateDeletedDocument(docId);
    expect(ok).toBe(true);
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("none");
    expect(session.isDirty).toBe(false);
  });

  it("TE-P6-001: recreate when file reappeared → conflict, zero saveAtomic, local retained", async () => {
    const { service, io, emit, docId } = await openAndStart();
    service.applyChange(docId, "local-retained");
    emit(makeEvent());
    await flushCoalesce();
    deleteFakeFile(io, path);

    // Seed file back on path before recreate (exists-at-recreate).
    io.seed(path, {
      ...sampleFile,
      text: "disk-reappeared",
      fingerprint: { ...baseFp, contentHash: "reappeared" },
    });

    let saveCalls = 0;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      saveCalls += 1;
      return originalSave(request);
    };

    const ok = await service.recreateDeletedDocument(docId);
    expect(ok).toBe(false);
    expect(saveCalls).toBe(0);
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("conflict");
    expect(session.text).toBe("local-retained");
    if (session.externalChange.kind === "conflict") {
      expect(session.externalChange.localText).toBe("local-retained");
      expect(session.externalChange.diskText).toBe("disk-reappeared");
    }
  });

  it("SEC-P6-004: recreate TOCTOU — exists on second metadata → conflict, no saveAtomic", async () => {
    const { service, io, emit, docId } = await openAndStart();
    service.applyChange(docId, "local-toctou");
    emit(makeEvent());
    await flushCoalesce();
    deleteFakeFile(io, path);

    let metadataCalls = 0;
    const originalMetadata = io.metadata.bind(io);
    io.metadata = async (p) => {
      metadataCalls += 1;
      if (metadataCalls === 1) {
        return originalMetadata(p); // missing
      }
      // File appears between first check and save (TOCTOU).
      io.seed(path, {
        ...sampleFile,
        text: "sneaky-disk",
        fingerprint: { ...baseFp, contentHash: "sneaky" },
      });
      return originalMetadata(p);
    };

    let saveCalls = 0;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      saveCalls += 1;
      return originalSave(request);
    };

    const ok = await service.recreateDeletedDocument(docId);
    expect(ok).toBe(false);
    expect(metadataCalls).toBeGreaterThanOrEqual(2);
    expect(saveCalls).toBe(0);
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("conflict");
    expect(session.text).toBe("local-toctou");
  });

  it("keeps a newer edit while Recreate is checking the missing file", async () => {
    const { service, io, emit, docId } = await openAndStart();
    emit(makeEvent());
    await flushCoalesce();
    deleteFakeFile(io, path);
    const save = vi.spyOn(io, "saveAtomic");
    const pending = service.recreateDeletedDocument(docId);
    service.applyChange(docId, "newer");
    expect(await pending).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(service.getActiveDocument()).toMatchObject({
      text: "newer",
      isDirty: true,
      externalChange: { kind: "deleted" },
    });
  });

  it("preserves both versions when the native recreate loses the final race", async () => {
    const { service, io, emit, docId } = await openAndStart();
    service.applyChange(docId, "local");
    emit(makeEvent());
    await flushCoalesce();
    deleteFakeFile(io, path);
    io.saveAtomic = async () => {
      io.seed(path, {
        ...sampleFile,
        text: "external",
        fingerprint: { ...baseFp, contentHash: "new-file" },
      });
      throw new TauriInvokeError({
        code: "DISK_CHANGED",
        messageKey: "errors.diskChanged",
        retryable: true,
      });
    };
    expect(await service.recreateDeletedDocument(docId)).toBe(false);
    expect(service.getActiveDocument()).toMatchObject({
      text: "local",
      externalChange: { kind: "conflict", localText: "local", diskText: "external" },
    });
  });

  it("Missing reappear equal clears Missing", async () => {
    const { service, io, emit, docId } = await openAndStart();
    emit(makeEvent());
    await flushCoalesce();
    io.seed(path, sampleFile);
    emit(
      makeEvent({
        outcome: "externalChange",
        fingerprint: baseFp,
        readStatus: "ok",
        sourceKinds: ["created"],
        previousPath: null,
        candidatePath: null,
      }),
    );
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("none");
  });

  it("Missing reappear divergent → conflict", async () => {
    const { service, io, emit, docId } = await openAndStart();
    emit(makeEvent());
    await flushCoalesce();
    io.seed(path, {
      ...sampleFile,
      text: "disk-different",
      fingerprint: { ...baseFp, contentHash: "other" },
    });
    emit(
      makeEvent({
        outcome: "externalChange",
        fingerprint: { ...baseFp, contentHash: "other" },
        readStatus: "ok",
        sourceKinds: ["created"],
      }),
    );
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("conflict");
  });

  it("ExternalReload early-returns when Missing (read failure stays Missing)", async () => {
    const { service, io, emit, docId } = await openAndStart();
    emit(makeEvent());
    await flushCoalesce();
    deleteFakeFile(io, path);
    emit(
      makeEvent({
        outcome: "externalChange",
        fingerprint: { ...baseFp, contentHash: "new" },
        readStatus: "ok",
        sourceKinds: ["modified"],
      }),
    );
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("deleted");
    expect(session.text).toBe("hello");
  });

  it("safe move retargets path", async () => {
    const { service, emit, docId } = await openAndStart();
    const dest = "/tmp/moved.md";
    emit(
      makeEvent({
        outcome: "externallyMoved",
        path: dest,
        previousPath: path,
        candidatePath: dest,
        fingerprint: baseFp,
        readStatus: "ok",
        sourceKinds: ["renamed"],
      }),
    );
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.location?.canonicalPath).toBe(dest);
    expect(session.externalChange.kind).toBe("none");
    expect(session.text).toBe("hello");
  });

  it("rename chain A→B→C", async () => {
    const { service, emit, docId } = await openAndStart();
    emit(
      makeEvent({
        outcome: "externallyMoved",
        path: "/tmp/b.md",
        previousPath: path,
        candidatePath: "/tmp/b.md",
        fingerprint: baseFp,
        readStatus: "ok",
        sourceKinds: ["renamed"],
      }),
    );
    await flushCoalesce();
    emit(
      makeEvent({
        outcome: "externallyMoved",
        path: "/tmp/c.md",
        previousPath: "/tmp/b.md",
        candidatePath: "/tmp/c.md",
        fingerprint: baseFp,
        readStatus: "ok",
        sourceKinds: ["renamed"],
      }),
    );
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.location?.canonicalPath).toBe("/tmp/c.md");
  });

  it("unauthorized candidate → Missing (D4.2)", async () => {
    const { service, emit, docId } = await openAndStart({
      canonicalizeAuthorizedPath: async () => {
        throw new Error("outside scope");
      },
    });
    emit(
      makeEvent({
        outcome: "externallyMoved",
        path: "/evil/x.md",
        previousPath: path,
        candidatePath: "/evil/x.md",
        fingerprint: baseFp,
        readStatus: "ok",
        sourceKinds: ["renamed"],
      }),
    );
    await flushCoalesce();
    const session = service.getCollection().documents.find((d) => d.id === docId)!;
    expect(session.externalChange.kind).toBe("deleted");
    expect(session.location?.canonicalPath).toBe(path);
  });
});
