import { describe, expect, it, vi } from "vitest";
import type { FileWatchPort } from "../../application/ports/file-watch-port";
import { TauriFileWatchAdapter } from "./file-watch-adapter";
import * as invokeModule from "./invoke";
import * as isTauriModule from "./is-tauri";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

describe("TauriFileWatchAdapter", () => {
  it("returns empty subscription outside Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter: FileWatchPort = new TauriFileWatchAdapter();
    const sub = await adapter.watchFiles(["/a.md"]);
    expect(sub.subscriptionId.length).toBeGreaterThan(0);
    const batches = [];
    for await (const batch of sub.events) {
      batches.push(batch);
    }
    expect(batches).toEqual([]);
  });

  it("invokes start_file_watch with typed payload", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi
      .spyOn(invokeModule, "invokeCommand")
      .mockResolvedValue({ subscriptionId: "s1", started: true });

    const adapter = new TauriFileWatchAdapter();
    const sub = await adapter.watchRoots(["/workspace"]);
    // Abort iteration so we don't hang; unwatch cleans up
    await adapter.unwatch(sub.subscriptionId);

    expect(invoke).toHaveBeenCalledWith(
      "start_file_watch",
      expect.objectContaining({
        request: expect.objectContaining({
          mode: "roots",
          paths: ["/workspace"],
          subscriptionId: expect.any(String),
        }),
      }),
    );
    expect(invoke).toHaveBeenCalledWith("stop_file_watch", {
      subscription_id: sub.subscriptionId,
    });
  });

  it("unwatch invokes stop_file_watch", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi
      .spyOn(invokeModule, "invokeCommand")
      .mockResolvedValue({ stopped: true });
    const adapter = new TauriFileWatchAdapter();
    await adapter.unwatch("sub-xyz");
    expect(invoke).toHaveBeenCalledWith("stop_file_watch", {
      subscription_id: "sub-xyz",
    });
  });
});
