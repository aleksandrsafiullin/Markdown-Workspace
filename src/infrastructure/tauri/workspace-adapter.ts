import type { WorkspaceSession } from "../../domain/workspace/types";
import type { WorkspacePort } from "../../application/ports/workspace-port";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export class TauriWorkspaceAdapter implements WorkspacePort {
  async restore(): Promise<WorkspaceSession> {
    if (!isTauri()) {
      return createEmptyWorkspaceSession();
    }
    return invokeCommand<WorkspaceSession>("restore_workspace");
  }

  async listRoots(): Promise<WorkspaceSession> {
    if (!isTauri()) {
      return createEmptyWorkspaceSession();
    }
    return invokeCommand<WorkspaceSession>("list_workspace_roots");
  }

  async addRootFromDialog(rootId: string): Promise<WorkspaceSession> {
    if (!isTauri()) {
      return createEmptyWorkspaceSession();
    }
    return invokeCommand<WorkspaceSession>("add_workspace_root_command", {
      rootId,
    });
  }

  async confirmTrustedFolder(
    grantId: string,
    rootId: string,
  ): Promise<WorkspaceSession> {
    if (!isTauri()) {
      return createEmptyWorkspaceSession();
    }
    return invokeCommand<WorkspaceSession>("confirm_workspace_root_command", {
      grantId,
      rootId,
    });
  }

  async removeRoot(rootId: string): Promise<WorkspaceSession> {
    if (!isTauri()) {
      return createEmptyWorkspaceSession();
    }
    return invokeCommand<WorkspaceSession>("remove_workspace_root_command", {
      rootId,
    });
  }

  async reorderRoots(orderedRootIds: readonly string[]): Promise<WorkspaceSession> {
    if (!isTauri()) {
      return createEmptyWorkspaceSession();
    }
    return invokeCommand<WorkspaceSession>("reorder_workspace_roots_command", {
      orderedRootIds,
    });
  }
}

export const workspaceAdapter = new TauriWorkspaceAdapter();
