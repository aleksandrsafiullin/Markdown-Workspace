import { describe, expect, it, beforeEach } from "vitest";
import { BrowserWorkspaceAdapter } from "./browser-workspace-adapter";
import { WebFsHandleStore } from "./web-fs-handle-store";

function fakeDirectoryHandle(name: string): FileSystemDirectoryHandle {
  return {
    kind: "directory",
    name,
    isSameEntry: async () => false,
    getDirectoryHandle: async () => {
      throw new DOMException("Not found", "NotFoundError");
    },
    getFileHandle: async () => {
      throw new DOMException("Not found", "NotFoundError");
    },
    removeEntry: async () => undefined,
    resolve: async () => null,
    async *entries() {},
  } as unknown as FileSystemDirectoryHandle;
}

describe("BrowserWorkspaceAdapter", () => {
  let handleStore: WebFsHandleStore;
  let adapter: BrowserWorkspaceAdapter;

  beforeEach(() => {
    handleStore = new WebFsHandleStore();
    adapter = new BrowserWorkspaceAdapter({ handleStore });
  });

  it("restore returns an empty session", async () => {
    const rootPath = handleStore.registerFsaRoot(fakeDirectoryHandle("Docs"), {
      rootId: "r1",
    });
    await adapter.addRoot(rootPath, "id-1");
    expect((await adapter.listRoots()).roots).toHaveLength(1);

    const restored = await adapter.restore();
    expect(restored.roots).toEqual([]);
  });

  it("addRoot uses handle-store display name and authorized true", async () => {
    const rootPath = handleStore.registerFsaRoot(fakeDirectoryHandle("Notes"), {
      rootId: "notes",
    });
    const session = await adapter.addRoot(rootPath, "root-a");
    expect(session.roots).toEqual([
      {
        id: "root-a",
        canonicalPath: "webfs:notes",
        displayName: "Notes",
        authorized: true,
      },
    ]);
  });

  it("removeRoot clears session and handle-store entries", async () => {
    const rootPath = handleStore.registerFsaRoot(fakeDirectoryHandle("A"), {
      rootId: "a",
    });
    await adapter.addRoot(rootPath, "id-a");
    expect(handleStore.getRootDisplayName(rootPath)).toBe("A");

    const session = await adapter.removeRoot("id-a");
    expect(session.roots).toEqual([]);
    expect(handleStore.getRootDisplayName(rootPath)).toBeUndefined();
  });

  it("reorderRoots reorders by id", async () => {
    const a = handleStore.registerFsaRoot(fakeDirectoryHandle("A"), {
      rootId: "a",
    });
    const b = handleStore.registerFsaRoot(fakeDirectoryHandle("B"), {
      rootId: "b",
    });
    await adapter.addRoot(a, "id-a");
    await adapter.addRoot(b, "id-b");
    const session = await adapter.reorderRoots(["id-b", "id-a"]);
    expect(session.roots.map((r) => r.id)).toEqual(["id-b", "id-a"]);
  });
});
