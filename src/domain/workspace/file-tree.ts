import type { DirectoryNode } from "./directory";
import type { WorkspaceRoot, WorkspaceRootId } from "./types";

export type FileTreeRowKind =
  "root" | "directory" | "file" | "loading" | "error" | "load-more";

export interface FileTreeRow {
  readonly key: string;
  readonly nodeId: string;
  readonly rootId: WorkspaceRootId;
  readonly depth: number;
  readonly kind: FileTreeRowKind;
  readonly name: string;
  readonly path: string;
  readonly isDir: boolean;
  readonly isSymlink?: boolean;
  readonly isExpanded: boolean;
  readonly hasChildren: boolean;
  readonly isActive: boolean;
  readonly isRoot: boolean;
  readonly authorized: boolean;
  readonly errorMessage?: string;
}

export interface DirectoryChildrenState {
  readonly nodes: readonly DirectoryNode[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly loaded: boolean;
  readonly error: string | null;
}

export const FILE_TREE_ROW_HEIGHT_PX = 24 as const; // keep FileTree.css `.file-tree__row` min-height in sync

export function makeTreeNodeId(rootId: WorkspaceRootId, canonicalPath: string): string {
  return `${rootId}:${canonicalPath}`;
}

export function sortDirectoryNodes(nodes: readonly DirectoryNode[]): DirectoryNode[] {
  return [...nodes].sort((left, right) => {
    if (left.isDir !== right.isDir) {
      return left.isDir ? -1 : 1;
    }
    return left.name.localeCompare(right.name, undefined, {
      sensitivity: "base",
    });
  });
}

export function matchesTreeFilter(name: string, filter: string): boolean {
  const query = filter.trim().toLowerCase();
  if (!query) {
    return true;
  }
  return name.toLowerCase().includes(query);
}

export function nodeMatchesTreeFilter(
  node: DirectoryNode,
  filter: string,
  childrenByPath: Readonly<Record<string, DirectoryChildrenState>>,
): boolean {
  if (matchesTreeFilter(node.name, filter)) {
    return true;
  }
  if (!node.isDir || node.isSymlink) {
    return false;
  }
  const children = childrenByPath[node.id]?.nodes ?? [];
  return children.some((child) => nodeMatchesTreeFilter(child, filter, childrenByPath));
}

export function filterDirectoryNodes(
  nodes: readonly DirectoryNode[],
  filter: string,
  childrenByPath?: Readonly<Record<string, DirectoryChildrenState>>,
): DirectoryNode[] {
  if (!filter.trim()) {
    return sortDirectoryNodes(nodes);
  }
  const sorted = sortDirectoryNodes(nodes);
  if (!childrenByPath) {
    return sorted.filter((node) => matchesTreeFilter(node.name, filter));
  }
  return sorted.filter((node) => nodeMatchesTreeFilter(node, filter, childrenByPath));
}

export function normalizeTreePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "");
}

export function isPathWithinRoot(rootPath: string, filePath: string): boolean {
  const normalizedRoot = normalizeTreePath(rootPath);
  const normalizedFile = normalizeTreePath(filePath);
  return (
    normalizedFile === normalizedRoot || normalizedFile.startsWith(`${normalizedRoot}/`)
  );
}

