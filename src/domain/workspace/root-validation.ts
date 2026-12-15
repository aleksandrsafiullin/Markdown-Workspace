import type { WorkspaceSession } from "./types";
import {
  isNestedWorkspacePath,
  isSameWorkspacePath,
  normalizeWorkspacePath,
} from "./path-normalization";

export type WorkspaceRootConflict = "duplicate" | "nested";

export interface WorkspaceRootValidationResult {
  readonly ok: boolean;
  readonly conflict?: WorkspaceRootConflict;
}

export function validateWorkspaceRootAddition(
  session: WorkspaceSession,
  canonicalPath: string,
): WorkspaceRootValidationResult {
  const normalized = normalizeWorkspacePath(canonicalPath);
  for (const root of session.roots) {
    if (isSameWorkspacePath(root.canonicalPath, normalized)) {
      return { ok: false, conflict: "duplicate" };
    }
    if (isNestedWorkspacePath(root.canonicalPath, normalized)) {
      return { ok: false, conflict: "nested" };
    }
  }
  return { ok: true };
}
