import { describe, expect, it } from "vitest";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { unified } from "unified";
import {
  buildEditableProjections,
  canFormatPreviewSelection,
  canReplacePreviewRange,
  escapePreviewText,
  isPreviewEditingLimited,
  mapPreviewSelection,
  locatePreviewSourceSelection,
  previewEndProjection,
  previewTokenPrefixProjection,
  minimalTextChange,
  patchProjection,
} from "./editable-projection";
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
const blocks = (source: string) =>
  buildEditableProjections(parser.parse(source), source);
describe("source-preserving preview projections", () => {
  it("edits a prose word without changing references, delimiter choice, escapes, opaque math or image", () => {
    const source =
      "Old word [label][ref] __bold__ \\* $x$ ![alt](pic.png)\n\n[ref]: /target 'title'\n";
    const block = blocks(source)[0]!;
    expect(block.text).toBe("Old word label bold * \uFFFC \uFFFC");
    const range = mapPreviewSelection(block, 0, 3)!;
    expect(canReplacePreviewRange(block, 0, 3)).toBe(true);
    expect(source.slice(0, range.from) + "New" + source.slice(range.to)).toBe(
      source.replace("Old", "New"),
    );
    expect(canReplacePreviewRange(block, 0, 18)).toBe(false);
  });
  it("maps escaped pipes in table cells and escapes new pipes as literal text", () => {
    const source = "| A | B |\n| --- | --- |\n| x\\|y | z |";
    const cells = blocks(source).filter((block) => block.kind === "tableCell");
    const cell = cells.find((block) => block.text === "x|y")!;
    expect(mapPreviewSelection(cell, 1, 2)).toEqual({
      from: source.indexOf("\\|"),
      to: source.indexOf("\\|") + 2,
    });
    expect(escapePreviewText("new | value")).toBe("new \\| value");
  });
  it("maps numeric astral and two-unit named entities at end and in sequences atomically", () => {
    for (const source of [
      "A &#x1F600;",
      "A &NotEqualTilde;",
      "&#x1F600;&#x1F600;",
      "&NotEqualTilde;&NotEqualTilde;",
    ]) {
      const block = blocks(source)[0]!;
      const at = source.startsWith("A") ? 2 : 0;
      expect(mapPreviewSelection(block, at, at + 2)).toEqual({
        from: at,
        to: source.indexOf(";", at) + 1,
      });
      expect(mapPreviewSelection(block, at + 1, at + 1)).toBeNull();
    }
  });
  it("preserves source offsets while typing escaped punctuation sequentially", () => {
    const block = blocks("Hello __world__")[0]!;
    const first = patchProjection(block, 5, 5, "!", "\\!")!;
    expect(first.text).toBe("Hello! world");
    expect(mapPreviewSelection(first, 6, 6)).toEqual({ from: 7, to: 7 });
  });
  it("projects simple list continuation but never edits a complex list container", () => {
    const simple = blocks("- One\n- Two");
    expect(simple[0]?.continuation).toBe("- ");
    expect(blocks("- Parent\n  - Child").map((block) => block.text)).toEqual(["Child"]);
  });
  it("refuses selections across inline syntax and opaque tokens", () => {
    const block = blocks("a **b** $x$ c")[0]!;
    expect(canReplacePreviewRange(block, 0, 3)).toBe(false);
    expect(canReplacePreviewRange(block, 4, 5)).toBe(false);
    expect(mapPreviewSelection(block, -1, 0)).toBeNull();
  });
  it.each(["> first\n> second", "- first\n  second"])(
    "maps multiline continuation without overwriting its prefix: %s",
    (source) => {
      const block = blocks(source)[0]!;
      const from = block.text.indexOf("second");
      const range = mapPreviewSelection(block, from, from + 6)!;
      expect(source.slice(range.from, range.to)).toBe("second");
      expect(source.slice(0, range.from) + "new" + source.slice(range.to)).toBe(
        source.replace("second", "new"),
      );
    },
  );
  it("preserves nested item physical indentation on Enter", () => {
    const block = blocks("- Parent\n  - Child")[0]!;
    expect(block.continuation).toBe("  - ");
  });
  it.each(["# ", "- "])(
    "empty marker content inserts after the marker: %s",
    (source) => {
      const block = blocks(source)[0]!;
      expect(mapPreviewSelection(block, 0, 0)?.from).toBe(source.length);
    },
  );
  it("refuses formatting across link/style syntax without changing source", () => {
    for (const source of [
      "a [label](https://example.com) tail",
      "Hello **world** friend",
    ]) {
      const block = blocks(source)[0]!;
      const from = block.text.indexOf(source.startsWith("a ") ? "label" : "world");
      expect(canFormatPreviewSelection(block, from, block.text.length, "italic")).toBe(
        false,
      );
    }
  });
  it("limits structural table formatting while allowing inline emphasis", () => {
    const block = blocks("| A | B |\n| --- | --- |\n| Cell | Untouched |").find(
      (cell) => cell.text === "Cell",
    )!;
    expect(canFormatPreviewSelection(block, 0, 4, "heading1")).toBe(false);
    expect(canFormatPreviewSelection(block, 0, 4, "bold")).toBe(true);
  });
  it("permits line styles across mixed inline text without enabling destructive edits", () => {
    const block = blocks("Keep **strong** and [linked](https://example.org) text.")[0]!;
    for (const action of [
      "heading1",
      "blockquote",
      "unorderedList",
      "taskList",
      "orderedList",
    ] as const) {
      expect(canFormatPreviewSelection(block, 0, block.text.length, action)).toBe(true);
    }
    expect(canReplacePreviewRange(block, 0, block.text.length)).toBe(false);
    expect(canFormatPreviewSelection(block, 0, block.text.length, "table")).toBe(false);
  });
  it("refuses a link insertion at a collapsed caret inside an existing label", () => {
    const block = blocks("Read [label](https://example.com) tail")[0]!;
    expect(canFormatPreviewSelection(block, 7, 7, "link")).toBe(false);
  });
  it("retains nested quote depth on Enter or multiline paste", () => {
    expect(blocks("> > Alpha beta")[0]?.continuation).toBe("> > ");
  });
  it("keeps footnote-definition bodies in the advanced source editor", () => {
    const result = blocks("Text[^n]\n\n[^n]: Alpha beta");
    expect(result.some((block) => block.text.includes("Alpha"))).toBe(false);
  });
  it("retains quote indentation inside a list", () => {
    expect(
      blocks("- Outer\n\n  > > Alpha beta").find((block) => block.text === "Alpha beta")
        ?.continuation,
    ).toBe("  > > ");
  });
  it("bounds character projection allocation before traversing large parser trees", () => {
    const source = "x".repeat(100001);
    expect(isPreviewEditingLimited(source)).toBe(true);
    expect(buildEditableProjections({ type: "root" }, source)).toEqual([]);
    expect(isPreviewEditingLimited("x".repeat(100000))).toBe(false);
  });
  it("rejects a growing projection before allocating characters for a large paste", () => {
    const block = blocks("Short")[0]!;
    expect(
      patchProjection(block, 5, 5, "x".repeat(100001), "x".repeat(100001)),
    ).toBeNull();
  });
  it("keeps an outside-mark caret separate from the last formatted token", () => {
    const block = blocks("first**bold**")[0]!;
    expect(locatePreviewSourceSelection(block, { from: 13, to: 13 })).toEqual({
      from: 9,
      to: 9,
      afterSyntax: true,
    });
    expect(block.characters[block.characters.length - 1]?.to).toBe(11);
    const outside = previewEndProjection(block);
    const added = patchProjection(outside, 0, 0, "second", "second")!;
    expect(mapPreviewSelection(added, 0, 6)).toEqual({ from: 13, to: 19 });
    expect(canReplacePreviewRange(added, -1, 1)).toBe(false);
    expect(added.characters.every((char) => !char.nested && !char.protected)).toBe(
      true,
    );
    expect(locatePreviewSourceSelection(block, { from: 11, to: 13 })).toBeNull();
  });
  it("keeps before-closing formatting affinity without consuming delimiters or plain suffix", () => {
    const source = "**bold** tail";
    const block = blocks(source)[0]!;
    expect(locatePreviewSourceSelection(block, { from: 6, to: 6 })).toEqual({
      from: 4,
      to: 4,
      afterSyntax: false,
      beforeSyntax: true,
    });
    const prefix = previewTokenPrefixProjection(block, 4)!;
    expect(prefix.block.characters).toEqual(block.characters.slice(0, 4));
    const inserted = patchProjection(prefix.block, 4, 4, "X", "X")!;
    expect(mapPreviewSelection(inserted, 5, 5)).toEqual({ from: 7, to: 7 });
    expect(source.slice(0, 6) + "X" + source.slice(6)).toBe("**boldX** tail");
    expect(canReplacePreviewRange(inserted, 4, 6)).toBe(false);
    expect(canReplacePreviewRange(inserted, 3, 5)).toBe(true);
    // The same rendered boundary can instead carry the explicit outside caret.
    expect(locatePreviewSourceSelection(block, { from: 8, to: 8 })).toEqual({
      from: 4,
      to: 4,
      afterSyntax: false,
    });
    expect(mapPreviewSelection(block, 4, 4)).toEqual({ from: 8, to: 8 });
  });
  it.each(["&#x1F600;", "&NotEqualTilde;"])(
    "never clips affinity inside an atomic decoded entity %s",
    (entity) => {
      const block = blocks(`**${entity}** tail`)[0]!;
      expect(previewTokenPrefixProjection(block, 1)).toBeNull();
      const prefix = previewTokenPrefixProjection(block, 2)!;
      expect(prefix.block.characters).toEqual(block.characters.slice(0, 2));
      expect(canReplacePreviewRange(prefix.block, 1, 2)).toBe(false);
    },
  );
  it("finds the minimal edit in unchanged source", () => {
    expect(minimalTextChange("before abc after", "before abXc after")).toEqual({
      from: 9,
      to: 9,
      insert: "X",
    });
  });
});
