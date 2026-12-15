import { describe, expect, it, vi } from "vitest";
import type { DirectoryPort } from "../../application/ports/directory-port";
import { TauriDirectoryAdapter } from "./directory-adapter";
import * as invokeModule from "./invoke";
import * as isTauriModule from "./is-tauri";

describe("TauriDirectoryAdapter", () => {
  it("returns an empty listing outside Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter: DirectoryPort = new TauriDirectoryAdapter();
    const listing = await adapter.listDirectoryPage({ path: "/tmp" });
    expect(listing).toEqual({
      nodes: [],
      nextCursor: null,
      cancelled: false,
    });
  });

  it("invokes list_directory_page_command with clamped page size", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi.spyOn(invokeModule, "invokeCommand").mockResolvedValue({
      nodes: [],
      nextCursor: null,
      cancelled: false,
    });

    const adapter = new TauriDirectoryAdapter();
    await adapter.listDirectoryPage({
      path: "/workspace",
      pageSize: 5_000,
      operationId: "op-1",
    });

    expect(invoke).toHaveBeenCalledWith("list_directory_page_command", {
      request: {
        path: "/workspace",
        cursor: null,
        pageSize: 1_000,
        operationId: "op-1",
        showHidden: false,
      },
    });
  });

  it("invokes cancel_directory_listing in Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi.spyOn(invokeModule, "invokeCommand").mockResolvedValue(true);
    const adapter = new TauriDirectoryAdapter();
    await expect(adapter.cancelDirectoryListing("op-2")).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("cancel_directory_listing", {
      operationId: "op-2",
    });
  });
});
