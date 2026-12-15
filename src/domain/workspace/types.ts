export type WorkspaceRootId = string;

export interface WorkspaceRoot {
  readonly id: WorkspaceRootId;
  readonly canonicalPath: string;
  readonly displayName: string;
  readonly authorized: boolean;
}

export interface WorkspaceSession {
  readonly id: string;
  readonly name: string;
  readonly roots: readonly WorkspaceRoot[];
  readonly expandedNodeIds: readonly string[];
  readonly activeRootId: WorkspaceRootId | null;
  readonly searchExclusions: readonly string[];
}

export const DEFAULT_WORKSPACE_ID = "default" as const;
export const WORKSPACE_SCHEMA_VERSION = 1 as const;
