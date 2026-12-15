import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import type { DirectoryPort } from "../ports/directory-port";
import type { DocumentCollection } from "../../domain/document/document-collection";
import { createEmptyWorkspaceSession } from "../../domain/workspace/workspace-session";
import {
  FILE_TREE_ROW_HEIGHT_PX,
  makeTreeNodeId,
} from "../../domain/workspace/file-tree";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { FileTree } from "../../features/explorer/FileTree";
import {
  ENSURE_EXPLORER_SIDEBAR_EVENT,
  peekPendingRevealPath,
  requestRevealInTree,
  resetPendingRevealForTests,
} from "./reveal-in-tree";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * FILE_TREE_ROW_HEIGHT_PX,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        start: index * FILE_TREE_ROW_HEIGHT_PX,
        size: FILE_TREE_ROW_HEIGHT_PX,
        key: index,
      })),
    scrollToIndex: vi.fn(),
  }),
}));

const root = {
  id: "root-a",
  canonicalPath: "/workspace",
  displayName: "Workspace",
  authorized: true,
};

const activePath = "/workspace/guide.md";
const rootNodeId = makeTreeNodeId(root.id, root.canonicalPath);

let session = {
  ...createEmptyWorkspaceSession(),
  roots: [root],
  expandedNodeIds: [rootNodeId] as string[],
};

const setExpandedNodeIds = vi.fn((ids: readonly string[]) => {
  session = { ...session, expandedNodeIds: [...ids] };
});

const collection: DocumentCollection = {
  documents: [
    {
      id: "doc-1",
      location: {
        canonicalPath: activePath,
        displayPath: "guide.md",
      },
      displayName: "guide.md",
      text: "# Guide",
      baseText: "# Guide",
      diskFingerprint: null,
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      isDirty: false,
      isReadOnly: false,
      editorVisible: true,
      previewVisible: true,
      externalChange: { kind: "none" },
      recoveryRevision: 0,
      lastExplicitSaveAtMs: null,
    },
  ],
  tabOrder: ["doc-1"],
  activeDocumentId: "doc-1",
  closedStack: [],
  layouts: {},
};

vi.mock("../workspace/workspace-store", () => ({
  useWorkspaceStore: (selector: (state: unknown) => unknown) =>
    selector({
      get session() {
        return session;
      },
      toggleNodeExpanded: vi.fn(),
      setExpandedNodeIds: (ids: readonly string[]) => setExpandedNodeIds(ids),
    }),
}));

vi.mock("../documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection,
      openPath: vi.fn(),
    }),
}));

let directoryPort: DirectoryPort;

vi.mock("../workspace/use-file-tree", async () => {
  const actual = await vi.importActual<typeof import("../workspace/use-file-tree")>(
    "../workspace/use-file-tree",
  );
  return {
    useFileTree: (options?: { directory?: DirectoryPort }) =>
      actual.useFileTree({ directory: options?.directory ?? directoryPort }),
  };
});

describe("requestRevealInTree pending reveal", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetPendingRevealForTests();
    session = {
      ...createEmptyWorkspaceSession(),
      roots: [root],
      expandedNodeIds: [rootNodeId],
    };
    setExpandedNodeIds.mockClear();
    directoryPort = {
      listDirectoryPage: vi.fn(async ({ path }) => {
        if (path === "/workspace") {
          return {
            nodes: [{ id: activePath, name: "guide.md", isDir: false }],
            nextCursor: null,
            cancelled: false,
          };
        }
        return { nodes: [], nextCursor: null, cancelled: false };
      }),
      cancelDirectoryListing: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
    resetPendingRevealForTests();
  });

  it("arms pending path and fires ensure-open without requiring a mounted tree", () => {
    const ensureEvents: string[] = [];
    const onEnsure = () => ensureEvents.push("ensure");
    window.addEventListener(ENSURE_EXPLORER_SIDEBAR_EVENT, onEnsure);

    requestRevealInTree(activePath);

    expect(peekPendingRevealPath()).toBe(activePath);
    expect(ensureEvents).toEqual(["ensure"]);
    window.removeEventListener(ENSURE_EXPLORER_SIDEBAR_EVENT, onEnsure);
  });

  it("consumes pending after FileTree remounts and the target row loads", async () => {
    // Simulate Search/collapsed: request while FileTree is unmounted.
    requestRevealInTree(activePath);
    expect(peekPendingRevealPath()).toBe(activePath);
    expect(screen.queryByRole("tree")).not.toBeInTheDocument();

    render(
      <I18nextProvider i18n={i18n}>
        <FileTree />
      </I18nextProvider>,
    );

    await waitFor(() => {
      const item = screen.getByRole("treeitem", { name: "File guide.md" });
      expect(item).toHaveClass("file-tree__row--focused");
      expect(peekPendingRevealPath()).toBeNull();
    });
  });
});
