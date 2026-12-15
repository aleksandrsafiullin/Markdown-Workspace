import { describe, expect, it } from "vitest";
import {
  isSafePreviewAppendBoundary,
  pendingEditableSelection,
  pointerEditableProjection,
} from "./editable-parser";
import { mapPreviewSelection } from "../../domain/preview/editable-projection";

describe("pending parser selections", () => {
  it("reclaims only a matching full ordinary parser block for a new pointer", () => {
    const old = pendingEditableSelection("**Новый** текст", { from: 2, to: 7 })!.block;
    const fresh = pointerEditableProjection("**Жирный** текст", old, "Жирный текст");
    expect(fresh?.text).toBe("Жирный текст");
    expect(mapPreviewSelection(fresh!, 12, 12)).toEqual({ from: 16, to: 16 });
    expect(
      pointerEditableProjection("**Жирный** текст", old, "Новый текст"),
    ).toBeNull();
    expect(
      pointerEditableProjection(
        "**Жирный** текст",
        { ...old, from: 1 },
        "Жирный текст",
      ),
    ).toBeNull();
    expect(
      pointerEditableProjection(
        "**Жирный** текст",
        { ...old, synthetic: true },
        "Жирный текст",
      ),
    ).toBeNull();
    expect(
      pointerEditableProjection("```md\nЖирный текст\n```", old, "Жирный текст"),
    ).toBeNull();
    expect(
      pointerEditableProjection("x".repeat(100001), old, "Жирный текст"),
    ).toBeNull();
  });
  it("owns an empty middle paragraph without changing either neighbor", () => {
    const source = "first\n\n\n\nnext";
    const pending = pendingEditableSelection(source, { from: 7, to: 7 });
    expect(pending?.blankGap).toBe(true);
    expect(pending?.block.text).toBe("");
    expect(mapPreviewSelection(pending!.block, 0, 0)).toEqual({ from: 7, to: 7 });
    expect(source.slice(0, 7) + "second" + source.slice(7)).toBe(
      "first\n\nsecond\n\nnext",
    );
  });
  it.each([
    "```md\nfirst\n\n\n\nnext\n```",
    "```md\nfirst\n\n",
    "<!-- first\n\n\n\nnext -->",
    "<!-- first\n\n",
    "---\nfirst: yes\n\n\n\nnext: yes\n---",
    "+++\nfirst = true\n\n\n\nnext = true\n+++",
    "Text[^n]\n\n[^n]: first\n\n    next",
  ])("never treats a blank inside advanced parser content as prose: %s", (source) => {
    const middle = source.indexOf("\n\n\n\n");
    const from = middle >= 0 ? middle + 2 : source.length;
    expect(pendingEditableSelection(source, { from, to: from })).toBeNull();
  });
  it("owns an explicitly blank document", () => {
    expect(pendingEditableSelection("", { from: 0, to: 0 })?.blankGap).toBe(true);
  });
  it.each(["\n", "\n\n", " \t\n"])(
    "owns a new final paragraph before preserved trailing whitespace",
    (suffix) => {
      const source = `first\n\n${suffix}`;
      const pending = pendingEditableSelection(source, { from: 7, to: 7 });
      expect(pending?.blankGap).toBe(true);
      expect(mapPreviewSelection(pending!.block, 0, 0)).toEqual({ from: 7, to: 7 });
      expect(source.slice(0, 7) + "second" + source.slice(7)).toBe(
        `first\n\nsecond${suffix}`,
      );
    },
  );
  it.each(["```md\nfirst\n\n\n", "<!-- first\n\n\n"])(
    "still refuses a whitespace suffix inside unfinished opaque parser content",
    (source) => {
      const from = source.length - 1;
      expect(pendingEditableSelection(source, { from, to: from })).toBeNull();
    },
  );
  it.each([
    ["", ""],
    ["first", "\n\n"],
    ["first\n", "\n"],
    ["```md\nfirst\n```\n\n", ""],
    ["<!-- first -->", "\n\n"],
    ["x".repeat(100000), "\n\n"],
  ])("allows an append outside completed parser blocks", (source, prefix) => {
    expect(isSafePreviewAppendBoundary(source, prefix)).toBe(true);
  });
  it.each([
    ["```md\nfirst\n\n", ""],
    ["```md\nfirst", "\n\n"],
    ["<!-- first\n\n", ""],
    ["<!-- first", "\n\n"],
  ])("refuses append inside unfinished opaque parser content", (source, prefix) => {
    expect(isSafePreviewAppendBoundary(source, prefix)).toBe(false);
  });
});
