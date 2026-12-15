import { describe, expect, it } from "vitest";
import { diffLines, isMyersAborted, myersDiff } from "./line-diff";

describe("diffLines", () => {
  it("returns equal hunks for identical text", () => {
    expect(diffLines("a\nb", "a\nb")).toEqual([
      { kind: "equal", text: "a" },
      { kind: "equal", text: "b" },
    ]);
  });

  it("strips trailing CR for equality and hunk text", () => {
    expect(diffLines("a\r\nb", "a\nb")).toEqual([
      { kind: "equal", text: "a" },
      { kind: "equal", text: "b" },
    ]);
  });

  it("marks removals and additions", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "equal", text: "a" },
      { kind: "remove", text: "b" },
      { kind: "add", text: "x" },
      { kind: "equal", text: "c" },
    ]);
  });

  it("handles empty vs content", () => {
    expect(diffLines("", "hello")).toEqual([
      { kind: "remove", text: "" },
      { kind: "add", text: "hello" },
    ]);
  });

  it("handles pure insertion", () => {
    expect(diffLines("a", "a\nb")).toEqual([
      { kind: "equal", text: "a" },
      { kind: "add", text: "b" },
    ]);
  });

  it("handles pure deletion", () => {
    expect(diffLines("a\nb", "a")).toEqual([
      { kind: "equal", text: "a" },
      { kind: "remove", text: "b" },
    ]);
  });

  it("is deterministic for reorder-like changes", () => {
    const once = diffLines("1\n2\n3", "1\n3\n2");
    const twice = diffLines("1\n2\n3", "1\n3\n2");
    expect(once).toEqual(twice);
    expect(once).toEqual([
      { kind: "equal", text: "1" },
      { kind: "remove", text: "2" },
      { kind: "equal", text: "3" },
      { kind: "add", text: "2" },
    ]);
  });
});

describe("myersDiff", () => {
  it("matches diffLines hunks when called on split lines without maxD", () => {
    const textA = "a\nb\nc";
    const textB = "a\nx\nc";
    const fromLines = diffLines(textA, textB);
    const fromTokens = myersDiff(textA.split("\n"), textB.split("\n"));
    expect(isMyersAborted(fromTokens)).toBe(false);
    if (!isMyersAborted(fromTokens)) {
      expect(fromTokens.hunks).toEqual(fromLines);
    }
  });

  it("aborts when d would exceed maxD instead of finishing the full search", () => {
    const a = Array.from("a".repeat(200));
    const b = Array.from("b".repeat(200));
    const result = myersDiff(a, b, { maxD: 256 });
    expect(result).toEqual({ aborted: true });
  });

  it("returns hunks when maxD is large enough for a small edit", () => {
    const result = myersDiff(Array.from("hello"), Array.from("hello!"), {
      maxD: 256,
    });
    expect(isMyersAborted(result)).toBe(false);
    if (!isMyersAborted(result)) {
      expect(result.hunks).toEqual([
        { kind: "equal", text: "h" },
        { kind: "equal", text: "e" },
        { kind: "equal", text: "l" },
        { kind: "equal", text: "l" },
        { kind: "equal", text: "o" },
        { kind: "add", text: "!" },
      ]);
    }
  });
});
