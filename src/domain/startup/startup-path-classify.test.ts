import { describe, expect, it } from "vitest";
import { isMarkdownStartupPath } from "./startup-path-classify";

describe("isMarkdownStartupPath", () => {
  it("accepts .md and .markdown case-insensitively", () => {
    expect(isMarkdownStartupPath("/tmp/Note.MD")).toBe(true);
    expect(isMarkdownStartupPath("/tmp/doc.Markdown")).toBe(true);
    expect(isMarkdownStartupPath("relative/file.md")).toBe(true);
  });

  it("rejects non-markdown extensions", () => {
    expect(isMarkdownStartupPath("/tmp/notes.txt")).toBe(false);
    expect(isMarkdownStartupPath("/tmp/folder")).toBe(false);
    expect(isMarkdownStartupPath("/tmp/readme.md.bak")).toBe(false);
  });
});
