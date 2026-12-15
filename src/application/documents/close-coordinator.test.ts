import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { CloseCoordinator } from "./close-coordinator";
import { closedTabStack } from "./closed-tab-stack";
import { DocumentService } from "./document-service";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import { updateDocument } from "../../domain/document/document-collection";
import { reduceDocumentSession } from "../../domain/document/lifecycle";
import type { DocumentCollection } from "../../domain/document/document-collection";
import type { DocumentId } from "../../domain/document/types";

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

const labels = {
  title: "Save changes?",
  unsavedMessage: "unsaved",
  conflictMessage: "conflict",
};

function forceConflict(service: DocumentService, documentId: DocumentId): void {
  const session = service
    .getCollection()
    .documents.find((doc) => doc.id === documentId);
  if (!session) {
    throw new Error("missing document");
  }
  const next = updateDocument(service.getCollection(), documentId, (doc) =>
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
  );
  (
    service as unknown as { setCollection: (collection: DocumentCollection) => void }
  ).setCollection(next);
}

async function openDirtyConflicted(): Promise<{
  service: DocumentService;
  coordinator: CloseCoordinator;
  id: DocumentId;
}> {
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
  service.applyChange(id, "local");
  forceConflict(service, id);
  return { service, coordinator: new CloseCoordinator(), id };
}

describe("CloseCoordinator reopen stack (P8-05)", () => {
  beforeEach(() => {
    closedTabStack.clear();
  });

  afterEach(() => {
    closedTabStack.clear();
  });

  it("pushes path after successful close; cancel does not push", async () => {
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
    service.applyChange(id, "dirty");
    const coordinator = new CloseCoordinator();

    expect(await coordinator.requestCloseTab(service, id, labels)).toBe(false);
    expect(await coordinator.resolvePrompt(service, "cancel", labels)).toBe(false);
    expect(closedTabStack.isEmpty()).toBe(true);

    expect(await coordinator.requestCloseTab(service, id, labels)).toBe(false);
    expect(await coordinator.resolvePrompt(service, "discard", labels)).toBe(true);
    expect(closedTabStack.pop()).toBe("/tmp/readme.md");
  });

  it("pushes immediately when close is allowed without prompt", async () => {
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
    const coordinator = new CloseCoordinator();
    expect(await coordinator.requestCloseTab(service, id, labels)).toBe(true);
    expect(closedTabStack.peek()).toBe("/tmp/readme.md");
  });

  it("does not arm reopen when armReopen is false (file-ops)", async () => {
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
    const coordinator = new CloseCoordinator();
    expect(
      await coordinator.requestCloseTab(service, id, labels, { armReopen: false }),
    ).toBe(true);
    expect(closedTabStack.isEmpty()).toBe(true);
  });

  it("does not arm reopen after prompt discard when armReopen is false", async () => {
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
    service.applyChange(id, "dirty");
    const coordinator = new CloseCoordinator();
    expect(
      await coordinator.requestCloseTab(service, id, labels, { armReopen: false }),
    ).toBe(false);
    expect(await coordinator.resolvePrompt(service, "discard", labels)).toBe(true);
    expect(closedTabStack.isEmpty()).toBe(true);
  });
});

describe("CloseCoordinator conflict prompts", () => {
  it("review clears prompt without closing", async () => {
    const { service, coordinator, id } = await openDirtyConflicted();
    expect(await coordinator.requestCloseTab(service, id, labels)).toBe(false);
    expect(coordinator.getPrompt()?.kind).toBe("conflict");

    const closed = await coordinator.resolvePrompt(service, "review", labels);
    expect(closed).toBe(false);
    expect(coordinator.getPrompt()).toBeNull();
    expect(coordinator.isQuitPending()).toBe(false);
    expect(service.getCollection().documents.some((doc) => doc.id === id)).toBe(true);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
  });

  it("discard closes the conflicted document", async () => {
    const { service, coordinator, id } = await openDirtyConflicted();
    await coordinator.requestCloseTab(service, id, labels);
    const closed = await coordinator.resolvePrompt(service, "discard", labels);
    expect(closed).toBe(true);
    expect(coordinator.getPrompt()).toBeNull();
    expect(service.getCollection().documents.some((doc) => doc.id === id)).toBe(false);
  });

  it("cancel aborts quit and clears pendingQuit", async () => {
    const { service, coordinator } = await openDirtyConflicted();
    expect(await coordinator.requestQuit(service, labels)).toBe(false);
    expect(coordinator.isQuitPending()).toBe(true);
    expect(coordinator.getPrompt()?.kind).toBe("conflict");

    const closed = await coordinator.resolvePrompt(service, "cancel", labels);
    expect(closed).toBe(false);
    expect(coordinator.getPrompt()).toBeNull();
    expect(coordinator.isQuitPending()).toBe(false);
    expect(service.getCollection().documents).toHaveLength(1);
  });

  it("quit scan prompts on conflicted document", async () => {
    const { service, coordinator, id } = await openDirtyConflicted();
    service.createUntitled();
    const untitled = service.getActiveDocument()!;
    expect(untitled.id).not.toBe(id);

    expect(await coordinator.requestQuit(service, labels)).toBe(false);
    expect(coordinator.getPrompt()?.documentId).toBe(id);
    expect(coordinator.getPrompt()?.kind).toBe("conflict");
  });

  it("review during quit does not continue quit scan", async () => {
    const { service, coordinator, id } = await openDirtyConflicted();
    const closeSpy = vi.spyOn(service, "closeDocument");
    expect(await coordinator.requestQuit(service, labels)).toBe(false);

    const closed = await coordinator.resolvePrompt(service, "review", labels);
    expect(closed).toBe(false);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(coordinator.isQuitPending()).toBe(false);
    expect(service.getCollection().documents.some((doc) => doc.id === id)).toBe(true);
  });
});

