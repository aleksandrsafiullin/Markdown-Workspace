import type { WorkspaceRoot, WorkspaceRootId, WorkspaceSession } from "./types";
import { DEFAULT_WORKSPACE_ID } from "./types";

export function createEmptyWorkspaceSession(
  id = DEFAULT_WORKSPACE_ID,
  name = "Workspace",
): WorkspaceSession {
  return {
    id,
    name,
    roots: [],
    expandedNodeIds: [],
    activeRootId: null,
    searchExclusions: [],
  };
}

export function addWorkspaceRoot(
  session: WorkspaceSession,
  root: WorkspaceRoot,
): WorkspaceSession {
  const existing = session.roots.find((item) => item.id === root.id);
  if (existing) {
    return session;
  }
  return {
    ...session,
    roots: [...session.roots, root],
    activeRootId: session.activeRootId ?? root.id,
  };
}

export function removeWorkspaceRoot(
  session: WorkspaceSession,
  rootId: WorkspaceRootId,
): WorkspaceSession {
  const roots = session.roots.filter((root) => root.id !== rootId);
  const activeRootId =
    session.activeRootId === rootId ? (roots[0]?.id ?? null) : session.activeRootId;
  return {
    ...session,
    roots,
    activeRootId,
    expandedNodeIds: session.expandedNodeIds.filter(
      (nodeId) => !nodeId.startsWith(`${rootId}:`),
    ),
  };
}

export function reorderWorkspaceRoots(
  session: WorkspaceSession,
  fromIndex: number,
  toIndex: number,
): WorkspaceSession {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= session.roots.length ||
    toIndex >= session.roots.length ||
    fromIndex === toIndex
  ) {
    return session;
  }
  const roots = [...session.roots];
  const [moved] = roots.splice(fromIndex, 1);
  roots.splice(toIndex, 0, moved);
  return {
    ...session,
    roots,
  };
}

export function reorderWorkspaceRootsByIds(
  session: WorkspaceSession,
  orderedRootIds: readonly WorkspaceRootId[],
): WorkspaceSession {
  if (orderedRootIds.length !== session.roots.length) {
    return session;
  }
  const byId = new Map(session.roots.map((root) => [root.id, root]));
  if (orderedRootIds.some((id) => !byId.has(id))) {
    return session;
  }
  return {
    ...session,
    roots: orderedRootIds.map((id) => byId.get(id)!),
  };
}

export function setActiveWorkspaceRoot(
  session: WorkspaceSession,
  rootId: WorkspaceRootId | null,
): WorkspaceSession {
  if (rootId !== null && !session.roots.some((root) => root.id === rootId)) {
    return session;
  }
  return {
    ...session,
    activeRootId: rootId,
  };
}

export function toggleExpandedNode(
  session: WorkspaceSession,
  nodeId: string,
): WorkspaceSession {
  const expanded = new Set(session.expandedNodeIds);
  if (expanded.has(nodeId)) {
    expanded.delete(nodeId);
  } else {
    expanded.add(nodeId);
  }
  return {
    ...session,
    expandedNodeIds: [...expanded],
  };
}

export function setExpandedNodeIds(
  session: WorkspaceSession,
  expandedNodeIds: readonly string[],
): WorkspaceSession {
  return {
    ...session,
    expandedNodeIds: [...expandedNodeIds],
  };
}
