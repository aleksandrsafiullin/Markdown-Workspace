import type {
  WorkspaceFileIndexBatch,
  WorkspaceFileIndexFinished,
  WorkspaceFileIndexRequest,
} from "../../domain/search/quick-open";

export interface QuickOpenPort {
  buildIndex(
    request: WorkspaceFileIndexRequest,
    signal: AbortSignal,
  ): AsyncIterable<WorkspaceFileIndexBatch>;

  cancelWorkspaceFileIndex(indexId: string): Promise<boolean>;
}

export type QuickOpenIndexFinished = WorkspaceFileIndexFinished;
