import { describe, expect, it, vi } from "vitest";
import { DocumentService } from "./document-service";
import { CloseCoordinator } from "./close-coordinator";
import { FakeRecoveryStore } from "../../test/fakes/fake-recovery-store";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import { FakeBrowserFilePicker } from "../../test/fakes/fake-browser-file-picker";
import { HARD_MAX_BYTES } from "../../domain/document/size-limits";
import { updateDocument } from "../../domain/document/document-collection";
import { reduceDocumentSession } from "../../domain/document/lifecycle";
import type { DocumentCollection } from "../../domain/document/document-collection";
import type { DocumentId } from "../../domain/document/types";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import type { NotificationCoordinator } from "../notifications/notification-coordinator";
import type { SaveDocumentRequest } from "../../domain/document/types";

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

describe("DocumentService", () => {
  it("restores an empty session without creating an automatic untitled tab", async () => {
    const session = new FakeSessionPort();
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session,
    });
    service.beginStartup();
    expect(await service.probeRecoveryStartup()).toBe(false);
    await service.completeRecoveryStartup();

    expect(service.getStartupPhase()).toBe("ready");
    expect(service.getCollection().documents).toHaveLength(0);
    expect(service.getCollection().tabOrder).toEqual([]);
    expect(service.getActiveDocument()).toBeNull();
    expect(session.getSavedSession().documents).toEqual([]);

    service.createUntitled();
    const created = service.getActiveDocument();
    expect(created?.displayName).toBe("Untitled");
    expect(service.getCollection().documents).toHaveLength(1);
    service.closeDocument(created!.id);
    expect(service.getCollection().documents).toHaveLength(0);
    expect(service.getActiveDocument()).toBeNull();
    expect(session.getSavedSession().activeDocumentId).toBeNull();
  });

  it("closing the final opened file persists welcome and explicit New remains available", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const session = new FakeSessionPort();
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session,
      testOnlyResolvePath: async (path) => path,
    });
    const opened = await service.openPath("/tmp/readme.md");
    service.closeDocument(opened!.id);

    expect(service.getCollection().documents).toHaveLength(0);
    expect(service.getCollection().tabOrder).toEqual([]);
    expect(service.getActiveDocument()).toBeNull();
    expect(session.getSavedSession().documents).toEqual([]);
    service.createUntitled();
    expect(service.getActiveDocument()?.location).toBeNull();
    expect(service.getActiveDocument()?.displayName).toBe("Untitled");
  });

  it("preserves explicit legacy split/source and current boolean session pane choices", async () => {
    const io = new FakeDocumentIoPort();
    const session = new FakeSessionPort();
    const choices = [
      { documentId: "legacy-split", viewMode: "split" },
      { documentId: "legacy-source", viewMode: "edit" },
      {
        documentId: "boolean-source",
        viewMode: "read",
        editorVisible: true,
        previewVisible: false,
      },
    ];
    for (const choice of choices) {
      io.seed(`/tmp/${choice.documentId}.md`, {
        ...sampleFile,
        canonicalPath: `/tmp/${choice.documentId}.md`,
        displayPath: `${choice.documentId}.md`,
      });
    }
    session.seedSession({
      schemaVersion: 1,
      activeDocumentId: "legacy-split",
      documents: choices.map((choice) => ({
        ...choice,
        canonicalPath: `/tmp/${choice.documentId}.md`,
        displayName: `${choice.documentId}.md`,
        isActive: choice.documentId === "legacy-split",
      })),
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session,
      testOnlyResolvePath: async (path) => path,
    });
    await service.restoreSession();
    expect(
      service
        .getCollection()
        .documents.map(({ id, editorVisible, previewVisible }) => ({
          id,
          editorVisible,
          previewVisible,
        })),
    ).toEqual([
      { id: "legacy-split", editorVisible: true, previewVisible: true },
      { id: "legacy-source", editorVisible: true, previewVisible: false },
      { id: "boolean-source", editorVisible: true, previewVisible: false },
    ]);
    expect(service.getActiveDocument()?.id).toBe("legacy-split");
  });

  it("focuses an existing dirty file after a second native grant resolves to its canonical path", async () => {
    const io = new FakeDocumentIoPort();
    const read = vi.spyOn(io, "read").mockResolvedValue(sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
    });
    const first = await service.openTrustedGrant("cold-grant", "readme.md");
    service.applyChange(first!.id, "unsaved edits");
    service.setPaneVisibility(first!.id, {
      editorVisible: true,
      previewVisible: false,
    });
    service.createUntitled();
    const duplicate = await service.openTrustedGrant("warm-grant", "readme.md");

    expect(read).toHaveBeenLastCalledWith("", "warm-grant");
    expect(duplicate?.id).toBe(first?.id);
    expect(service.getCollection().documents).toHaveLength(2);
    expect(service.getActiveDocument()).toMatchObject({
      id: first?.id,
      text: "unsaved edits",
      isDirty: true,
      editorVisible: true,
      previewVisible: false,
    });
  });

  it("opens a file and marks dirty on change", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await service.openPath("/tmp/readme.md");
    const active = service.getActiveDocument();
    expect(active?.displayName).toBe("readme.md");
    expect(active?.editorVisible).toBe(false);
    expect(active?.previewVisible).toBe(true);
    service.applyChange(active!.id, "changed");
    expect(service.getActiveDocument()?.isDirty).toBe(true);
  });

  it.each([
    { editorVisible: true, previewVisible: true },
    { editorVisible: true, previewVisible: false },
  ])("Save As preserves the current pane choice %o", async (visibility) => {
    const isTauriModule = await import("../../infrastructure/tauri/is-tauri");
    const runtime = vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    try {
      const io = new FakeDocumentIoPort();
      io.seed("/tmp/readme.md", sampleFile);
      const dialogs = new FakeDialogPort();
      dialogs.setSaveResult("/tmp/renamed.md");
      const service = new DocumentService({
        io,
        dialogs,
        session: new FakeSessionPort(),
        testOnlyResolvePath: async (path) => path,
      });
      const opened = await service.openPath("/tmp/readme.md");
      service.setPaneVisibility(opened!.id, visibility);
      service.applyChange(opened!.id, "changed");
      expect(await service.saveDocumentAs(opened!.id)).toBe(true);
      expect(service.getActiveDocument()).toMatchObject({
        ...visibility,
        location: { canonicalPath: "/tmp/renamed.md" },
        text: "changed",
      });
    } finally {
      runtime.mockRestore();
    }
  });

  it("focuses existing tab for duplicate path", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await service.openPath("/tmp/readme.md");
    const firstId = service.getActiveDocument()?.id;
    service.createUntitled();
    await service.openPath("/tmp/readme.md");
    expect(service.getActiveDocument()?.id).toBe(firstId);
    expect(service.getCollection().documents).toHaveLength(2);
  });

  it("focuses existing tab after authorize returns canonical path", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/private/tmp/readme.md", {
      ...sampleFile,
      canonicalPath: "/private/tmp/readme.md",
      displayPath: "readme.md",
    });
    const readSpy = vi.spyOn(io, "read");
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async () => "/private/tmp/readme.md",
    });

    await service.openPath("/private/tmp/readme.md");
    const firstId = service.getActiveDocument()?.id;
    service.createUntitled();
    readSpy.mockClear();
    await service.openPath("/tmp/readme.md");
    expect(service.getActiveDocument()?.id).toBe(firstId);
    expect(readSpy).not.toHaveBeenCalled();
    expect(service.getCollection().documents).toHaveLength(2);
  });

  it("ignores stale async open responses", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/slow.md", {
      ...sampleFile,
      canonicalPath: "/tmp/slow.md",
      displayPath: "slow.md",
    });
    io.setDelay("/tmp/slow.md", 30);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    const first = service.openPath("/tmp/slow.md");
    service.createUntitled();
    await first;
    expect(service.getActiveDocument()?.displayName).toBe("Untitled");
  });

  it("saves dirty document to disk", async () => {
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
    service.applyChange(id, "saved text");
    const ok = await service.saveDocument(id);
    expect(ok).toBe(true);
    expect(service.getActiveDocument()?.isDirty).toBe(false);
  });

  describe("changes during original-file writes", () => {
    async function pendingSave(autosave = false) {
      const io = new FakeDocumentIoPort();
      io.seed(sampleFile.canonicalPath, sampleFile);
      const recovery = new FakeRecoveryStore();
      const clear = vi.spyOn(recovery, "deleteSnapshot");
      const write = vi.spyOn(recovery, "writeSnapshot");
      const service = new DocumentService({
        io,
        recovery,
        dialogs: new FakeDialogPort(),
        session: new FakeSessionPort(),
        getAutosaveSettings: () => ({ enabled: autosave, idleMs: 30_000 }),
        testOnlyResolvePath: async (path) => path,
      });
      const { id } = (await service.openPath(sampleFile.canonicalPath))!;
      service.applyChange(id, "saving");
      const originalSave = io.saveAtomic.bind(io);
      let release!: () => void;
      let reject!: (error: Error) => void;
      const gate = new Promise<void>((resolve, fail) => {
        release = resolve;
        reject = fail;
      });
      const save = vi
        .spyOn(io, "saveAtomic")
        .mockImplementationOnce(async (request) => {
          await gate;
          return originalSave(request);
        });
      const result = autosave ? service.autosaveDocument(id) : service.saveDocument(id);
      return { id, service, io, result, release, reject, save, clear, write };
    }

    it.each([
      [false, sampleFile.text],
      [true, sampleFile.text],
      [false, "newer text"],
      [true, "newer text"],
    ] as const)(
      "rebases a pending save (auto %s) under %s without losing recovery",
      async (auto, text) => {
        const { id, service, io, result, release, save, clear, write } =
          await pendingSave(auto);
        service.applyChange(id, text);
        expect(service.getActiveDocument()).toMatchObject({ text, isDirty: true });
        expect(clear).not.toHaveBeenCalled();
        const coordinator = new CloseCoordinator();
        expect(
          await coordinator.requestCloseTab(service, id, {
            title: "Close",
            unsavedMessage: "Unsaved",
            conflictMessage: "Conflict",
          }),
        ).toBe(false);
        expect(coordinator.getPrompt()?.kind).toBe("unsaved");
        expect(write).toHaveBeenCalledWith(
          expect.objectContaining({ documentId: id, text }),
        );
        expect(await service.saveDocument(id)).toBe(false);
        expect(save).toHaveBeenCalledTimes(1);
        service.toggleEditorPane(id);
        service.createUntitled();
        release();
        expect(await result).toEqual(
          auto ? { kind: "skipped", reason: "stale" } : false,
        );
        const disk = await io.read(sampleFile.canonicalPath);
        expect(disk.text).toBe("saving");
        expect(service.getActiveDocument()?.id).not.toBe(id);
        expect(
          service.getCollection().documents.find((doc) => doc.id === id),
        ).toMatchObject({
          text,
          baseText: disk.text,
          diskFingerprint: disk.fingerprint,
          isDirty: true,
          editorVisible: true,
        });
        expect(clear).not.toHaveBeenCalled();
        expect(await service.saveDocument(id)).toBe(true);
        expect(save.mock.calls[1]?.[0]).toMatchObject({
          text,
          expectedFingerprint: disk.fingerprint,
        });
        expect((await io.read(sampleFile.canonicalPath)).text).toBe(text);
        expect(clear).toHaveBeenCalledOnce();
      },
    );

    it.each([false, true])(
      "removes provisional dirty after undo if IO fails (auto %s)",
      async (auto) => {
        const { id, service, result, reject, clear } = await pendingSave(auto);
        service.applyChange(id, sampleFile.text);
        reject(new Error("write failed"));
        if (auto)
          await expect(result).resolves.toEqual({ kind: "skipped", reason: "stale" });
        else await expect(result).rejects.toThrow("write failed");
        expect(service.getActiveDocument()).toMatchObject({
          text: sampleFile.text,
          baseText: sampleFile.text,
          isDirty: false,
        });
        expect(clear).toHaveBeenCalledOnce();
      },
    );

    it("does not replace a conflict reported while the save was pending", async () => {
      const { id, service, result, release, clear } = await pendingSave();
      forceConflict(service, id);
      release();
      expect(await result).toBe(false);
      expect(service.getActiveDocument()?.externalChange).toMatchObject({
        kind: "conflict",
        localText: "saving",
        diskText: "disk",
      });
      expect(clear).not.toHaveBeenCalled();
      service.closeDocument(id);
    });

    it("preserves undo and recovery if the atomic replace succeeded but the reply failed", async () => {
      const { id, service, io, result, reject, clear } = await pendingSave();
      service.applyChange(id, sampleFile.text);
      io.seed(sampleFile.canonicalPath, {
        ...sampleFile,
        text: "saving",
        fingerprint: { ...sampleFile.fingerprint, contentHash: "replaced" },
      });
      reject(new Error("lost reply"));
      await expect(result).rejects.toThrow("lost reply");
      expect(service.getActiveDocument()).toMatchObject({
        text: sampleFile.text,
        isDirty: true,
      });
      expect(clear).not.toHaveBeenCalled();
      service.closeDocument(id);
    });

    it("keeps a newer edit made while checking the disk after a failed save", async () => {
      const { id, service, io, result, reject, clear } = await pendingSave();
      service.applyChange(id, sampleFile.text);
      vi.spyOn(io, "read").mockImplementationOnce(async () => {
        service.applyChange(id, "changed during read");
        return sampleFile;
      });
      reject(new Error("write failed"));
      await expect(result).rejects.toThrow("write failed");
      expect(service.getActiveDocument()).toMatchObject({
        text: "changed during read",
        isDirty: true,
      });
      expect(clear).not.toHaveBeenCalled();
      service.closeDocument(id);
    });

    it("does not authorize closing when the user edits during recovery cleanup", async () => {
      const { id, service, result, release, clear } = await pendingSave();
      clear.mockImplementationOnce(async () => service.applyChange(id, "latest"));
      release();
      expect(await result).toBe(false);
      expect(service.getActiveDocument()).toMatchObject({
        text: "latest",
        baseText: "saving",
        isDirty: true,
      });
      service.closeDocument(id);
    });

    it("ignores a late success after explicit discard and reopening the same path", async () => {
      const { id, service, result, release, clear } = await pendingSave();
      service.closeDocument(id);
      const reopened = (await service.openPath(sampleFile.canonicalPath))!;
      service.applyChange(reopened.id, "reopened");
      release();
      expect(await result).toBe(false);
      expect(service.getActiveDocument()).toMatchObject({
        id: reopened.id,
        text: "reopened",
        baseText: sampleFile.text,
        isDirty: true,
      });
      expect(clear).toHaveBeenCalledOnce();
      service.closeDocument(reopened.id);
    });
  });

  it("blocks save and save-as while conflicted without IO", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/elsewhere.md");
    let saveCalls = 0;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      saveCalls += 1;
      return originalSave(request);
    };
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);

    expect(await service.saveDocument(id)).toBe(false);
    expect(await service.saveDocumentAs(id)).toBe(false);
    expect(saveCalls).toBe(0);
    expect(service.getActiveDocument()?.text).toBe("local");
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    expect((await io.read("/tmp/readme.md")).text).toBe("hello");
  });

  it("no-ops applyChange while conflicted", async () => {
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

    service.applyChange(id, "should-not-apply");
    const after = service.getActiveDocument()!;
    expect(after.text).toBe("local");
    expect(after.externalChange.kind).toBe("conflict");
    if (after.externalChange.kind === "conflict") {
      expect(after.externalChange.localText).toBe("local");
      expect(after.externalChange.diskText).toBe("disk");
      expect(after.externalChange.baseText).toBe("hello");
    }
  });

  it("applyMergedResolution copies conflict fingerprint and never calls save", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    let saveCalls = 0;
    const originalSave = io.saveAtomic.bind(io);
    const saveRequests: Array<{ expectedFingerprint: unknown }> = [];
    io.saveAtomic = async (request) => {
      saveCalls += 1;
      saveRequests.push({ expectedFingerprint: request.expectedFingerprint });
      return originalSave(request);
    };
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

    const conflicted = service.getActiveDocument()!;
    expect(conflicted.externalChange.kind).toBe("conflict");
    const conflictFp =
      conflicted.externalChange.kind === "conflict"
        ? conflicted.externalChange.diskFingerprint
        : null;
    expect(conflictFp).toEqual({
      byteLength: 4,
      modifiedAtMs: 2,
      contentHash: "disk-hash",
    });

    const applied = service.applyMergedResolution(id, "merged-result");
    expect(applied).toBe(true);
    expect(saveCalls).toBe(0);

    const after = service.getActiveDocument()!;
    expect(after.text).toBe("merged-result");
    expect(after.diskFingerprint).toEqual(conflictFp);
    expect(after.baseText).toBe("hello");
    expect(after.externalChange.kind).toBe("none");
    expect(after.isDirty).toBe(true);

    const saved = await service.saveDocument(id);
    expect(saved).toBe(true);
    expect(saveCalls).toBe(1);
    expect(saveRequests[0]?.expectedFingerprint).toEqual(conflictFp);
  });

  it("resolveConflictKeepLocal saves with conflict fingerprint and clears conflict", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const saveRequests: SaveDocumentRequest[] = [];
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      saveRequests.push(request);
      return originalSave(request);
    };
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

    const ok = await service.resolveConflictKeepLocal(id);
    expect(ok).toBe(true);
    expect(saveRequests).toHaveLength(1);
    expect(saveRequests[0]?.text).toBe("local");
    expect(saveRequests[0]?.expectedFingerprint).toEqual({
      byteLength: 4,
      modifiedAtMs: 2,
      contentHash: "disk-hash",
    });
    expect(saveRequests[0]?.path).toBe("/tmp/readme.md");

    const after = service.getActiveDocument()!;
    expect(after.externalChange.kind).toBe("none");
    expect(after.text).toBe("local");
    expect(after.baseText).toBe("local");
    expect(after.isDirty).toBe(false);
    expect((await io.read("/tmp/readme.md")).text).toBe("local");
  });

  it("resolveConflictKeepLocal stays conflicted on DISK_CHANGED", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    io.saveAtomic = async () => {
      throw new TauriInvokeError({
        code: "DISK_CHANGED",
        messageKey: "errors.diskChanged",
        retryable: true,
      });
    };
    const shown: Array<{ level: string; message: string }> = [];
    const notifications: NotificationCoordinator = {
      show: (payload) => {
        shown.push({ level: payload.level, message: payload.message });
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
      translate: (key) => key,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);

    const ok = await service.resolveConflictKeepLocal(id);
    expect(ok).toBe(false);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    expect(service.getActiveDocument()?.text).toBe("local");
    expect(shown).toEqual([
      {
        level: "warning",
        message: "files.conflict.overwriteFailedDiskChanged",
      },
    ]);
  });

  it("resolveConflictKeepLocal stays conflicted on other write failure", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    io.saveAtomic = async () => {
      throw new Error("write boom");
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
      translate: (key) => key,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);

    expect(await service.resolveConflictKeepLocal(id)).toBe(false);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    expect(shown).toEqual(["files.conflict.overwriteFailed"]);
  });

  it("resolveConflictAcceptDisk loads disk with zero saveAtomic calls", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    let saveCalls = 0;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      saveCalls += 1;
      return originalSave(request);
    };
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

    const ok = await service.resolveConflictAcceptDisk(id);
    expect(ok).toBe(true);
    expect(saveCalls).toBe(0);

    const after = service.getActiveDocument()!;
    expect(after.text).toBe("disk");
    expect(after.baseText).toBe("disk");
    expect(after.diskFingerprint).toEqual({
      byteLength: 4,
      modifiedAtMs: 2,
      contentHash: "disk-hash",
    });
    expect(after.isDirty).toBe(false);
    expect(after.externalChange.kind).toBe("none");
    expect((await io.read("/tmp/readme.md")).text).toBe("hello");
  });

  it("resolveConflictSaveElsewhere rejects same path after authorizeParent", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/readme.md");
    let saveCalls = 0;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      saveCalls += 1;
      return originalSave(request);
    };
    const testOnlyResolvePath = vi.fn(async (path: string) => path);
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
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath,
      notifications,
      translate: (key) => key,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);

    expect(await service.resolveConflictSaveElsewhere(id)).toBe(false);
    expect(testOnlyResolvePath).toHaveBeenCalledWith("/tmp/readme.md");
    expect(saveCalls).toBe(0);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    expect(shown).toEqual(["files.conflict.saveElsewhereSamePath"]);
  });

  it("resolveConflictSaveElsewhere retargets on success and stays conflicted on failure", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/elsewhere.md");
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);

    service.setPaneVisibility(id, { editorVisible: true, previewVisible: true });
    expect(await service.resolveConflictSaveElsewhere(id)).toBe(true);
    const after = service.getActiveDocument()!;
    expect(after.editorVisible).toBe(true);
    expect(after.previewVisible).toBe(true);
    expect(after.location?.canonicalPath).toBe("/tmp/elsewhere.md");
    expect(after.text).toBe("local");
    expect(after.isDirty).toBe(false);
    expect(after.externalChange.kind).toBe("none");
    expect((await io.read("/tmp/readme.md")).text).toBe("hello");
    expect((await io.read("/tmp/elsewhere.md")).text).toBe("local");

    // failure path
    io.seed("/tmp/readme2.md", {
      ...sampleFile,
      canonicalPath: "/tmp/readme2.md",
      displayPath: "readme2.md",
    });
    await service.openPath("/tmp/readme2.md");
    const id2 = service.getActiveDocument()!.id;
    service.applyChange(id2, "local-2");
    forceConflict(service, id2);
    dialogs.setSaveResult("/tmp/fail.md");
    io.saveAtomic = async () => {
      throw new Error("nope");
    };
    const shown: string[] = [];
    service.configureExternalReload({
      notifications: {
        show: (payload) => {
          shown.push(payload.message);
        },
        dismiss: () => undefined,
        clear: () => undefined,
      },
      translate: (key) => key,
    });
    expect(await service.resolveConflictSaveElsewhere(id2)).toBe(false);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    expect(shown).toEqual(["files.conflict.saveElsewhereFailed"]);
  });

  it("keep-local and save-elsewhere mirror saveDocument generation/in-flight skeleton", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/copy.md");
    let resolveSave!: () => void;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      await new Promise<void>((resolve) => {
        resolveSave = resolve;
      });
      return originalSave(request);
    };
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local");
    forceConflict(service, id);

    const keepPromise = service.resolveConflictKeepLocal(id);
    expect(service.isSaveInFlight()).toBe(true);
    resolveSave();
    expect(await keepPromise).toBe(true);
    expect(service.isSaveInFlight()).toBe(false);

    io.seed("/tmp/readme.md", sampleFile);
    await service.openPath("/tmp/readme.md");
    const id2 = service.getActiveDocument()!.id;
    service.applyChange(id2, "local");
    forceConflict(service, id2);
    io.saveAtomic = async (request) => {
      await new Promise<void>((resolve) => {
        resolveSave = resolve;
      });
      return originalSave(request);
    };
    const elsewherePromise = service.resolveConflictSaveElsewhere(id2);
    // Allow the native/test-only selection seam and path resolution to reach save.
    for (let attempt = 0; attempt < 10 && !service.isSaveInFlight(); attempt += 1) {
      await Promise.resolve();
    }
    expect(service.isSaveInFlight()).toBe(true);
    resolveSave();
    expect(await elsewherePromise).toBe(true);
    expect(service.isSaveInFlight()).toBe(false);
  });

  it("SEC-P6-003: Accept refuses while Keep-local saveAtomic is in flight", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    let resolveSave!: () => void;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      await new Promise<void>((resolve) => {
        resolveSave = resolve;
      });
      return originalSave(request);
    };
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local-keep");
    forceConflict(service, id);

    const keepPromise = service.resolveConflictKeepLocal(id);
    expect(service.isSaveInFlight()).toBe(true);
    expect(await service.resolveConflictAcceptDisk(id)).toBe(false);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    expect(service.getActiveDocument()?.text).toBe("local-keep");

    resolveSave();
    expect(await keepPromise).toBe(true);
    expect(service.isSaveInFlight()).toBe(false);
    const after = service.getActiveDocument()!;
    expect(after.externalChange.kind).toBe("none");
    expect(after.text).toBe("local-keep");
    expect(after.isDirty).toBe(false);
  });

  it("SEC-P6-003: SaveElsewhere and Merge refuse while Keep-local is in flight", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    let resolveSave!: () => void;
    const originalSave = io.saveAtomic.bind(io);
    io.saveAtomic = async (request) => {
      await new Promise<void>((resolve) => {
        resolveSave = resolve;
      });
      return originalSave(request);
    };
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/elsewhere.md");
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local-keep");
    forceConflict(service, id);

    const keepPromise = service.resolveConflictKeepLocal(id);
    expect(service.isSaveInFlight()).toBe(true);
    expect(service.applyMergedResolution(id, "merged-text")).toBe(false);
    expect(await service.resolveConflictSaveElsewhere(id)).toBe(false);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    expect(service.getActiveDocument()?.text).toBe("local-keep");
    // Original path must not have been retargeted / cleared while Keep was in flight.
    expect(service.getActiveDocument()?.location?.canonicalPath).toBe("/tmp/readme.md");

    resolveSave();
    expect(await keepPromise).toBe(true);
    expect(service.isSaveInFlight()).toBe(false);
    expect(service.getActiveDocument()?.externalChange.kind).toBe("none");
    expect(service.getActiveDocument()?.text).toBe("local-keep");
  });

  it("contract: testOnlyResolvePath return is the file path used for read (not parent)", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const readSpy = vi.spyOn(io, "read");
    // Document SEC-P6-001 contract: adapter must return file path, never dirname.
    const testOnlyResolvePath = vi.fn(async (path: string) => {
      expect(path).toBe("/tmp/readme.md");
      return "/tmp/readme.md";
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath,
    });
    await service.openPath("/tmp/readme.md");
    expect(testOnlyResolvePath).toHaveBeenCalledWith("/tmp/readme.md");
    expect(readSpy).toHaveBeenCalledWith("/tmp/readme.md");
    expect(readSpy).not.toHaveBeenCalledWith("/tmp");
    expect(service.getActiveDocument()?.location?.canonicalPath).toBe("/tmp/readme.md");
  });

  it("contract: openPath must not treat parent-dirname authorize return as the file", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    // Simulate pre-fix Rust bug: test_only_resolve_path returned parent root.
    const testOnlyResolvePath = vi.fn(async () => "/tmp");
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath,
    });
    await expect(service.openPath("/tmp/readme.md")).rejects.toThrow(
      /File not found: \/tmp/,
    );
  });

  it("toasts drainOpenPathQueue failures like live openPath (no silent swallow)", async () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    const io = new FakeDocumentIoPort();
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      translate: (key) => `t:${key}`,
    });

    service.beginStartup();
    expect(service.getStartupPhase()).toBe("probing");
    await expect(service.openPath("/tmp/missing-queued.md")).resolves.toBeNull();

    await service.completeRecoveryStartup();
    expect(service.getStartupPhase()).toBe("ready");
    expect(events).toContain("t:errors.fileOperationFailed");
    window.removeEventListener("workspace-error", listener);
  });

  it("openDialog without picker uses dialogs → openPath (desktop branch)", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const dialogs = new FakeDialogPort();
    dialogs.setOpenResult(["/tmp/readme.md"]);
    const testOnlyResolvePath = vi.fn(async (path: string) => path);
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath,
    });

    const opened = await service.openDialog();
    expect(opened?.displayName).toBe("readme.md");
    expect(opened?.location?.canonicalPath).toBe("/tmp/readme.md");
    expect(testOnlyResolvePath).toHaveBeenCalledWith("/tmp/readme.md");
  });

  it("openDialog with picker uses open_from_memory (no authorize/read)", async () => {
    const io = new FakeDocumentIoPort();
    const readSpy = vi.spyOn(io, "read");
    const dialogs = new FakeDialogPort();
    const openFileSpy = vi.spyOn(dialogs, "openFile");
    const testOnlyResolvePath = vi.fn(async (path: string) => path);
    const picker = new FakeBrowserFilePicker();
    picker.setResult([
      new File(["hello from web\n"], "picked.md", { type: "text/markdown" }),
    ]);

    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      browserFilePicker: picker,
      testOnlyResolvePath,
    });

    const opened = await service.openDialog();
    expect(opened?.displayName).toBe("picked.md");
    expect(opened?.text).toBe("hello from web\n");
    expect(opened?.location).toBeNull();
    expect(opened?.editorVisible).toBe(false);
    expect(opened?.previewVisible).toBe(true);
    expect(opened?.isDirty).toBe(false);
    expect(opened?.encoding).toBe("utf-8");
    expect(opened?.hadFinalNewline).toBe(true);
    expect(testOnlyResolvePath).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
    expect(openFileSpy).not.toHaveBeenCalled();
    expect(picker.lastOptions).toEqual({ multiple: false });
  });

  it("openDialog cancel with picker returns null without opening", async () => {
    const picker = new FakeBrowserFilePicker();
    picker.setResult(null);
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      browserFilePicker: picker,
      testOnlyResolvePath: async (path) => path,
    });

    await expect(service.openDialog()).resolves.toBeNull();
    expect(service.getCollection().documents).toHaveLength(0);
  });

  it("openDialog with picker does not open picker while startup not ready", async () => {
    const picker = new FakeBrowserFilePicker();
    picker.setResult([new File(["late"], "late.md", { type: "text/markdown" })]);
    const pickSpy = vi.spyOn(picker, "pickMarkdownFiles");
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      browserFilePicker: picker,
      testOnlyResolvePath: async (path) => path,
    });

    service.beginStartup();
    await expect(service.openDialog()).resolves.toBeNull();
    expect(pickSpy).not.toHaveBeenCalled();
    expect(service.getCollection().documents).toHaveLength(0);
  });

  it("openFromBrowserFile queues during startup and drains on ready", async () => {
    const text = vi.fn(async () => "queued body\n");
    const file = {
      name: "queued.md",
      size: 12,
      text,
    };
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    service.beginStartup();
    await expect(service.openFromBrowserFile(file)).resolves.toBeNull();
    expect(text).not.toHaveBeenCalled();
    expect(service.getCollection().documents).toHaveLength(0);

    await service.completeRecoveryStartup();
    expect(text).toHaveBeenCalledTimes(1);
    const active = service.getActiveDocument();
    expect(active?.displayName).toBe("queued.md");
    expect(active?.text).toBe("queued body\n");
    expect(active?.location).toBeNull();
  });

  it("openFromBrowserFile rejects oversize before text() with webOpenTooLarge", async () => {
    const text = vi.fn(async () => "should not read");
    const file = {
      name: "huge.md",
      size: HARD_MAX_BYTES + 1,
      text,
    };
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await expect(service.openFromBrowserFile(file)).rejects.toMatchObject({
      messageKey: "errors.webOpenTooLarge",
      name: "WebOpenTooLargeError",
    });
    expect(text).not.toHaveBeenCalled();
    expect(service.getCollection().documents).toHaveLength(0);

    // Oversized must not be queued during probing either.
    service.beginStartup();
    await expect(service.openFromBrowserFile(file)).rejects.toMatchObject({
      messageKey: "errors.webOpenTooLarge",
    });
    await service.completeRecoveryStartup();
    expect(text).not.toHaveBeenCalled();
    expect(
      service.getCollection().documents.some((doc) => doc.displayName === "huge.md"),
    ).toBe(false);
  });

  it("openFromBrowserFile detects CRLF and normalizes buffer to LF", async () => {
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    const opened = await service.openFromBrowserFile(
      new File(["a\r\nb\r\n"], "crlf.md", { type: "text/markdown" }),
    );
    expect(opened?.lineEnding).toBe("crlf");
    expect(opened?.text).toBe("a\nb\n");
    expect(opened?.hadFinalNewline).toBe(true);
    expect(opened?.location).toBeNull();
  });

  it("openDroppedPaths opens Markdown and SVG extensions and skips others", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/a.md", {
      ...sampleFile,
      canonicalPath: "/tmp/a.md",
      displayPath: "a.md",
    });
    io.seed("/tmp/b.mdown", {
      ...sampleFile,
      text: "mdown",
      canonicalPath: "/tmp/b.mdown",
      displayPath: "b.mdown",
    });
    io.seed("/tmp/c.mkd", {
      ...sampleFile,
      text: "mkd",
      canonicalPath: "/tmp/c.mkd",
      displayPath: "c.mkd",
    });
    io.seed("/tmp/d.markdown", {
      ...sampleFile,
      text: "markdown",
      canonicalPath: "/tmp/d.markdown",
      displayPath: "d.markdown",
    });
    io.seed("/tmp/icon.svg", {
      ...sampleFile,
      text: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      canonicalPath: "/tmp/icon.svg",
      displayPath: "icon.svg",
    });
    io.seed("/tmp/skip.txt", {
      ...sampleFile,
      text: "txt",
      canonicalPath: "/tmp/skip.txt",
      displayPath: "skip.txt",
    });
    io.seed("/tmp/photo.png", {
      ...sampleFile,
      text: "png",
      canonicalPath: "/tmp/photo.png",
      displayPath: "photo.png",
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    const openPath = vi.spyOn(service, "openPath");

    await service.openDroppedPaths([
      "/tmp/a.md",
      "/tmp/b.mdown",
      "/tmp/c.mkd",
      "/tmp/d.markdown",
      "/tmp/icon.svg",
      "/tmp/skip.txt",
      "/tmp/photo.png",
    ]);

    expect(openPath).toHaveBeenCalledTimes(5);
    expect(openPath).toHaveBeenCalledWith("/tmp/a.md");
    expect(openPath).toHaveBeenCalledWith("/tmp/b.mdown");
    expect(openPath).toHaveBeenCalledWith("/tmp/c.mkd");
    expect(openPath).toHaveBeenCalledWith("/tmp/d.markdown");
    expect(openPath).toHaveBeenCalledWith("/tmp/icon.svg");
    expect(openPath).not.toHaveBeenCalledWith("/tmp/skip.txt");
    expect(openPath).not.toHaveBeenCalledWith("/tmp/photo.png");
    expect(service.getCollection().documents).toHaveLength(5);
  });

  it("openPath webfs skips authorize and loads via io.read", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("webfs:root/docs/note.mdown", {
      ...sampleFile,
      text: "from web tree\n",
      canonicalPath: "webfs:root/docs/note.mdown",
      displayPath: "note.mdown",
      isReadOnly: false,
    });
    const testOnlyResolvePath = vi.fn(async (path: string) => path);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath,
    });

    const opened = await service.openPath("webfs:root/docs/note.mdown");
    expect(testOnlyResolvePath).not.toHaveBeenCalled();
    expect(testOnlyResolvePath).toHaveBeenCalledTimes(0);
    expect(opened?.text).toBe("from web tree\n");
    expect(opened?.location?.canonicalPath).toBe("webfs:root/docs/note.mdown");
    expect(opened?.displayName).toBe("note.mdown");
    expect(opened?.isReadOnly).toBe(false);
  });

  it("openPath webfs forces isReadOnly false even if io claims RO", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("webfs:r/a.mkd", {
      ...sampleFile,
      text: "mkd body",
      canonicalPath: "webfs:r/a.mkd",
      displayPath: "a.mkd",
      isReadOnly: true,
    });
    const testOnlyResolvePath = vi.fn(async (path: string) => path);
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath,
    });
    const opened = await service.openPath("webfs:r/a.mkd");
    expect(testOnlyResolvePath).toHaveBeenCalledTimes(0);
    expect(opened?.isReadOnly).toBe(false);
  });

  it("refreshOpenDocumentWatch filters webfs paths from syncOpenPaths", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/disk.md", {
      ...sampleFile,
      canonicalPath: "/tmp/disk.md",
      displayPath: "disk.md",
    });
    io.seed("webfs:w/tree.md", {
      ...sampleFile,
      text: "web",
      canonicalPath: "webfs:w/tree.md",
      displayPath: "tree.md",
    });
    const watchFiles = vi.fn(async (_paths: readonly string[]) => ({
      subscriptionId: "sub-watch",
      events: (async function* () {
        /* empty */
      })(),
    }));
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
      fileWatch: {
        watchFiles,
        unwatch: async () => undefined,
        stopAll: async () => ({ stoppedCount: 0 }),
      } as never,
      fileWatchReconcile: {
        subscribeReconciled: async () => () => undefined,
      },
    });

    await service.openPath("webfs:w/tree.md");
    await Promise.resolve();
    expect(watchFiles).not.toHaveBeenCalled();

    await service.openPath("/tmp/disk.md");
    for (let i = 0; i < 10 && watchFiles.mock.calls.length === 0; i += 1) {
      await Promise.resolve();
    }
    expect(watchFiles).toHaveBeenCalled();
    const watched = watchFiles.mock.calls[watchFiles.mock.calls.length - 1]?.[0];
    expect(watched).toEqual(["/tmp/disk.md"]);
    expect(watched?.some((p) => p.startsWith("webfs:"))).toBe(false);
  });

  it("WO openFromBrowserFile still yields location null (unchanged)", async () => {
    const testOnlyResolvePath = vi.fn(async (path: string) => path);
    const service = new DocumentService({
      io: new FakeDocumentIoPort(),
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath,
    });
    const opened = await service.openFromBrowserFile(
      new File(["wo\n"], "picked.md", { type: "text/markdown" }),
    );
    expect(opened?.location).toBeNull();
    expect(testOnlyResolvePath).not.toHaveBeenCalled();
  });

  it("WF-04 save without writable handle downloads and clears dirty", async () => {
    const downloadMod = await import("../../infrastructure/browser/browser-download");
    const downloadSpy = vi
      .spyOn(downloadMod, "downloadTextFile")
      .mockImplementation(() => undefined);

    const { BrowserDocumentIoAdapter } =
      await import("../../infrastructure/browser/browser-document-io-adapter");
    const { WebFsHandleStore } =
      await import("../../infrastructure/browser/web-fs-handle-store");

    const handleStore = new WebFsHandleStore();
    const file = new File(["hello\n"], "note.md", { type: "text/markdown" });
    Object.defineProperty(file, "webkitRelativePath", {
      value: "Proj/note.md",
      configurable: true,
    });
    handleStore.registerWebkitRoot([file], { rootId: "dl" });
    const io = new BrowserDocumentIoAdapter({ handleStore });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
    });
    const opened = await service.openPath("webfs:dl/note.md");
    expect(opened).not.toBeNull();
    const id = opened!.id;
    service.applyChange(id, "edited\n");
    expect(service.getActiveDocument()?.isDirty).toBe(true);

    const ok = await service.saveDocument(id);
    expect(ok).toBe(true);
    expect(downloadSpy).toHaveBeenCalled();
    expect(service.getActiveDocument()?.isDirty).toBe(false);
    downloadSpy.mockRestore();
  });

  it("WF-04 save permission denied keeps dirty and surfaces permissionDenied", async () => {
    const { BrowserDocumentIoAdapter } =
      await import("../../infrastructure/browser/browser-document-io-adapter");
    const { WebFsHandleStore } =
      await import("../../infrastructure/browser/web-fs-handle-store");

    const fileHandle = {
      kind: "file" as const,
      name: "secret.md",
      isSameEntry: async () => false,
      getFile: async () => new File(["seed\n"], "secret.md"),
      createWritable: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    } as unknown as FileSystemFileHandle;
    const dirHandle = {
      kind: "directory" as const,
      name: "Root",
      getDirectoryHandle: async () => {
        throw new DOMException("Not found", "NotFoundError");
      },
      getFileHandle: async () => fileHandle,
      async *entries() {
        yield ["secret.md", fileHandle] as [string, FileSystemHandle];
      },
    } as unknown as FileSystemDirectoryHandle;

    const handleStore = new WebFsHandleStore();
    handleStore.registerFsaRoot(dirHandle, { rootId: "perm" });
    const io = new BrowserDocumentIoAdapter({ handleStore });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
    });

    const opened = await service.openPath("webfs:perm/secret.md");
    expect(opened).not.toBeNull();
    const id = opened!.id;
    service.applyChange(id, "edited locally\n");
    expect(service.getActiveDocument()?.isDirty).toBe(true);

    await expect(service.saveDocument(id)).rejects.toMatchObject({
      name: "BrowserDocumentIoError",
      messageKey: "errors.permissionDenied",
    });
    expect(service.getActiveDocument()?.isDirty).toBe(true);
    expect(service.getActiveDocument()?.text).toBe("edited locally\n");
  });

  it("WF-04 Save As write failure removes orphan webfs root", async () => {
    const isTauriModule = await import("../../infrastructure/tauri/is-tauri");
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);

    const { BrowserDocumentIoAdapter } =
      await import("../../infrastructure/browser/browser-document-io-adapter");
    const { webFsHandleStore } =
      await import("../../infrastructure/browser/web-fs-handle-store");
    const picker =
      await import("../../infrastructure/browser/browser-save-file-picker");

    const handle = {
      kind: "file" as const,
      name: "denied.md",
      isSameEntry: async () => false,
      getFile: async () => new File([""], "denied.md"),
      createWritable: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    } as unknown as FileSystemFileHandle;

    vi.spyOn(picker, "pickSaveFileHandle").mockResolvedValue({
      kind: "picked",
      handle,
    });

    webFsHandleStore.clear();
    const registerSpy = vi.spyOn(webFsHandleStore, "registerStandaloneFileHandle");
    const removeSpy = vi.spyOn(webFsHandleStore, "removeRoot");
    const io = new BrowserDocumentIoAdapter({ handleStore: webFsHandleStore });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
    });
    service.createUntitled();
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "keep dirty\n");

    await expect(service.saveDocumentAs(id)).rejects.toMatchObject({
      messageKey: "errors.permissionDenied",
    });
    expect(service.getActiveDocument()?.isDirty).toBe(true);
    expect(service.getActiveDocument()?.location).toBeNull();
    expect(registerSpy).toHaveBeenCalledOnce();
    expect(removeSpy).toHaveBeenCalledOnce();
    const registeredPath = registerSpy.mock.results[0]?.value as string;
    expect(await webFsHandleStore.resolve(registeredPath)).toBeNull();

    vi.restoreAllMocks();
  });
  it("WF-04 autosave without writable handle skips silently", async () => {
    const { BrowserDocumentIoAdapter } =
      await import("../../infrastructure/browser/browser-document-io-adapter");
    const { WebFsHandleStore } =
      await import("../../infrastructure/browser/web-fs-handle-store");

    const handleStore = new WebFsHandleStore();
    const file = new File(["hello\n"], "a.md", { type: "text/markdown" });
    Object.defineProperty(file, "webkitRelativePath", {
      value: "P/a.md",
      configurable: true,
    });
    handleStore.registerWebkitRoot([file], { rootId: "as" });
    const io = new BrowserDocumentIoAdapter({ handleStore });
    const notifications = {
      show: vi.fn(),
    } as unknown as NotificationCoordinator;
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      getAutosaveSettings: () => ({ enabled: true, idleMs: 50 }),
      notifications,
    });

    const opened = await service.openPath("webfs:as/a.md");
    const id = opened!.id;
    service.applyChange(id, "dirty\n");

    const result = await service.autosaveDocument(id);
    expect(result).toEqual({ kind: "skipped", reason: "no_writable_handle" });
    expect(notifications.show).not.toHaveBeenCalled();
    expect(service.getActiveDocument()?.isDirty).toBe(true);
  });

  it("WF-04 Save As registers handle so second Save writes same file", async () => {
    const isTauriModule = await import("../../infrastructure/tauri/is-tauri");
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);

    const { BrowserDocumentIoAdapter } =
      await import("../../infrastructure/browser/browser-document-io-adapter");
    const { webFsHandleStore } =
      await import("../../infrastructure/browser/web-fs-handle-store");
    const picker =
      await import("../../infrastructure/browser/browser-save-file-picker");

    let written: Uint8Array | null = null;
    const handle = {
      kind: "file" as const,
      name: "out.md",
      isSameEntry: async () => false,
      getFile: async () => new File([written ?? new Uint8Array()], "out.md"),
      createWritable: async () => {
        const chunks: Uint8Array[] = [];
        return {
          write: async (data: BufferSource) => {
            const view =
              data instanceof ArrayBuffer
                ? new Uint8Array(data)
                : new Uint8Array(
                    (data as ArrayBufferView).buffer,
                    (data as ArrayBufferView).byteOffset,
                    (data as ArrayBufferView).byteLength,
                  );
            chunks.push(view);
          },
          close: async () => {
            const total = chunks.reduce((n, c) => n + c.length, 0);
            written = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
              written.set(c, offset);
              offset += c.length;
            }
          },
          abort: async () => undefined,
        };
      },
    } as unknown as FileSystemFileHandle;

    vi.spyOn(picker, "pickSaveFileHandle").mockResolvedValue({
      kind: "picked",
      handle,
    });

    webFsHandleStore.clear();
    const io = new BrowserDocumentIoAdapter({ handleStore: webFsHandleStore });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
    });
    service.createUntitled();
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "from save as\n");

    expect(await service.saveDocumentAs(id)).toBe(true);
    const loc = service.getActiveDocument()?.location?.canonicalPath;
    expect(loc?.startsWith("webfs:")).toBe(true);
    expect(service.getActiveDocument()?.isDirty).toBe(false);

    service.applyChange(id, "second save\n");
    written = null;
    expect(await service.saveDocument(id)).toBe(true);
    expect(written).not.toBeNull();
    expect(new TextDecoder().decode(written!)).toContain("second save");
    expect(service.getActiveDocument()?.isDirty).toBe(false);

    vi.restoreAllMocks();
  });

  it("SVG-04: saveDocumentAs suggests .svg and SVG save filters", async () => {
    const isTauriModule = await import("../../infrastructure/tauri/is-tauri");
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);

    const io = new FakeDocumentIoPort();
    io.seed("/tmp/icon.svg", {
      text: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: false,
      fingerprint: {
        byteLength: 40,
        modifiedAtMs: 1,
        contentHash: "svg-hash",
      },
      canonicalPath: "/tmp/icon.svg",
      displayPath: "icon.svg",
      softSizeWarning: false,
      isReadOnly: false,
    });
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/icon-copy.svg");
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await service.openPath("/tmp/icon.svg");
    const id = service.getActiveDocument()!.id;
    expect(await service.saveDocumentAs(id)).toBe(true);
    expect(dialogs.lastSaveOptions?.defaultName).toBe("icon.svg");
    expect(dialogs.lastSaveOptions?.filters?.[0]).toEqual({
      name: "SVG",
      extensions: ["svg"],
    });
    expect(service.getActiveDocument()?.location?.canonicalPath).toBe(
      "/tmp/icon-copy.svg",
    );
    vi.restoreAllMocks();
  });

  it("SVG-04: Markdown saveDocumentAs keeps Markdown filters (no SVG default)", async () => {
    const isTauriModule = await import("../../infrastructure/tauri/is-tauri");
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);

    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", sampleFile);
    const dialogs = new FakeDialogPort();
    dialogs.setSaveResult("/tmp/copy.md");
    const service = new DocumentService({
      io,
      dialogs,
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    expect(await service.saveDocumentAs(id)).toBe(true);
    expect(dialogs.lastSaveOptions?.defaultName).toBe("readme.md");
    expect(dialogs.lastSaveOptions?.filters?.[0]?.name).toBe("Markdown");
    expect(
      dialogs.lastSaveOptions?.filters?.some((filter) => filter.name === "SVG"),
    ).toBe(false);
    vi.restoreAllMocks();
  });

  it("SVG-04: browser download fallback preserves .svg suggested name", async () => {
    const downloadMod = await import("../../infrastructure/browser/browser-download");
    const downloadSpy = vi
      .spyOn(downloadMod, "downloadTextFile")
      .mockImplementation(() => undefined);
    const isTauriModule = await import("../../infrastructure/tauri/is-tauri");
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);

    const io = new FakeDocumentIoPort();
    io.seed("/tmp/icon.svg", {
      text: "<svg/>",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: false,
      fingerprint: {
        byteLength: 5,
        modifiedAtMs: 1,
        contentHash: "svg",
      },
      canonicalPath: "/tmp/icon.svg",
      displayPath: "icon.svg",
      softSizeWarning: false,
      isReadOnly: false,
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/icon.svg");
    const id = service.getActiveDocument()!.id;
    expect(await service.saveDocumentAs(id)).toBe(true);
    expect(downloadSpy).toHaveBeenCalledWith("icon.svg", expect.any(String));
    downloadSpy.mockRestore();
    vi.restoreAllMocks();
  });
});
