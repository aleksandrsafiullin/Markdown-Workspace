import { describe, expect, it, vi, beforeEach } from "vitest";
import { MAX_NAVIGATION_HISTORY } from "../../domain/navigation/navigation-history";
import {
  NavigationHistoryService,
  type NavigationHistoryPorts,
} from "./navigation-history-service";

interface TestPorts extends NavigationHistoryPorts {
  readonly openPath: ReturnType<
    typeof vi.fn<(path: string) => Promise<{ id: string } | null>>
  >;
  readonly focusDocument: ReturnType<typeof vi.fn<(documentId: string) => void>>;
  readonly dispatchOutlineNavigate: ReturnType<
    typeof vi.fn<
      (detail: {
        line: number;
        path?: string;
        column?: number;
        matchLength?: number;
      }) => void
    >
  >;
}

function createPorts(overrides: Partial<NavigationHistoryPorts> = {}): TestPorts {
  const docs = new Map<string, { id: string; path?: string; text: string }>([
    ["doc-a", { id: "doc-a", path: "/a.md", text: "# Title\n\n## Section\n" }],
    ["doc-b", { id: "doc-b", path: "/b.md", text: "# Other\n" }],
  ]);

  const openPath = vi.fn(async (path: string) => {
    for (const doc of docs.values()) {
      if (doc.path === path) {
        return { id: doc.id };
      }
    }
    return null;
  });
  const focusDocument = vi.fn(
    ((_documentId: string) => undefined) as (documentId: string) => void,
  );
  const dispatchOutlineNavigate = vi.fn(
    ((_detail: { line: number }) => undefined) as (detail: {
      line: number;
      path?: string;
      column?: number;
      matchLength?: number;
    }) => void,
  );

  const base: TestPorts = {
    openPath,
    focusDocument,
    dispatchOutlineNavigate,
    getDocumentText: (documentId: string) => docs.get(documentId)?.text ?? null,
    findOpenDocumentId: (path: string) => {
      for (const doc of docs.values()) {
        if (doc.path === path) {
          return doc.id;
        }
      }
      return undefined;
    },
    hasOpenDocument: (documentId: string) => docs.has(documentId),
  };

  return {
    ...base,
    ...overrides,
    openPath: overrides.openPath ? vi.fn(overrides.openPath) : openPath,
    focusDocument: overrides.focusDocument
      ? vi.fn(overrides.focusDocument)
      : focusDocument,
    dispatchOutlineNavigate: overrides.dispatchOutlineNavigate
      ? vi.fn(overrides.dispatchOutlineNavigate)
      : dispatchOutlineNavigate,
  };
}

