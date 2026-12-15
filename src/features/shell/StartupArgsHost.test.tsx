import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const subscribeMock = vi.fn(async (_handler: (batch: unknown) => void) => {
  order.push("subscribe");
  return () => {
    order.push("unlisten");
  };
});
const handshakeMock = vi.fn(async () => {
  order.push("handshake");
  return { batches: [{ paths: ["/tmp/from-handshake.md"], cwd: null }] };
});
const routeMock = vi.fn(async () => {
  order.push("route");
});
const initializeMock = vi.fn(async () => undefined);
const openPathMock = vi.fn(async (_path: string) => null);
const addRootMock = vi.fn(async (_path: string) => undefined);

vi.mock("../../infrastructure/tauri/startup-args-adapter", () => ({
  subscribeStartupArgs: subscribeMock,
  handshakeStartupArgs: handshakeMock,
}));

vi.mock("../../application/startup/route-startup-paths", () => ({
  routeStartupPaths: routeMock,
}));

vi.mock("../../application/documents/document-store", () => ({
  documentService: {
    openPath: openPathMock,
  },
  useDocumentStore: (selector: (state: { startupPhase: string }) => unknown) =>
    selector({ startupPhase: "ready" }),
}));

vi.mock("../../application/workspace/workspace-store", () => ({
  workspaceService: {
    addRoot: addRootMock,
  },
  useWorkspaceStore: (
    selector: (state: {
      initialized: boolean;
      initialize: () => Promise<void>;
    }) => unknown,
  ) =>
    selector({
      initialized: false,
      initialize: initializeMock,
    }),
}));

let translateImpl = (key: string) => key;
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => translateImpl(key),
  }),
}));

describe("StartupArgsHost", () => {
  beforeEach(async () => {
    order.length = 0;
    subscribeMock.mockClear();
    handshakeMock.mockClear();
    routeMock.mockClear();
    initializeMock.mockClear();
    initializeMock.mockResolvedValue(undefined);
    handshakeMock.mockImplementation(async () => {
      order.push("handshake");
      return { batches: [{ paths: ["/tmp/from-handshake.md"], cwd: null }] };
    });
    translateImpl = (key: string) => key;
    const { resetStartupArgsHostForTests } = await import("./StartupArgsHost");
    resetStartupArgsHostForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("calls workspace initialize and listens before handshake", async () => {
    const { StartupArgsHost } = await import("./StartupArgsHost");
    render(<StartupArgsHost />);

    await waitFor(() => {
      expect(initializeMock).toHaveBeenCalled();
      expect(handshakeMock).toHaveBeenCalled();
      expect(routeMock).toHaveBeenCalled();
    });

    const subscribeIdx = order.indexOf("subscribe");
    const handshakeIdx = order.indexOf("handshake");
    expect(subscribeIdx).toBeGreaterThanOrEqual(0);
    expect(handshakeIdx).toBeGreaterThan(subscribeIdx);
  });

  it("retries handshake after a failed invoke (latch cleared)", async () => {
    const errors: string[] = [];
    const onError = (event: Event) => {
      errors.push(String((event as CustomEvent<string>).detail));
    };
    window.addEventListener("workspace-error", onError);

    handshakeMock
      .mockRejectedValueOnce(new Error("ipc down"))
      .mockImplementationOnce(async () => {
        order.push("handshake");
        return { batches: [{ paths: ["/tmp/retry.md"], cwd: null }] };
      });

    const { StartupArgsHost } = await import("./StartupArgsHost");
    render(<StartupArgsHost />);

    await waitFor(() => {
      expect(handshakeMock).toHaveBeenCalledTimes(1);
      expect(errors).toContain("startupArgs.handshakeFailed");
    });

    cleanup();
    render(<StartupArgsHost />);

    await waitFor(() => {
      expect(handshakeMock).toHaveBeenCalledTimes(2);
      expect(routeMock).toHaveBeenCalled();
    });

    window.removeEventListener("workspace-error", onError);
  });

  it("keeps session listen across remount and t identity changes", async () => {
    const { StartupArgsHost } = await import("./StartupArgsHost");
    const view = render(<StartupArgsHost />);

    await waitFor(() => {
      expect(subscribeMock).toHaveBeenCalledTimes(1);
      expect(handshakeMock).toHaveBeenCalledTimes(1);
    });

    translateImpl = (key: string) => `x:${key}`;
    view.rerender(<StartupArgsHost />);

    await waitFor(() => {
      expect(subscribeMock).toHaveBeenCalledTimes(1);
      expect(handshakeMock).toHaveBeenCalledTimes(1);
    });

    cleanup();
    render(<StartupArgsHost />);

    await waitFor(() => {
      // Session listen survives remount — no second subscribe.
      expect(subscribeMock).toHaveBeenCalledTimes(1);
      expect(handshakeMock).toHaveBeenCalledTimes(1);
    });

    expect(order.filter((step) => step === "unlisten")).toHaveLength(0);
  });

  it("toasts workspace restore failure but still handshakes", async () => {
    initializeMock.mockRejectedValueOnce(new Error("restore failed"));
    const errors: string[] = [];
    const onError = (event: Event) => {
      errors.push(String((event as CustomEvent<string>).detail));
    };
    window.addEventListener("workspace-error", onError);

    const { StartupArgsHost } = await import("./StartupArgsHost");
    render(<StartupArgsHost />);

    await waitFor(() => {
      expect(errors).toContain("startupArgs.workspaceRestoreFailed");
      expect(handshakeMock).toHaveBeenCalled();
      expect(routeMock).toHaveBeenCalled();
    });

    window.removeEventListener("workspace-error", onError);
  });
});
