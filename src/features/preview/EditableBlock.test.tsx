import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { history } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import remarkParse from "remark-parse";
import { unified } from "unified";
import {
  clearActiveEditorView,
  setActiveEditorView,
} from "../../application/editor/editor-format-bridge";
import {
  buildEditableProjections,
  escapePreviewText,
  type EditableProjection,
} from "../../domain/preview/editable-projection";
import { EditableBlock } from "./EditableBlock";
import {
  editableDomSelection,
  insertEditablePlainText,
  restoreEditableSelection,
} from "./editable-dom";
import type { PreviewEditingContext } from "./preview-context";
afterEach(() => {
  cleanup();
  clearActiveEditorView();
  window.getSelection()?.removeAllRanges();
});
describe("active rendered editing snapshot ownership", () => {
  it("places a native caret on pointer activation of an empty New surface", () => {
    const block: EditableProjection = {
      from: 0,
      to: 0,
      text: "",
      characters: [],
      emptyOffset: 0,
      continuation: "",
      kind: "paragraph",
      tag: "p",
      synthetic: true,
      sourcePrefix: "",
    };
    const view = new EditorView({
      parent: document.createElement("div"),
      state: EditorState.create({ doc: "", extensions: [history()] }),
    });
    setActiveEditorView(view);
    const refusal = vi.fn();
    const editing: PreviewEditingContext = {
      blocks: [],
      source: "",
      renderedSource: "",
      readOnly: false,
      blockLabel: "Edit rendered text",
      onRefusal: refusal,
      onRestoreSelection: vi.fn(),
      registerBlock: vi.fn(),
    };
    const { getByRole } = render(
      <EditableBlock tag="p" block={block} editing={editing} />,
    );
    const root = getByRole("textbox");
    try {
      expect(root).toHaveAttribute("data-preview-empty");
      expect(root.querySelector("span > br[data-preview-caret-filler]")).not.toBeNull();
      root.focus();
      // Native engines can leave an empty focused editing host without a Range.
      window.getSelection()?.removeAllRanges();
      expect(editableDomSelection(root)).toBeNull();
      fireEvent.mouseUp(root);
      expect(editableDomSelection(root)).toEqual({ from: 0, to: 0 });
      expect(window.getSelection()?.anchorNode).toBe(root.querySelector("span"));
      expect(window.getSelection()?.anchorOffset).toBe(0);
      expect(view.state.doc.toString()).toBe("");
      let prefix = "";
      for (const character of "Новый текст") {
        expect(insertEditablePlainText(root, character)).toBe(true);
        fireEvent.input(root, { inputType: "insertText", data: character });
        prefix += character;
        expect(view.state.doc.toString()).toBe(prefix);
        expect(root.querySelector("span")?.textContent).toBe(prefix);
        expect(root).not.toHaveAttribute("data-preview-empty");
        expect(root.querySelector("[data-preview-caret-filler]")).toBeNull();
      }
      expect(refusal).not.toHaveBeenCalled();
      restoreEditableSelection(root, 0, prefix.length);
      window.getSelection()?.getRangeAt(0).deleteContents();
      fireEvent.input(root, { inputType: "deleteContentBackward" });
      expect(view.state.doc.toString()).toBe("");
      expect(root).toHaveAttribute("data-preview-empty");
      expect(root.querySelector("[data-preview-caret-filler]")).not.toBeNull();
      fireEvent.paste(root, { clipboardData: { getData: () => "One\nTwo" } });
      expect(view.state.doc.toString()).toBe("One\n\nTwo");
      expect(root).not.toHaveAttribute("data-preview-empty");
      expect(root.querySelector("[data-preview-caret-filler]")).toBeNull();
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });
  it.each([
    { source: "```md\nfirst\n\n", input: "text" },
    { source: "<!-- first\n\n", input: "paste" },
    { source: "```md\nfirst\n\n", input: "enter" },
  ])(
    "refuses first tail $input inside unfinished opaque content",
    ({ source, input }) => {
      const block: EditableProjection = {
        from: source.length,
        to: source.length,
        text: "",
        characters: [],
        emptyOffset: source.length,
        continuation: "",
        kind: "paragraph",
        tag: "p",
        synthetic: true,
        sourcePrefix: "",
      };
      const view = new EditorView({
        parent: document.createElement("div"),
        state: EditorState.create({ doc: source, extensions: [history()] }),
      });
      setActiveEditorView(view);
      const refusal = vi.fn();
      const editing: PreviewEditingContext = {
        blocks: [],
        source,
        renderedSource: source,
        readOnly: false,
        blockLabel: "Edit rendered text",
        onRefusal: refusal,
        onRestoreSelection: vi.fn(),
        registerBlock: vi.fn(),
      };
      const { getByRole } = render(
        <EditableBlock tag="p" block={block} editing={editing} />,
      );
      const root = getByRole("textbox");
      try {
        root.focus();
        restoreEditableSelection(root, 0);
        if (input === "text") {
          root.querySelector("span")!.append(document.createTextNode("unsafe"));
          fireEvent.input(root, { inputType: "insertText", data: "unsafe" });
        } else if (input === "paste") {
          fireEvent.paste(root, { clipboardData: { getData: () => "first\nsecond" } });
        } else fireEvent.keyDown(root, { key: "Enter" });
        expect(view.state.doc.toString()).toBe(source);
        expect(root.textContent).toBe("");
        expect(refusal).toHaveBeenCalled();
      } finally {
        clearActiveEditorView(view);
        view.destroy();
      }
    },
  );
  it("restores trusted rich contents even if rejected native input removes the managed wrapper", () => {
    const source = "Hello **bold**";
    const block = buildEditableProjections(
      unified().use(remarkParse).parse(source),
      source,
    )[0]!;
    const view = new EditorView({
      parent: document.createElement("div"),
      state: EditorState.create({ doc: source, extensions: [history()] }),
    });
    setActiveEditorView(view);
    const refusal = vi.fn();
    const editing: PreviewEditingContext = {
      blocks: [block],
      source,
      renderedSource: source,
      readOnly: false,
      blockLabel: "Edit rendered text",
      onRefusal: refusal,
      onRestoreSelection: vi.fn(),
      registerBlock: vi.fn(),
    };
    const { getByRole } = render(
      <EditableBlock tag="p" block={block} editing={editing}>
        Hello <strong>bold</strong>
      </EditableBlock>,
    );
    const root = getByRole("textbox");
    try {
      root.focus();
      root.textContent = "unsafe";
      fireEvent.input(root, { inputType: "insertText", data: "unsafe" });
      expect(refusal).toHaveBeenCalled();
      expect(view.state.doc.toString()).toBe(source);
      expect(root.textContent).toBe("Hello bold");
      expect(root.querySelector("strong")?.textContent).toBe("bold");
      expect(root.childNodes.length).toBe(1);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });
  it("drops obsolete handoff coordinates before adopting a fresh external tree", async () => {
    const view = new EditorView({
      parent: document.createElement("div"),
      state: EditorState.create({ doc: "first", extensions: [history()] }),
    });
    setActiveEditorView(view);
    const cancelled = vi.fn();
    const tree = (source: string) => {
      const block = buildEditableProjections(
        unified().use(remarkParse).parse(source),
        source,
      )[0]!;
      const editing: PreviewEditingContext = {
        blocks: [block],
        source,
        renderedSource: source,
        readOnly: false,
        blockLabel: "Edit rendered text",
        onRefusal: vi.fn(),
        onRestoreSelection: vi.fn(),
        onCancelSelection: cancelled,
        registerBlock: vi.fn(),
      };
      return (
        <EditableBlock tag="p" block={block} editing={editing}>
          {source}
        </EditableBlock>
      );
    };
    const { getByRole, rerender } = render(tree("first"));
    const root = getByRole("textbox");
    try {
      root.focus();
      restoreEditableSelection(root, 5);
      fireEvent.keyDown(root, { key: "Enter" });
      expect(view.state.doc.toString()).toBe("first\n\n");
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: "firstabcd" },
      });
      rerender(tree("firstabcd"));
      await act(async () => {
        await Promise.resolve();
      });
      expect(cancelled).toHaveBeenCalled();
      expect(root.textContent).toBe("firstabcd");
      const text = root.querySelector("span")!.firstChild as Text;
      text.appendData("x");
      restoreEditableSelection(root, 10);
      fireEvent.input(root, { inputType: "insertText", data: "x" });
      expect(view.state.doc.toString()).toBe("firstabcdx");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });
  it.each([
    { text: "x".repeat(100001), enter: false },
    { text: "x\n".repeat(50001), enter: false },
    { text: "x\n".repeat(50001), enter: true },
  ])(
    "preserves an oversized paste without projecting its characters or lines ($enter)",
    ({ text, enter }) => {
      const source = "first";
      const block = buildEditableProjections(
        unified().use(remarkParse).parse(source),
        source,
      )[0]!;
      const view = new EditorView({
        parent: document.createElement("div"),
        state: EditorState.create({ doc: source, extensions: [history()] }),
      });
      setActiveEditorView(view);
      const editing: PreviewEditingContext = {
        blocks: [block],
        source,
        renderedSource: source,
        readOnly: false,
        blockLabel: "Edit rendered text",
        onRefusal: vi.fn(),
        onRestoreSelection: vi.fn(),
        registerBlock: vi.fn(),
      };
      const { getByRole } = render(
        <EditableBlock tag="p" block={block} editing={editing}>
          {source}
        </EditableBlock>,
      );
      const root = getByRole("textbox");
      try {
        root.focus();
        restoreEditableSelection(root, source.length);
        if (enter) fireEvent.keyDown(root, { key: "Enter" });
        fireEvent.paste(root, { clipboardData: { getData: () => text } });
        const normalized = text.split("\n").map(escapePreviewText).join("\n\n");
        expect(view.state.doc.toString()).toBe(
          source + (enter ? "\n\n" : "") + normalized,
        );
        expect(root.querySelectorAll("*").length).toBeLessThan(5);
        const accepted = view.state.doc.toString();
        root.append(document.createTextNode("unsafe"));
        fireEvent.input(root, { inputType: "insertText", data: "unsafe" });
        expect(view.state.doc.toString()).toBe(accepted);
      } finally {
        clearActiveEditorView(view);
        view.destroy();
      }
    },
  );
  it("retains every rapid character and caret when React effects carry older source snapshots", () => {
    const source = "External clean update.";
    const block = buildEditableProjections(
      unified().use(remarkParse).parse(source),
      source,
    )[0]!;
    const view = new EditorView({
      parent: document.createElement("div"),
      state: EditorState.create({ doc: source, extensions: [history()] }),
    });
    setActiveEditorView(view);
    const refusal = vi.fn();
    const context = (): PreviewEditingContext => ({
      blocks: [block],
      source,
      renderedSource: source,
      readOnly: false,
      blockLabel: "Edit rendered text",
      onRefusal: refusal,
      onRestoreSelection: vi.fn(),
      registerBlock: vi.fn(),
    });
    const tree = () => (
      <EditableBlock tag="p" block={block} editing={context()}>
        {source}
      </EditableBlock>
    );
    const { getByRole, rerender } = render(tree());
    const root = getByRole("textbox");
    root.focus();
    restoreEditableSelection(root, source.length);
    let visible = source;
    try {
      for (const character of " Local unsaved.") {
        const target = root.querySelector("span")?.firstChild;
        expect(target?.nodeType).toBe(Node.TEXT_NODE);
        (target as Text).appendData(character);
        visible += character;
        restoreEditableSelection(root, visible.length);
        fireEvent.input(root, { inputType: "insertText", data: character });
        // Models a queued unrelated React/worker render, whose captured props precede
        // the synchronous canonical transaction already accepted above.
        rerender(tree());
        expect(root.textContent).toBe(visible);
        expect(document.activeElement).toBe(root);
        expect(window.getSelection()?.anchorOffset).toBe(visible.length);
      }
      expect(view.state.doc.toString()).toBe(
        source + escapePreviewText(" Local unsaved."),
      );
      expect(refusal).not.toHaveBeenCalled();
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });
});