describe("NavigationHistoryService", () => {
  let ports: TestPorts;
  let service: NavigationHistoryService;

  beforeEach(() => {
    ports = createPorts();
    service = new NavigationHistoryService(ports);
  });

  it("(a) does not push on snapshot/caret updates without navigateTo", async () => {
    let line = 1;
    service.setSnapshotGetter(() => ({
      documentId: "doc-a",
      path: "/a.md",
      line,
      column: 1,
      source: "tab",
      recordedAtMs: Date.now(),
    }));

    await service.navigateTo({
      documentId: "doc-a",
      path: "/a.md",
      line: 1,
      source: "outline",
    });
    const depthAfterFirst = service.getHistoryForTests().entries.length;

    line = 12;
    expect(service.getHistoryForTests().entries.length).toBe(depthAfterFirst);
    expect(ports.dispatchOutlineNavigate).toHaveBeenCalledTimes(1);
  });

  it("(b) search open produces exactly one net history growth step", async () => {
    service.setSnapshotGetter(() => ({
      documentId: "doc-a",
      path: "/a.md",
      line: 1,
      column: 1,
      source: "tab",
      recordedAtMs: 1,
    }));

    await service.navigateTo({
      path: "/b.md",
      line: 4,
      column: 3,
      matchLength: 6,
      source: "search",
    });

    const history = service.getHistoryForTests();
    expect(history.entries).toHaveLength(2);
    expect(history.entries[1]).toMatchObject({
      path: "/b.md",
      line: 4,
      column: 3,
      matchLength: 6,
      source: "search",
    });
    expect(ports.openPath).toHaveBeenCalledTimes(1);
    expect(ports.dispatchOutlineNavigate).toHaveBeenCalledTimes(1);
  });

  it("(c) link and anchor sources each push via navigateTo", async () => {
    service.setSnapshotGetter(() => ({
      documentId: "doc-a",
      path: "/a.md",
      line: 1,
      source: "tab",
      recordedAtMs: 1,
    }));

    await service.navigateTo({ path: "/b.md", source: "link" });
    const afterLink = service.getHistoryForTests().entries;
    expect(afterLink[afterLink.length - 1]?.source).toBe("link");

    service.setSnapshotGetter(() => ({
      documentId: "doc-b",
      path: "/b.md",
      line: 1,
      source: "tab",
      recordedAtMs: 2,
    }));

    await service.navigateTo({
      path: "/a.md",
      documentId: "doc-a",
      line: 3,
      anchorId: "section",
      source: "anchor",
    });
    const entries = service.getHistoryForTests().entries;
    const tip = entries[entries.length - 1];
    expect(tip?.source).toBe("anchor");
    expect(tip?.anchorId).toBe("section");
    expect(ports.dispatchOutlineNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ line: 3, path: "/a.md" }),
    );
  });

  it("does not outline-navigate to line 1 for unresolved anchors", async () => {
    service.setSnapshotGetter(() => ({
      documentId: "doc-a",
      path: "/a.md",
      line: 5,
      source: "tab",
      recordedAtMs: 1,
    }));
    ports.dispatchOutlineNavigate.mockClear();

    await service.navigateTo({
      path: "/a.md",
      documentId: "doc-a",
      anchorId: "does-not-exist",
      source: "anchor",
    });

    expect(ports.dispatchOutlineNavigate).not.toHaveBeenCalled();
    const tip = service.getHistoryForTests().entries;
    expect(tip[tip.length - 1]?.anchorId).toBe("does-not-exist");
  });

  it("does not push tip when openPath fails", async () => {
    ports = createPorts({
      openPath: async () => null,
    });
    service = new NavigationHistoryService(ports);
    service.setSnapshotGetter(() => ({
      documentId: "doc-a",
      path: "/a.md",
      line: 2,
      source: "tab",
      recordedAtMs: 1,
    }));

    await service.navigateTo({ path: "/missing.md", source: "link" });
    const paths = service.getHistoryForTests().entries.map((e) => e.path);
    expect(paths).not.toContain("/missing.md");
  });

  it("(d) missing-target prunes with max 1 retry and clears isRestoring in finally", async () => {
    const notifications: string[] = [];
    let goneOpenable = true;

    ports = createPorts({
      openPath: async (path: string) => {
        if (path === "/gone.md") {
          return goneOpenable ? { id: "doc-gone" } : null;
        }
        if (path === "/a.md") {
          return { id: "doc-a" };
        }
        if (path === "/b.md") {
          return { id: "doc-b" };
        }
        return null;
      },
      hasOpenDocument: (id: string) => {
        if (id === "doc-a" || id === "doc-b") {
          return true;
        }
        return goneOpenable && id === "doc-gone";
      },
      findOpenDocumentId: (path: string) => {
        if (path === "/a.md") return "doc-a";
        if (path === "/b.md") return "doc-b";
        if (path === "/gone.md" && goneOpenable) return "doc-gone";
        return undefined;
      },
    });
    service = new NavigationHistoryService(ports);
    service.setNotify((message) => notifications.push(message));

    await service.navigateTo({ path: "/a.md", line: 1, source: "tab" });
    await service.navigateTo({ path: "/gone.md", line: 1, source: "link" });
    await service.navigateTo({ path: "/b.md", line: 1, source: "tab" });
    expect(service.getHistoryForTests().entries).toHaveLength(3);

    goneOpenable = false;
    notifications.length = 0;
    ports.focusDocument.mockClear();

    await service.back();

    expect(notifications).toEqual(["navigate.targetMissing"]);
    expect(service.isRestoringForTests()).toBe(false);
    expect(service.getHistoryForTests().entries.map((e) => e.path)).toEqual([
      "/a.md",
      "/b.md",
    ]);
    expect(ports.focusDocument).toHaveBeenCalledWith("doc-a");

    let callCount = 0;
    const openPath = vi.fn(async (path: string) => {
      callCount += 1;
      if (callCount <= 2) {
        return path === "/a.md" ? { id: "doc-a" } : { id: "doc-b" };
      }
      throw new Error("boom");
    });
    const flaky = new NavigationHistoryService(
      createPorts({
        openPath,
        hasOpenDocument: () => false,
        findOpenDocumentId: () => undefined,
      }),
    );
    flaky.setNotify((message) => notifications.push(message));
    await flaky.navigateTo({ path: "/a.md", source: "tab" });
    await flaky.navigateTo({ path: "/b.md", source: "tab" });
    openPath.mockImplementation(async () => {
      throw new Error("boom");
    });
    await flaky.back();
    expect(flaky.isRestoringForTests()).toBe(false);
  });

  it("(e) truncates at MAX_NAVIGATION_HISTORY", async () => {
    const openPath = vi.fn(async (path: string) => {
      const match = /\/file-(\d+)\.md/.exec(path);
      return match ? { id: `doc-${match[1]}` } : null;
    });
    ports = createPorts({
      openPath,
      findOpenDocumentId: (path: string) => {
        const match = /\/file-(\d+)\.md/.exec(path);
        return match ? `doc-${match[1]}` : undefined;
      },
      hasOpenDocument: () => false,
    });
    service = new NavigationHistoryService(ports);
    service.setSnapshotGetter(() => null);

    for (let i = 0; i < MAX_NAVIGATION_HISTORY + 3; i += 1) {
      await service.navigateTo({ path: `/file-${i}.md`, line: 1, source: "link" });
    }
    expect(service.getHistoryForTests().entries.length).toBe(MAX_NAVIGATION_HISTORY);
    expect(service.getHistoryForTests().entries[0]?.path).toBe("/file-3.md");
  });

  it("(f) cross-tab restore focuses the other document and line", async () => {
    service.setSnapshotGetter(() => ({
      documentId: "doc-a",
      path: "/a.md",
      line: 1,
      source: "tab",
      recordedAtMs: 1,
    }));

    await service.navigateTo({
      documentId: "doc-b",
      path: "/b.md",
      line: 7,
      column: 2,
      source: "tab",
    });

    service.setSnapshotGetter(() => ({
      documentId: "doc-b",
      path: "/b.md",
      line: 7,
      source: "tab",
      recordedAtMs: 2,
    }));

    await service.back();
    expect(ports.focusDocument).toHaveBeenCalledWith("doc-a");

    await service.forward();
    expect(ports.focusDocument).toHaveBeenCalledWith("doc-b");
    expect(ports.dispatchOutlineNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ line: 7, column: 2, path: "/b.md" }),
    );
  });
});
