import { afterEach, describe, expect, it } from "vitest";
import { findPreviewRanges, PREVIEW_FIND_LIMIT } from "./preview-find";

function body(html: string) {
  const root = document.createElement("article");
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

afterEach(() => document.body.replaceChildren());

describe("rendered document Find", () => {
  it("finds phrases across inline formatting without altering editable DOM", () => {
    const root = body('<p contenteditable="true">Hello <strong>world</strong>!</p>');
    const before = root.innerHTML;
    const { ranges } = findPreviewRanges(root, "hello world", false);
    expect(ranges.map((range) => range.toString())).toEqual(["Hello world"]);
    expect(root.innerHTML).toBe(before);
  });

  it("matches Cyrillic case and honors Match case", () => {
    const root = body("<p>Поиск поиск ПОИСК</p>");
    expect(findPreviewRanges(root, "поиск", false).ranges).toHaveLength(3);
    expect(findPreviewRanges(root, "поиск", true).ranges).toHaveLength(1);
  });

  it("retains correct offsets after Unicode normalization and emoji", () => {
    const root = body("<p>😀 İ café cafe\u0301</p>");
    expect(
      findPreviewRanges(root, "café", false).ranges.map((range) => range.toString()),
    ).toEqual(["café", "cafe\u0301"]);
  });

  it("searches highlighted code and excludes toolbar, hidden and generated text", () => {
    const root = body(
      '<div class="code-block"><div class="code-block__toolbar">Copy</div><pre><code><span>con</span><span>st</span> answer</code></pre></div><p hidden>answer</p><span class="sr-only">answer</span><button>answer</button><span aria-hidden="true">answer</span>',
    );
    expect(findPreviewRanges(root, "const answer", false).ranges[0]?.toString()).toBe(
      "const answer",
    );
    expect(findPreviewRanges(root, "answer", false).ranges).toHaveLength(1);
    expect(findPreviewRanges(root, "Copy", false).ranges).toHaveLength(0);
  });

  it("does not concatenate separate paragraphs, table cells or line breaks", () => {
    for (const html of [
      "<p>one</p><p>two</p>",
      "<table><tbody><tr><td>one</td><td>two</td></tr></tbody></table>",
      "<p>one<br>two</p>",
    ]) {
      const root = body(html);
      expect(findPreviewRanges(root, "onetwo", false).ranges).toHaveLength(0);
    }
  });

  it("treats regex punctuation and HTML as literal text", () => {
    const root = body("<p>[a-z]+ &lt;img&gt; aaaa</p>");
    expect(findPreviewRanges(root, "[a-z]+", false).ranges[0]?.toString()).toBe(
      "[a-z]+",
    );
    expect(findPreviewRanges(root, "<img>", false).ranges[0]?.toString()).toBe("<img>");
    expect(root.querySelector("img")).toBeNull();
  });

  it("handles empty/no-result queries and caps range allocations", () => {
    const root = body(`<p>${"match ".repeat(PREVIEW_FIND_LIMIT + 1)}</p>`);
    expect(findPreviewRanges(root, "", false)).toEqual({
      ranges: [],
      truncated: false,
    });
    expect(findPreviewRanges(root, "missing", false).ranges).toHaveLength(0);
    const result = findPreviewRanges(root, "match", false);
    expect(result.ranges).toHaveLength(PREVIEW_FIND_LIMIT);
    expect(result.truncated).toBe(true);
  });
});
