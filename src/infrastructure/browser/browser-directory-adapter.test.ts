import { describe, expect, it, beforeEach } from "vitest";
import { BrowserDirectoryAdapter } from "./browser-directory-adapter";
import { WebFsHandleStore } from "./web-fs-handle-store";

function webkitFile(relativePath: string, contents = "x"): File {
  const name = relativePath.split("/").pop() ?? relativePath;
  const file = new File([contents], name, { type: "text/markdown" });
  Object.defineProperty(file, "webkitRelativePath", {
    value: relativePath,
    configurable: true,
  });
  return file;
}

describe("BrowserDirectoryAdapter", () => {
  let handleStore: WebFsHandleStore;
  let adapter: BrowserDirectoryAdapter;

  beforeEach(() => {
    handleStore = new WebFsHandleStore();
    adapter = new BrowserDirectoryAdapter({ handleStore });
  });

  it("lists directories and Markdown/SVG files with full webfs ids", async () => {
    const root = handleStore.registerWebkitRoot(
      [
        webkitFile("Project/readme.md"),
        webkitFile("Project/notes.txt"),
        webkitFile("Project/logo.svg"),
        webkitFile("Project/docs/guide.markdown"),
        webkitFile("Project/docs/raw.bin"),
      ],
      { rootId: "p1" },
    );

    const listing = await adapter.listDirectoryPage({ path: root });
    expect(listing.nextCursor).toBeNull();
    expect(listing.cancelled).toBe(false);
    expect(listing.nodes).toEqual([
      { id: "webfs:p1/docs", name: "docs", isDir: true },
      { id: "webfs:p1/logo.svg", name: "logo.svg", isDir: false },
      { id: "webfs:p1/readme.md", name: "readme.md", isDir: false },
    ]);

    const docs = await adapter.listDirectoryPage({ path: "webfs:p1/docs" });
    expect(docs.nodes).toEqual([
      {
        id: "webfs:p1/docs/guide.markdown",
        name: "guide.markdown",
        isDir: false,
      },
    ]);
  });

  it("returns empty listing for non-webfs paths", async () => {
    const listing = await adapter.listDirectoryPage({ path: "/tmp/docs" });
    expect(listing.nodes).toEqual([]);
  });

  it("honors cancelDirectoryListing", async () => {
    const root = handleStore.registerWebkitRoot([webkitFile("A/a.md")], {
      rootId: "c1",
    });
    await adapter.cancelDirectoryListing("op-1");
    const listing = await adapter.listDirectoryPage({
      path: root,
      operationId: "op-1",
    });
    expect(listing.cancelled).toBe(true);
    expect(listing.nodes).toEqual([]);
  });
});
