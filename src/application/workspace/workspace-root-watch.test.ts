import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileWatchPort, WatchSubscription } from "../ports/file-watch-port";
import { FileWatchService } from "../watch/file-watch-service";
import type { NormalizedFileEventBatch } from "../../domain/watch/file-watch";
import { WATCH_DEBOUNCE_MS } from "../../domain/watch/file-watch";
import {
  directoriesToInvalidateFromBatch,
  parentDirectoryPath,
  WorkspaceRootWatchCoordinator,
} from "./workspace-root-watch";

function controllableSub(id: string): {
  subscription: WatchSubscription;
  push: (batch: NormalizedFileEventBatch) => void;
  end: () => void;
} {
  const queue: NormalizedFileEventBatch[] = [];
  let notify: (() => void) | null = null;
  let done = false;
  const wake = (): void => {
    notify?.();
    notify = null;
  };
  return {
    subscription: {
      subscriptionId: id,
      events: {
        async *[Symbol.asyncIterator]() {
          while (!done || queue.length > 0) {
            if (queue.length > 0) {
              yield queue.shift() as NormalizedFileEventBatch;
              continue;
            }
            if (done) {
              return;
            }
            await new Promise<void>((resolve) => {
              notify = resolve;
            });
          }
        },
      },
    },
    push(batch) {
      queue.push(batch);
      wake();
    },
    end() {
      done = true;
      wake();
    },
  };
}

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

describe("parentDirectoryPath", () => {
  it("handles unix and windows separators", () => {
    expect(parentDirectoryPath("/workspace/a.md")).toBe("/workspace");
    expect(parentDirectoryPath("/workspace/sub/file.md")).toBe("/workspace/sub");
    expect(parentDirectoryPath("C:\\workspace\\a.md")).toBe("C:/workspace");
    expect(parentDirectoryPath("/alone.md")).toBe("/");
  });
});

describe("directoriesToInvalidateFromBatch", () => {
  it("invalidates parents for created/removed/renamed and ignores metadata/modified", () => {
    const batch: NormalizedFileEventBatch = {
      subscriptionId: "root-1",
      overflowDropped: false,
      events: [
        {
          subscriptionId: "root-1",
          kind: "created",
          path: "/workspace/Testing Coworking.md",
          previousPath: null,
          observedAtMs: 1,
          isDirectory: false,
        },
        {
          subscriptionId: "root-1",
          kind: "removed",
          path: "/workspace/old.md",
          previousPath: null,
          observedAtMs: 2,
          isDirectory: false,
        },
        {
          subscriptionId: "root-1",
          kind: "renamed",
          path: "/workspace/b/new.md",
          previousPath: "/workspace/a/old.md",
          observedAtMs: 3,
          isDirectory: false,
        },
        {
          subscriptionId: "root-1",
          kind: "modified",
          path: "/workspace/edit.md",
          previousPath: null,
          observedAtMs: 4,
          isDirectory: false,
        },
        {
          subscriptionId: "root-1",
          kind: "metadataChanged",
          path: "/workspace/meta.md",
          previousPath: null,
          observedAtMs: 5,
          isDirectory: false,
        },
      ],
    };

    const result = directoriesToInvalidateFromBatch(batch);
    expect(result.overflow).toBe(false);
    expect([...result.directories].sort()).toEqual(
      ["/workspace", "/workspace/a", "/workspace/b"].sort(),
    );
  });

  it("flags overflow", () => {
    const result = directoriesToInvalidateFromBatch({
      subscriptionId: "root-1",
      overflowDropped: true,
      events: [],
    });
    expect(result.overflow).toBe(true);
    expect(result.directories).toEqual([]);
  });
});

