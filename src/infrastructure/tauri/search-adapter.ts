import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { WorkspaceSearchPort } from "../../application/ports/search-port";
import type {
  SearchFinished,
  SearchResultBatch,
  StartWorkspaceSearchResponse,
  WorkspaceSearchRequest,
} from "../../domain/search/workspace-search";
import {
  isSearchFinished,
  isSearchResultBatch,
  SEARCH_BATCH_EVENT,
  SEARCH_FINISHED_EVENT,
} from "../../domain/search/workspace-search";
import { invokeCommand, TauriInvokeError } from "./invoke";
import { isTauri } from "./is-tauri";

export class TauriSearchAdapter implements WorkspaceSearchPort {
  async *search(
    request: WorkspaceSearchRequest,
    signal: AbortSignal,
  ): AsyncIterable<SearchResultBatch> {
    if (!isTauri()) {
      return;
    }

    const queue: SearchResultBatch[] = [];
    const completion: { payload: SearchFinished | null } = { payload: null };
    let finished = false;
    let notify: (() => void) | null = null;

    const wake = (): void => {
      notify?.();
    };

    const unlisteners: UnlistenFn[] = [];
    unlisteners.push(
      await listen<unknown>(SEARCH_BATCH_EVENT, (event) => {
        if (!isSearchResultBatch(event.payload)) {
          return;
        }
        if (event.payload.searchId !== request.searchId) {
          return;
        }
        queue.push(event.payload);
        wake();
      }),
    );
    unlisteners.push(
      await listen<unknown>(SEARCH_FINISHED_EVENT, (event) => {
        if (!isSearchFinished(event.payload)) {
          return;
        }
        if (event.payload.searchId !== request.searchId) {
          return;
        }
        finished = true;
        completion.payload = event.payload;
        wake();
      }),
    );

    const onAbort = (): void => {
      void this.cancelWorkspaceSearch(request.searchId);
      wake();
    };
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      await invokeCommand<StartWorkspaceSearchResponse>("start_workspace_search", {
        request: {
          searchId: request.searchId,
          query: request.query,
          roots: request.roots ? [...request.roots] : null,
          options: {
            useRegex: request.options.useRegex,
            caseSensitive: request.options.caseSensitive,
            wholeWord: request.options.wholeWord,
            pathGlob: request.options.pathGlob,
            includeOversized: request.options.includeOversized,
          },
        },
      });

      while (!signal.aborted) {
        if (queue.length > 0) {
          yield queue.shift() as SearchResultBatch;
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
        yield queue.shift() as SearchResultBatch;
      }

      const finishedState = completion.payload;
      if (finishedState?.error) {
        throw new TauriInvokeError(finishedState.error);
      }
      if (signal.aborted && !finishedState?.cancelled) {
        throw new DOMException("Search aborted", "AbortError");
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      for (const unlisten of unlisteners) {
        unlisten();
      }
    }
  }

  async cancelWorkspaceSearch(searchId: string): Promise<boolean> {
    if (!isTauri()) {
      return false;
    }
    return invokeCommand<boolean>("cancel_workspace_search", { searchId });
  }
}

export const searchAdapter = new TauriSearchAdapter();
