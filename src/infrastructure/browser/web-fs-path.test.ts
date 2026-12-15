import { describe, expect, it } from "vitest";
import {
  isWebFsPath,
  joinWebFsPath,
  makeWebFsRootPath,
  normalizeWebFsPath,
  webFsBasename,
  webFsParentPath,
  webFsRelativeSegments,
  webFsRootPath,
  WEB_FS_SCHEME,
} from "./web-fs-path";

describe("web-fs-path", () => {
  it("detects webfs: scheme", () => {
    expect(isWebFsPath("webfs:abc")).toBe(true);
    expect(isWebFsPath("webfs:abc/docs/note.md")).toBe(true);
    expect(isWebFsPath("webfs:")).toBe(false);
    expect(isWebFsPath("/tmp/x")).toBe(false);
    expect(isWebFsPath("file:webfs:x")).toBe(false);
  });

  it("builds root paths", () => {
    expect(makeWebFsRootPath("root-1")).toBe("webfs:root-1");
    expect(() => makeWebFsRootPath("a/b")).toThrow();
    expect(() => makeWebFsRootPath("")).toThrow();
  });

  it("joins and normalizes segments", () => {
    expect(joinWebFsPath("webfs:r", "docs", "note.md")).toBe("webfs:r/docs/note.md");
    expect(joinWebFsPath("webfs:r/", "docs\\sub", "./note.md")).toBe(
      "webfs:r/docs/sub/note.md",
    );
    expect(normalizeWebFsPath("webfs:r/docs//note.md/")).toBe("webfs:r/docs/note.md");
    expect(() => joinWebFsPath("webfs:r", "..")).toThrow();
    expect(() => joinWebFsPath("/not-webfs", "x")).toThrow();
  });

  it("computes parent and basename", () => {
    expect(webFsParentPath("webfs:r")).toBeNull();
    expect(webFsParentPath("webfs:r/docs")).toBe("webfs:r");
    expect(webFsParentPath("webfs:r/docs/note.md")).toBe("webfs:r/docs");
    expect(webFsBasename("webfs:r")).toBe("r");
    expect(webFsBasename("webfs:r/docs/note.md")).toBe("note.md");
  });

  it("extracts root path and relative segments", () => {
    expect(webFsRootPath("webfs:abc/docs/a.md")).toBe("webfs:abc");
    expect(webFsRootPath("webfs:abc")).toBe("webfs:abc");
    expect(webFsRelativeSegments("webfs:abc")).toEqual([]);
    expect(webFsRelativeSegments("webfs:abc/docs/a.md")).toEqual(["docs", "a.md"]);
    expect(WEB_FS_SCHEME).toBe("webfs:");
  });
});
