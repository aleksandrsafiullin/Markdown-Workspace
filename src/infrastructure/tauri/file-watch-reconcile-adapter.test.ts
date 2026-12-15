import { describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { TauriFileWatchReconcileAdapter } from "./file-watch-reconcile-adapter";
import * as isTauriModule from "./is-tauri";
import { FILE_WATCH_RECONCILED_EVENT } from "../../domain/watch/file-watch-reconcile";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

describe("TauriFileWatchReconcileAdapter", () => {
  it("no-ops outside Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter = new TauriFileWatchReconcileAdapter();
    const unlisten = await adapter.subscribeReconciled(() => undefined);
    unlisten();
    expect(listen).not.toHaveBeenCalled();
  });

  it("filters by subscriptionId", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const handlers: Array<(event: { payload: unknown }) => void> = [];
    vi.mocked(listen).mockImplementation(async (_name, handler) => {
      handlers.push(handler as (event: { payload: unknown }) => void);
      return () => undefined;
    });

    const adapter = new TauriFileWatchReconcileAdapter();
    const received: string[] = [];
    await adapter.subscribeReconciled(
      (batch) => {
        received.push(batch.subscriptionId);
      },
      { subscriptionId: "keep" },
    );

    expect(listen).toHaveBeenCalledWith(
      FILE_WATCH_RECONCILED_EVENT,
      expect.any(Function),
    );

    handlers[0]?.({
      payload: {
        subscriptionId: "other",
        events: [
          {
            subscriptionId: "other",
            path: "/a.md",
            outcome: "externalChange",
            fingerprint: null,
            observedAtMs: 1,
            readStatus: "failed",
            sourceKinds: ["modified"],
          },
        ],
      },
    });
    handlers[0]?.({
      payload: {
        subscriptionId: "keep",
        events: [
          {
            subscriptionId: "keep",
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
          },
        ],
      },
    });

    expect(received).toEqual(["keep"]);
  });
});
