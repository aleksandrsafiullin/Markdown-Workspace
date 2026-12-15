import { describe, expect, it } from "vitest";
import { MAX_CONFLICT_DIFF_LINES } from "../conflict/limits";
import { splitDisplayLines } from "../conflict/line-diff";
import {
  computeUnsavedLineDiff,
  isUnsavedLineDiffEmpty,
  UNSAVED_DIFF_MAX_LINES,
  UNSAVED_INTRA_LINE_MAX_CODE_POINTS,
  UNSAVED_INTRA_LINE_MAX_MYERS_D,
  UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS,
  type UnsavedLineDiff,
} from "./unsaved-line-diff";

const emptyInline = {
  intraLineAdds: [],
  inlineDeletes: [],
  blockDeletes: [],
} as const;

function expectEmptyChrome(model: UnsavedLineDiff, truncated = false): void {
  expect(model).toEqual({
    addedLineNumbers: [],
    deletedMarkers: [],
    truncated,
    ...emptyInline,
  });
  expect(isUnsavedLineDiffEmpty(model)).toBe(true);
}

describe("UNSAVED_DIFF_MAX_LINES", () => {
  it("aliases MAX_CONFLICT_DIFF_LINES without duplicating the bound", () => {
    expect(UNSAVED_DIFF_MAX_LINES).toBe(MAX_CONFLICT_DIFF_LINES);
    expect(UNSAVED_DIFF_MAX_LINES).toBe(20_000);
  });
});

describe("intra-line bounds", () => {
  it("documents the char-Myers caps", () => {
    expect(UNSAVED_INTRA_LINE_MAX_CODE_POINTS).toBe(1024);
    expect(UNSAVED_INTRA_LINE_MAX_MYERS_D).toBe(256);
    expect(UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS).toBe(64);
  });
});

