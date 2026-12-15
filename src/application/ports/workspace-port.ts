import type { WorkspaceSession } from "../../domain/workspace/types";

export interface WorkspacePort {
  restore(): Promise<WorkspaceSession>;
  listRoots(): Promise<WorkspaceSession>;
  /** Browser-only path/handle registration. Desktop must use native selection. */
  addRoot?(path: string, rootId: string): Promise<WorkspaceSession>;
  addRootFromDialog?(rootId: string): Promise<WorkspaceSession>;
  confirmTrustedFolder?(grantId: string, rootId: string): Promise<WorkspaceSession>;
  removeRoot(rootId: string): Promise<WorkspaceSession>;
  reorderRoots(orderedRootIds: readonly string[]): Promise<WorkspaceSession>;
}
