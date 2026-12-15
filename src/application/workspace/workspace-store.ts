import { create } from "zustand";
import { closeCoordinator, documentService } from "../documents/document-store";
import {
  WorkspaceRootConflictError,
  WorkspaceService,
} from "../workspace/workspace-service";
import { FileOperationsService } from "../workspace/file-operations-service";
import { createFileWatchService } from "../watch/file-watch-service";
import { WorkspaceRootWatchCoordinator } from "./workspace-root-watch";
import type { WorkspaceRootId, WorkspaceSession } from "../../domain/workspace/types";
import { dialogAdapter } from "../../infrastructure/tauri/dialog-adapter";
import { fileOperationsAdapter } from "../../infrastructure/tauri/file-operations-adapter";
import { fileWatchAdapter } from "../../infrastructure/tauri/file-watch-adapter";
import { workspaceAdapter } from "../../infrastructure/tauri/workspace-adapter";
import { browserDirectoryPickerAdapter } from "../../infrastructure/browser/browser-directory-picker-adapter";
import { BrowserWorkspaceAdapter } from "../../infrastructure/browser/browser-workspace-adapter";
import { isWebFsPath } from "../../infrastructure/browser/web-fs-path";
import { webFsHandleStore } from "../../infrastructure/browser/web-fs-handle-store";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import { i18n } from "../../infrastructure/localization/init-i18n";
import { notifyInvokeError } from "../notifications/notify-invoke-error";

const fileWatchService = createFileWatchService(fileWatchAdapter);
const workspaceRootWatch = new WorkspaceRootWatchCoordinator(fileWatchService);

function syncWorkspaceRootWatch(session: WorkspaceSession): void {
  // Browser/web FS: watchRoots is a no-op on the adapter; skip desktop root watch.
  const roots = session.roots
    .filter((root) => root.authorized && !isWebFsPath(root.canonicalPath))
    .map((root) => root.canonicalPath);
  void workspaceRootWatch.syncRoots(isTauri() ? roots : []);
}

const webWorkspaceAdapter = new BrowserWorkspaceAdapter({
  handleStore: webFsHandleStore,
});

const workspaceService = new WorkspaceService({
  workspace: isTauri() ? workspaceAdapter : webWorkspaceAdapter,
  dialogs: dialogAdapter,
  fileWatch: fileWatchService,
  ...(isTauri()
    ? {}
    : {
        browserDirectoryPicker: browserDirectoryPickerAdapter,
      }),
});

const fileOperationsService = new FileOperationsService(
  fileOperationsAdapter,
  documentService,
  closeCoordinator,
);

export interface WorkspaceStoreState {
  readonly session: WorkspaceSession;
  readonly initialized: boolean;
  readonly initialize: () => Promise<void>;
  readonly addFolder: () => Promise<void>;
  readonly removeRoot: (rootId: WorkspaceRootId) => Promise<void>;
  readonly reorderRoots: (orderedRootIds: readonly WorkspaceRootId[]) => Promise<void>;
  readonly toggleNodeExpanded: (nodeId: string) => void;
  readonly setExpandedNodeIds: (expandedNodeIds: readonly string[]) => void;
  readonly service: WorkspaceService;
}

let unsubscribe: (() => void) | null = null;

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => {
  if (!unsubscribe) {
    unsubscribe = workspaceService.subscribe((session) => {
      set({ session });
      syncWorkspaceRootWatch(session);
    });
  }

  return {
    session: workspaceService.getSession(),
    initialized: false,
    service: workspaceService,
    initialize: async () => {
      if (get().initialized) {
        return;
      }
      await workspaceService.restore();
      set({
        session: workspaceService.getSession(),
        initialized: true,
      });
    },
    addFolder: async () => {
      try {
        await workspaceService.addRootFromDialog();
      } catch (error) {
        // Toast from store so Sidebar WIP need not change for web picker errors.
        if (error instanceof WorkspaceRootConflictError) {
          notifyInvokeError(error, (key) =>
            String(i18n.t(key as "errors.workspaceDuplicateRoot")),
          );
          return;
        }
        notifyInvokeError(error, (key) =>
          String(i18n.t(key as "errors.fileOperationFailed")),
        );
      }
    },
    removeRoot: async (rootId) => {
      await workspaceService.removeRoot(rootId);
    },
    reorderRoots: async (orderedRootIds) => {
      await workspaceService.reorderRoots(orderedRootIds);
    },
    toggleNodeExpanded: (nodeId) => {
      workspaceService.toggleNodeExpanded(nodeId);
    },
    setExpandedNodeIds: (expandedNodeIds) => {
      workspaceService.setExpandedNodeIds(expandedNodeIds);
    },
  };
});

export {
  workspaceService,
  fileOperationsService,
  fileWatchService,
  workspaceRootWatch,
};
