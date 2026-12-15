import { describe, expect, it } from "vitest";
import type { DirectoryChildrenState } from "../../domain/workspace/file-tree";
import { makeTreeNodeId } from "../../domain/workspace/file-tree";
import type { WorkspaceRoot } from "../../domain/workspace/types";
import { resolveWatchInvalidationTargets } from "./resolve-watch-invalidation";

function loadedState(): DirectoryChildrenState {
  return {
    nodes: [],
    nextCursor: null,
    loading: false,
    loadingMore: false,
    loaded: true,
    error: null,
  };
}

const rootA: WorkspaceRoot = {
  id: "r1",
  canonicalPath: "/workspace",
  displayName: "workspace",
  authorized: true,
};

const rootB: WorkspaceRoot = {
  id: "r2",
  canonicalPath: "/other",
  displayName: "other",
  authorized: true,
};

const unauthorized: WorkspaceRoot = {
  id: "r3",
  canonicalPath: "/denied",
  displayName: "denied",
  authorized: false,
};

describe("resolveWatchInvalidationTargets", () => {
  it("overflow → refresh all authorized roots", () => {
    const targets = resolveWatchInvalidationTargets(
      { directories: [], overflow: true },
      {
        roots: [rootA, rootB, unauthorized],
        childrenByPath: {},
        expandedNodeIds: [],
      },
    );
    expect(targets).toEqual([
      { kind: "refresh-root", root: rootA },
      { kind: "refresh-root", root: rootB },
    ]);
  });

  it("created parent that is loaded → refresh that parent", () => {
    const targets = resolveWatchInvalidationTargets(
      { directories: ["/workspace"], overflow: false },
      {
        roots: [rootA],
        childrenByPath: { "/workspace": loadedState() },
        expandedNodeIds: [makeTreeNodeId(rootA.id, rootA.canonicalPath)],
      },
    );
    expect(targets).toEqual([{ kind: "refresh-directory", path: "/workspace" }]);
  });

  it("unloaded non-expanded directory → skip", () => {
    const targets = resolveWatchInvalidationTargets(
      { directories: ["/workspace/sub"], overflow: false },
      {
        roots: [rootA],
        childrenByPath: {},
        expandedNodeIds: [makeTreeNodeId(rootA.id, rootA.canonicalPath)],
      },
    );
    expect(targets).toEqual([]);
  });

  it("expanded authorized root not yet in children map → load-directory", () => {
    const targets = resolveWatchInvalidationTargets(
      { directories: ["/workspace"], overflow: false },
      {
        roots: [rootA],
        childrenByPath: {},
        expandedNodeIds: [makeTreeNodeId(rootA.id, rootA.canonicalPath)],
      },
    );
    expect(targets).toEqual([{ kind: "load-directory", path: "/workspace" }]);
  });
});
