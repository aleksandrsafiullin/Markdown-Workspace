import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceSearchPort } from "../ports/search-port";
import { SearchService } from "./search-service";
import { SEARCH_DEBOUNCE_MS, useWorkspaceSearch } from "./use-workspace-search";
import type {
  SearchResultBatch,
  WorkspaceSearchRequest,
} from "../../domain/search/workspace-search";

class FakeSearchPort implements WorkspaceSearchPort {
  readonly searches: WorkspaceSearchRequest[] = [];
  readonly cancelled: string[] = [];
  private readonly batchesBySearchId = new Map<string, SearchResultBatch[]>();

  reset(): void {
    this.searches.length = 0;
    this.cancelled.length = 0;
    this.batchesBySearchId.clear();
  }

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

describe("useWorkspaceSearch", () => {
  const roots = ["/workspace"] as const;
  const port = new FakeSearchPort();
  const service = new SearchService(port);
  let randomUuid: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    port.reset();
    randomUuid = vi.spyOn(crypto, "randomUUID");
  });

  afterEach(() => {
    randomUuid.mockRestore();
    vi.useRealTimers();
  });

  it("ignores stale batches after a newer search starts", async () => {
    const firstId = "00000000-0000-4000-8000-000000000010";
    const secondId = "00000000-0000-4000-8000-000000000020";
    let call = 0;
    randomUuid.mockImplementation(() => {
      call += 1;
      return call === 1 ? firstId : secondId;
    });

    port.queueBatches(firstId, [
      {
        searchId: firstId,
        matches: [
          {
            path: "/workspace/stale.md",
            rootRelativePath: "stale.md",
            rootId: "root-a",
            lineNumber: 1,
            column: 1,
            matchText: "stale",
            lineText: "stale",
            contextBefore: [],
            contextAfter: [],
          },
        ],
        resultsSoFar: 1,
        truncated: false,
      },
    ]);
    port.queueBatches(secondId, [
      {
        searchId: secondId,
        matches: [
          {
            path: "/workspace/fresh.md",
            rootRelativePath: "fresh.md",
            rootId: "root-a",
            lineNumber: 2,
            column: 1,
            matchText: "fresh",
            lineText: "fresh",
            contextBefore: [],
            contextAfter: [],
          },
        ],
        resultsSoFar: 1,
        truncated: false,
      },
    ]);

    const { result } = renderHook(() => useWorkspaceSearch(roots, service));

    act(() => {
      result.current.setQuery("one");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    act(() => {
      result.current.setQuery("two");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    expect(result.current.status).toBe("done");
    expect(result.current.matchCount).toBe(1);
    expect(result.current.rows[0]?.match.rootRelativePath).toBe("fresh.md");
  });
});
