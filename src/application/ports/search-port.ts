import type {
  SearchResultBatch,
  WorkspaceSearchRequest,
} from "../../domain/search/workspace-search";

export interface WorkspaceSearchPort {
  search(
    request: WorkspaceSearchRequest,
    signal: AbortSignal,
  ): AsyncIterable<SearchResultBatch>;
  cancelWorkspaceSearch(searchId: string): Promise<boolean>;
}