export function ancestorDirectoryPaths(rootPath: string, filePath: string): string[] {
  const normalizedRoot = normalizeTreePath(rootPath);
  const normalizedFile = normalizeTreePath(filePath);
  if (!isPathWithinRoot(normalizedRoot, normalizedFile)) {
    return [];
  }
  const relative = normalizedFile.slice(normalizedRoot.length).replace(/^\//, "");
  if (!relative) {
    return [];
  }
  const segments = relative.split("/");
  segments.pop();
  const ancestors: string[] = [];
  let current = normalizedRoot;
  for (const segment of segments) {
    current = `${current}/${segment}`;
    ancestors.push(current);
  }
  return ancestors;
}

export function expandedIdsForActiveFile(
  roots: readonly WorkspaceRoot[],
  expandedNodeIds: readonly string[],
  activePath: string | null,
): readonly string[] {
  if (!activePath) {
    return expandedNodeIds;
  }

  const root = roots.find((item) => isPathWithinRoot(item.canonicalPath, activePath));
  if (!root) {
    return expandedNodeIds;
  }

  const next = new Set(expandedNodeIds);
  next.add(makeTreeNodeId(root.id, root.canonicalPath));
  for (const ancestor of ancestorDirectoryPaths(root.canonicalPath, activePath)) {
    next.add(makeTreeNodeId(root.id, ancestor));
  }
  return [...next];
}

export interface BuildFileTreeRowsInput {
  readonly roots: readonly WorkspaceRoot[];
  readonly expandedNodeIds: readonly string[];
  readonly childrenByPath: Readonly<Record<string, DirectoryChildrenState>>;
  readonly filter: string;
  readonly activePath: string | null;
}

function emptyChildrenState(): DirectoryChildrenState {
  return {
    nodes: [],
    nextCursor: null,
    loading: false,
    loadingMore: false,
    loaded: false,
    error: null,
  };
}

function appendDirectoryRows(
  rows: FileTreeRow[],
  root: WorkspaceRoot,
  directoryPath: string,
  depth: number,
  input: BuildFileTreeRowsInput,
): void {
  const state = input.childrenByPath[directoryPath] ?? emptyChildrenState();
  const nodes = filterDirectoryNodes(state.nodes, input.filter, input.childrenByPath);

  if (state.loading && state.nodes.length === 0) {
    rows.push({
      key: `${directoryPath}:loading`,
      nodeId: makeTreeNodeId(root.id, directoryPath),
      rootId: root.id,
      depth,
      kind: "loading",
      name: "",
      path: directoryPath,
      isDir: true,
      isExpanded: false,
      hasChildren: false,
      isActive: false,
      isRoot: false,
      authorized: root.authorized,
    });
    return;
  }

  if (state.error && state.nodes.length === 0) {
    rows.push({
      key: `${directoryPath}:error`,
      nodeId: makeTreeNodeId(root.id, directoryPath),
      rootId: root.id,
      depth,
      kind: "error",
      name: "",
      path: directoryPath,
      isDir: true,
      isExpanded: false,
      hasChildren: false,
      isActive: false,
      isRoot: false,
      authorized: root.authorized,
      errorMessage: state.error,
    });
    return;
  }

  for (const node of nodes) {
    const nodeId = makeTreeNodeId(root.id, node.id);
    const isExpanded = !node.isSymlink && input.expandedNodeIds.includes(nodeId);
    const isActive = input.activePath === node.id;
    rows.push({
      key: nodeId,
      nodeId,
      rootId: root.id,
      depth,
      kind: node.isDir ? "directory" : "file",
      name: node.name,
      path: node.id,
      isDir: node.isDir,
      isExpanded,
      hasChildren: node.isDir && !node.isSymlink,
      ...(node.isSymlink ? { isSymlink: true } : {}),
      isActive,
      isRoot: false,
      authorized: root.authorized,
    });

    if (node.isDir && isExpanded) {
      appendDirectoryRows(rows, root, node.id, depth + 1, input);
    }
  }

  if (state.nextCursor) {
    rows.push({
      key: `${directoryPath}:load-more`,
      nodeId: makeTreeNodeId(root.id, directoryPath),
      rootId: root.id,
      depth,
      kind: "load-more",
      name: "",
      path: directoryPath,
      isDir: true,
      isExpanded: false,
      hasChildren: false,
      isActive: false,
      isRoot: false,
      authorized: root.authorized,
    });
  }
}

export function buildFileTreeRows(input: BuildFileTreeRowsInput): FileTreeRow[] {
  const rows: FileTreeRow[] = [];

  for (const root of input.roots) {
    const rootNodeId = makeTreeNodeId(root.id, root.canonicalPath);
    const isExpanded = input.expandedNodeIds.includes(rootNodeId);
    const isActive = input.activePath === root.canonicalPath;
    const matchesFilter =
      !input.filter.trim() ||
      matchesTreeFilter(root.displayName, input.filter) ||
      (input.childrenByPath[root.canonicalPath]?.nodes ?? []).some((node) =>
        nodeMatchesTreeFilter(node, input.filter, input.childrenByPath),
      );

    if (!matchesFilter && input.filter.trim()) {
      continue;
    }

    rows.push({
      key: rootNodeId,
      nodeId: rootNodeId,
      rootId: root.id,
      depth: 0,
      kind: "root",
      name: root.displayName,
      path: root.canonicalPath,
      isDir: true,
      isExpanded,
      hasChildren: root.authorized,
      isActive,
      isRoot: true,
      authorized: root.authorized,
    });

    if (root.authorized && isExpanded) {
      appendDirectoryRows(rows, root, root.canonicalPath, 1, input);
    }
  }

  return rows;
}

export type TreeKeyboardAction =
  | { readonly type: "focus"; readonly index: number }
  | { readonly type: "toggle"; readonly nodeId: string }
  | { readonly type: "activate"; readonly row: FileTreeRow }
  | { readonly type: "load-more"; readonly path: string };

export function handleTreeKeyDown(
  eventKey: string,
  rows: readonly FileTreeRow[],
  focusedIndex: number,
): TreeKeyboardAction | null {
  if (rows.length === 0) {
    return null;
  }

  const clampedIndex = Math.min(Math.max(focusedIndex, 0), rows.length - 1);
  const row = rows[clampedIndex];
  if (!row) {
    return null;
  }

  switch (eventKey) {
    case "ArrowDown": {
      const next = Math.min(clampedIndex + 1, rows.length - 1);
      return next === clampedIndex ? null : { type: "focus", index: next };
    }
    case "ArrowUp": {
      const next = Math.max(clampedIndex - 1, 0);
      return next === clampedIndex ? null : { type: "focus", index: next };
    }
    case "Home":
      return clampedIndex === 0 ? null : { type: "focus", index: 0 };
    case "End":
      return clampedIndex === rows.length - 1
        ? null
        : { type: "focus", index: rows.length - 1 };
    case "ArrowRight":
      if (row.kind === "load-more") {
        return { type: "load-more", path: row.path };
      }
      if (row.hasChildren && !row.isExpanded) {
        return { type: "toggle", nodeId: row.nodeId };
      }
      if (row.hasChildren && row.isExpanded && clampedIndex < rows.length - 1) {
        return { type: "focus", index: clampedIndex + 1 };
      }
      return null;
    case "ArrowLeft":
      if (row.hasChildren && row.isExpanded) {
        return { type: "toggle", nodeId: row.nodeId };
      }
      for (let index = clampedIndex - 1; index >= 0; index -= 1) {
        const candidate = rows[index];
        if (candidate && candidate.depth < row.depth) {
          return { type: "focus", index };
        }
      }
      return null;
    case "Enter":
    case " ":
      if (row.kind === "load-more") {
        return { type: "load-more", path: row.path };
      }
      if (row.hasChildren && row.kind !== "file") {
        return { type: "toggle", nodeId: row.nodeId };
      }
      return { type: "activate", row };
    default:
      return null;
  }
}

export function findRowIndexForPath(
  rows: readonly FileTreeRow[],
  activePath: string | null,
): number {
  if (!activePath) {
    return 0;
  }
  const index = rows.findIndex(
    (row) => row.path === activePath && row.kind !== "loading" && row.kind !== "error",
  );
  return index >= 0 ? index : 0;
}
