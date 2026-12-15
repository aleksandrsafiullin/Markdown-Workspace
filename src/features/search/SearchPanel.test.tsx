import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceSearchPort } from "../../application/ports/search-port";
import { SearchService } from "../../application/search/search-service";
import { SEARCH_DEBOUNCE_MS } from "../../application/search/use-workspace-search";
import { EMPTY_DOCUMENT_COLLECTION } from "../../domain/document/document-collection";
import { SEARCH_RESULT_ROW_HEIGHT_PX } from "../../domain/search/search-result-rows";
import type {
  SearchResultBatch,
  WorkspaceSearchRequest,
} from "../../domain/search/workspace-search";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { SearchPanel } from "./SearchPanel";

const VIRTUALIZATION_THRESHOLD = 40;

const { navigateTo } = vi.hoisted(() => ({
  navigateTo: vi.fn().mockResolvedValue(undefined),
}));

const virtualizerApi = {
  scrollToIndex: vi.fn(),
  getTotalSize: () => 0,
  getVirtualItems: () =>
    [] as Array<{
      index: number;
      start: number;
      size: number;
      key: number;
    }>,
};

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => {
    const visibleCount =
      count > VIRTUALIZATION_THRESHOLD ? VIRTUALIZATION_THRESHOLD : count;
    virtualizerApi.getTotalSize = () => count * SEARCH_RESULT_ROW_HEIGHT_PX;
    virtualizerApi.getVirtualItems = () =>
      Array.from({ length: visibleCount }, (_, index) => ({
        index,
        start: index * SEARCH_RESULT_ROW_HEIGHT_PX,
        size: SEARCH_RESULT_ROW_HEIGHT_PX,
        key: index,
      }));
    return virtualizerApi;
  },
}));

class FakeSearchPort implements WorkspaceSearchPort {
  private readonly batchesBySearchId = new Map<string, SearchResultBatch[]>();

  reset(): void {
    this.batchesBySearchId.clear();
  }

  queueBatches(searchId: string, batches: SearchResultBatch[]): void {
    this.batchesBySearchId.set(searchId, batches);
  }

  async *search(
    request: WorkspaceSearchRequest,
    signal: AbortSignal,
  ): AsyncIterable<SearchResultBatch> {
    const batches = this.batchesBySearchId.get(request.searchId) ?? [];
    for (const batch of batches) {
      if (signal.aborted) {
        return;
      }
      yield batch;
    }
  }

  async cancelWorkspaceSearch(): Promise<boolean> {
    return true;
  }
}

const openPath = vi.fn().mockResolvedValue(undefined);

vi.mock("../../application/documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection: EMPTY_DOCUMENT_COLLECTION,
      openPath,
    }),
}));

vi.mock("../../application/navigation/navigation-history-store", () => ({
  navigationHistoryService: {
    navigateTo,
  },
}));

const mockWorkspaceState = {
  session: {
    ...createEmptyWorkspaceSession(),
    roots: [
      {
        id: "root-a",
        canonicalPath: "/workspace",
        displayName: "Workspace",
        authorized: true,
      },
    ],
  },
};

vi.mock("../../application/workspace/workspace-store", () => ({
  useWorkspaceStore: (selector: (state: typeof mockWorkspaceState) => unknown) =>
    selector(mockWorkspaceState),
}));

async function renderSearchPanel(service: SearchService) {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <SearchPanel searchServiceOverride={service} />
    </I18nextProvider>,
  );
}

describe("SearchPanel", () => {
  const port = new FakeSearchPort();
  const service = new SearchService(port);
  let randomUuid: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    openPath.mockClear();
    navigateTo.mockClear();
    port.reset();
    virtualizerApi.scrollToIndex.mockClear();
    randomUuid = vi.spyOn(crypto, "randomUUID");
  });

  afterEach(() => {
    cleanup();
    randomUuid.mockRestore();
    vi.useRealTimers();
  });

  it("wraps focus from the last control to the first on Tab", async () => {
    await renderSearchPanel(service);

    const query = screen.getByRole("searchbox", { name: "Search query" });
    const glob = screen.getByRole("textbox", { name: "File pattern" });

    glob.focus();
    fireEvent.keyDown(glob, { key: "Tab", code: "Tab" });
    expect(document.activeElement).toBe(query);
  });

  it("toggles search options via pressed buttons", async () => {
    await renderSearchPanel(service);

    const matchCase = screen.getByRole("button", { name: "Match case" });
    const wholeWord = screen.getByRole("button", { name: "Whole word" });
    const regex = screen.getByRole("button", { name: "Regex" });

    expect(matchCase.getAttribute("aria-pressed")).toBe("false");
    expect(wholeWord.getAttribute("aria-pressed")).toBe("false");
    expect(regex.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(matchCase);
    fireEvent.click(wholeWord);
    fireEvent.click(regex);

    expect(matchCase.getAttribute("aria-pressed")).toBe("true");
    expect(wholeWord.getAttribute("aria-pressed")).toBe("true");
    expect(regex.getAttribute("aria-pressed")).toBe("true");
  });

  it("opens a result on Enter after keyboard navigation", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const searchId = "00000000-0000-4000-8000-000000000001";
    randomUuid.mockReturnValue(searchId);
    port.queueBatches(searchId, [
      {
        searchId,
        matches: [
          {
            path: "/workspace/readme.md",
            rootRelativePath: "readme.md",
            rootId: "root-a",
            lineNumber: 4,
            column: 3,
            matchText: "needle",
            lineText: "a needle here",
            contextBefore: [],
            contextAfter: [],
          },
        ],
        resultsSoFar: 1,
        truncated: false,
      },
    ]);

    await renderSearchPanel(service);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search query" }), {
      target: { value: "needle" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    const results = screen.getByRole("listbox", { name: "Search results" });
    results.focus();
    fireEvent.keyDown(results, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(results, { key: "Enter", code: "Enter" });
    await act(async () => {
      await Promise.resolve();
    });

    expect(navigateTo).toHaveBeenCalledWith({
      path: "/workspace/readme.md",
      line: 4,
      column: 3,
      matchLength: "needle".length,
      source: "search",
    });
    expect(openPath).not.toHaveBeenCalled();
  });

  it("ignores stale search results when a newer query is issued", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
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

    await renderSearchPanel(service);
    const query = screen.getByRole("searchbox", { name: "Search query" });
    fireEvent.change(query, { target: { value: "one" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });
    fireEvent.change(query, { target: { value: "two" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    expect(screen.getByText(/fresh\.md/)).toBeTruthy();
    expect(screen.queryByText(/stale\.md/)).toBeNull();
  });
});
