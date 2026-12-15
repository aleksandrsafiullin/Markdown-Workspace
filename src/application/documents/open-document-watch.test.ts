import { describe, expect, it, vi } from "vitest";
import type { FileWatchReconcilePort } from "../ports/file-watch-reconcile-port";
import type { FileWatchPort, WatchSubscription } from "../ports/file-watch-port";
import { FileWatchService } from "../watch/file-watch-service";
import { OpenDocumentWatchCoordinator } from "./open-document-watch";
import type { FileWatchReconciledBatch } from "../../domain/watch/file-watch-reconcile";

function emptySub(id: string): WatchSubscription {
  return {
    subscriptionId: id,
    events: {
      async *[Symbol.asyncIterator]() {
        // no events
      },
    },
  };
}

describe("OpenDocumentWatchCoordinator", () => {
  it("watchFiles on sync and unwatch on empty", async () => {
    const watchFiles = vi.fn(async () => emptySub("file-1"));
    const unwatch = vi.fn(async () => undefined);
    const port: FileWatchPort = {
      watchFiles,
      watchRoots: vi.fn(async () => emptySub("root-1")),
      unwatch,
      stopAll: async () => ({ stoppedCount: 0 }),
    };
    const reconcileHandlers: Array<(batch: FileWatchReconciledBatch) => void> = [];
    const reconcilePort: FileWatchReconcilePort = {
      subscribeReconciled: vi.fn(async (handler) => {
        reconcileHandlers.push(handler);
        return () => {
          const index = reconcileHandlers.indexOf(handler);
          if (index >= 0) {
            reconcileHandlers.splice(index, 1);
          }
        };
      }),
    };

    const coordinator = new OpenDocumentWatchCoordinator(
      new FileWatchService(port),
      reconcilePort,
    );

    await coordinator.syncOpenPaths(["/a.md"]);
    expect(watchFiles).toHaveBeenCalledWith(["/a.md"]);
    expect(reconcilePort.subscribeReconciled).toHaveBeenCalled();

    const external = vi.fn();
    coordinator.subscribeDiskReconciled(external);

    reconcileHandlers[0]?.({
      subscriptionId: "file-1",
      events: [
        {
          subscriptionId: "file-1",
          path: "/a.md",
          outcome: "selfSaveIgnored",
          fingerprint: {
            byteLength: 1,
            modifiedAtMs: 1,
            contentHash: "h",
          },
          observedAtMs: 1,
          readStatus: "ok",
          sourceKinds: ["modified"],
          previousPath: null,
          candidatePath: null,
        },
      ],
    });
    expect(external).not.toHaveBeenCalled();
    expect(coordinator.getLastExternalReconciled()).toBeNull();

    const pathLifecycle = vi.fn();
    coordinator.subscribePathLifecycle(pathLifecycle);

    reconcileHandlers[0]?.({
      subscriptionId: "file-1",
      events: [
        {
          subscriptionId: "file-1",
          path: "/a.md",
          outcome: "externalChange",
          fingerprint: {
            byteLength: 2,
            modifiedAtMs: 2,
            contentHash: "ext",
          },
          observedAtMs: 2,
          readStatus: "ok",
          sourceKinds: ["modified"],
          previousPath: null,
          candidatePath: null,
        },
      ],
    });
    expect(external).toHaveBeenCalledTimes(1);
    expect(pathLifecycle).toHaveBeenCalledTimes(1);
    expect(coordinator.getLastExternalReconciled()?.outcome).toBe("externalChange");

    reconcileHandlers[0]?.({
      subscriptionId: "file-1",
      events: [
        {
          subscriptionId: "file-1",
          path: "/a.md",
          outcome: "externallyDeleted",
          fingerprint: null,
          observedAtMs: 3,
          readStatus: "skipped",
          sourceKinds: ["removed"],
          previousPath: "/a.md",
          candidatePath: null,
        },
      ],
    });
    expect(external).toHaveBeenCalledTimes(1);
    expect(pathLifecycle).toHaveBeenCalledTimes(2);

    await coordinator.syncOpenPaths([]);
    expect(unwatch).toHaveBeenCalledWith("file-1");
  });
});
