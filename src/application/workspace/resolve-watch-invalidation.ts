import type { DirectoryChildrenState } from "../../domain/workspace/file-tree";
import { makeTreeNodeId, normalizeTreePath } from "../../domain/workspace/file-tree";
import type { WorkspaceRoot } from "../../domain/workspace/types";
import type { DirectoryInvalidation } from "./workspace-root-watch";

export type WatchInvalidationTarget =
  | { readonly kind: "refresh-root"; readonly root: WorkspaceRoot }
  | { readonly kind: "refresh-directory"; readonly path: string }
  | { readonly kind: "load-directory"; readonly path: string };

/**
 * Pure mapping from a watch invalidation + tree state → refresh/load targets.
 * Used by `useFileTree` so wiring is unit-testable without React.
 */
export function resolveWatchInvalidationTargets(
  invalidation: DirectoryInvalidation,
  args: {
    readonly roots: readonly WorkspaceRoot[];
    readonly childrenByPath: Readonly<Record<string, DirectoryChildrenState>>;
    readonly expandedNodeIds: readonly string[];
  },
): readonly WatchInvalidationTarget[] {
  const { roots, childrenByPath, expandedNodeIds } = args;

  if (invalidation.overflow) {
    return roots
      .filter((root) => root.authorized)
      .map((root) => ({ kind: "refresh-root" as const, root }));
  }

  const targets: WatchInvalidationTarget[] = [];
  for (const directory of invalidation.directories) {
    const normalized = normalizeTreePath(directory);
    const matchKey =
      Object.keys(childrenByPath).find(
        (key) => normalizeTreePath(key) === normalized,
      ) ??
      roots.find((root) => normalizeTreePath(root.canonicalPath) === normalized)
        ?.canonicalPath;

    if (!matchKey) {
      continue;
    }

    const state = childrenByPath[matchKey];
    if (state?.loaded || state?.loading || state?.loadingMore) {
      targets.push({ kind: "refresh-directory", path: matchKey });
      continue;
    }

    const root = roots.find(
      (item) => normalizeTreePath(item.canonicalPath) === normalized,
    );
    if (
      root?.authorized &&
      expandedNodeIds.includes(makeTreeNodeId(root.id, root.canonicalPath))
    ) {
      targets.push({ kind: "load-directory", path: root.canonicalPath });
    }
  }
  return targets;
}
