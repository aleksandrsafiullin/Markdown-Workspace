import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  BrowserDocumentIoAdapter,
  BrowserDocumentIoError,
  browserDocumentIoAdapter,
} from "./browser-document-io-adapter";
import { WebFsHandleStore, webFsHandleStore } from "./web-fs-handle-store";
import { HARD_MAX_BYTES } from "../../domain/document/size-limits";

function webkitFile(relativePath: string, contents: string | BlobPart[]): File {
  const name = relativePath.split("/").pop() ?? relativePath;
  const file = new File(Array.isArray(contents) ? contents : [contents], name, {
    type: "text/markdown",
  });
  Object.defineProperty(file, "webkitRelativePath", {
    value: relativePath,
    configurable: true,
  });
  return file;
}

describe("BrowserDocumentIoAdapter", () => {
  let handleStore: WebFsHandleStore;
  let adapter: BrowserDocumentIoAdapter;

  beforeEach(() => {
    handleStore = new WebFsHandleStore();
    adapter = new BrowserDocumentIoAdapter({ handleStore });
  });

  it("reads webfs Markdown with location path, UTF-8, and isReadOnly false", async () => {
    handleStore.registerWebkitRoot(
      [webkitFile("Proj/docs/note.mdown", "hello from tree\n")],
      { rootId: "r1" },
    );

    const result = await adapter.read("webfs:r1/docs/note.mdown");
    expect(result.canonicalPath).toBe("webfs:r1/docs/note.mdown");
    expect(result.displayPath).toBe("note.mdown");
    expect(result.text).toBe("hello from tree\n");
    expect(result.encoding).toBe("utf-8");
    expect(result.lineEnding).toBe("lf");
    expect(result.hadFinalNewline).toBe(true);
    expect(result.isReadOnly).toBe(false);
    expect(result.fingerprint.contentHash).toHaveLength(64);
    expect(result.fingerprint.byteLength).toBeGreaterThan(0);
  });

  it("detects CRLF and normalizes buffer to LF", async () => {
    handleStore.registerWebkitRoot([webkitFile("P/crlf.mkd", "a\r\nb\r\n")], {
      rootId: "crlf",
    });
    const result = await adapter.read("webfs:crlf/crlf.mkd");
    expect(result.lineEnding).toBe("crlf");
    expect(result.text).toBe("a\nb\n");
    expect(result.hadFinalNewline).toBe(true);
    expect(result.isReadOnly).toBe(false);
  });

  it("rejects oversize before text() with webOpenTooLarge", async () => {
    const oversized = webkitFile("P/huge.md", "x");
    Object.defineProperty(oversized, "size", {
      value: HARD_MAX_BYTES + 1,
      configurable: true,
    });
    const text = vi.spyOn(oversized, "text");
    handleStore.registerWebkitRoot([oversized], { rootId: "big" });

    await expect(adapter.read("webfs:big/huge.md")).rejects.toMatchObject({
      messageKey: "errors.webOpenTooLarge",
      name: "BrowserDocumentIoError",
    });
    expect(text).not.toHaveBeenCalled();
  });

  it("maps FSA getFile NotAllowedError to permissionDenied", async () => {
    const fileHandle = {
      kind: "file",
      name: "secret.md",
      getFile: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    } as unknown as FileSystemFileHandle;
    const dirHandle = {
      kind: "directory",
      name: "Root",
      getDirectoryHandle: async () => {
        throw new DOMException("Not found", "NotFoundError");
      },
      getFileHandle: async () => fileHandle,
      async *entries() {
        yield ["secret.md", fileHandle] as [string, FileSystemHandle];
      },
    } as unknown as FileSystemDirectoryHandle;

    const root = handleStore.registerFsaRoot(dirHandle, { rootId: "perm" });
    await expect(adapter.read(`${root}/secret.md`)).rejects.toMatchObject({
      messageKey: "errors.permissionDenied",
    });
  });

  it("throws fileNotFound for missing webfs path", async () => {
    handleStore.registerWebkitRoot([webkitFile("P/a.md", "a")], {
      rootId: "miss",
    });
    await expect(adapter.read("webfs:miss/missing.md")).rejects.toBeInstanceOf(
      BrowserDocumentIoError,
    );
    await expect(adapter.read("webfs:miss/missing.md")).rejects.toMatchObject({
      messageKey: "errors.fileNotFound",
    });
  });

  it("exported singleton shares webFsHandleStore module instance", () => {
    expect(browserDocumentIoAdapter).toBeInstanceOf(BrowserDocumentIoAdapter);
    // Composition uses the same module singleton as workspace-store.
    expect(webFsHandleStore).toBeInstanceOf(WebFsHandleStore);
  });

  it("saveAtomic writes via createWritable and ignores expectedFingerprint", async () => {
    let written: Uint8Array | null = null;
    const fileHandle = {
      kind: "file",
      name: "note.md",
      getFile: async () => new File([written ?? "seed\n"], "note.md"),
      createWritable: async () => ({
        write: async (data: BufferSource) => {
          written =
            data instanceof ArrayBuffer
              ? new Uint8Array(data)
              : new Uint8Array(
                  (data as ArrayBufferView).buffer,
                  (data as ArrayBufferView).byteOffset,
                  (data as ArrayBufferView).byteLength,
                );
        },
        close: async () => undefined,
        abort: async () => undefined,
      }),
    } as unknown as FileSystemFileHandle;
    const dirHandle = {
      kind: "directory",
      name: "Root",
      getDirectoryHandle: async () => {
        throw new DOMException("Not found", "NotFoundError");
      },
      getFileHandle: async () => fileHandle,
      async *entries() {
        yield ["note.md", fileHandle] as [string, FileSystemHandle];
      },
    } as unknown as FileSystemDirectoryHandle;

    handleStore.registerFsaRoot(dirHandle, { rootId: "w" });
    const result = await adapter.saveAtomic({
      path: "webfs:w/note.md",
      text: "a\nb",
      expectedFingerprint: {
        byteLength: 999,
        modifiedAtMs: 1,
        contentHash: "stale-should-be-ignored",
      },
      encoding: "utf-8",
      lineEnding: "crlf",
      hadFinalNewline: true,
    });

    expect(new TextDecoder().decode(written!)).toBe("a\r\nb\r\n");
    expect(result.canonicalPath).toBe("webfs:w/note.md");
    expect(result.fingerprint.contentHash).toHaveLength(64);
  });

  it("saveAtomic throws BrowserNoWritableHandleError for webkit files", async () => {
    handleStore.registerWebkitRoot([webkitFile("P/ro.md", "x\n")], { rootId: "ro" });
    await expect(
      adapter.saveAtomic({
        path: "webfs:ro/ro.md",
        text: "y",
        expectedFingerprint: null,
        encoding: "utf-8",
        lineEnding: "lf",
        hadFinalNewline: true,
      }),
    ).rejects.toMatchObject({ code: "NO_WRITABLE_HANDLE" });
  });
});
