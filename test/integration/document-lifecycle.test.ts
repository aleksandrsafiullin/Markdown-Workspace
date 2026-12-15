import { describe, expect, it } from "vitest";
import { DocumentService } from "../../src/application/documents/document-service";
import { FakeDocumentIoPort } from "../../src/test/fakes/fake-document-io";
import { FakeDialogPort } from "../../src/test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../src/test/fakes/fake-session-port";

const baseFile = {
  text: "alpha",
  encoding: "utf-8" as const,
  lineEnding: "lf" as const,
  hadFinalNewline: true,
  fingerprint: {
    byteLength: 5,
    modifiedAtMs: 1,
    contentHash: "hash",
  },
  canonicalPath: "/tmp/alpha.md",
  displayPath: "alpha.md",
  softSizeWarning: false,
  isReadOnly: false,
};

describe("document lifecycle integration", () => {
  it("supports open, edit, save, reopen flow", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/alpha.md", baseFile);
    const session = new FakeSessionPort();
    const dialogs = new FakeDialogPort();
    const service = new DocumentService({
      io,
      dialogs,
      session,
      authorizeParentOfFile: async (path) => path,
    });

    await service.openPath("/tmp/alpha.md");
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "beta");
    expect(service.getActiveDocument()?.isDirty).toBe(true);
    await service.saveDocument(id);
    expect(service.getActiveDocument()?.isDirty).toBe(false);

    service.closeDocument(id);
    await service.openPath("/tmp/alpha.md");
    expect(service.getActiveDocument()?.text).toBe("beta");
  });

  it("restores session metadata on startup", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/alpha.md", baseFile);
    const session = new FakeSessionPort();
    session.seedSession({
      schemaVersion: 1,
      activeDocumentId: "doc-restored",
      documents: [
        {
          documentId: "doc-restored",
          canonicalPath: "/tmp/alpha.md",
          displayName: "alpha.md",
          viewMode: "edit",
          isActive: true,
        },
      ],
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session,
      authorizeParentOfFile: async (path) => path,
    });

    await service.restoreSession();
    expect(service.getActiveDocument()?.id).toBe("doc-restored");
    expect(service.getActiveDocument()?.editorVisible).toBe(true);
    expect(service.getActiveDocument()?.previewVisible).toBe(false);
  });

  it("marks read-only files from disk metadata", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readonly.md", {
      ...baseFile,
      canonicalPath: "/tmp/readonly.md",
      displayPath: "readonly.md",
      isReadOnly: true,
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      authorizeParentOfFile: async (path) => path,
    });
    await service.openPath("/tmp/readonly.md");
    expect(service.getActiveDocument()?.isReadOnly).toBe(true);
  });
});
