import type { WorkspacePort } from "../../application/ports/workspace-port";
import type { WorkspaceRoot, WorkspaceSession } from "../../domain/workspace/types";
import {
  addWorkspaceRoot,
  createEmptyWorkspaceSession,
  removeWorkspaceRoot,
  reorderWorkspaceRootsByIds,
} from "../../domain/workspace/workspace-session";
import { isWebFsPath, webFsBasename } from "./web-fs-path";
import { webFsHandleStore, type WebFsHandleStore } from "./web-fs-handle-store";

export interface BrowserWorkspaceAdapterOptions {
  readonly handleStore?: WebFsHandleStore;
}

/**
 * In-memory workspace session for web preview.
 * Roots are session-only (`restore()` always empty); handles live in {@link webFsHandleStore}.
 */
export class BrowserWorkspaceAdapter implements WorkspacePort {
  private session: WorkspaceSession = createEmptyWorkspaceSession();
  private readonly handleStore: WebFsHandleStore;

  constructor(options: BrowserWorkspaceAdapterOptions = {}) {
    this.handleStore = options.handleStore ?? webFsHandleStore;
  }

  async restore(): Promise<WorkspaceSession> {
    this.session = createEmptyWorkspaceSession();
    return this.session;
  }

  async listRoots(): Promise<WorkspaceSession> {
    return this.session;
  }

  async addRoot(path: string, rootId: string): Promise<WorkspaceSession> {
    const fromStore = isWebFsPath(path)
      ? this.handleStore.getRootDisplayName(path)
      : undefined;
    const displayName = fromStore || webFsBasename(path) || path;
    const root: WorkspaceRoot = {
      id: rootId,
      canonicalPath: path,
      displayName,
      authorized: true,
    };
    this.session = addWorkspaceRoot(this.session, root);
    return this.session;
  }

  async removeRoot(rootId: string): Promise<WorkspaceSession> {
    const root = this.session.roots.find((entry) => entry.id === rootId);
    this.session = removeWorkspaceRoot(this.session, rootId);
    if (root && isWebFsPath(root.canonicalPath)) {
      this.handleStore.removeRoot(root.canonicalPath);
    }
    return this.session;
  }

  async reorderRoots(orderedRootIds: readonly string[]): Promise<WorkspaceSession> {
    this.session = reorderWorkspaceRootsByIds(this.session, orderedRootIds);
    return this.session;
  }
}

export const browserWorkspaceAdapter = new BrowserWorkspaceAdapter();
