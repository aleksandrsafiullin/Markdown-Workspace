import type { WorkspacePort } from "../ports/workspace-port";
import type { DialogPort } from "../ports/dialog-port";
import type { BrowserDirectoryPickerPort } from "../ports/browser-directory-picker-port";
import type { FileWatchService } from "../watch/file-watch-service";
import type { WorkspaceRootId, WorkspaceSession } from "../../domain/workspace/types";
import type { WorkspaceRootConflict } from "../../domain/workspace/root-validation";
import {
  createEmptyWorkspaceSession,
  setExpandedNodeIds,
  toggleExpandedNode,
} from "../../domain/workspace/workspace-session";
import { validateWorkspaceRootAddition } from "../../domain/workspace/root-validation";
import { isWebFsPath } from "../../infrastructure/browser/web-fs-path";
import { webFsHandleStore } from "../../infrastructure/browser/web-fs-handle-store";

export type WorkspaceServiceListener = (session: WorkspaceSession) => void;

export interface WorkspaceServiceOptions {
  readonly workspace: WorkspacePort;
  readonly dialogs: DialogPort;
  readonly fileWatch?: FileWatchService;
  /** Web-only: when set, Add folder uses the browser directory picker. */
  readonly browserDirectoryPicker?: BrowserDirectoryPickerPort;
}

export class WorkspaceRootConflictError extends Error {
  readonly conflict: WorkspaceRootConflict;
  readonly messageKey: string;

  constructor(conflict: WorkspaceRootConflict) {
    const key = conflictMessageKey(conflict);
    super(key);
    this.name = "WorkspaceRootConflictError";
    this.conflict = conflict;
    this.messageKey = key;
  }
}

/** Maps browser NotAllowedError / SecurityError to a stable toast key. */
export class WebDirectoryPermissionError extends Error {
  readonly messageKey = "errors.permissionDenied";

  constructor() {
    super("errors.permissionDenied");
    this.name = "WebDirectoryPermissionError";
  }
}

function createWorkspaceRootId(): WorkspaceRootId {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `root-${Date.now()}`;
}

function conflictMessageKey(conflict: WorkspaceRootConflict): string {
  return conflict === "duplicate"
    ? "errors.workspaceDuplicateRoot"
    : "errors.workspaceNestedRoot";
}

function isPermissionDeniedError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    (error.name === "NotAllowedError" || error.name === "SecurityError")
  );
}

export class WorkspaceService {
  private session: WorkspaceSession = createEmptyWorkspaceSession();
  private readonly listeners = new Set<WorkspaceServiceListener>();

  constructor(private readonly options: WorkspaceServiceOptions) {}

  subscribe(listener: WorkspaceServiceListener): () => void {
    this.listeners.add(listener);
    listener(this.session);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSession(): WorkspaceSession {
    return this.session;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.session);
    }
  }

  async restore(): Promise<void> {
    this.session = await this.options.workspace.restore();
    this.emit();
  }

  async addRootFromDialog(): Promise<void> {
    const picker = this.options.browserDirectoryPicker;
    if (picker) {
      let picked;
      try {
        picked = await picker.pickDirectory();
      } catch (error) {
        if (isPermissionDeniedError(error)) {
          throw new WebDirectoryPermissionError();
        }
        throw error;
      }
      if (!picked) {
        return;
      }
      const rootId = createWorkspaceRootId();
      const rootPath = webFsHandleStore.registerPickedDirectory(picked, rootId);
      try {
        await this.addRoot(rootPath, rootId);
      } catch (error) {
        // WF-02 carry-over: do not leave an orphan handle-store root on add failure.
        webFsHandleStore.removeRoot(rootPath);
        throw error;
      }
      return;
    }

    if (this.options.workspace.addRootFromDialog) {
      const rootId = createWorkspaceRootId();
      this.session = await this.options.workspace.addRootFromDialog(rootId);
      this.emit();
      return;
    }
    const paths = await this.options.dialogs.openFolder();
    if (!paths || paths.length === 0) return;
    await this.addRoot(paths[0]);
  }

  async addRoot(path: string, rootId?: WorkspaceRootId): Promise<void> {
    const validation = validateWorkspaceRootAddition(this.session, path);
    if (!validation.ok) {
      throw new WorkspaceRootConflictError(validation.conflict ?? "duplicate");
    }
    const id = rootId ?? createWorkspaceRootId();
    if (!this.options.workspace.addRoot) {
      throw new Error("Desktop workspace roots require native selection");
    }
    this.session = await this.options.workspace.addRoot(path, id);
    this.emit();
  }

  async confirmTrustedFolder(grantId: string, displayName?: string): Promise<void> {
    void displayName;
    if (!this.options.workspace.confirmTrustedFolder) {
      throw new Error("Trusted workspace grants require the desktop adapter");
    }
    const rootId = createWorkspaceRootId();
    this.session = await this.options.workspace.confirmTrustedFolder(grantId, rootId);
    this.emit();
  }

  conflictMessageKey(conflict: WorkspaceRootConflict): string {
    return conflictMessageKey(conflict);
  }

  async removeRoot(rootId: WorkspaceRootId): Promise<void> {
    const root = this.session.roots.find((entry) => entry.id === rootId);
    const canonicalRootPath = root?.canonicalPath;
    this.session = await this.options.workspace.removeRoot(rootId);
    // Desktop: stop watchers. Web: BrowserWorkspaceAdapter already clears handle store.
    if (
      canonicalRootPath &&
      this.options.fileWatch &&
      !isWebFsPath(canonicalRootPath)
    ) {
      await this.options.fileWatch.stopSubscriptionsForRoot(canonicalRootPath);
    }
    this.emit();
  }

  async reorderRoots(orderedRootIds: readonly WorkspaceRootId[]): Promise<void> {
    this.session = await this.options.workspace.reorderRoots(orderedRootIds);
    this.emit();
  }

  toggleNodeExpanded(nodeId: string): void {
    this.session = toggleExpandedNode(this.session, nodeId);
    this.emit();
  }

  setExpandedNodeIds(expandedNodeIds: readonly string[]): void {
    this.session = setExpandedNodeIds(this.session, expandedNodeIds);
    this.emit();
  }
}
