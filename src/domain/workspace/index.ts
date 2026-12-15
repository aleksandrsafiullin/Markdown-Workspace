export type { WorkspaceRoot, WorkspaceRootId, WorkspaceSession } from "./types";
export { DEFAULT_WORKSPACE_ID, WORKSPACE_SCHEMA_VERSION } from "./types";
export type {
  DirectoryListing,
  DirectoryNode,
  DirectoryNodeId,
  ListDirectoryPageRequest,
} from "./directory";
export {
  clampDirectoryPageSize,
  createEmptyDirectoryListing,
  DEFAULT_DIRECTORY_PAGE_SIZE,
  MAX_DIRECTORY_PAGE_SIZE,
  mergeDirectoryListings,
} from "./directory";
export {
  normalizeWorkspacePath,
  isSameWorkspacePath,
  isNestedWorkspacePath,
} from "./path-normalization";
export {
  validateWorkspaceRootAddition,
  type WorkspaceRootConflict,
  type WorkspaceRootValidationResult,
} from "./root-validation";
export {
  createEmptyWorkspaceSession,
  addWorkspaceRoot,
  removeWorkspaceRoot,
  reorderWorkspaceRoots,
  reorderWorkspaceRootsByIds,
  setActiveWorkspaceRoot,
} from "./workspace-session";
