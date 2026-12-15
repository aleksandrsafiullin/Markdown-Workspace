import { describe, expect, it, vi } from "vitest";
import { TauriPathProbeAdapter } from "./path-probe-adapter";
import * as invokeModule from "./invoke";
import * as isTauriModule from "./is-tauri";

describe("TauriPathProbeAdapter", () => {
  it("rejects outside Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter = new TauriPathProbeAdapter();
    await expect(adapter.probePaths(["/tmp/a.md"])).rejects.toThrow(
      "Path probe requires the Tauri runtime",
    );
  });

  it("invokes probe_authorized_paths with request payload", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const invoke = vi.spyOn(invokeModule, "invokeCommand").mockResolvedValue([
      {
        path: "/tmp/a.md",
        status: "missing",
        caseMismatch: false,
      },
    ]);

    const adapter = new TauriPathProbeAdapter();
    const results = await adapter.probePaths(["/tmp/a.md"]);

    expect(invoke).toHaveBeenCalledWith("probe_authorized_paths", {
      request: { paths: ["/tmp/a.md"] },
    });
    expect(results).toEqual([
      {
        path: "/tmp/a.md",
        status: "missing",
        caseMismatch: false,
      },
    ]);
  });

  it("throws AbortError when signal is already aborted", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const adapter = new TauriPathProbeAdapter();
    const controller = new AbortController();
    controller.abort();
    await expect(
      adapter.probePaths(["/tmp/a.md"], controller.signal),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
