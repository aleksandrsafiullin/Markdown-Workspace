import { describe, expect, it } from "vitest";
import type { WorkspaceRoot } from "./types";
import {
  ancestorDirectoryPaths,
  buildFileTreeRows,
  expandedIdsForActiveFile,
  filterDirectoryNodes,
  findRowIndexForPath,
  handleTreeKeyDown,
  makeTreeNodeId,
  sortDirectoryNodes,
} from "./file-tree";

const roots: WorkspaceRoot[] = [
  {
    id: "root-a",
    canonicalPath: "/workspace",
    displayName: "Workspace",
    authorized: true,
  },
];

describe("file-tree domain", () => {
  it("sorts directories before files and then by name", () => {
    const sorted = sortDirectoryNodes([
      { id: "/b.md", name: "b.md", isDir: false },
      { id: "/alpha", name: "alpha", isDir: true },
      { id: "/a.md", name: "a.md", isDir: false },
    ]);
    expect(sorted.map((node) => node.name)).toEqual(["alpha", "a.md", "b.md"]);
  });

  it("filters nodes by case-insensitive substring", () => {
    const filtered = filterDirectoryNodes(
      [
        { id: "/notes.md", name: "notes.md", isDir: false },
        { id: "/src", name: "src", isDir: true },
      ],
      "NOTE",
    );
    expect(filtered.map((node) => node.name)).toEqual(["notes.md"]);
  });

  it("keeps ancestor directories when a nested descendant matches the filter", () => {
    const childrenByPath = {
      "/workspace": {
        nodes: [{ id: "/workspace/docs", name: "docs", isDir: true }],
        nextCursor: null,
        loading: false,
        loadingMore: false,
        loaded: true,
        error: null,
      },
      "/workspace/docs": {
        nodes: [{ id: "/workspace/docs/guide.md", name: "guide.md", isDir: false }],
        nextCursor: null,
        loading: false,
        loadingMore: false,
        loaded: true,
        error: null,
      },
    };
    const rootNodeId = makeTreeNodeId("root-a", "/workspace");
    const rows = buildFileTreeRows({
      roots,
      expandedNodeIds: [rootNodeId, makeTreeNodeId("root-a", "/workspace/docs")],
      childrenByPath,
      filter: "guide",
      activePath: null,
    });

    expect(rows.map((row) => `${row.kind}:${row.name}`)).toEqual([
      "root:Workspace",
      "directory:docs",
      "file:guide.md",
    ]);
  });

  it("builds flat rows with root, children, and load-more", () => {
    const rootNodeId = makeTreeNodeId("root-a", "/workspace");
    const rows = buildFileTreeRows({
      roots,
      expandedNodeIds: [rootNodeId],
      childrenByPath: {
        "/workspace": {
          nodes: [
            { id: "/workspace/docs", name: "docs", isDir: true },
            { id: "/workspace/readme.md", name: "readme.md", isDir: false },
          ],
          nextCursor: "2",
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      },
      filter: "",
      activePath: "/workspace/readme.md",
    });

    expect(rows.map((row) => `${row.kind}:${row.name}`)).toEqual([
      "root:Workspace",
      "directory:docs",
      "file:readme.md",
      "load-more:",
    ]);
    expect(rows.find((row) => row.name === "readme.md")?.isActive).toBe(true);
  });

  it("adds loading and error rows for pending directory state", () => {
    const rootNodeId = makeTreeNodeId("root-a", "/workspace");
    const loadingRows = buildFileTreeRows({
      roots,
      expandedNodeIds: [rootNodeId],
      childrenByPath: {
        "/workspace": {
          nodes: [],
          nextCursor: null,
          loading: true,
          loadingMore: false,
          loaded: false,
          error: null,
        },
      },
      filter: "",
      activePath: null,
    });
    expect(loadingRows.some((row) => row.kind === "loading")).toBe(true);

    const errorRows = buildFileTreeRows({
      roots,
      expandedNodeIds: [rootNodeId],
      childrenByPath: {
        "/workspace": {
          nodes: [],
          nextCursor: null,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: "Permission denied",
        },
      },
      filter: "",
      activePath: null,
    });
    expect(errorRows.some((row) => row.kind === "error")).toBe(true);
  });

  it("computes ancestor paths for active file reveal", () => {
    expect(ancestorDirectoryPaths("/workspace", "/workspace/docs/guide.md")).toEqual([
      "/workspace/docs",
    ]);
    const expanded = expandedIdsForActiveFile(roots, [], "/workspace/docs/guide.md");
    expect(expanded).toContain(makeTreeNodeId("root-a", "/workspace"));
    expect(expanded).toContain(makeTreeNodeId("root-a", "/workspace/docs"));
  });

  it("handles keyboard tree navigation", () => {
    const rows = buildFileTreeRows({
      roots,
      expandedNodeIds: [makeTreeNodeId("root-a", "/workspace")],
      childrenByPath: {
        "/workspace": {
          nodes: [{ id: "/workspace/readme.md", name: "readme.md", isDir: false }],
          nextCursor: null,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        },
      },
      filter: "",
      activePath: null,
    });

    expect(handleTreeKeyDown("ArrowDown", rows, 0)).toEqual({
      type: "focus",
      index: 1,
    });
    expect(handleTreeKeyDown("Home", rows, 1)).toEqual({
      type: "focus",
      index: 0,
    });
    expect(handleTreeKeyDown("Enter", rows, 1)).toEqual({
      type: "activate",
      row: rows[1],
    });
    expect(findRowIndexForPath(rows, "/workspace/readme.md")).toBe(1);
  });
});