describe("CloseCoordinator stress (P6-11 B6/B7)", () => {
  it("B6: rapid requestClose/requestQuit with dirty flush — no close without prompt resolution", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const flushCalls: string[] = [];
    const recovery = {
      writeSnapshot: vi.fn(async (input: { documentId: string; text: string }) => {
        flushCalls.push(input.documentId);
        return {
          snapshotId: `snap-${input.documentId}`,
          contentHash: "h",
          capturedAtMs: 1,
          generation: "current" as const,
          totalBlobBytes: input.text.length,
          deletedDocumentIds: [],
        };
      }),
      listSnapshots: vi.fn(async () => ({ snapshots: [], deletedDocumentIds: [] })),
      readSnapshot: vi.fn(),
      deleteSnapshot: vi.fn(async () => undefined),
      clearAll: vi.fn(async () => undefined),
    };
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 60_000,
        retentionDays: 14,
      }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "dirty-stress");
    const coordinator = new CloseCoordinator();

    for (let i = 0; i < 6; i += 1) {
      expect(await coordinator.requestCloseTab(service, id, labels)).toBe(false);
      expect(coordinator.getPrompt()?.kind).toBe("unsaved");
      expect(await coordinator.resolvePrompt(service, "cancel", labels)).toBe(false);
      expect(service.getCollection().documents.some((doc) => doc.id === id)).toBe(true);
    }

    expect(await coordinator.requestQuit(service, labels)).toBe(false);
    expect(coordinator.isQuitPending()).toBe(true);
    expect(coordinator.getPrompt()?.kind).toBe("unsaved");
    expect(flushCalls.length).toBeGreaterThan(0);

    expect(await coordinator.resolvePrompt(service, "cancel", labels)).toBe(false);
    expect(coordinator.isQuitPending()).toBe(false);
    expect(service.getCollection().documents).toHaveLength(1);
  });

  it("B7: close prompt + recovery flush then cancel does not clear snapshots", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const deleted: unknown[] = [];
    const recovery = {
      writeSnapshot: vi.fn(async (input: { documentId: string; text: string }) => ({
        snapshotId: `snap-${input.documentId}`,
        contentHash: "h",
        capturedAtMs: 1,
        generation: "current" as const,
        totalBlobBytes: input.text.length,
        deletedDocumentIds: [],
      })),
      listSnapshots: vi.fn(async () => ({ snapshots: [], deletedDocumentIds: [] })),
      readSnapshot: vi.fn(),
      deleteSnapshot: vi.fn(async (sel) => {
        deleted.push(sel);
      }),
      clearAll: vi.fn(async () => undefined),
    };
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      recovery,
      testOnlyResolvePath: async (path) => path,
      getRecoverySettings: () => ({
        enabled: true,
        idleMs: 60_000,
        retentionDays: 14,
      }),
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "keep-recovery");
    const coordinator = new CloseCoordinator();

    expect(await coordinator.requestCloseTab(service, id, labels)).toBe(false);
    expect(recovery.writeSnapshot).toHaveBeenCalled();
    expect(await coordinator.resolvePrompt(service, "cancel", labels)).toBe(false);
    expect(deleted).toHaveLength(0);
    expect(recovery.clearAll).not.toHaveBeenCalled();
    expect(service.getCollection().documents.some((doc) => doc.id === id)).toBe(true);
  });
});
