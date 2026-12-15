import { describe, expect, it, vi } from "vitest";
import type { QuickOpenPort } from "../../application/ports/quick-open-port";
import { TauriQuickOpenAdapter } from "./quick-open-adapter";
import * as invokeModule from "./invoke";
import * as isTauriModule from "./is-tauri";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

describe("TauriQuickOpenAdapter", () => {
  it("returns immediately outside Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter: QuickOpenPort = new TauriQuickOpenAdapter();
    const batches = [];
    for await (const batch of adapter.buildIndex(
      { indexId: "idx-1", roots: null },
      new AbortController().signal,
    )) {
      batches.push(batch);
    }
    expect(batches).toEqual([]);
  });

  it("invokes start_workspace_file_index with typed payload", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi
      .spyOn(invokeModule, "invokeCommand")
      .mockResolvedValue({ indexId: "idx-1", started: true });

    const adapter = new TauriQuickOpenAdapter();
    const controller = new AbortController();
    const indexIterable = adapter.buildIndex(
      { indexId: "idx-1", roots: ["/workspace"] },
      controller.signal,
    );
    const iterator = indexIterable[Symbol.asyncIterator]();

    const nextPromise = iterator.next();
    controller.abort();
    await nextPromise.catch(() => undefined);

    expect(invoke).toHaveBeenCalledWith("start_workspace_file_index", {
      request: {
        indexId: "idx-1",
        roots: ["/workspace"],
      },
    });
  });
});
