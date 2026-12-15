import { describe, expect, it, beforeEach, vi } from "vitest";
import { WorkspaceService, WorkspaceRootConflictError } from "./workspace-service";
import type { WorkspacePort } from "../ports/workspace-port";
import type { DialogPort } from "../ports/dialog-port";
import { FakeBrowserDirectoryPicker } from "../../test/fakes/fake-browser-directory-picker";
import { webFsHandleStore } from "../../infrastructure/browser/web-fs-handle-store";
import { BrowserWorkspaceAdapter } from "../../infrastructure/browser/browser-workspace-adapter";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";
import { DialogUnavailableError } from "../../infrastructure/tauri/dialog-adapter";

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

function createDesktopDialogs(
  openFolder: DialogPort["openFolder"] = async () => null,
): DialogPort {
  return {
    openFile: async () => null,
    openFolder,
    saveFile: async () => null,
  };
}

describe("WorkspaceService web add folder", () => {
  beforeEach(() => {
    webFsHandleStore.clear();
  });

  it("cancel pick is a no-op without dialogDesktopOnly", async () => {
    const picker = new FakeBrowserDirectoryPicker();
    picker.setResult(null);
    const dialogs = createDesktopDialogs(
      vi.fn(async () => {
        throw new DialogUnavailableError();
      }),
    );
    const service = new WorkspaceService({
      workspace: new BrowserWorkspaceAdapter({ handleStore: webFsHandleStore }),
      dialogs,
      browserDirectoryPicker: picker,
    });

    await expect(service.addRootFromDialog()).resolves.toBeUndefined();
    expect(service.getSession().roots).toEqual([]);
    expect(picker.callCount).toBe(1);
    expect(dialogs.openFolder).not.toHaveBeenCalled();
  });

  it("registers picked folder as authorized webfs root", async () => {
    const picker = new FakeBrowserDirectoryPicker();
    picker.setResult({
      kind: "fsa",
      displayName: "Docs",
      capability: "readwrite",
      handle: fakeDirectoryHandle("Docs"),
    });
    const service = new WorkspaceService({
      workspace: new BrowserWorkspaceAdapter({ handleStore: webFsHandleStore }),
      dialogs: createDesktopDialogs(),
      browserDirectoryPicker: picker,
    });

    await service.addRootFromDialog();
    const roots = service.getSession().roots;
    expect(roots).toHaveLength(1);
    expect(roots[0]?.displayName).toBe("Docs");
    expect(roots[0]?.authorized).toBe(true);
    expect(roots[0]?.canonicalPath).toMatch(/^webfs:/);
    expect(webFsHandleStore.getRootDisplayName(roots[0]!.canonicalPath)).toBe("Docs");
  });

  it("removeRoot clears handle store for webfs root", async () => {
    const picker = new FakeBrowserDirectoryPicker();
    picker.setResult({
      kind: "fsa",
      displayName: "Gone",
      capability: "readwrite",
      handle: fakeDirectoryHandle("Gone"),
    });
    const service = new WorkspaceService({
      workspace: new BrowserWorkspaceAdapter({ handleStore: webFsHandleStore }),
      dialogs: createDesktopDialogs(),
      browserDirectoryPicker: picker,
    });
    await service.addRootFromDialog();
    const root = service.getSession().roots[0]!;
    await service.removeRoot(root.id);
    expect(service.getSession().roots).toEqual([]);
    expect(webFsHandleStore.getRootDisplayName(root.canonicalPath)).toBeUndefined();
  });

  it("rejects duplicate webfs roots", async () => {
    const workspace = new BrowserWorkspaceAdapter({
      handleStore: webFsHandleStore,
    });
    const service = new WorkspaceService({
      workspace,
      dialogs: createDesktopDialogs(),
    });
    await service.addRoot("webfs:same");
    await expect(service.addRoot("webfs:same")).rejects.toBeInstanceOf(
      WorkspaceRootConflictError,
    );
  });

  it("desktop path still uses dialogs.openFolder", async () => {
    const openFolder = vi.fn(async () => ["/tmp/project"]);
    let session = createEmptyWorkspaceSession();
    const workspace: WorkspacePort = {
      restore: async () => session,
      listRoots: async () => session,
      addRoot: async (path, rootId) => {
        session = {
          ...session,
          roots: [
            ...session.roots,
            {
              id: rootId,
              canonicalPath: path,
              displayName: "project",
              authorized: true,
            },
          ],
        };
        return session;
      },
      removeRoot: async () => session,
      reorderRoots: async () => session,
    };
    const service = new WorkspaceService({
      workspace,
      dialogs: createDesktopDialogs(openFolder),
    });
    await service.addRootFromDialog();
    expect(openFolder).toHaveBeenCalledOnce();
    expect(service.getSession().roots[0]?.canonicalPath).toBe("/tmp/project");
  });

  it("maps NotAllowedError to permission messageKey", async () => {
    const picker = new FakeBrowserDirectoryPicker();
    picker.setError(new DOMException("Denied", "NotAllowedError"));
    const service = new WorkspaceService({
      workspace: new BrowserWorkspaceAdapter({ handleStore: webFsHandleStore }),
      dialogs: createDesktopDialogs(),
      browserDirectoryPicker: picker,
    });
    await expect(service.addRootFromDialog()).rejects.toMatchObject({
      messageKey: "errors.permissionDenied",
    });
  });

  it("clears handle store when addRoot fails after registerPickedDirectory", async () => {
    const picker = new FakeBrowserDirectoryPicker();
    picker.setResult({
      kind: "fsa",
      displayName: "Dup",
      capability: "readwrite",
      handle: fakeDirectoryHandle("Dup"),
    });
    const workspace = new BrowserWorkspaceAdapter({
      handleStore: webFsHandleStore,
    });
    const service = new WorkspaceService({
      workspace,
      dialogs: createDesktopDialogs(),
      browserDirectoryPicker: picker,
    });
    await service.addRoot("webfs:pre-existing");

    // Force conflict: register will succeed, addRoot validation fails on nested/dup.
    // Use same path via controlled register by spying addRoot after first root exists
    // and picker returns a folder we register then fail add with nested conflict.
    const addRoot = vi
      .spyOn(service, "addRoot")
      .mockRejectedValueOnce(new WorkspaceRootConflictError("duplicate"));

    await expect(service.addRootFromDialog()).rejects.toBeInstanceOf(
      WorkspaceRootConflictError,
    );
    expect(addRoot).toHaveBeenCalledOnce();
    const registeredPath = addRoot.mock.calls[0]?.[0] as string;
    expect(registeredPath).toMatch(/^webfs:/);
    expect(webFsHandleStore.getRootDisplayName(registeredPath)).toBeUndefined();
  });
});
