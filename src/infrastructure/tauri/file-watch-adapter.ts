import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  FileWatchPort,
  WatchSubscription,
} from "../../application/ports/file-watch-port";
import type {
  NormalizedFileEventBatch,
  StartFileWatchResponse,
  WatchMode,
} from "../../domain/watch/file-watch";
import {
  FILE_WATCH_BATCH_EVENT,
  FILE_WATCH_ERROR_EVENT,
  FILE_WATCH_OVERFLOW_EVENT,
  isFileWatchErrorEvent,
  isFileWatchOverflowEvent,
  isNormalizedFileEventBatch,
} from "../../domain/watch/file-watch";
import { invokeCommand, TauriInvokeError } from "./invoke";
import { isTauri } from "./is-tauri";

function createSubscriptionId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `watch-${Date.now()}`;
}

export class TauriFileWatchAdapter implements FileWatchPort {
  private readonly aborts = new Map<string, AbortController>();

  async watchFiles(paths: readonly string[]): Promise<WatchSubscription> {
    return this.watch("files", paths);
  }

  async watchRoots(paths: readonly string[]): Promise<WatchSubscription> {
    return this.watch("roots", paths);
  }

  async unwatch(subscriptionId: string): Promise<void> {
    this.aborts.get(subscriptionId)?.abort();
    this.aborts.delete(subscriptionId);
    if (!isTauri()) {
      return;
    }
    await invokeCommand<{ stopped: boolean }>("stop_file_watch", {
      subscription_id: subscriptionId,
    });
  }

  async stopAll(): Promise<{ readonly stoppedCount: number }> {
    for (const abort of this.aborts.values()) {
      abort.abort();
    }
    this.aborts.clear();
    if (!isTauri()) {
      return { stoppedCount: 0 };
    }
    const result = await invokeCommand<{ stoppedCount: number }>(
      "stop_all_file_watches",
    );
    return { stoppedCount: result.stoppedCount };
  }

  private async watch(
    mode: WatchMode,
    paths: readonly string[],
  ): Promise<WatchSubscription> {
    const subscriptionId = createSubscriptionId();
    if (!isTauri()) {
      return {
        subscriptionId,
        events: emptyAsyncIterable(),
      };
    }

    const abort = new AbortController();
    this.aborts.set(subscriptionId, abort);

    const queue: NormalizedFileEventBatch[] = [];
    let failure: TauriInvokeError | null = null;
    let notify: (() => void) | null = null;
    const wake = (): void => {
      notify?.();
    };

    const unlisteners: UnlistenFn[] = [];
    unlisteners.push(
      await listen<unknown>(FILE_WATCH_BATCH_EVENT, (event) => {
        if (!isNormalizedFileEventBatch(event.payload)) {
          return;
        }
        if (event.payload.subscriptionId !== subscriptionId) {
          return;
        }
        queue.push(event.payload);
        wake();
      }),
    );
    unlisteners.push(
      await listen<unknown>(FILE_WATCH_ERROR_EVENT, (event) => {
        if (!isFileWatchErrorEvent(event.payload)) {
          return;
        }
        if (event.payload.subscriptionId !== subscriptionId) {
          return;
        }
        failure = new TauriInvokeError(event.payload.error);
        abort.abort();
        wake();
      }),
    );
    unlisteners.push(
      await listen<unknown>(FILE_WATCH_OVERFLOW_EVENT, (event) => {
        if (!isFileWatchOverflowEvent(event.payload)) {
          return;
        }
        if (event.payload.subscriptionId !== subscriptionId) {
          return;
        }
        wake();
      }),
    );

    const onAbort = (): void => {
      wake();
    };
    abort.signal.addEventListener("abort", onAbort, { once: true });

    try {
      await invokeCommand<StartFileWatchResponse>("start_file_watch", {
        request: {
          subscriptionId,
          mode,
          paths: [...paths],
        },
      });
    } catch (error) {
      abort.signal.removeEventListener("abort", onAbort);
      for (const unlisten of unlisteners) {
        unlisten();
      }
      this.aborts.delete(subscriptionId);
      throw error;
    }

    const events = this.createEventIterable(
      abort,
      queue,
      () => failure,
      (resolver) => {
        notify = resolver;
      },
      () => {
        notify = null;
      },
      unlisteners,
      onAbort,
      () => {
        this.aborts.delete(subscriptionId);
      },
    );

    return { subscriptionId, events };
  }

  private createEventIterable(
    abort: AbortController,
    queue: NormalizedFileEventBatch[],
    getFailure: () => TauriInvokeError | null,
    setNotify: (resolver: (() => void) | null) => void,
    clearNotify: () => void,
    unlisteners: UnlistenFn[],
    onAbort: () => void,
    onCleanup: () => void,
  ): AsyncIterable<NormalizedFileEventBatch> {
    return {
      async *[Symbol.asyncIterator]() {
        try {
          while (!abort.signal.aborted) {
            if (queue.length > 0) {
              yield queue.shift() as NormalizedFileEventBatch;
              continue;
            }
            const failure = getFailure();
            if (failure) {
              throw failure;
            }
            await new Promise<void>((resolve) => {
              setNotify(resolve);
            });
            clearNotify();
          }
          while (queue.length > 0) {
            yield queue.shift() as NormalizedFileEventBatch;
          }
          const failure = getFailure();
          if (failure) {
            throw failure;
          }
        } finally {
          abort.signal.removeEventListener("abort", onAbort);
          for (const unlisten of unlisteners) {
            unlisten();
          }
          onCleanup();
        }
      },
    };
  }
}

async function* emptyAsyncIterable(): AsyncGenerator<
  NormalizedFileEventBatch,
  void,
  unknown
> {
  // no events outside Tauri
}

export const fileWatchAdapter = new TauriFileWatchAdapter();
