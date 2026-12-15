import { describe, expect, it } from "vitest";
import { isMarkdownFileName } from "./markdown-filename";
import {
  isOpenableTextDocumentName,
  isSvgDocumentRef,
  isSvgFileName,
  OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT,
  suggestDocumentFileName,
  SVG_EXTENSIONS,
  SVG_FILE_ACCEPT,
} from "./svg-filename";

describe("SVG_EXTENSIONS", () => {
  it("is svg only", () => {
    expect([...SVG_EXTENSIONS]).toEqual(["svg"]);
  });
});

describe("SVG_FILE_ACCEPT", () => {
  it("is derived from SVG_EXTENSIONS plus image/svg+xml", () => {
    expect(SVG_FILE_ACCEPT).toBe(".svg,image/svg+xml");
  });
});

describe("OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT", () => {
  it("includes Markdown and SVG accept fragments", () => {
    expect(OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT).toContain(".md");
    expect(OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT).toContain(".svg");
    expect(OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT).toContain("text/markdown");
    expect(OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT).toContain("image/svg+xml");
  });
});

describe("isSvgFileName", () => {
  it("accepts .svg case-insensitively", () => {
    expect(isSvgFileName("icon.svg")).toBe(true);
    expect(isSvgFileName("ICON.SVG")).toBe(true);
    expect(isSvgFileName("Icon.SvG")).toBe(true);
  });

  it("rejects non-svg names", () => {
    expect(isSvgFileName("icon.png")).toBe(false);
    expect(isSvgFileName("icon.svg.bak")).toBe(false);
    expect(isSvgFileName("note.md")).toBe(false);
    expect(isSvgFileName("noext")).toBe(false);
    expect(isSvgFileName("")).toBe(false);
  });

  it("rejects nullish names without throwing", () => {
    expect(isSvgFileName(undefined)).toBe(false);
    expect(isSvgFileName(null)).toBe(false);
  });

  it("uses the final path segment extension", () => {
    expect(isSvgFileName("assets/nested/logo.svg")).toBe(true);
    expect(isSvgFileName("assets/nested/logo.png")).toBe(false);
  });
});

describe("isOpenableTextDocumentName", () => {
  it("is Markdown or SVG", () => {
    expect(isOpenableTextDocumentName("note.md")).toBe(true);
    expect(isOpenableTextDocumentName("guide.markdown")).toBe(true);
    expect(isOpenableTextDocumentName("icon.svg")).toBe(true);
    expect(isOpenableTextDocumentName("ICON.SVG")).toBe(true);
  });

  it("rejects other extensions", () => {
    expect(isOpenableTextDocumentName("skip.txt")).toBe(false);
    expect(isOpenableTextDocumentName("photo.png")).toBe(false);
  });

  it("does not broaden Markdown classification", () => {
    expect(isMarkdownFileName("icon.svg")).toBe(false);
    expect(isOpenableTextDocumentName("icon.svg")).toBe(true);
  });
});

describe("isSvgDocumentRef", () => {
  it("matches displayName or path", () => {
    expect(isSvgDocumentRef({ displayName: "icon.svg", location: null })).toBe(true);
    expect(
      isSvgDocumentRef({
        displayName: "icon",
        location: { canonicalPath: "/tmp/icon.svg" },
      }),
    ).toBe(true);
    expect(
      isSvgDocumentRef({
        displayName: "note.md",
        location: { canonicalPath: "/tmp/note.md" },
      }),
    ).toBe(false);
  });

  it("tolerates missing displayName / path without throwing", () => {
    expect(isSvgDocumentRef({})).toBe(false);
    expect(isSvgDocumentRef({ displayName: undefined, location: null })).toBe(false);
    expect(
      isSvgDocumentRef({
        displayName: null,
        location: { canonicalPath: undefined },
      }),
    ).toBe(false);
  });
});

describe("suggestDocumentFileName", () => {
  it("preserves Markdown and SVG extensions", () => {
    expect(suggestDocumentFileName("note.md")).toBe("note.md");
    expect(suggestDocumentFileName("GUIDE.Markdown")).toBe("GUIDE.Markdown");
    expect(suggestDocumentFileName("icon.svg")).toBe("icon.svg");
    expect(suggestDocumentFileName("ICON.SVG")).toBe("ICON.SVG");
  });

  it("appends .md for extensionless / unknown names", () => {
    expect(suggestDocumentFileName("Untitled")).toBe("Untitled.md");
    expect(suggestDocumentFileName("notes")).toBe("notes.md");
  });
});
