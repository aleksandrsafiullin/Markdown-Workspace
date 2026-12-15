import type { AppErrorDto } from "../errors/app-error";

export const MAX_SEARCH_RESULTS = 10_000;
export const SEARCH_BATCH_EVENT = "workspace-search://batch";
export const SEARCH_FINISHED_EVENT = "workspace-search://finished";

export interface WorkspaceSearchOptions {
  readonly useRegex: boolean;
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly pathGlob: string | null;
  readonly includeOversized: boolean;
}

export interface WorkspaceSearchRequest {
  readonly searchId: string;
  readonly query: string;
  readonly roots: readonly string[] | null;
  readonly options: WorkspaceSearchOptions;
}

export interface SearchMatch {
  readonly path: string;
  readonly rootRelativePath: string;
  readonly rootId: string;
  readonly lineNumber: number;
  readonly column: number;
  readonly matchText: string;
  readonly lineText: string;
  readonly contextBefore: readonly string[];
  readonly contextAfter: readonly string[];
}

export interface SearchResultBatch {
  readonly searchId: string;
  readonly matches: readonly SearchMatch[];
  readonly resultsSoFar: number;
  readonly truncated: boolean;
}

export interface SearchFinished {
  readonly searchId: string;
  readonly totalMatches: number;
  readonly truncated: boolean;
  readonly cancelled: boolean;
  readonly filesSearched: number;
  readonly filesSkipped: number;
  readonly error?: AppErrorDto;
}

export interface StartWorkspaceSearchResponse {
  readonly searchId: string;
  readonly started: boolean;
}

export function createDefaultWorkspaceSearchOptions(): WorkspaceSearchOptions {
  return {
    useRegex: false,
    caseSensitive: false,
    wholeWord: false,
    pathGlob: null,
    includeOversized: false,
  };
}

export function createWorkspaceSearchRequest(
  searchId: string,
  query: string,
  options: WorkspaceSearchOptions = createDefaultWorkspaceSearchOptions(),
  roots: readonly string[] | null = null,
): WorkspaceSearchRequest {
  return {
    searchId,
    query,
    roots,
    options,
  };
}

export function isSearchResultBatch(value: unknown): value is SearchResultBatch {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.searchId === "string" &&
    Array.isArray(record.matches) &&
    typeof record.resultsSoFar === "number" &&
    typeof record.truncated === "boolean"
  );
}

export function isSearchFinished(value: unknown): value is SearchFinished {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.searchId === "string" &&
    typeof record.totalMatches === "number" &&
    typeof record.truncated === "boolean" &&
    typeof record.cancelled === "boolean" &&
    typeof record.filesSearched === "number" &&
    typeof record.filesSkipped === "number"
  );
}
