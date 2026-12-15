import { describe, expect, it } from "vitest";
import { diffLines } from "./line-diff";
import {
  MAX_CONFLICT_DIFF_LINES,
  MAX_MERGE_CHARS,
  isMergeInputTooLarge,
} from "./limits";
import {
  mergeThreeWay,
  opsFromDiffLines,
  opsOverlap,
  serializeMergedLines,
} from "./three-way-merge";

describe("mergeThreeWay", () => {
  it("golden-non-overlap-AB: disjoint local A + disk B → clean", () => {
    const base = "A\nB\nC\nD";
    const local = "A-local\nB\nC\nD";
    const disk = "A\nB-disk\nC\nD";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status !== "clean") {
      return;
    }
    expect(result.mergedText).toBe("A-local\nB-disk\nC\nD");
    expect(result.autoMergedRegionCount).toBeGreaterThanOrEqual(2);
  });

  it("golden-same-line-diverge: same base line unequal replacements → conflicts", () => {
    const base = "A\nB\nC";
    const local = "A\nB-local\nC";
    const disk = "A\nB-disk\nC";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("conflicts");
    if (result.status !== "conflicts") {
      return;
    }
    expect(result.conflictCount).toBe(1);
    const conflict = result.segments.find((s) => s.kind === "conflict");
    expect(conflict).toMatchObject({
      kind: "conflict",
      localLines: ["B-local"],
      diskLines: ["B-disk"],
    });
  });

  it("golden-identical-both-sides: equal replacements → clean single copy", () => {
    const base = "A\nB\nC";
    const local = "A\nB-same\nC";
    const disk = "A\nB-same\nC";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status !== "clean") {
      return;
    }
    expect(result.mergedText).toBe("A\nB-same\nC");
    expect(result.mergedText.match(/B-same/g)).toHaveLength(1);
  });

  it("inserts at different loci → clean", () => {
    const base = "A\nB\nC";
    const local = "A\nX\nB\nC";
    const disk = "A\nB\nY\nC";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toBe("A\nX\nB\nY\nC");
    }
  });

  it("inserts at same locus different text → conflict", () => {
    const base = "A\nB";
    const local = "A\nX\nB";
    const disk = "A\nY\nB";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("conflicts");
    if (result.status === "conflicts") {
      expect(result.conflictCount).toBe(1);
    }
  });

  it("inserts at same locus same text → clean once", () => {
    const base = "A\nB";
    const local = "A\nX\nB";
    const disk = "A\nX\nB";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toBe("A\nX\nB");
    }
  });

  it("local deletes block, disk edits elsewhere → clean", () => {
    const base = "A\nB\nC\nD";
    const local = "A\nD";
    const disk = "A\nB\nC\nD-disk";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toBe("A\nD-disk");
    }
  });

  it("both replace overlapping → conflict", () => {
    const base = "A\nB\nC";
    const local = "A\nL1\nL2\nC";
    const disk = "A\nD1\nC";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("conflicts");
  });

  it("both delete same block identically → clean", () => {
    const base = "A\nB\nC";
    const local = "A\nC";
    const disk = "A\nC";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toBe("A\nC");
    }
  });

  it("lineEnding crlf serializes mergedText with CRLF; lf with LF", () => {
    const base = "A\nB";
    const local = "A-local\nB";
    const disk = "A\nB";
    const crlf = mergeThreeWay(base, local, disk, { lineEnding: "crlf" });
    const lf = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(crlf.status).toBe("clean");
    expect(lf.status).toBe("clean");
    if (crlf.status === "clean" && lf.status === "clean") {
      expect(crlf.mergedText).toBe("A-local\r\nB");
      expect(lf.mergedText).toBe("A-local\nB");
    }
  });

  it("CR in inputs stripped for equality", () => {
    const base = "A\r\nB\r\nC";
    const local = "A\nB-local\nC";
    const disk = "A\r\nB-local\r\nC";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toBe("A\nB-local\nC");
    }
  });

  it("Unicode emoji / CJK / combining marks round-trip", () => {
    const base = "hello\n世界\n";
    const local = "hello\n世界🎉\né\u0301\n";
    const disk = "hello\n世界\n";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toContain("🎉");
      expect(result.mergedText).toContain("世界");
      expect(result.mergedText).toContain("é\u0301");
    }
  });

  it("refuses when any input exceeds line limit", () => {
    const lines = Array.from(
      { length: MAX_CONFLICT_DIFF_LINES + 1 },
      (_, i) => `L${i}`,
    );
    const huge = lines.join("\n");
    const result = mergeThreeWay(huge, huge, "x", { lineEnding: "lf" });
    expect(result).toEqual({ status: "too_large", reason: "lines" });
  });

  it("refuses when any input exceeds char limit", () => {
    const huge = "x".repeat(MAX_MERGE_CHARS + 1);
    const result = mergeThreeWay("a", huge, "b", { lineEnding: "lf" });
    expect(result).toEqual({ status: "too_large", reason: "chars" });
  });

  it("isMergeInputTooLarge matches D7 bounds", () => {
    expect(isMergeInputTooLarge("a", "b", "c")).toBe(false);
    expect(isMergeInputTooLarge("a", "x".repeat(MAX_MERGE_CHARS + 1), "c")).toBe(true);
  });

  it("clean non-overlap is not a local-only overwrite when disk also changed", () => {
    const base = "A\nB\nC\nD";
    const local = "A-local\nB\nC\nD";
    const disk = "A\nB\nC\nD-disk";
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toBe("A-local\nB\nC\nD-disk");
      expect(result.mergedText).not.toBe(local);
      expect(result.mergedText).not.toBe(disk);
    }
  });

  it("three empty inputs → clean empty string", () => {
    const result = mergeThreeWay("", "", "", { lineEnding: "lf" });
    expect(result.status).toBe("clean");
    if (result.status === "clean") {
      expect(result.mergedText).toBe("");
    }
  });

  it("serializeMergedLines helper", () => {
    expect(serializeMergedLines(["a", "b"], "lf")).toBe("a\nb");
    expect(serializeMergedLines(["a", "b"], "crlf")).toBe("a\r\nb");
  });

  it("opsFromDiffLines derives base-indexed ops from Myers hunks", () => {
    const ops = opsFromDiffLines(diffLines("A\nB\nC", "A\nX\nC"));
    expect(ops).toEqual([{ baseStart: 1, baseEnd: 2, insertLines: ["X"] }]);
  });

  it("opsOverlap matches D2 rules and insert↔range boundaries", () => {
    // Adjacent half-open replaces do not overlap.
    expect(
      opsOverlap(
        { baseStart: 0, baseEnd: 1, insertLines: ["a"] },
        { baseStart: 1, baseEnd: 2, insertLines: ["b"] },
      ),
    ).toBe(false);
    // Same-boundary inserts overlap.
    expect(
      opsOverlap(
        { baseStart: 1, baseEnd: 1, insertLines: ["x"] },
        { baseStart: 1, baseEnd: 1, insertLines: ["y"] },
      ),
    ).toBe(true);
    // Insert before a replace (at baseStart) overlaps — prevents rewind/resurrect.
    expect(
      opsOverlap(
        { baseStart: 1, baseEnd: 1, insertLines: ["X"] },
        { baseStart: 1, baseEnd: 2, insertLines: ["Y"] },
      ),
    ).toBe(true);
    // Insert at replace end (baseEnd inclusive) overlaps.
    expect(
      opsOverlap(
        { baseStart: 2, baseEnd: 2, insertLines: ["X"] },
        { baseStart: 1, baseEnd: 2, insertLines: ["Y"] },
      ),
    ).toBe(true);
    // Insert after a non-touching earlier replace does not overlap.
    expect(
      opsOverlap(
        { baseStart: 3, baseEnd: 3, insertLines: ["X"] },
        { baseStart: 1, baseEnd: 2, insertLines: ["Y"] },
      ),
    ).toBe(false);
  });

  it("insert before replaced line does not resurrect deleted base (no clean A/Y/X/B/C)", () => {
    const base = "A\nB\nC";
    const local = "A\nY\nC"; // B → Y
    const disk = "A\nX\nB\nC"; // insert X before B
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("conflicts");
    if (result.status === "conflicts") {
      expect(result.conflictCount).toBeGreaterThanOrEqual(1);
      // Must not auto-merge into a clean text that resurrects B after Y.
      expect(result.partialText).not.toBe("A\nY\nX\nB\nC");
    }
    // Explicit guard: a clean merge with resurrected B is forbidden.
    if (result.status === "clean") {
      expect(result.mergedText).not.toBe("A\nY\nX\nB\nC");
    }
  });

  it("insert after replaced/deleted line overlaps region (no silent sequential rewind)", () => {
    const base = "A\nB\nC";
    const local = "A\nY\nC"; // B → Y
    const disk = "A\nB\nX\nC"; // insert X after B
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    // Inclusive end treats insert-at-baseEnd as overlapping the replace → conflict.
    expect(result.status).toBe("conflicts");
  });

  it("delete vs insert-before at same locus conflicts (no resurrect)", () => {
    const base = "A\nB\nC";
    const local = "A\nC"; // delete B
    const disk = "A\nX\nB\nC"; // insert X before B
    const result = mergeThreeWay(base, local, disk, { lineEnding: "lf" });
    expect(result.status).toBe("conflicts");
    if (result.status === "clean") {
      expect(result.mergedText).not.toMatch(/Y[\s\S]*X[\s\S]*B/);
      expect(result.mergedText.includes("B")).toBe(false);
    }
  });
});