describe("computeUnsavedLineDiff", () => {
  it("returns empty chrome for identical text", () => {
    expectEmptyChrome(computeUnsavedLineDiff("a\nb", "a\nb"));
    expectEmptyChrome(computeUnsavedLineDiff("", ""));
  });

  it("marks a single added line (1-based current)", () => {
    const model = computeUnsavedLineDiff("a", "a\nb");
    expect(model).toEqual({
      addedLineNumbers: [2],
      deletedMarkers: [],
      truncated: false,
      ...emptyInline,
    });
    expect(isUnsavedLineDiffEmpty(model)).toBe(false);
  });

  it("marks a whole-line deletion with baseline text and matching gutter count", () => {
    const model = computeUnsavedLineDiff("a\nb", "a");
    expect(model).toEqual({
      addedLineNumbers: [],
      deletedMarkers: [{ beforeLine: 2, count: 1 }],
      truncated: false,
      intraLineAdds: [],
      inlineDeletes: [],
      blockDeletes: [{ beforeLine: 2, texts: ["b"] }],
    });
  });

  it("marks a mid-doc deletion before the next surviving line", () => {
    const model = computeUnsavedLineDiff("a\nb\nc", "a\nc");
    expect(model).toEqual({
      addedLineNumbers: [],
      deletedMarkers: [{ beforeLine: 2, count: 1 }],
      truncated: false,
      intraLineAdds: [],
      inlineDeletes: [],
      blockDeletes: [{ beforeLine: 2, texts: ["b"] }],
    });
  });

  it("treats a same-line replace as intra-line, not a whole-line add", () => {
    const model = computeUnsavedLineDiff("a\nb\nc", "a\nx\nc");
    expect(model.addedLineNumbers).toEqual([]);
    expect(model.deletedMarkers).toEqual([]);
    expect(model.blockDeletes).toEqual([]);
    expect(model.truncated).toBe(false);
    expect(model.intraLineAdds).toEqual([{ line: 2, from: 0, to: 1 }]);
    expect(model.inlineDeletes).toEqual([{ line: 2, at: 0, text: "b" }]);
    expect(isUnsavedLineDiffEmpty(model)).toBe(false);
  });

  it("marks append-at-EOL as an intra-line span only", () => {
    const model = computeUnsavedLineDiff("hello", "hello!");
    expect(model.addedLineNumbers).toEqual([]);
    expect(model.blockDeletes).toEqual([]);
    expect(model.deletedMarkers).toEqual([]);
    expect(model.inlineDeletes).toEqual([]);
    expect(model.intraLineAdds).toEqual([{ line: 1, from: 5, to: 6 }]);
    expect(model.truncated).toBe(false);
    expect(isUnsavedLineDiffEmpty(model)).toBe(false);
  });

  it("marks an intra-line delete with the deleted substring", () => {
    const model = computeUnsavedLineDiff("hello world", "hello");
    expect(model.addedLineNumbers).toEqual([]);
    expect(model.blockDeletes).toEqual([]);
    expect(model.intraLineAdds).toEqual([]);
    expect(model.inlineDeletes).toEqual([{ line: 1, at: 5, text: " world" }]);
    expect(model.truncated).toBe(false);
  });

  it("keeps unpaired whole-line adds in addedLineNumbers", () => {
    const model = computeUnsavedLineDiff("keep", "keep\nnew");
    expect(model.addedLineNumbers).toEqual([2]);
    expect(model.intraLineAdds).toEqual([]);
    expect(model.inlineDeletes).toEqual([]);
    expect(model.blockDeletes).toEqual([]);
  });

  it("does not pair interleaved removes/adds across an equal line", () => {
    const model = computeUnsavedLineDiff("1\n2\n3", "1\n3\n2");
    expect(model.intraLineAdds).toEqual([]);
    expect(model.inlineDeletes).toEqual([]);
    expect(model.addedLineNumbers).toEqual([3]);
    expect(model.blockDeletes).toEqual([{ beforeLine: 2, texts: ["2"] }]);
    expect(model.deletedMarkers).toEqual([{ beforeLine: 2, count: 1 }]);
  });

  it("treats CRLF and LF as line-equal (no chrome)", () => {
    expectEmptyChrome(computeUnsavedLineDiff("a\r\nb\r\n", "a\nb\n"));
    expectEmptyChrome(computeUnsavedLineDiff("a\nb", "a\r\nb"));
  });

  it("handles empty ↔ nonempty as a paired empty-line replace (not truncated)", () => {
    const toContent = computeUnsavedLineDiff("", "hello");
    expect(toContent.truncated).toBe(false);
    expect(toContent.addedLineNumbers).toEqual([]);
    expect(toContent.blockDeletes).toEqual([]);
    expect(toContent.deletedMarkers).toEqual([]);
    expect(toContent.intraLineAdds).toEqual([{ line: 1, from: 0, to: 5 }]);
    expect(isUnsavedLineDiffEmpty(toContent)).toBe(false);

    const toEmpty = computeUnsavedLineDiff("hello", "");
    expect(toEmpty.truncated).toBe(false);
    expect(toEmpty.addedLineNumbers).toEqual([]);
    expect(toEmpty.blockDeletes).toEqual([]);
    expect(toEmpty.inlineDeletes).toEqual([{ line: 1, at: 0, text: "hello" }]);
    expect(isUnsavedLineDiffEmpty(toEmpty)).toBe(false);
  });

  it("refuses oversized inputs with truncated empty markers (no partial chrome)", () => {
    const huge = Array.from(
      { length: UNSAVED_DIFF_MAX_LINES + 1 },
      (_, i) => `L${i}`,
    ).join("\n");
    const model = computeUnsavedLineDiff(huge, `${huge}\nextra`);
    expectEmptyChrome(model, true);
  });

  it("keeps 1-based numbering stable with trailing newline (CM doc.line)", () => {
    // "a\nb\n" → three display lines (empty last), matching CodeMirror.
    expect(splitDisplayLines("a\nb\n")).toHaveLength(3);

    const insertBeforeEof = computeUnsavedLineDiff("a\nb\n", "a\nx\nb\n");
    expect(insertBeforeEof).toEqual({
      addedLineNumbers: [2],
      deletedMarkers: [],
      truncated: false,
      ...emptyInline,
    });

    const deleteMiddle = computeUnsavedLineDiff("a\nb\nc\n", "a\nc\n");
    expect(deleteMiddle).toEqual({
      addedLineNumbers: [],
      deletedMarkers: [{ beforeLine: 2, count: 1 }],
      truncated: false,
      intraLineAdds: [],
      inlineDeletes: [],
      blockDeletes: [{ beforeLine: 2, texts: ["b"] }],
    });
  });

  it("CR-only dirty yields empty markers (prefer splitDisplayLines, not raw ===)", () => {
    const base: string = "line1\nline2";
    const current: string = "line1\r\nline2";
    expect(base === current).toBe(false);
    expect(splitDisplayLines(base)).toEqual(splitDisplayLines(current));
    expectEmptyChrome(computeUnsavedLineDiff(base, current));
  });

  it("accumulates consecutive deletes into one block with matching gutter count", () => {
    const model = computeUnsavedLineDiff("a\nb\nc\nd", "a\nd");
    expect(model).toEqual({
      addedLineNumbers: [],
      deletedMarkers: [{ beforeLine: 2, count: 2 }],
      truncated: false,
      intraLineAdds: [],
      inlineDeletes: [],
      blockDeletes: [{ beforeLine: 2, texts: ["b", "c"] }],
    });
  });

  it("falls back to whole-line add + block-delete when a line exceeds 1024 code points", () => {
    const baseline = "a".repeat(UNSAVED_INTRA_LINE_MAX_CODE_POINTS + 1);
    const model = computeUnsavedLineDiff(baseline, `${baseline}x`);
    expect(model.truncated).toBe(false);
    expect(model.addedLineNumbers).toEqual([1]);
    expect(model.intraLineAdds).toEqual([]);
    expect(model.inlineDeletes).toEqual([]);
    expect(model.blockDeletes).toEqual([{ beforeLine: 1, texts: [baseline] }]);
    expect(model.deletedMarkers).toEqual([{ beforeLine: 1, count: 1 }]);
  });

  it("still char-diffs a line at the 1024 code-point cap", () => {
    const baseline = "a".repeat(UNSAVED_INTRA_LINE_MAX_CODE_POINTS);
    const current = `${"a".repeat(UNSAVED_INTRA_LINE_MAX_CODE_POINTS - 1)}b`;
    const model = computeUnsavedLineDiff(baseline, current);
    expect(model.addedLineNumbers).toEqual([]);
    expect(model.blockDeletes).toEqual([]);
    expect(model.intraLineAdds).toEqual([
      {
        line: 1,
        from: UNSAVED_INTRA_LINE_MAX_CODE_POINTS - 1,
        to: UNSAVED_INTRA_LINE_MAX_CODE_POINTS,
      },
    ]);
    expect(model.inlineDeletes).toEqual([
      { line: 1, at: UNSAVED_INTRA_LINE_MAX_CODE_POINTS - 1, text: "a" },
    ]);
  });

  it("falls back when char Myers d would exceed maxD", () => {
    const baseline = "a".repeat(200);
    const current = "b".repeat(200);
    const model = computeUnsavedLineDiff(baseline, current);
    expect(model.truncated).toBe(false);
    expect(model.addedLineNumbers).toEqual([1]);
    expect(model.intraLineAdds).toEqual([]);
    expect(model.inlineDeletes).toEqual([]);
    expect(model.blockDeletes).toEqual([{ beforeLine: 1, texts: [baseline] }]);
    expect(model.deletedMarkers).toEqual([{ beforeLine: 1, count: 1 }]);
    expect(UNSAVED_INTRA_LINE_MAX_MYERS_D).toBeLessThan(200 + 200);
  });

  it("falls back remaining pairs after the paired-diff budget", () => {
    const count = UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS + 1;
    const base = Array.from({ length: count }, (_, i) => `L${i}a`).join("\n");
    const current = Array.from({ length: count }, (_, i) => `L${i}b`).join("\n");
    const model = computeUnsavedLineDiff(base, current);

    expect(model.truncated).toBe(false);
    expect(model.intraLineAdds).toHaveLength(UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS);
    expect(model.inlineDeletes).toHaveLength(UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS);
    expect(model.addedLineNumbers).toEqual([count]);
    expect(model.blockDeletes).toEqual([
      { beforeLine: count, texts: [`L${UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS}a`] },
    ]);
    expect(model.deletedMarkers).toEqual([{ beforeLine: count, count: 1 }]);
    expect(model.intraLineAdds?.every((span, i) => span.line === i + 1)).toBe(true);
  });

  it("returns readonly-shaped arrays suitable for host freeze checks", () => {
    const model = computeUnsavedLineDiff("a", "a\nb\nc");
    expect(model.addedLineNumbers).toEqual([2, 3]);
    expect(model.intraLineAdds).toEqual([]);
    expect(Object.isFrozen(model)).toBe(false);
    // Deep equality is the freeze contract for consumers; values are plain readonly.
    expect([...model.addedLineNumbers]).toEqual([2, 3]);
  });
});

