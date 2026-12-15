export const ENSURE_EXPLORER_SIDEBAR_EVENT = "shell-ensure-explorer-sidebar";
/** Fired when a reveal is requested; mounted trees should try to consume pending state. */
export const REVEAL_ACTIVE_FILE_IN_TREE_EVENT = "shell-reveal-active-file-in-tree";

/**
 * Pending reveal survives FileTree unmount (collapsed sidebar / Search / Settings).
 * Cleared only after a non-loading row for the target path is focused.
 */
let pendingRevealPath: string | null = null;

export function peekPendingRevealPath(): string | null {
  return pendingRevealPath;
}

export function clearPendingRevealPath(): void {
  pendingRevealPath = null;
}

/** Test helper — reset module state between cases. */
export function resetPendingRevealForTests(): void {
  pendingRevealPath = null;
}

/**
 * Ensure the explorer sidebar is open (never toggle), then arm a pending tree reveal.
 * Must not call `view.toggle-sidebar` / `requestSidebarToggle`.
 * Does **not** rely on rAF — remounted FileTree consumes via pending path.
 */
export function requestRevealInTree(path: string | null | undefined): void {
  pendingRevealPath = path ?? null;
  window.dispatchEvent(new CustomEvent(ENSURE_EXPLORER_SIDEBAR_EVENT));
  // Notify already-mounted trees; unmounted trees read pending on mount.
  window.dispatchEvent(new CustomEvent(REVEAL_ACTIVE_FILE_IN_TREE_EVENT));
}
