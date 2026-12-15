import { describe, expect, it } from "vitest";
import {
  createDefaultWorkspaceSearchOptions,
  createWorkspaceSearchRequest,
  isSearchFinished,
  isSearchResultBatch,
  MAX_SEARCH_RESULTS,
} from "./workspace-search";

describe("workspace-search domain", () => {
  it("creates default search options", () => {
    expect(createDefaultWorkspaceSearchOptions()).toEqual({
      useRegex: false,
      caseSensitive: false,
      wholeWord: false,
      pathGlob: null,
      includeOversized: false,
    });
  });

  it("builds a typed search request", () => {
    const request = createWorkspaceSearchRequest("search-1", "needle");
    expect(request.searchId).toBe("search-1");
    expect(request.query).toBe("needle");
    expect(request.roots).toBeNull();
  });

  it("validates search batch payloads", () => {
    expect(
      isSearchResultBatch({
        searchId: "s1",
        matches: [],
        resultsSoFar: 0,
        truncated: false,
      }),
    ).toBe(true);
    expect(isSearchResultBatch({ searchId: "s1" })).toBe(false);
  });

  it("validates search finished payloads", () => {
    expect(
      isSearchFinished({
        searchId: "s1",
        totalMatches: 0,
        truncated: false,
        cancelled: false,
        filesSearched: 0,
        filesSkipped: 0,
      }),
    ).toBe(true);
    expect(isSearchFinished(null)).toBe(false);
  });

  it("documents the search result cap", () => {
    expect(MAX_SEARCH_RESULTS).toBe(10_000);
  });
});
