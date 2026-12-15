import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DirectoryPort } from "../../application/ports/directory-port";
import { getActiveDocument } from "../../domain/document/document-collection";
import { mergeDirectoryListings } from "../../domain/workspace/directory";
import type { DirectoryChildrenState } from "../../domain/workspace/file-tree";
import {
  buildFileTreeRows,
  expandedIdsForActiveFile,
  findRowIndexForPath,
  handleTreeKeyDown,
  isPathWithinRoot,
  makeTreeNodeId,
} from "../../domain/workspace/file-tree";
import type { WorkspaceRoot } from "../../domain/workspace/types";
import { directoryAdapter } from "../../infrastructure/tauri/directory-adapter";
import { BrowserDirectoryAdapter } from "../../infrastructure/browser/browser-directory-adapter";
import { webFsHandleStore } from "../../infrastructure/browser/web-fs-handle-store";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import { useDocumentStore } from "../documents/document-store";
import { useWorkspaceStore, workspaceRootWatch } from "./workspace-store";
import {
  clearPendingRevealPath,
  peekPendingRevealPath,
  REVEAL_ACTIVE_FILE_IN_TREE_EVENT,
} from "../shell/reveal-in-tree";
import type { DirectoryInvalidation } from "./workspace-root-watch";
import { resolveWatchInvalidationTargets } from "./resolve-watch-invalidation";

const defaultDirectoryPort: DirectoryPort = isTauri()
  ? directoryAdapter
  : new BrowserDirectoryAdapter({ handleStore: webFsHandleStore });

function createInitialChildrenState(): DirectoryChildrenState {
  return {
    nodes: [],
    nextCursor: null,
    loading: false,
    loadingMore: false,
    loaded: false,
    error: null,
  };
}

function createOperationId(path: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `dir-${crypto.randomUUID()}`;
  }
  return `dir-${path}-${Date.now()}`;
}

export interface UseFileTreeOptions {
  readonly directory?: DirectoryPort;
}

