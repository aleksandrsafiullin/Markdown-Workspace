import { describe, expect, it, vi } from "vitest";
import type { WorkspaceSearchPort } from "../../application/ports/search-port";
import { SearchService } from "./search-service";
import type {
  SearchResultBatch,
  WorkspaceSearchRequest,
} from "../../domain/search/workspace-search";

class FakeSearchPort implements WorkspaceSearchPort {
  readonly searches: WorkspaceSearchRequest[] = [];
  readonly cancelled: string[] = [];
  private readonly batchesBySearchId = new Map<string, SearchResultBatch[]>();

  queueBatches(searchId: string, batches: SearchResultBatch[]): void {
    this.batchesBySearchId.set(searchId, batches);
  }

  async *search(
    request: WorkspaceSearchRequest,
    signal: AbortSignal,
  ): AsyncIterable<SearchResultBatch> {
    this.searches.push(request);
    const batches = this.batchesBySearchId.get(request.searchId) ?? [];
    for (const batch of batches) {
      if (signal.aborted) {
        return;
      }
      yield batch;
    }
  }

  async cancelWorkspaceSearch(searchId: string): Promise<boolean> {
    this.cancelled.push(searchId);
    return true;
  }
}

describe("SearchService", () => {
  it("streams batches for the active search", async () => {
    const port = new FakeSearchPort();
    const service = new SearchService(port);
    const searchId = "00000000-0000-4000-8000-000000000001";
    port.queueBatches(searchId, [
      {
        searchId,
        matches: [],
        resultsSoFar: 0,
        truncated: false,
      },
    ]);

    const randomUuid = vi.spyOn(crypto, "randomUUID").mockReturnValue(searchId);

    const batches: SearchResultBatch[] = [];
    for await (const batch of service.searchWorkspace({ query: "needle" })) {
      batches.push(batch);
    }

    randomUuid.mockRestore();
    expect(port.searches).toHaveLength(1);
    expect(port.searches[0]?.query).toBe("needle");
    expect(batches).toHaveLength(1);
  });

  it("cancels the active native search", async () => {
    const port = new FakeSearchPort();
    const service = new SearchService(port);
    const searchId = "00000000-0000-4000-8000-000000000099";
    const randomUuid = vi.spyOn(crypto, "randomUUID").mockReturnValue(searchId);

    const pending = service.searchWorkspace({ query: "needle" });
    const iterator = pending[Symbol.asyncIterator]();
    service.cancelActiveSearch();
    await iterator.next();

    randomUuid.mockRestore();
    expect(port.cancelled).toContain(searchId);
  });

  it("ignores stale batches after a newer search starts", async () => {
    const port = new FakeSearchPort();
    const service = new SearchService(port);

    const firstId = "00000000-0000-4000-8000-000000000010";
    const secondId = "00000000-0000-4000-8000-000000000020";
    let call = 0;
    const randomUuid = vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
      call += 1;
      return call === 1 ? firstId : secondId;
    });

    port.queueBatches(firstId, [
      {
        searchId: firstId,
        matches: [],
        resultsSoFar: 1,
        truncated: false,
      },
    ]);
    port.queueBatches(secondId, [
      {
        searchId: secondId,
        matches: [],
        resultsSoFar: 2,
        truncated: false,
      },
    ]);

    const first = service.searchWorkspace({ query: "one" });
    service.searchWorkspace({ query: "two" });
    const batches: SearchResultBatch[] = [];
    for await (const batch of first) {
      batches.push(batch);
    }

    randomUuid.mockRestore();
    expect(port.cancelled).toContain(firstId);
    expect(batches).toHaveLength(0);
  });
});
