import { afterEach, describe, expect, it, vi } from "vitest";
import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { applyFormatting } from "../../domain/editor/formatting";
import {
  applyFormatViaActiveEditor,
  applyRedoViaActiveEditor,
  applyUndoViaActiveEditor,
  clearActiveEditorView,
  getActiveEditorView,
  setActiveEditorView,
  setCommandEnablementRefresh,
} from "./editor-format-bridge";

function createView(
  doc: string,
  selection: { from: number; to: number },
  extensions: Extension | Extension[] = [],
): EditorView {
  const parent = document.createElement("div");
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(selection.from, selection.to),
      extensions,
    }),
  });
}

afterEach(() => {
  setCommandEnablementRefresh(null);
  clearActiveEditorView();
});

describe("editor-format-bridge", () => {
  it("returns false and leaves store untouched when no view is registered", () => {
    expect(getActiveEditorView()).toBeNull();
    expect(applyFormatViaActiveEditor("bold")).toBe(false);
  });

  it.each([
    "bold",
    "italic",
    "strikethrough",
    "inlineCode",
    "fencedCode",
    "link",
    "image",
    "blockquote",
    "orderedList",
    "unorderedList",
    "taskList",
    "heading1",
    "heading2",
    "heading3",
    "horizontalRule",
    "table",
    "inlineMath",
    "displayMath",
    "mermaidFence",
    "footnote",
    "htmlDetails",
    "superscript",
    "subscript",
    "alertNote",
    "alertTip",
    "alertImportant",
    "alertWarning",
    "alertCaution",
  ] as const)(
    "toggles %s without losing the original selection or neighboring source",
    (action) => {
      const source = "Keep selected text.\n\n[ref]: /intact";
      const view = createView(source, { from: 5, to: 13 }, [history()]);
      setActiveEditorView(view);
      try {
        expect(applyFormatViaActiveEditor(action)).toBe(true);
        const formatted = view.state.doc.toString();
        expect(formatted).not.toBe(source);
        expect(applyFormatViaActiveEditor(action)).toBe(true);
        expect(view.state.doc.toString()).toBe(source);
        expect(view.state.selection.main).toMatchObject({ from: 5, to: 13 });
        expect(applyUndoViaActiveEditor()).toBe(true);
        expect(view.state.doc.toString()).toBe(formatted);
        expect(applyRedoViaActiveEditor()).toBe(true);
        expect(view.state.doc.toString()).toBe(source);
      } finally {
        view.destroy();
      }
    },
  );

  it("invalidates an insertion inverse after a later edit even at the same offsets", () => {
    const view = createView("first\n\nlast", { from: 0, to: 5 });
    setActiveEditorView(view);
    try {
      expect(applyFormatViaActiveEditor("horizontalRule")).toBe(true);
      const previous = view.state.selection;
      view.dispatch({
        changes: { from: 2, to: 5, insert: "New" },
        selection: previous,
      });
      expect(applyFormatViaActiveEditor("horizontalRule")).toBe(true);
      expect(view.state.doc.toString()).not.toContain("first");
      expect(view.state.doc.toString()).toContain("last");
    } finally {
      view.destroy();
    }
  });

  it("wraps only the main selection for bold (not the whole document)", () => {
    const view = createView("hello world", { from: 0, to: 5 });
    setActiveEditorView(view);
    try {
      expect(applyFormatViaActiveEditor("bold")).toBe(true);
      expect(view.state.doc.toString()).toBe("**hello** world");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("inserts placeholder at empty caret for bold", () => {
    const view = createView("hello", { from: 5, to: 5 });
    setActiveEditorView(view);
    try {
      expect(applyFormatViaActiveEditor("bold")).toBe(true);
      expect(view.state.doc.toString()).toBe("hello**bold**");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("prefixes only selected lines for unordered list", () => {
    const view = createView("alpha\nbeta\ngamma", { from: 0, to: 5 });
    setActiveEditorView(view);
    try {
      expect(applyFormatViaActiveEditor("unorderedList")).toBe(true);
      expect(view.state.doc.toString()).toBe("- alpha\nbeta\ngamma");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it.each([
    ["alertNote", "NOTE"],
    ["alertTip", "TIP"],
    ["alertImportant", "IMPORTANT"],
    ["alertWarning", "WARNING"],
    ["alertCaution", "CAUTION"],
  ] as const)("inserts GitHub alert markdown for %s", (action, kind) => {
    const view = createView("hello", { from: 5, to: 5 });
    setActiveEditorView(view);
    try {
      expect(applyFormatViaActiveEditor(action)).toBe(true);
      expect(view.state.doc.toString()).toBe(`hello\n\n> [!${kind}]\n> `);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("caret matches FormattingResult.selection after dispatch / listener flush", () => {
    let committedText = "";
    const doc = "hello world";
    const selection = { from: 0, to: 5 };
    const expected = applyFormatting(doc, selection, "bold");

    const view = createView(doc, selection, [
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          committedText = update.state.doc.toString();
        }
      }),
    ]);
    setActiveEditorView(view);
    try {
      expect(applyFormatViaActiveEditor("bold")).toBe(true);
      expect(committedText).toBe(expected.text);
      expect(view.state.selection.main.from).toBe(expected.selection.from);
      expect(view.state.selection.main.to).toBe(expected.selection.to);
      expect(view.state.doc.toString()).toBe(expected.text);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("undo via CM history restores pre-format document", () => {
    const view = createView("hello world", { from: 0, to: 5 }, [history()]);
    setActiveEditorView(view);
    try {
      expect(applyFormatViaActiveEditor("bold")).toBe(true);
      expect(view.state.doc.toString()).toBe("**hello** world");
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe("hello world");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("clearActiveEditorView only clears when the view matches", () => {
    const viewA = createView("a", { from: 0, to: 0 });
    const viewB = createView("b", { from: 0, to: 0 });
    setActiveEditorView(viewA);
    clearActiveEditorView(viewB);
    expect(getActiveEditorView()).toBe(viewA);
    clearActiveEditorView(viewA);
    expect(getActiveEditorView()).toBeNull();
    viewA.destroy();
    viewB.destroy();
  });

  it("undo/redo via active editor uses CM history and returns false without a view", () => {
    expect(applyUndoViaActiveEditor()).toBe(false);
    expect(applyRedoViaActiveEditor()).toBe(false);

    const view = createView("hello", { from: 5, to: 5 }, [history()]);
    setActiveEditorView(view);
    try {
      view.dispatch({ changes: { from: 5, insert: "!" } });
      expect(view.state.doc.toString()).toBe("hello!");
      expect(applyUndoViaActiveEditor()).toBe(true);
      expect(view.state.doc.toString()).toBe("hello");
      expect(applyRedoViaActiveEditor()).toBe(true);
      expect(view.state.doc.toString()).toBe("hello!");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("invokes command enablement refresh on set and clear active view", () => {
    const refresh = vi.fn();
    setCommandEnablementRefresh(refresh);
    const view = createView("a", { from: 0, to: 0 });
    const other = createView("b", { from: 0, to: 0 });
    try {
      setActiveEditorView(view);
      expect(refresh).toHaveBeenCalledTimes(1);
      clearActiveEditorView(other);
      expect(refresh).toHaveBeenCalledTimes(1);
      clearActiveEditorView(view);
      expect(refresh).toHaveBeenCalledTimes(2);
    } finally {
      setCommandEnablementRefresh(null);
      view.destroy();
      other.destroy();
    }
  });
});
