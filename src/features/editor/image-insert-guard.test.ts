import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isStaleImageInsertTarget } from "./image-insert-guard";

describe("isStaleImageInsertTarget", () => {
  it("is false for the live matching view", () => {
    const parent = document.createElement("div");
    const view = new EditorView({
      state: EditorState.create({ doc: "" }),
      parent,
    });
    expect(isStaleImageInsertTarget(view, view, "doc-1", "doc-1")).toBe(false);
    view.destroy();
  });

  it("is true when view is destroyed", () => {
    const parent = document.createElement("div");
    const view = new EditorView({
      state: EditorState.create({ doc: "" }),
      parent,
    });
    view.destroy();
    expect(isStaleImageInsertTarget(view, view, "doc-1", "doc-1")).toBe(true);
  });

  it("is true when active view was replaced", () => {
    const parent = document.createElement("div");
    const viewA = new EditorView({
      state: EditorState.create({ doc: "a" }),
      parent,
    });
    const viewB = new EditorView({
      state: EditorState.create({ doc: "b" }),
      parent: document.createElement("div"),
    });
    expect(isStaleImageInsertTarget(viewA, viewB, "doc-1", "doc-1")).toBe(true);
    viewA.destroy();
    viewB.destroy();
  });

  it("is true when document id changed", () => {
    const parent = document.createElement("div");
    const view = new EditorView({
      state: EditorState.create({ doc: "" }),
      parent,
    });
    expect(isStaleImageInsertTarget(view, view, "doc-1", "doc-2")).toBe(true);
    view.destroy();
  });
});