export function useFileTree(options: UseFileTreeOptions = {}) {
  const directory = options.directory ?? defaultDirectoryPort;
  const session = useWorkspaceStore((state) => state.session);
  const toggleNodeExpanded = useWorkspaceStore((state) => state.toggleNodeExpanded);
  const setExpandedNodeIds = useWorkspaceStore((state) => state.setExpandedNodeIds);
  const collection = useDocumentStore((state) => state.collection);
  const openPath = useDocumentStore((state) => state.openPath);

  const [filter, setFilter] = useState("");
  const [childrenByPath, setChildrenByPath] = useState<
    Record<string, DirectoryChildrenState>
  >({});
  const childrenByPathRef = useRef(childrenByPath);
  childrenByPathRef.current = childrenByPath;
  const [focusedIndex, setFocusedIndex] = useState(0);
  const requestGenerationRef = useRef<Record<string, number>>({});
  const activeOperationRef = useRef<Record<string, string>>({});

  const activeDocument = getActiveDocument(collection);
  const activePath = activeDocument?.location?.canonicalPath ?? null;

  const expandedNodeIds = session.expandedNodeIds;

  useEffect(() => {
    if (!activePath) {
      return;
    }
    const next = expandedIdsForActiveFile(
      session.roots,
      session.expandedNodeIds,
      activePath,
    );
    if (next.length > session.expandedNodeIds.length) {
      setExpandedNodeIds(next);
    }
  }, [activePath, session.expandedNodeIds, session.roots, setExpandedNodeIds]);

  const rows = useMemo(
    () =>
      buildFileTreeRows({
        roots: session.roots,
        expandedNodeIds,
        childrenByPath,
        filter,
        activePath,
      }),
    [activePath, childrenByPath, expandedNodeIds, filter, session.roots],
  );

  const consumePendingReveal = useCallback(() => {
    const targetPath = peekPendingRevealPath();
    if (!targetPath) {
      return;
    }
    const inWorkspace = session.roots.some((root) =>
      isPathWithinRoot(root.canonicalPath, targetPath),
    );
    if (!inWorkspace) {
      clearPendingRevealPath();
      return;
    }

    const next = expandedIdsForActiveFile(
      session.roots,
      session.expandedNodeIds,
      targetPath,
    );
    const needsExpand = next.some((id) => !session.expandedNodeIds.includes(id));
    if (needsExpand) {
      setExpandedNodeIds(next);
    }

    const index = rows.findIndex(
      (row) =>
        row.path === targetPath && row.kind !== "loading" && row.kind !== "error",
    );
    if (index < 0) {
      // Ancestors still loading or not yet in rows — keep pending (Medium #2).
      return;
    }
    setFocusedIndex(index);
    clearPendingRevealPath();
  }, [rows, session.expandedNodeIds, session.roots, setExpandedNodeIds]);

  // Mount + rows/loads: consume pending after ensure-open remounts FileTree.
  useEffect(() => {
    consumePendingReveal();
  }, [consumePendingReveal]);

  useEffect(() => {
    const onReveal = () => {
      consumePendingReveal();
    };
    window.addEventListener(REVEAL_ACTIVE_FILE_IN_TREE_EVENT, onReveal);
    return () => {
      window.removeEventListener(REVEAL_ACTIVE_FILE_IN_TREE_EVENT, onReveal);
    };
  }, [consumePendingReveal]);

  useEffect(() => {
    setFocusedIndex((current) => {
      if (rows.length === 0) {
        return 0;
      }
      return Math.min(current, rows.length - 1);
    });
  }, [rows.length]);

  useEffect(() => {
    setFocusedIndex(findRowIndexForPath(rows, activePath));
    // rows is read from the render where activePath changed; do not re-sync on every rebuild.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: focus follows active file only
  }, [activePath]);

  useEffect(() => {
    if (!activePath) {
      return;
    }
    const index = findRowIndexForPath(rows, activePath);
    const row = rows[index];
    if (
      row &&
      row.path === activePath &&
      row.kind !== "loading" &&
      row.kind !== "error"
    ) {
      setFocusedIndex(index);
    }
    // Re-sync after ancestor expansion reveals the active file; ignore filter/children rebuilds.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: explicit reveal only
  }, [expandedNodeIds]);

  const updateChildrenState = useCallback(
    (
      path: string,
      updater: (current: DirectoryChildrenState) => DirectoryChildrenState,
    ) => {
      setChildrenByPath((current) => ({
        ...current,
        [path]: updater(current[path] ?? createInitialChildrenState()),
      }));
    },
    [],
  );

  const loadDirectoryPage = useCallback(
    async (path: string, append = false) => {
      const generation = (requestGenerationRef.current[path] ?? 0) + 1;
      requestGenerationRef.current[path] = generation;
      const operationId = createOperationId(path);
      activeOperationRef.current[path] = operationId;

      updateChildrenState(path, (current) => ({
        ...current,
        loading: !append,
        loadingMore: append,
        error: null,
      }));

      try {
        const listing = await directory.listDirectoryPage({
          path,
          cursor: append ? (childrenByPathRef.current[path]?.nextCursor ?? null) : null,
          operationId,
        });

        if (requestGenerationRef.current[path] !== generation) {
          return;
        }

        updateChildrenState(path, (current) => {
          const merged = append
            ? mergeDirectoryListings(
                {
                  nodes: current.nodes,
                  nextCursor: current.nextCursor,
                  cancelled: false,
                },
                listing,
              )
            : listing;
          return {
            nodes: merged.nodes,
            nextCursor: merged.nextCursor,
            loading: false,
            loadingMore: false,
            loaded: true,
            error: null,
          };
        });
      } catch (error) {
        if (requestGenerationRef.current[path] !== generation) {
          return;
        }
        updateChildrenState(path, (current) => ({
          ...current,
          loading: false,
          loadingMore: false,
          loaded: true,
          error:
            error instanceof Error ? error.message : "errors.directoryListingFailed",
        }));
      } finally {
        if (activeOperationRef.current[path] === operationId) {
          delete activeOperationRef.current[path];
        }
      }
    },
    [directory, updateChildrenState],
  );

  const ensureDirectoryLoaded = useCallback(
    (path: string) => {
      const state = childrenByPathRef.current[path];
      if (state?.loading || state?.loadingMore || state?.loaded) {
        return;
      }
      void loadDirectoryPage(path, false);
    },
    [loadDirectoryPage],
  );

  useEffect(() => {
    for (const root of session.roots) {
      if (!root.authorized) {
        continue;
      }
      const rootNodeId = makeTreeNodeId(root.id, root.canonicalPath);
      if (expandedNodeIds.includes(rootNodeId)) {
        ensureDirectoryLoaded(root.canonicalPath);
      }
    }

    for (const nodeId of expandedNodeIds) {
      const root = session.roots.find((item) => nodeId.startsWith(`${item.id}:`));
      if (!root) {
        continue;
      }
      const path = nodeId.slice(root.id.length + 1);
      if (path !== root.canonicalPath) {
        ensureDirectoryLoaded(path);
      }
    }
  }, [ensureDirectoryLoaded, expandedNodeIds, session.roots]);

  const toggleExpand = useCallback(
    (nodeId: string) => {
      const isExpanded = expandedNodeIds.includes(nodeId);
      toggleNodeExpanded(nodeId);
      if (!isExpanded) {
        const root = session.roots.find((item) => nodeId.startsWith(`${item.id}:`));
        if (root) {
          const path = nodeId.slice(root.id.length + 1);
          ensureDirectoryLoaded(path);
        }
      }
    },
    [ensureDirectoryLoaded, expandedNodeIds, session.roots, toggleNodeExpanded],
  );

  const activateRow = useCallback(
    (row: (typeof rows)[number]) => {
      if (row.kind === "file") {
        void openPath(row.path);
      }
    },
    [openPath],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      let key = event.key;
      if (
        (key === "ArrowLeft" || key === "ArrowRight") &&
        event.currentTarget.closest("[dir]")?.getAttribute("dir") === "rtl"
      ) {
        key = key === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
      }
      const action = handleTreeKeyDown(key, rows, focusedIndex);
      if (!action) {
        return;
      }
      event.preventDefault();
      switch (action.type) {
        case "focus":
          setFocusedIndex(action.index);
          break;
        case "toggle":
          toggleExpand(action.nodeId);
          break;
        case "load-more":
          void loadDirectoryPage(action.path, true);
          break;
        case "activate":
          activateRow(action.row);
          break;
        default:
          break;
      }
    },
    [activateRow, focusedIndex, loadDirectoryPage, rows, toggleExpand],
  );

  const refreshRoot = useCallback(
    (root: WorkspaceRoot) => {
      requestGenerationRef.current[root.canonicalPath] =
        (requestGenerationRef.current[root.canonicalPath] ?? 0) + 1;
      const operationId = activeOperationRef.current[root.canonicalPath];
      if (operationId) {
        void directory.cancelDirectoryListing(operationId);
      }
      setChildrenByPath((current) => {
        const next = { ...current };
        for (const key of Object.keys(next)) {
          if (key === root.canonicalPath || key.startsWith(`${root.canonicalPath}/`)) {
            delete next[key];
          }
        }
        return next;
      });
      if (expandedNodeIds.includes(makeTreeNodeId(root.id, root.canonicalPath))) {
        ensureDirectoryLoaded(root.canonicalPath);
      }
    },
    [directory, ensureDirectoryLoaded, expandedNodeIds],
  );

  const refreshDirectory = useCallback(
    (parentPath: string, previousParentPath?: string) => {
      const pathsToClear = new Set<string>();
      if (previousParentPath) {
        pathsToClear.add(previousParentPath);
      }
      pathsToClear.add(parentPath);

      for (const key of Object.keys(childrenByPathRef.current)) {
        if (
          pathsToClear.has(key) ||
          [...pathsToClear].some(
            (prefix) => key.startsWith(`${prefix}/`) || key.startsWith(`${prefix}\\`),
          )
        ) {
          pathsToClear.add(key);
        }
      }

      for (const path of pathsToClear) {
        requestGenerationRef.current[path] =
          (requestGenerationRef.current[path] ?? 0) + 1;
        const operationId = activeOperationRef.current[path];
        if (operationId) {
          void directory.cancelDirectoryListing(operationId);
        }
      }

      setChildrenByPath((current) => {
        const next = { ...current };
        for (const key of Object.keys(next)) {
          if (
            pathsToClear.has(key) ||
            [...pathsToClear].some(
              (prefix) => key.startsWith(`${prefix}/`) || key.startsWith(`${prefix}\\`),
            )
          ) {
            delete next[key];
          }
        }
        return next;
      });

      void loadDirectoryPage(parentPath, false);
      if (previousParentPath && previousParentPath !== parentPath) {
        void loadDirectoryPage(previousParentPath, false);
      }
    },
    [directory, loadDirectoryPage],
  );

  const applyWatchInvalidation = useCallback(
    (invalidation: DirectoryInvalidation) => {
      const targets = resolveWatchInvalidationTargets(invalidation, {
        roots: session.roots,
        childrenByPath: childrenByPathRef.current,
        expandedNodeIds,
      });
      for (const target of targets) {
        switch (target.kind) {
          case "refresh-root":
            refreshRoot(target.root);
            break;
          case "refresh-directory":
            refreshDirectory(target.path);
            break;
          case "load-directory":
            void loadDirectoryPage(target.path, false);
            break;
          default:
            break;
        }
      }
    },
    [expandedNodeIds, loadDirectoryPage, refreshDirectory, refreshRoot, session.roots],
  );

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    return workspaceRootWatch.subscribeInvalidation(applyWatchInvalidation);
  }, [applyWatchInvalidation]);

  return {
    rows,
    filter,
    setFilter,
    focusedIndex,
    setFocusedIndex,
    toggleExpand,
    activateRow,
    onKeyDown,
    refreshRoot,
    invalidateDirectory: refreshDirectory,
    loadMore: (path: string) => void loadDirectoryPage(path, true),
    activePath,
  };
}
