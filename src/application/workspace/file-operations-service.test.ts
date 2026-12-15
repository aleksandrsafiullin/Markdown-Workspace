import { describe, expect, it } from "vitest";
import { DocumentService } from "../documents/document-service";
import { closeCoordinator } from "../documents/close-coordinator";
import { FileOperationsService } from "./file-operations-service";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import type { FileOperationsPort } from "../ports/file-operations-port";
import type { FileOperationResult } from "../../domain/workspace/file-operations";

class FakeFileOperationsPort implements FileOperationsPort {
  renameResult: FileOperationResult = {
    canonicalPath: "/tmp/new.md",
    displayPath: "new.md",
    previousPath: "/tmp/old.md",
    parentPath: "/tmp",
    isDir: false,
  };

  moveResult: FileOperationResult = {
    canonicalPath: "/tmp/moved/note.md",
    displayPath: "note.md",
    previousPath: "/tmp/note.md",
    parentPath: "/tmp/moved",
    isDir: false,
  };

  async createFile(): Promise<FileOperationResult> {
    throw new Error("not implemented");
  }

  async createFolder(): Promise<FileOperationResult> {
    throw new Error("not implemented");
  }

  async renamePath(): Promise<FileOperationResult> {
    return this.renameResult;
  }

  async movePath(): Promise<FileOperationResult> {
    return this.moveResult;
  }

  async duplicatePath(): Promise<FileOperationResult> {
    throw new Error("not implemented");
  }

  async trashPath(): Promise<FileOperationResult> {
    throw new Error("not implemented");
  }
}

describe("FileOperationsService dirty guard", () => {
  it.each([
    ["/tmp/old.md", "/tmp/old.md"],
    ["/tmp/dir/old.md", "/tmp/dir"],
    ["C:\\notes\\old.md", "C:\\notes"],
    ["\\\\server\\share\\notes\\old.md", "\\\\server\\share\\notes"],
  ])("protects dirty %s when renaming %s", async (file, path) => {
    const io = new FakeDocumentIoPort();
    io.seed(file, {
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: {
        byteLength: 5,
        modifiedAtMs: 1,
        contentHash: "hash",
      },
      canonicalPath: file,
      displayPath: "old.md",
      softSizeWarning: false,
      isReadOnly: false,
    });

    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await service.openPath(file);
    service.applyChange(service.getActiveDocument()!.id, "dirty");

    const fileOps = new FakeFileOperationsPort();
    const operations = new FileOperationsService(fileOps, service, closeCoordinator);

    const result = await operations.renamePath(path, "new.md", {
      title: "Save?",
      unsavedMessage: "unsaved",
      conflictMessage: "conflict",
    });

    expect(result).toBeNull();
    expect(closeCoordinator.getPrompt()).not.toBeNull();

    await closeCoordinator.resolvePrompt(service, "cancel", {
      title: "Save?",
      unsavedMessage: "unsaved",
      conflictMessage: "conflict",
    });
    expect(service.getActiveDocument()?.text).toBe("dirty");
  });

  it("blocks move when dirty file prompts close", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/note.md", {
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: {
        byteLength: 5,
        modifiedAtMs: 1,
        contentHash: "hash",
      },
      canonicalPath: "/tmp/note.md",
      displayPath: "note.md",
      softSizeWarning: false,
      isReadOnly: false,
    });

    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await service.openPath("/tmp/note.md");
    service.applyChange(service.getActiveDocument()!.id, "dirty");

    const fileOps = new FakeFileOperationsPort();
    const operations = new FileOperationsService(fileOps, service, closeCoordinator);

    const result = await operations.movePath("/tmp/note.md", "/tmp/moved", {
      title: "Save?",
      unsavedMessage: "unsaved",
      conflictMessage: "conflict",
    });

    expect(result).toBeNull();
    expect(closeCoordinator.getPrompt()).not.toBeNull();

    await closeCoordinator.resolvePrompt(service, "cancel", {
      title: "Save?",
      unsavedMessage: "unsaved",
      conflictMessage: "conflict",
    });
  });

  it("updates document paths after move", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/note.md", {
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: {
        byteLength: 5,
        modifiedAtMs: 1,
        contentHash: "hash",
      },
      canonicalPath: "/tmp/note.md",
      displayPath: "note.md",
      softSizeWarning: false,
      isReadOnly: false,
    });

    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });

    await service.openPath("/tmp/note.md");

    const fileOps = new FakeFileOperationsPort();
    const operations = new FileOperationsService(fileOps, service, closeCoordinator);

    const completed = await operations.movePath("/tmp/note.md", "/tmp/moved", {
      title: "Save?",
      unsavedMessage: "unsaved",
      conflictMessage: "conflict",
    });

    expect(completed?.refresh).toEqual({
      parentPath: "/tmp/moved",
      previousParentPath: "/tmp",
    });
    expect(service.getActiveDocument()?.location?.canonicalPath).toBe(
      "/tmp/moved/note.md",
    );
  });
});
