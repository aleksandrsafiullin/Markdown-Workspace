import type { WorkspaceSearchPort } from "../ports/search-port";
import type {
  SearchResultBatch,
  WorkspaceSearchOptions,
} from "../../domain/search/workspace-search";
import {
  createDefaultWorkspaceSearchOptions,
  createWorkspaceSearchRequest,
} from "../../domain/search/workspace-search";

export interface WorkspaceSearchQuery {
  readonly query: string;
  readonly roots?: readonly string[] | null;
  readonly options?: WorkspaceSearchOptions;
}

export class SearchService {
  private generation = 0;
  private activeSearchId: string | null = null;
  private activeAbort: AbortController | null = null;

  constructor(private readonly port: WorkspaceSearchPort) {}

  searchWorkspace(
    query: WorkspaceSearchQuery,
    externalSignal?: AbortSignal,
  ): AsyncIterable<SearchResultBatch> {
    this.cancelPreviousSearch();
    const generation = ++this.generation;
    const searchId = createSearchId();
    const abortController = new AbortController();
    this.activeSearchId = searchId;
    this.activeAbort = abortController;

    if (externalSignal) {
      if (externalSignal.aborted) {
        abortController.abort();
      } else {
        externalSignal.addEventListener("abort", () => abortController.abort(), {
          once: true,
        });
      }
    }

    const request = createWorkspaceSearchRequest(
      searchId,
      query.query,
      query.options ?? createDefaultWorkspaceSearchOptions(),
      query.roots ?? null,
    );

    const port = this.port;

    return this.createSearchIterator(
      generation,
      searchId,
      request,
      abortController,
      port,
    );
  }

  private async *createSearchIterator(
    generation: number,
    searchId: string,
    request: ReturnType<typeof createWorkspaceSearchRequest>,
    abortController: AbortController,
    port: WorkspaceSearchPort,
  ): AsyncIterable<SearchResultBatch> {
    try {
      for await (const batch of port.search(request, abortController.signal)) {
        if (generation !== this.generation) {
          return;
        }
        if (batch.searchId !== searchId) {
          continue;
        }
        yield batch;
      }
    } finally {
      this.clearActiveSearchIfCurrent(searchId);
    }
  }

  private clearActiveSearchIfCurrent(searchId: string): void {
    if (this.activeSearchId === searchId) {
      this.activeSearchId = null;
      this.activeAbort = null;
    }
  }

  cancelActiveSearch(): void {
    this.generation += 1;
    this.cancelPreviousSearch();
  }

  private cancelPreviousSearch(): void {
    const searchId = this.activeSearchId;
    this.activeAbort?.abort();
    if (searchId) {
      void this.port.cancelWorkspaceSearch(searchId);
    }
    this.activeSearchId = null;
    this.activeAbort = null;
  }

  getActiveSearchId(): string | null {
    return this.activeSearchId;
  }
}

function createSearchId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `search-${Date.now()}`;
}

export function createSearchService(port: WorkspaceSearchPort): SearchService {
  return new SearchService(port);
}
