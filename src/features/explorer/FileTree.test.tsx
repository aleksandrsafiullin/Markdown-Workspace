import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import type { DirectoryPort } from "../../application/ports/directory-port";
import { EMPTY_DOCUMENT_COLLECTION } from "../../domain/document/document-collection";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";
import { makeTreeNodeId } from "../../domain/workspace/file-tree";
import { FILE_TREE_ROW_HEIGHT_PX } from "../../domain/workspace/file-tree";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { FileTree } from "./FileTree";

const VIRTUALIZATION_THRESHOLD = 40;

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number; estimateSize: () => number }) => {
    const visibleCount =
      count > VIRTUALIZATION_THRESHOLD ? VIRTUALIZATION_THRESHOLD : count;
    return {
      getTotalSize: () => count * FILE_TREE_ROW_HEIGHT_PX,
      getVirtualItems: () =>
        Array.from({ length: visibleCount }, (_, index) => ({
          index,
          start: index * FILE_TREE_ROW_HEIGHT_PX,
          size: FILE_TREE_ROW_HEIGHT_PX,
          key: index,
        })),
      scrollToIndex: vi.fn(),
    };
  },
}));

const root = {
  id: "root-a",
  canonicalPath: "/workspace",
  displayName: "Workspace",
  authorized: true,
};

const session = {
  ...createEmptyWorkspaceSession(),
  roots: [root],
  expandedNodeIds: [makeTreeNodeId(root.id, root.canonicalPath)],
};

const toggleNodeExpanded = vi.fn();
const setExpandedNodeIds = vi.fn();
const openPath = vi.fn();

let directoryPort: DirectoryPort;

vi.mock("../../application/workspace/workspace-store", () => ({
  useWorkspaceStore: (selector: (state: unknown) => unknown) =>
    selector({
      session,
      toggleNodeExpanded,
      setExpandedNodeIds,
    }),
}));

vi.mock("../../application/documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection: EMPTY_DOCUMENT_COLLECTION,
      openPath,
    }),
}));

vi.mock("../../application/workspace/use-file-tree", async () => {
  const actual = await vi.importActual<
    typeof import("../../application/workspace/use-file-tree")
  >("../../application/workspace/use-file-tree");
  return {
    useFileTree: (options?: { directory?: DirectoryPort }) =>
      actual.useFileTree({ directory: options?.directory ?? directoryPort }),
  };
});

async function renderFileTree() {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <FileTree />
    </I18nextProvider>,
  );
}

