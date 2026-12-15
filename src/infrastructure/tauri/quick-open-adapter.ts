import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { QuickOpenPort } from "../../application/ports/quick-open-port";
import type {
  StartWorkspaceFileIndexResponse,
  WorkspaceFileIndexBatch,
  WorkspaceFileIndexRequest,
} from "../../domain/search/quick-open";
import {
  isWorkspaceFileIndexBatch,
  isWorkspaceFileIndexFinished,
  FILE_INDEX_BATCH_EVENT,
  FILE_INDEX_FINISHED_EVENT,
} from "../../domain/search/quick-open";
import { invokeCommand, TauriInvokeError } from "./invoke";
import { isTauri } from "./is-tauri";

export class TauriQuickOpenAdapter implements QuickOpenPort {
  async *buildIndex(
    request: WorkspaceFileIndexRequest,
    signal: AbortSignal,
  ): AsyncIterable<WorkspaceFileIndexBatch> {
    if (!isTauri()) {
      return;
    }

    const queue: WorkspaceFileIndexBatch[] = [];
    const completion: {
      payload:
        import("../../domain/search/quick-open").WorkspaceFileIndexFinished | null;
    } = { payload: null };
    let finished = false;
    let notify: (() => void) | null = null;

    const wake = (): void => {
      notify?.();
    };

    const unlisteners: UnlistenFn[] = [];
    unlisteners.push(
      await listen<unknown>(FILE_INDEX_BATCH_EVENT, (event) => {
        if (!isWorkspaceFileIndexBatch(event.payload)) {
          return;
        }
        if (event.payload.indexId !== request.indexId) {
          return;
        }
        queue.push(event.payload);
        wake();
      }),
    );
    unlisteners.push(
      await listen<unknown>(FILE_INDEX_FINISHED_EVENT, (event) => {
        if (!isWorkspaceFileIndexFinished(event.payload)) {
          return;
        }
        if (event.payload.indexId !== request.indexId) {
          return;
        }
        finished = true;
        completion.payload = event.payload;
        wake();
      }),
    );

    const onAbort = (): void => {
      void this.cancelWorkspaceFileIndex(request.indexId);
      wake();
    };
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      await invokeCommand<StartWorkspaceFileIndexResponse>(
        "start_workspace_file_index",
        {
          request: {
            indexId: request.indexId,
            roots: request.roots ? [...request.roots] : null,
          },
        },
      );

      while (!signal.aborted) {
        if (queue.length > 0) {
          yield queue.shift() as WorkspaceFileIndexBatch;
          continue;
        }
        if (finished) {
          break;
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
        notify = null;
      }

      while (queue.length > 0) {
        yield queue.shift() as WorkspaceFileIndexBatch;
      }

      const finishedState = completion.payload;
      if (finishedState?.error) {
        throw new TauriInvokeError(finishedState.error);
      }
      if (signal.aborted && !finishedState?.cancelled) {
        throw new DOMException("File index aborted", "AbortError");
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      for (const unlisten of unlisteners) {
        unlisten();
      }
    }
  }

  async cancelWorkspaceFileIndex(indexId: string): Promise<boolean> {
    if (!isTauri()) {
      return false;
    }
    return invokeCommand<boolean>("cancel_workspace_file_index", { indexId });
  }
}

export const quickOpenAdapter = new TauriQuickOpenAdapter();
