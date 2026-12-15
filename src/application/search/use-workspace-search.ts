import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppErrorDto } from "../../domain/errors/app-error";
import {
  buildSearchResultRows,
  type SearchResultRow,
} from "../../domain/search/search-result-rows";
import type {
  SearchMatch,
  WorkspaceSearchOptions,
} from "../../domain/search/workspace-search";
import {
  createDefaultWorkspaceSearchOptions,
  MAX_SEARCH_RESULTS,
} from "../../domain/search/workspace-search";
import { searchService, type SearchService } from "./search-store";

export const SEARCH_DEBOUNCE_MS = 300 as const;

export type WorkspaceSearchStatus = "idle" | "loading" | "done" | "error";

export interface WorkspaceSearchState {
  readonly query: string;
  readonly options: WorkspaceSearchOptions;
  readonly status: WorkspaceSearchStatus;
  readonly rows: readonly SearchResultRow[];
  readonly matchCount: number;
  readonly truncated: boolean;
  readonly error: AppErrorDto | null;
  readonly focusedIndex: number;
}

export interface UseWorkspaceSearchResult extends WorkspaceSearchState {
  readonly setQuery: (query: string) => void;
  readonly setOptions: (options: WorkspaceSearchOptions) => void;
  readonly toggleOption: (
    key: keyof Pick<WorkspaceSearchOptions, "caseSensitive" | "wholeWord" | "useRegex">,
  ) => void;
  readonly setPathGlob: (pathGlob: string) => void;
  readonly cancelSearch: () => void;
  readonly setFocusedIndex: (index: number) => void;
  readonly moveFocus: (delta: number) => void;
}

function normalizePathGlob(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function useWorkspaceSearch(
  roots: readonly string[] | null,
  service: SearchService = searchService,
): UseWorkspaceSearchResult {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<WorkspaceSearchOptions>(
    createDefaultWorkspaceSearchOptions(),
  );
  const [status, setStatus] = useState<WorkspaceSearchStatus>("idle");
  const [matches, setMatches] = useState<SearchMatch[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<AppErrorDto | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const generationRef = useRef(0);

  const rows = useMemo(() => buildSearchResultRows(matches), [matches]);
  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const visibleRows = hasQuery ? rows : [];
  const visibleStatus: WorkspaceSearchStatus = hasQuery ? status : "idle";
  const visibleTruncated = hasQuery ? truncated : false;
  const visibleError = hasQuery ? error : null;

  const resolvedFocusedIndex = useMemo(() => {
    if (!hasQuery || visibleRows.length === 0) {
      return -1;
    }
    if (focusedIndex < 0) {
      return -1;
    }
    return Math.min(focusedIndex, visibleRows.length - 1);
  }, [focusedIndex, hasQuery, visibleRows.length]);

  const cancelSearch = useCallback(() => {
    generationRef.current += 1;
    service.cancelActiveSearch();
    setStatus("idle");
    setMatches([]);
    setTruncated(false);
    setError(null);
    setFocusedIndex(-1);
  }, [service]);

  const toggleOption = useCallback(
    (
      key: keyof Pick<
        WorkspaceSearchOptions,
        "caseSensitive" | "wholeWord" | "useRegex"
      >,
    ) => {
      setOptions((current) => ({
        ...current,
        [key]: !current[key],
      }));
    },
    [],
  );

  const setPathGlob = useCallback((pathGlob: string) => {
    setOptions((current) => ({
      ...current,
      pathGlob: normalizePathGlob(pathGlob),
    }));
  }, []);

  const moveFocus = useCallback(
    (delta: number) => {
      if (visibleRows.length === 0) {
        setFocusedIndex(-1);
        return;
      }
      setFocusedIndex((current) => {
        const start = current < 0 ? (delta > 0 ? -1 : visibleRows.length) : current;
        const next = Math.min(Math.max(0, start + delta), visibleRows.length - 1);
        return next;
      });
    },
    [visibleRows.length],
  );

  useEffect(() => {
    if (!hasQuery) {
      generationRef.current += 1;
      service.cancelActiveSearch();
      return;
    }

    const generation = ++generationRef.current;
    const abortController = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        setStatus("loading");
        setMatches([]);
        setTruncated(false);
        setError(null);
        setFocusedIndex(-1);

        try {
          for await (const batch of service.searchWorkspace(
            { query: trimmedQuery, options, roots },
            abortController.signal,
          )) {
            if (generation !== generationRef.current) {
              return;
            }
            setMatches((current) => [...current, ...batch.matches]);
            if (batch.truncated) {
              setTruncated(true);
            }
          }
          if (generation === generationRef.current) {
            setStatus("done");
          }
        } catch (caught) {
          if (generation !== generationRef.current || abortController.signal.aborted) {
            return;
          }
          const dto =
            typeof caught === "object" &&
            caught !== null &&
            "dto" in caught &&
            typeof (caught as { dto?: AppErrorDto }).dto === "object"
              ? (caught as { dto: AppErrorDto }).dto
              : {
                  code: "SEARCH_FAILED" as const,
                  messageKey: "shell.search.error",
                  retryable: true,
                };
          setError(dto);
          setStatus("error");
        }
      })();
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      abortController.abort();
      if (generation === generationRef.current) {
        service.cancelActiveSearch();
      }
    };
  }, [hasQuery, options, roots, service, trimmedQuery]);

  return {
    query,
    options,
    status: visibleStatus,
    rows: visibleRows,
    matchCount: visibleRows.length,
    truncated: visibleTruncated,
    error: visibleError,
    focusedIndex: resolvedFocusedIndex,
    setQuery,
    setOptions,
    toggleOption,
    setPathGlob,
    cancelSearch,
    setFocusedIndex,
    moveFocus,
  };
}

export function formatSearchTruncationMessage(matchCount: number): string {
  return String(Math.min(matchCount, MAX_SEARCH_RESULTS));
}