describe("FileTree", () => {
  beforeEach(() => {
    toggleNodeExpanded.mockReset();
    setExpandedNodeIds.mockReset();
    openPath.mockReset();
    directoryPort = {
      listDirectoryPage: vi.fn().mockResolvedValue({
        nodes: [
          { id: "/workspace/docs", name: "docs", isDir: true },
          { id: "/workspace/readme.md", name: "readme.md", isDir: false },
        ],
        nextCursor: null,
        cancelled: false,
      }),
      cancelDirectoryListing: vi.fn().mockResolvedValue(true),
    };
  });

  afterEach(() => {
    cleanup();
  });

  it("renders virtualized tree rows after directory load", async () => {
    await renderFileTree();
    expect(
      await screen.findByRole("treeitem", { name: /Workspace root Workspace/i }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("treeitem", { name: /File readme\.md/i }),
    ).toBeInTheDocument();
    expect(directoryPort.listDirectoryPage).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/workspace" }),
    );
  });

  it("distinguishes workspace links, allows opening a file but never offers target mutations", async () => {
    directoryPort.listDirectoryPage = vi.fn().mockResolvedValue({
      nodes: [
        { id: "/workspace/link.md", name: "link.md", isDir: false, isSymlink: true },
        { id: "/workspace/parent", name: "parent", isDir: true, isSymlink: true },
      ],
      nextCursor: null,
      cancelled: false,
    });
    await renderFileTree();
    const file = await screen.findByRole("treeitem", { name: /File link.*link.md/i });
    const folder = screen.getByRole("treeitem", { name: /Folder link.*parent/i });
    expect(folder).toHaveAttribute("aria-disabled", "true");
    expect(folder).not.toHaveAttribute("aria-expanded");
    for (const row of [file, folder]) {
      fireEvent.contextMenu(row);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      fireEvent.click(row);
    }
    expect(openPath).toHaveBeenCalledTimes(1);
    expect(openPath).toHaveBeenCalledWith("/workspace/link.md");
    expect(toggleNodeExpanded).not.toHaveBeenCalled();
  });

  it("supports keyboard focus movement and activation", async () => {
    const user = userEvent.setup();
    await renderFileTree();
    const tree = await screen.findByRole("tree");
    tree.focus();

    await user.keyboard("{ArrowDown}{ArrowDown}");
    const readme = await screen.findByRole("treeitem", { name: /File readme\.md/i });
    expect(readme).toHaveAttribute("tabindex", "0");

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(openPath).toHaveBeenCalledWith("/workspace/readme.md");
    });
    expect(openPath).toHaveBeenCalledTimes(1);
  });

  it("lets an unhandled save chord reach the shell from a tree row", async () => {
    await renderFileTree();
    const row = await screen.findByRole("treeitem", { name: /File readme/i });
    const shortcut = vi.fn();
    window.addEventListener("keydown", shortcut);
    try {
      fireEvent.keyDown(row, { key: "s", ctrlKey: true });
      expect(shortcut).toHaveBeenCalledOnce();
      expect(openPath).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", shortcut);
    }
  });

  it("mirrors left/right keyboard actions in RTL without changing file names", async () => {
    await renderFileTree();
    const tree = await screen.findByRole("tree");
    tree.setAttribute("dir", "rtl");
    const docs = await screen.findByRole("treeitem", { name: /Folder docs/i });
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(docs).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(toggleNodeExpanded).toHaveBeenCalledWith(
      makeTreeNodeId(root.id, "/workspace/docs"),
    );
    fireEvent.keyDown(tree, { key: "Home" });
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(toggleNodeExpanded).toHaveBeenLastCalledWith(
      makeTreeNodeId(root.id, "/workspace"),
    );
  });

  it("expands directories dynamically on toggle", async () => {
    directoryPort.listDirectoryPage = vi
      .fn()
      .mockResolvedValueOnce({
        nodes: [{ id: "/workspace/docs", name: "docs", isDir: true }],
        nextCursor: null,
        cancelled: false,
      })
      .mockResolvedValueOnce({
        nodes: [{ id: "/workspace/docs/guide.md", name: "guide.md", isDir: false }],
        nextCursor: null,
        cancelled: false,
      });

    await renderFileTree();
    const docs = await screen.findByRole("treeitem", { name: /Folder docs/i });
    fireEvent.click(docs);

    expect(toggleNodeExpanded).toHaveBeenCalledWith(
      makeTreeNodeId(root.id, "/workspace/docs"),
    );
  });

  it("virtualizes large directories by rendering a bounded row count", async () => {
    const manyNodes = Array.from({ length: 500 }, (_, index) => ({
      id: `/workspace/file-${index}.md`,
      name: `file-${index}.md`,
      isDir: false,
    }));
    directoryPort.listDirectoryPage = vi.fn().mockResolvedValue({
      nodes: manyNodes,
      nextCursor: null,
      cancelled: false,
    });

    await renderFileTree();
    await screen.findByRole("treeitem", { name: /Workspace root Workspace/i });

    const renderedRows = screen.getAllByRole("treeitem");
    expect(renderedRows.length).toBe(VIRTUALIZATION_THRESHOLD);
    expect(renderedRows.length).toBeLessThan(manyNodes.length);
  });

  it("filters visible rows by name", async () => {
    const user = userEvent.setup();
    await renderFileTree();
    await screen.findByRole("treeitem", { name: /File readme\.md/i });

    await user.type(screen.getByRole("searchbox"), "docs");
    expect(
      screen.queryByRole("treeitem", { name: /File readme\.md/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /Folder docs/i })).toBeInTheDocument();
  });

  it("keeps keyboard focus when filtering rows", async () => {
    const user = userEvent.setup();
    await renderFileTree();
    const tree = await screen.findByRole("tree");
    tree.focus();

    await user.keyboard("{ArrowDown}{ArrowDown}");
    const readme = await screen.findByRole("treeitem", { name: /File readme\.md/i });
    expect(readme).toHaveAttribute("tabindex", "0");

    await user.type(screen.getByRole("searchbox"), "docs");
    const root = await screen.findByRole("treeitem", {
      name: /Workspace root Workspace/i,
    });
    const docs = await screen.findByRole("treeitem", { name: /Folder docs/i });
    expect(root).toHaveAttribute("tabindex", "-1");
    expect(docs).toHaveAttribute("tabindex", "0");
  });
});
