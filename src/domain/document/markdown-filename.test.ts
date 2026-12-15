import { describe, expect, it } from "vitest";
import {
  isMarkdownFileName,
  MARKDOWN_EXTENSIONS,
  MARKDOWN_FILE_ACCEPT,
} from "./markdown-filename";

describe("MARKDOWN_EXTENSIONS", () => {
  it("matches Tauri dialog Markdown extensions", () => {
    expect([...MARKDOWN_EXTENSIONS]).toEqual(["md", "markdown", "mdown", "mkd"]);
  });
});

describe("MARKDOWN_FILE_ACCEPT", () => {
  it("is derived from MARKDOWN_EXTENSIONS plus text/markdown", () => {
    expect(MARKDOWN_FILE_ACCEPT).toBe(".md,.markdown,.mdown,.mkd,text/markdown");
    for (const ext of MARKDOWN_EXTENSIONS) {
      expect(MARKDOWN_FILE_ACCEPT).toContain(`.${ext}`);
    }
  });
});

describe("isMarkdownFileName", () => {
  it("accepts known extensions case-insensitively", () => {
    expect(isMarkdownFileName("note.md")).toBe(true);
    expect(isMarkdownFileName("NOTE.MD")).toBe(true);
    expect(isMarkdownFileName("guide.markdown")).toBe(true);
    expect(isMarkdownFileName("a.mdown")).toBe(true);
    expect(isMarkdownFileName("b.mkd")).toBe(true);
  });

  it("rejects non-markdown names", () => {
    expect(isMarkdownFileName("readme.txt")).toBe(false);
    expect(isMarkdownFileName("readme.md.bak")).toBe(false);
    expect(isMarkdownFileName("file.mdx")).toBe(false);
    expect(isMarkdownFileName("noext")).toBe(false);
    expect(isMarkdownFileName("")).toBe(false);
  });

  it("uses the final path segment extension", () => {
    expect(isMarkdownFileName("docs/nested/note.md")).toBe(true);
    expect(isMarkdownFileName("docs/nested/note.txt")).toBe(false);
  });
});
