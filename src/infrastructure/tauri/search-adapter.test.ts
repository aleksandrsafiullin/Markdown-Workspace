import { describe, expect, it, vi } from "vitest";
import type { WorkspaceSearchPort } from "../../application/ports/search-port";
import { TauriSearchAdapter } from "./search-adapter";
import * as invokeModule from "./invoke";
import * as isTauriModule from "./is-tauri";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

describe("TauriSearchAdapter", () => {
  it("returns immediately outside Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter: WorkspaceSearchPort = new TauriSearchAdapter();
    const batches = [];
    for await (const batch of adapter.search(
      {
        searchId: "s1",
        query: "needle",
        roots: null,
        options: {
          useRegex: false,
          caseSensitive: false,
          wholeWord: false,
          pathGlob: null,
          includeOversized: false,
        },
      },
      new AbortController().signal,
    )) {
      batches.push(batch);
    }
    expect(batches).toEqual([]);
  });

  it("invokes start_workspace_search with typed payload", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi
      .spyOn(invokeModule, "invokeCommand")
      .mockResolvedValue({ searchId: "s1", started: true });

    const adapter = new TauriSearchAdapter();
    const controller = new AbortController();
    const searchIterable = adapter.search(
      {
        searchId: "s1",
        query: "needle",
        roots: ["/workspace"],
        options: {
          useRegex: true,
          caseSensitive: true,
          wholeWord: false,
          pathGlob: "*.md",
          includeOversized: false,
        },
      },
      controller.signal,
    );
    const iterator = searchIterable[Symbol.asyncIterator]();

    const nextPromise = iterator.next();
    controller.abort();
    await nextPromise.catch(() => undefined);

    expect(invoke).toHaveBeenCalledWith("start_workspace_search", {
      request: {
        searchId: "s1",
        query: "needle",
        roots: ["/workspace"],
        options: {
          useRegex: true,
          caseSensitive: true,
          wholeWord: false,
          pathGlob: "*.md",
          includeOversized: false,
        },
      },
    });
  });

  it("invokes cancel_workspace_search in Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi.spyOn(invokeModule, "invokeCommand").mockResolvedValue(true);
    const adapter = new TauriSearchAdapter();
    await expect(adapter.cancelWorkspaceSearch("s2")).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("cancel_workspace_search", {
      searchId: "s2",
    });
  });
});
