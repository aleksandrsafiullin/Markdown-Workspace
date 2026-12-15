import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerInMessage, WorkerOutMessage } from "../../domain/preview/types";
import { processMarkdown } from "./pipeline/markdown-pipeline";
import {
  PREVIEW_MAIN_FALLBACK_TIMEOUT_MS,
  PREVIEW_WORKER_TIMEOUT_MS,
  resetPreviewWorkerForTests,
  usePreviewRender,
} from "./usePreviewRender";

type MessageListener = (event: MessageEvent<WorkerOutMessage>) => void;
type ErrorListener = (event: ErrorEvent) => void;

class MockWorker {
  static instances: MockWorker[] = [];

  readonly listeners = {
    message: new Set<MessageListener>(),
    error: new Set<ErrorListener>(),
  };
  terminated = false;
  lastMessage: WorkerInMessage | null = null;

  constructor(_url: URL | string, _options?: WorkerOptions) {
    MockWorker.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === "message") {
      this.listeners.message.add(listener as MessageListener);
    } else if (type === "error") {
      this.listeners.error.add(listener as ErrorListener);
    }
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
  ): void {
    if (type === "message") {
      this.listeners.message.delete(listener as MessageListener);
    } else if (type === "error") {
      this.listeners.error.delete(listener as ErrorListener);
    }
  }

  postMessage(message: WorkerInMessage): void {
    this.lastMessage = message;
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(message: WorkerOutMessage): void {
    const event = { data: message } as MessageEvent<WorkerOutMessage>;
    for (const listener of [...this.listeners.message]) {
      listener(event);
    }
  }

  emitError(): void {
    const event = new ErrorEvent("error", { message: "worker-boom" });
    for (const listener of [...this.listeners.error]) {
      listener(event);
    }
  }
}

vi.mock("./pipeline/markdown-pipeline", () => ({
  processMarkdown: vi.fn(async (markdown: string) => ({
    hast: {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "p",
          properties: {},
          children: [{ type: "text", value: markdown || "(empty)" }],
        },
      ],
    },
    frontMatter: null,
    sourceMap: [],
  })),
}));

describe("usePreviewRender", () => {
  beforeEach(() => {
    MockWorker.instances = [];
    resetPreviewWorkerForTests();
    vi.stubGlobal("Worker", MockWorker);
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    resetPreviewWorkerForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("renders via worker and clears loading", async () => {
    const { result } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "# Hello",
        showFrontMatter: true,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    const worker = MockWorker.instances[0];
    expect(worker).toBeDefined();
    expect(worker!.lastMessage?.request.version).toBe(1);

    await act(async () => {
      worker!.emitMessage({
        type: "rendered",
        result: {
          version: 1,
          documentId: "doc-1",
          hast: { type: "root", children: [] },
          frontMatter: null,
          sourceMap: [],
          renderMs: 1,
        },
      });
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.result?.documentId).toBe("doc-1");
    expect(worker!.listeners.message.size).toBe(0);
  });

  it("removes the active listener on deps change so a stale handler cannot detach a newer one", async () => {
    const { result, rerender } = renderHook(
      (props: { markdown: string }) =>
        usePreviewRender({
          documentId: "doc-1",
          markdown: props.markdown,
          showFrontMatter: true,
          enabled: true,
        }),
      { initialProps: { markdown: "one" } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    const worker = MockWorker.instances[0]!;
    const firstListener = [...worker.listeners.message][0];
    expect(firstListener).toBeDefined();

    rerender({ markdown: "two" });

    // Effect cleanup must detach the first listener immediately (before debounce fires).
    expect(worker.listeners.message.has(firstListener!)).toBe(false);
    expect(worker.listeners.message.size).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(worker.listeners.message.size).toBe(1);
    const secondListener = [...worker.listeners.message][0]!;
    expect(secondListener).not.toBe(firstListener);

    // Stale v1 response must not clear the newer listener or leave loading stuck.
    await act(async () => {
      firstListener!({
        data: {
          type: "rendered",
          result: {
            version: 1,
            documentId: "doc-1",
            hast: { type: "root", children: [] },
            frontMatter: null,
            sourceMap: [],
            renderMs: 1,
          },
        },
      } as unknown as MessageEvent<WorkerOutMessage>);
    });

    expect(worker.listeners.message.has(secondListener)).toBe(true);
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      worker.emitMessage({
        type: "rendered",
        result: {
          version: 2,
          documentId: "doc-1",
          hast: { type: "root", children: [] },
          frontMatter: null,
          sourceMap: [],
          renderMs: 2,
        },
      });
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.result?.version).toBe(2);
    expect(worker.listeners.message.size).toBe(0);
  });

  it("falls back to main-thread pipeline on worker error", async () => {
    const { result } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "fallback-md",
        showFrontMatter: false,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    const worker = MockWorker.instances[0]!;
    await act(async () => {
      worker.emitError();
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.result?.documentId).toBe("doc-1");
    expect(worker.terminated).toBe(true);
  });

  it("falls back to main-thread pipeline after worker timeout", async () => {
    const { result } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "timeout-md",
        showFrontMatter: true,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    const worker = MockWorker.instances[0]!;
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PREVIEW_WORKER_TIMEOUT_MS);
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.result?.documentId).toBe("doc-1");
    expect(worker.terminated).toBe(true);
    expect(worker.listeners.message.size).toBe(0);
  });

  it("uses main-thread pipeline when Worker is unavailable", async () => {
    vi.unstubAllGlobals();
    // Leave Worker undefined
    const original = globalThis.Worker;
    // @ts-expect-error test deletion
    delete globalThis.Worker;

    const { result } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "no-worker",
        showFrontMatter: true,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.result?.documentId).toBe("doc-1");
    expect(MockWorker.instances).toHaveLength(0);

    globalThis.Worker = original;
  });

  it("falls back to main-thread when Worker constructor throws", async () => {
    vi.stubGlobal(
      "Worker",
      class ThrowingWorker {
        constructor() {
          throw new Error("csp-blocked");
        }
      },
    );

    const { result } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "ctor-throw",
        showFrontMatter: true,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.result?.documentId).toBe("doc-1");
    expect(MockWorker.instances).toHaveLength(0);
  });

  it("clears loading if main-thread fallback hangs past timeout", async () => {
    vi.mocked(processMarkdown).mockImplementation(() => new Promise(() => {}));
    vi.unstubAllGlobals();
    const original = globalThis.Worker;
    // @ts-expect-error test deletion
    delete globalThis.Worker;

    const { result } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "hang",
        showFrontMatter: true,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PREVIEW_MAIN_FALLBACK_TIMEOUT_MS);
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBe("render-timeout");

    globalThis.Worker = original;
  });

  it("surfaces worker error messages without infinite loading", async () => {
    const { result } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "boom",
        showFrontMatter: true,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await act(async () => {
      MockWorker.instances[0]!.emitMessage({
        type: "error",
        result: {
          version: 1,
          documentId: "doc-1",
          error: "pipeline-failed",
        },
      });
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBe("pipeline-failed");
  });

  it("clears debounce and listeners on unmount", async () => {
    const { unmount } = renderHook(() =>
      usePreviewRender({
        documentId: "doc-1",
        markdown: "# Bye",
        showFrontMatter: true,
        enabled: true,
      }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    const worker = MockWorker.instances[0]!;
    expect(worker.listeners.message.size).toBe(1);

    unmount();

    expect(worker.listeners.message.size).toBe(0);
    expect(worker.listeners.error.size).toBe(0);
  });
});
