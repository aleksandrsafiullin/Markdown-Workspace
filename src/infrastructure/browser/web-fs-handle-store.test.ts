import { describe, expect, it } from "vitest";
import { WebFsHandleStore } from "./web-fs-handle-store";

function webkitFile(relativePath: string, contents = "x"): File {
  const name = relativePath.split("/").pop() ?? relativePath;
  const file = new File([contents], name, { type: "text/markdown" });
  Object.defineProperty(file, "webkitRelativePath", {
    value: relativePath,
    configurable: true,
  });
  return file;
}

function fakeDirectoryHandle(
  name: string,
  children: Map<string, FileSystemHandle> = new Map(),
): FileSystemDirectoryHandle {
  const handle = {
    kind: "directory" as const,
    name,
    isSameEntry: async () => false,
    getDirectoryHandle: async (childName: string) => {
      const child = children.get(childName);
      if (!child || child.kind !== "directory") {
        throw new DOMException("Not found", "NotFoundError");
      }
      return child as FileSystemDirectoryHandle;
    },
    getFileHandle: async (childName: string) => {
      const child = children.get(childName);
      if (!child || child.kind !== "file") {
        throw new DOMException("Not found", "NotFoundError");
      }
      return child as FileSystemFileHandle;
    },
    removeEntry: async () => undefined,
    resolve: async () => null,
    async *entries() {
      for (const entry of children) {
        yield entry;
      }
    },
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

function fakeFileHandle(name: string, contents = "hi"): FileSystemFileHandle {
  return {
    kind: "file",
    name,
    isSameEntry: async () => false,
    getFile: async () => new File([contents], name),
    createWritable: async () => {
      throw new Error("not used");
    },
  } as unknown as FileSystemFileHandle;
}

describe("WebFsHandleStore", () => {
  it("exports a singleton instance", async () => {
    const { webFsHandleStore } = await import("./web-fs-handle-store");
    expect(webFsHandleStore).toBeInstanceOf(WebFsHandleStore);
  });

  it("registers webkit roots as readonly and resolves nested files", async () => {
    const store = new WebFsHandleStore();
    const files = [
      webkitFile("Project/readme.md", "# hi"),
      webkitFile("Project/docs/guide.md", "guide"),
      webkitFile("Project/docs/skip.txt", "nope"),
    ];
    const root = store.registerWebkitRoot(files, { rootId: "wk1" });
    expect(root).toBe("webfs:wk1");
    expect(store.getRootCapability(root)).toBe("readonly");
    expect(store.getRootDisplayName(root)).toBe("Project");

    const readme = await store.resolve("webfs:wk1/readme.md");
    expect(readme).toMatchObject({
      kind: "file",
      writable: false,
      name: "readme.md",
    });
    expect(readme?.kind === "file" && readme.file?.webkitRelativePath).toBe(
      "Project/readme.md",
    );

    const docs = await store.resolve("webfs:wk1/docs");
    expect(docs).toMatchObject({ kind: "directory", name: "docs" });

    const children = await store.listChildren("webfs:wk1");
    expect(children.map((c) => c.name).sort()).toEqual(["docs", "readme.md"]);

    const docsChildren = await store.listChildren("webfs:wk1/docs");
    expect(docsChildren.map((c) => c.name).sort()).toEqual(["guide.md", "skip.txt"]);
  });

  it("registers FSA roots as readwrite and walks nested handles", async () => {
    const store = new WebFsHandleStore();
    const note = fakeFileHandle("note.md", "n");
    const docs = fakeDirectoryHandle("docs", new Map([["note.md", note]]));
    const rootHandle = fakeDirectoryHandle("Repo", new Map([["docs", docs]]));

    const root = store.registerFsaRoot(rootHandle, { rootId: "fsa1" });
    expect(store.getRootCapability(root)).toBe("readwrite");
    expect(store.getRootDisplayName(root)).toBe("Repo");

    const resolved = await store.resolve("webfs:fsa1/docs/note.md");
    expect(resolved).toMatchObject({
      kind: "file",
      writable: true,
      name: "note.md",
    });
    expect(resolved?.kind === "file" && resolved.handle).toBe(note);

    const listed = await store.listChildren("webfs:fsa1");
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ kind: "directory", name: "docs" });
  });

  it("registerPickedDirectory accepts FSA and webkit picks", async () => {
    const store = new WebFsHandleStore();
    const fsaRoot = store.registerPickedDirectory(
      {
        kind: "fsa",
        displayName: "A",
        capability: "readwrite",
        handle: fakeDirectoryHandle("A"),
      },
      "p1",
    );
    expect(fsaRoot).toBe("webfs:p1");

    const wkRoot = store.registerPickedDirectory(
      {
        kind: "webkit",
        displayName: "B",
        capability: "readonly",
        files: [webkitFile("B/x.md")],
      },
      "p2",
    );
    expect(wkRoot).toBe("webfs:p2");
    expect(await store.resolve("webfs:p2/x.md")).toMatchObject({
      kind: "file",
      name: "x.md",
    });
  });

  it("registerFileHandle overrides/adds writable file under FSA root", async () => {
    const store = new WebFsHandleStore();
    const rootHandle = fakeDirectoryHandle("R");
    store.registerFsaRoot(rootHandle, { rootId: "r" });
    const handle = fakeFileHandle("saved.md", "body");
    store.registerFileHandle("webfs:r/saved.md", handle);
    const entry = await store.resolve("webfs:r/saved.md");
    expect(entry).toMatchObject({ kind: "file", writable: true });
    expect(entry?.kind === "file" && entry.handle).toBe(handle);
  });

  it("removeRoot clears entries for that root only", async () => {
    const store = new WebFsHandleStore();
    store.registerWebkitRoot([webkitFile("A/a.md")], { rootId: "a" });
    store.registerWebkitRoot([webkitFile("B/b.md")], { rootId: "b" });
    store.removeRoot("webfs:a");
    expect(await store.resolve("webfs:a/a.md")).toBeNull();
    expect(await store.resolve("webfs:b/b.md")).toMatchObject({
      kind: "file",
    });
    store.clear();
    expect(await store.resolve("webfs:b/b.md")).toBeNull();
  });

  it("resolveFsa rethrows AbortError instead of returning null", async () => {
    const store = new WebFsHandleStore();
    const aborting = {
      kind: "directory" as const,
      name: "AbortRoot",
      isSameEntry: async () => false,
      getDirectoryHandle: async () => {
        throw new DOMException("Aborted", "AbortError");
      },
      getFileHandle: async () => {
        throw new DOMException("Aborted", "AbortError");
      },
      removeEntry: async () => undefined,
      resolve: async () => null,
      async *entries() {},
    } as unknown as FileSystemDirectoryHandle;
    store.registerFsaRoot(aborting, { rootId: "ab" });
    await expect(store.resolve("webfs:ab/leaf.md")).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("listChildren unions orphan registered file handles under a directory", async () => {
    const store = new WebFsHandleStore();
    const existing = fakeFileHandle("readme.md");
    const rootHandle = fakeDirectoryHandle("Repo", new Map([["readme.md", existing]]));
    store.registerFsaRoot(rootHandle, { rootId: "or" });
    const orphan = fakeFileHandle("saved.md", "body");
    store.registerFileHandle("webfs:or/saved.md", orphan);

    const children = await store.listChildren("webfs:or");
    expect(children.map((c) => c.name).sort()).toEqual(["readme.md", "saved.md"]);
    const saved = children.find((c) => c.name === "saved.md");
    expect(saved).toMatchObject({ kind: "file", writable: true });
    expect(saved?.kind === "file" && saved.handle).toBe(orphan);
  });

  it("registerStandaloneFileHandle creates writable webfs path", async () => {
    const store = new WebFsHandleStore();
    const handle = fakeFileHandle("alone.md", "x");
    const path = store.registerStandaloneFileHandle(handle, { rootId: "sa" });
    expect(path).toBe("webfs:sa/alone.md");
    const entry = await store.resolve(path);
    expect(entry).toMatchObject({ kind: "file", writable: true });
    expect(entry?.kind === "file" && entry.handle).toBe(handle);
  });
});
