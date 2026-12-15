import { describe, expect, it, vi } from "vitest";
import type { FileWatchPort, WatchSubscription } from "../ports/file-watch-port";
import { FileWatchService } from "./file-watch-service";
import { WorkspaceService } from "../workspace/workspace-service";
import type { WorkspacePort } from "../ports/workspace-port";
import type { DialogPort } from "../ports/dialog-port";
import type { WorkspaceSession } from "../../domain/workspace/types";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";

function emptySub(id: string): WatchSubscription {
  return {
    subscriptionId: id,
    events: (async function* () {
      // empty
    })(),
  };
}

describe("FileWatchService", () => {
  it("tracks root subscriptions and stops covering ones", async () => {
    const unwatch = vi.fn(async () => undefined);
    const port: FileWatchPort = {
      watchFiles: vi.fn(async () => emptySub("file-1")),
      watchRoots: vi.fn(async (paths) => {
        if (paths.includes("/workspace/a")) {
          return emptySub("root-a");
        }
        return emptySub("root-b");
      }),
      unwatch,
      stopAll: async () => ({ stoppedCount: 0 }),
    };
    const service = new FileWatchService(port);
    await service.watchRoots(["/workspace/a"]);
    await service.watchRoots(["/workspace/b"]);
    expect(service.activeRootSubscriptionIds()).toEqual(["root-a", "root-b"]);

    await service.stopSubscriptionsForRoot("/workspace/a");
    expect(unwatch).toHaveBeenCalledWith("root-a");
    expect(service.activeRootSubscriptionIds()).toEqual(["root-b"]);
  });

  it("WorkspaceService.removeRoot stops covering watch subscriptions", async () => {
    let session: WorkspaceSession = {
      ...createEmptyWorkspaceSession(),
      roots: [
        {
          id: "r1",
          canonicalPath: "/workspace/a",
          displayName: "a",
          authorized: true,
        },
      ],
    };
    const workspace: WorkspacePort = {
      restore: async () => session,
      listRoots: async () => session,
      addRoot: async () => session,
      removeRoot: async () => {
        session = { ...session, roots: [] };
        return session;
      },
      reorderRoots: async () => session,
    };
    const dialogs: DialogPort = {
      openFolder: async () => null,
      openFile: async () => null,
      saveFile: async () => null,
    };
    const stopSubscriptionsForRoot = vi.fn(async () => undefined);
    const fileWatch = {
      stopSubscriptionsForRoot,
    } as unknown as FileWatchService;

    const service = new WorkspaceService({
      workspace,
      dialogs,
      fileWatch,
    });
    await service.restore();
    await service.removeRoot("r1");
    expect(stopSubscriptionsForRoot).toHaveBeenCalledWith("/workspace/a");
  });
});