describe("WorkspaceRootWatchCoordinator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts watchRoots when roots change and unwatches on empty", async () => {
    const watchRoots = vi.fn(async () => emptySub("root-1"));
    const unwatch = vi.fn(async () => undefined);
    const port: FileWatchPort = {
      watchFiles: vi.fn(async () => emptySub("file-1")),
      watchRoots,
      unwatch,
      stopAll: async () => ({ stoppedCount: 0 }),
    };
    const coordinator = new WorkspaceRootWatchCoordinator(new FileWatchService(port));

    await coordinator.syncRoots(["/workspace"]);
    expect(watchRoots).toHaveBeenCalledWith(["/workspace"]);
    expect(coordinator.getWatchedRoots()).toEqual(["/workspace"]);

    await coordinator.syncRoots(["/workspace"]);
    expect(watchRoots).toHaveBeenCalledTimes(1);

    await coordinator.syncRoots([]);
    expect(unwatch).toHaveBeenCalledWith("root-1");
    expect(coordinator.getWatchedRoots()).toEqual([]);
  });

  it("debounces invalidation for created/removed/renamed", async () => {
    const controlled = controllableSub("root-1");
    const port: FileWatchPort = {
      watchFiles: vi.fn(async () => emptySub("file-1")),
      watchRoots: vi.fn(async () => controlled.subscription),
      unwatch: vi.fn(async () => undefined),
      stopAll: async () => ({ stoppedCount: 0 }),
    };
    const coordinator = new WorkspaceRootWatchCoordinator(new FileWatchService(port));
    const listener = vi.fn();
    coordinator.subscribeInvalidation(listener);

    await coordinator.syncRoots(["/workspace"]);

    controlled.push({
      subscriptionId: "root-1",
      overflowDropped: false,
      events: [
        {
          subscriptionId: "root-1",
          kind: "created",
          path: "/workspace/Testing Coworking.md",
          previousPath: null,
          observedAtMs: 1,
          isDirectory: false,
        },
      ],
    });

    // Allow the async iterator to deliver the batch.
    await vi.advanceTimersByTimeAsync(0);
    expect(listener).not.toHaveBeenCalled();

    controlled.push({
      subscriptionId: "root-1",
      overflowDropped: false,
      events: [
        {
          subscriptionId: "root-1",
          kind: "removed",
          path: "/workspace/gone.md",
          previousPath: null,
          observedAtMs: 2,
          isDirectory: false,
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0]).toEqual({
      directories: ["/workspace"],
      overflow: false,
    });

    controlled.end();
    await coordinator.dispose();
  });

  it("emits overflow invalidation and ignores metadata-only batches", async () => {
    const controlled = controllableSub("root-1");
    const port: FileWatchPort = {
      watchFiles: vi.fn(async () => emptySub("file-1")),
      watchRoots: vi.fn(async () => controlled.subscription),
      unwatch: vi.fn(async () => undefined),
      stopAll: async () => ({ stoppedCount: 0 }),
    };
    const coordinator = new WorkspaceRootWatchCoordinator(new FileWatchService(port));
    const listener = vi.fn();
    coordinator.subscribeInvalidation(listener);
    await coordinator.syncRoots(["/workspace"]);

    controlled.push({
      subscriptionId: "root-1",
      overflowDropped: false,
      events: [
        {
          subscriptionId: "root-1",
          kind: "metadataChanged",
          path: "/workspace/x.md",
          previousPath: null,
          observedAtMs: 1,
          isDirectory: false,
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS);
    expect(listener).not.toHaveBeenCalled();

    controlled.push({
      subscriptionId: "root-1",
      overflowDropped: true,
      events: [],
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(WATCH_DEBOUNCE_MS);
    expect(listener).toHaveBeenCalledWith({ directories: [], overflow: true });

    controlled.end();
    await coordinator.dispose();
  });

  it("flushes pending invalidations when syncRoots tears down mid-debounce", async () => {
    const controlled = controllableSub("root-1");
    const port: FileWatchPort = {
      watchFiles: vi.fn(async () => emptySub("file-1")),
      watchRoots: vi.fn(async (paths) => {
        if (paths.includes("/workspace")) {
          return controlled.subscription;
        }
        return emptySub("root-2");
      }),
      unwatch: vi.fn(async () => undefined),
      stopAll: async () => ({ stoppedCount: 0 }),
    };
    const coordinator = new WorkspaceRootWatchCoordinator(new FileWatchService(port));
    const listener = vi.fn();
    coordinator.subscribeInvalidation(listener);

    await coordinator.syncRoots(["/workspace"]);

    controlled.push({
      subscriptionId: "root-1",
      overflowDropped: false,
      events: [
        {
          subscriptionId: "root-1",
          kind: "created",
          path: "/workspace/Testing Coworking.md",
          previousPath: null,
          observedAtMs: 1,
          isDirectory: false,
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(0);
    // Still inside debounce window — not flushed yet.
    await vi.advanceTimersByTimeAsync(Math.max(1, WATCH_DEBOUNCE_MS - 20));
    expect(listener).not.toHaveBeenCalled();

    await coordinator.syncRoots([]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0]).toEqual({
      directories: ["/workspace"],
      overflow: false,
    });

    controlled.end();
  });

  it("dispose clears listeners and stops the subscription", async () => {
    const unwatch = vi.fn(async () => undefined);
    const port: FileWatchPort = {
      watchFiles: vi.fn(async () => emptySub("file-1")),
      watchRoots: vi.fn(async () => emptySub("root-1")),
      unwatch,
      stopAll: async () => ({ stoppedCount: 0 }),
    };
    const coordinator = new WorkspaceRootWatchCoordinator(new FileWatchService(port));
    const listener = vi.fn();
    coordinator.subscribeInvalidation(listener);
    await coordinator.syncRoots(["/workspace"]);
    await coordinator.dispose();
    expect(unwatch).toHaveBeenCalledWith("root-1");
    expect(coordinator.getWatchedRoots()).toEqual([]);
  });
});