describe("isUnsavedLineDiffEmpty", () => {
  it("is true for truncated empty chrome", () => {
    expect(
      isUnsavedLineDiffEmpty({
        addedLineNumbers: [],
        deletedMarkers: [],
        truncated: true,
      }),
    ).toBe(true);
  });

  it("treats missing UCHGI arrays as empty", () => {
    expect(
      isUnsavedLineDiffEmpty({
        addedLineNumbers: [],
        deletedMarkers: [],
        truncated: false,
      }),
    ).toBe(true);
  });

  it("is true for gutter-only markers without blockDeletes", () => {
    expect(
      isUnsavedLineDiffEmpty({
        addedLineNumbers: [],
        deletedMarkers: [{ beforeLine: 1, count: 1 }],
        truncated: false,
      }),
    ).toBe(true);
  });

  it("is false when unpaired adds or UCHGI spans are present", () => {
    expect(
      isUnsavedLineDiffEmpty({
        addedLineNumbers: [1],
        deletedMarkers: [],
        truncated: false,
      }),
    ).toBe(false);
    expect(
      isUnsavedLineDiffEmpty({
        addedLineNumbers: [],
        deletedMarkers: [],
        truncated: false,
        intraLineAdds: [{ line: 1, from: 0, to: 1 }],
      }),
    ).toBe(false);
    expect(
      isUnsavedLineDiffEmpty({
        addedLineNumbers: [],
        deletedMarkers: [],
        truncated: false,
        inlineDeletes: [{ line: 1, at: 0, text: "x" }],
      }),
    ).toBe(false);
    expect(
      isUnsavedLineDiffEmpty({
        addedLineNumbers: [],
        deletedMarkers: [{ beforeLine: 1, count: 1 }],
        truncated: false,
        blockDeletes: [{ beforeLine: 1, texts: ["x"] }],
      }),
    ).toBe(false);
  });
});
