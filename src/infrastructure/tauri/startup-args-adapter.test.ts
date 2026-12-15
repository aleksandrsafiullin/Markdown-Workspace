import { afterEach, describe, expect, it, vi } from "vitest";
import * as isTauriModule from "./is-tauri";
import {
  handshakeStartupArgs,
  resetStartupArgsAdapterForTests,
  subscribeStartupArgs,
} from "./startup-args-adapter";

const listenMock = vi.fn();
const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

vi.mock("./invoke", () => ({
  invokeCommand: (...args: unknown[]) => invokeMock(...args),
}));

describe("startup-args-adapter", () => {
  afterEach(() => {
    resetStartupArgsAdapterForTests();
    listenMock.mockReset();
    invokeMock.mockReset();
    vi.restoreAllMocks();
  });

  it("no-ops when not in Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const unsub = await subscribeStartupArgs(() => undefined);
    unsub();
    expect(listenMock).not.toHaveBeenCalled();
    await expect(handshakeStartupArgs()).resolves.toEqual({ batches: [] });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("uses a singleton listen shared across subscribers", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const unlisten = vi.fn();
    listenMock.mockResolvedValue(unlisten);

    const first = vi.fn();
    const second = vi.fn();
    const unsub1 = await subscribeStartupArgs(first);
    const unsub2 = await subscribeStartupArgs(second);

    expect(listenMock).toHaveBeenCalledTimes(1);
    expect(listenMock.mock.calls[0]?.[0]).toBe("startup-args://open");

    const onEvent = listenMock.mock.calls[0]?.[1] as (event: {
      payload: unknown;
    }) => void;
    const opaqueBatch = {
      items: [{ grantId: "grant-a", kind: "file", displayName: "a.md" }],
    } as const;
    onEvent({ payload: opaqueBatch });
    expect(first).toHaveBeenCalledWith(opaqueBatch);
    expect(second).toHaveBeenCalledWith(opaqueBatch);

    unsub1();
    unsub2();
    expect(unlisten).not.toHaveBeenCalled();
  });

  it("buffers emits while no handlers and flushes on subscribe", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    listenMock.mockResolvedValue(vi.fn());

    const first = vi.fn();
    const unsub = await subscribeStartupArgs(first);
    const onEvent = listenMock.mock.calls[0]?.[1] as (event: {
      payload: unknown;
    }) => void;
    unsub();

    const opaqueBatch = {
      items: [{ grantId: "grant-buffered", kind: "file", displayName: "buffered.md" }],
    } as const;
    onEvent({ payload: opaqueBatch });
    expect(first).toHaveBeenCalledTimes(0);

    const second = vi.fn();
    await subscribeStartupArgs(second);
    expect(second).toHaveBeenCalledWith(opaqueBatch);
  });

  it("retries listen after a failed ensureListen", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    const unlisten = vi.fn();
    listenMock
      .mockRejectedValueOnce(new Error("listen failed"))
      .mockResolvedValueOnce(unlisten);

    await expect(subscribeStartupArgs(() => undefined)).rejects.toThrow(
      "listen failed",
    );
    await subscribeStartupArgs(() => undefined);
    expect(listenMock).toHaveBeenCalledTimes(2);
  });

  it("ignores malformed event payloads", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    listenMock.mockResolvedValue(vi.fn());
    const handler = vi.fn();
    await subscribeStartupArgs(handler);
    const onEvent = listenMock.mock.calls[0]?.[1] as (event: {
      payload: unknown;
    }) => void;
    onEvent({ payload: { paths: ["/tmp/should-not-cross-ipc"], cwd: null } });
    onEvent({ payload: null });
    expect(handler).not.toHaveBeenCalled();
  });

  it("invokes startup_args_handshake and narrows batches", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    invokeMock.mockResolvedValue({
      batches: [
        {
          items: [{ grantId: "grant-a", kind: "file", displayName: "a.md" }],
        },
        { paths: ["/tmp/should-not-cross-ipc"], cwd: null },
      ],
    });
    await expect(handshakeStartupArgs()).resolves.toEqual({
      batches: [
        {
          items: [{ grantId: "grant-a", kind: "file", displayName: "a.md" }],
        },
      ],
    });
    expect(invokeMock).toHaveBeenCalledWith("startup_args_handshake");
  });
});
