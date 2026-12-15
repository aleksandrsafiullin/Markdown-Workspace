import { describe, expect, it, vi } from "vitest";
import { WorkspaceRootConflictError } from "../workspace/workspace-service";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import { routeStartupPaths } from "./route-startup-paths";

describe("routeStartupPaths", () => {
  it("opens files and confirms folder candidates in order", async () => {
    const openTrustedGrant = vi.fn(
      async (_grantId: string, _displayName: string) => null,
    );
    const confirmTrustedFolder = vi.fn(
      async (_grantId: string, _displayName: string) => undefined,
    );
    const notify = vi.fn();

    await routeStartupPaths(
      [
        {
          items: [
            { grantId: "g-a", kind: "file", displayName: "a.md" },
            { grantId: "g-folder", kind: "folder", displayName: "folder" },
            { grantId: "g-b", kind: "file", displayName: "b.markdown" },
          ],
        },
      ],
      { openTrustedGrant, confirmTrustedFolder, notify, t: (key) => key },
    );

    expect(openTrustedGrant).toHaveBeenNthCalledWith(1, "g-a", "a.md");
    expect(openTrustedGrant).toHaveBeenNthCalledWith(2, "g-b", "b.markdown");
    expect(confirmTrustedFolder).toHaveBeenCalledWith("g-folder", "folder");
    expect(notify).not.toHaveBeenCalled();
  });

  it("continues after a file failure and confirms the next folder", async () => {
    const openTrustedGrant = vi.fn(async (_grantId: string, _displayName: string) => {
      throw new TauriInvokeError({
        code: "INVALID_PATH",
        messageKey: "errors.invalidPath",
        retryable: false,
      });
    });
    const confirmTrustedFolder = vi.fn(
      async (_grantId: string, _displayName: string) => undefined,
    );
    const notify = vi.fn();

    await routeStartupPaths(
      [
        {
          items: [
            { grantId: "g-missing", kind: "file", displayName: "missing.md" },
            { grantId: "g-folder", kind: "folder", displayName: "ok-folder" },
          ],
        },
      ],
      { openTrustedGrant, confirmTrustedFolder, notify, t: (key) => `t:${key}` },
    );

    expect(notify).toHaveBeenCalledWith("t:errors.invalidPath");
    expect(confirmTrustedFolder).toHaveBeenCalledWith("g-folder", "ok-folder");
  });

  it("maps WorkspaceRootConflictError to workspace conflict keys", async () => {
    const confirmTrustedFolder = vi.fn(async () => {
      throw new WorkspaceRootConflictError("nested");
    });
    const notify = vi.fn();

    await routeStartupPaths(
      [{ items: [{ grantId: "g-nested", kind: "folder", displayName: "nested" }] }],
      {
        openTrustedGrant: vi.fn(async () => null),
        confirmTrustedFolder,
        notify,
        t: (key) => key,
      },
    );

    expect(notify).toHaveBeenCalledWith("errors.workspaceNestedRoot");
  });

  it("uses fallback key for unknown file errors", async () => {
    const openTrustedGrant = vi.fn(async () => {
      throw new Error("boom");
    });
    const notify = vi.fn();

    await routeStartupPaths(
      [{ items: [{ grantId: "g-x", kind: "file", displayName: "x.md" }] }],
      {
        openTrustedGrant,
        confirmTrustedFolder: vi.fn(async () => undefined),
        notify,
        t: (key) => key,
      },
    );

    expect(notify).toHaveBeenCalledWith("startupArgs.openFailed");
  });
});
