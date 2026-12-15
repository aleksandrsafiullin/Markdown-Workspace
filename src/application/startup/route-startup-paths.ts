import { WorkspaceRootConflictError } from "../workspace/workspace-service";
import { isMarkdownStartupPath } from "../../domain/startup/startup-path-classify";
import type { StartupArgsBatchDto } from "../../infrastructure/tauri/contracts";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";

export interface RouteStartupPathsDeps {
  readonly openTrustedGrant: (grantId: string, displayName: string) => Promise<unknown>;
  readonly confirmTrustedFolder: (
    grantId: string,
    displayName: string,
  ) => Promise<void>;
  readonly notify: (message: string) => void;
  readonly t: (key: string) => string;
}

function notifyStartupFailure(
  error: unknown,
  fallbackKey: string,
  deps: RouteStartupPathsDeps,
): void {
  if (error instanceof WorkspaceRootConflictError) {
    deps.notify(
      deps.t(
        error.conflict === "duplicate"
          ? "errors.workspaceDuplicateRoot"
          : "errors.workspaceNestedRoot",
      ),
    );
    return;
  }
  if (error instanceof TauriInvokeError) {
    deps.notify(deps.t(error.dto.messageKey));
    return;
  }
  deps.notify(deps.t(fallbackKey));
}

/**
 * Route startup/CLI items using only opaque Rust-issued grants. Folder items
 * remain candidates until the Rust-owned confirmation dialog is accepted.
 * One failure must not abort the rest.
 */
export async function routeStartupPaths(
  batches: readonly StartupArgsBatchDto[],
  deps: RouteStartupPathsDeps,
): Promise<void> {
  for (const batch of batches) {
    for (const item of batch.items) {
      const grantId = item.grantId;
      try {
        if (item.kind === "file") {
          if (!isMarkdownStartupPath(item.displayName)) {
            throw new Error("Unsupported startup file type");
          }
          await deps.openTrustedGrant(grantId, item.displayName);
        } else {
          await deps.confirmTrustedFolder(grantId, item.displayName);
        }
      } catch (error) {
        const fallback =
          item.kind === "file"
            ? "startupArgs.openFailed"
            : "startupArgs.unsupportedPath";
        notifyStartupFailure(error, fallback, deps);
      }
    }
  }
}
