export type DirectoryNodeId = string;

export interface DirectoryNode {
  readonly id: DirectoryNodeId;
  readonly name: string;
  readonly isDir: boolean;
  readonly isSymlink?: boolean;
  readonly sizeBytes?: number;
  readonly modifiedUnixMs?: number;
}

export interface DirectoryListing {
  readonly nodes: readonly DirectoryNode[];
  readonly nextCursor: string | null;
  readonly cancelled: boolean;
}

export interface ListDirectoryPageRequest {
  readonly path: string;
  readonly cursor?: string | null;
  readonly pageSize?: number;
  readonly operationId?: string | null;
  readonly showHidden?: boolean;
}

export const DEFAULT_DIRECTORY_PAGE_SIZE = 200 as const;
export const MAX_DIRECTORY_PAGE_SIZE = 1_000 as const;

export function clampDirectoryPageSize(pageSize: number | undefined): number {
  const requested = pageSize ?? DEFAULT_DIRECTORY_PAGE_SIZE;
  return Math.min(Math.max(requested, 1), MAX_DIRECTORY_PAGE_SIZE);
}

export function mergeDirectoryListings(
  previous: DirectoryListing,
  next: DirectoryListing,
): DirectoryListing {
  return {
    nodes: [...previous.nodes, ...next.nodes],
    nextCursor: next.nextCursor,
    cancelled: next.cancelled,
  };
}

export function createEmptyDirectoryListing(): DirectoryListing {
  return {
    nodes: [],
    nextCursor: null,
    cancelled: false,
  };
}
