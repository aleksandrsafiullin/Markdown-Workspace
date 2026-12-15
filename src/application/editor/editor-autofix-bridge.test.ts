import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import {
  extractLinkCandidates,
  mergeLinkDiagnostics,
} from "../../domain/diagnostics/link-diagnostics";
import { analyzeStructureDiagnostics } from "../../domain/diagnostics/structure-diagnostics";
import {
  applyDiagnosticAutofixViaActiveEditor,
  caretOffsetAfterAutofix,
  resolveFreshAutofix,
} from "./editor-autofix-bridge";
import { clearActiveEditorView, setActiveEditorView } from "./editor-format-bridge";

function createView(doc: string): EditorView {
  const parent = document.createElement("div");
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(0),
      extensions: [history()],
    }),
  });
}

afterEach(() => {
  clearActiveEditorView();
});

describe("editor-autofix-bridge", () => {
  it("returns false when no editor is registered", () => {
    const diags = analyzeStructureDiagnostics("```js\nopen\n");
    const unclosed = diags.find((d) => d.kind === "code-fence");
    expect(unclosed).toBeDefined();
    expect(applyDiagnosticAutofixViaActiveEditor(unclosed!)).toBe(false);
  });

  it("will not edit a read-only view or a changed buffer containing the same marker", () => {
    const text = "🔥 ***word*";
    const issue = analyzeStructureDiagnostics(text)[0]!;
    const view = createView(text);
    setActiveEditorView(view);
    try {
      expect(applyDiagnosticAutofixViaActiveEditor(issue, "🔥 ***text*")).toBe(false);
      expect(resolveFreshAutofix("🔥 ***word**", issue)).toBeNull();
      view.setState(
        EditorState.create({ doc: text, extensions: [EditorState.readOnly.of(true)] }),
      );
      expect(applyDiagnosticAutofixViaActiveEditor(issue, text)).toBe(false);
      expect(view.state.doc.toString()).toBe(text);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("keeps a confirmed inline fix separate from typing and supports one-step undo", () => {
    const text = "Intro\n\n***word*";
    const issue = analyzeStructureDiagnostics(text)[0]!;
    const view = createView(text.slice(0, -1));
    setActiveEditorView(view);
    try {
      view.dispatch({
        changes: { from: view.state.doc.length, insert: "*" },
        userEvent: "input.type",
      });
      expect(applyDiagnosticAutofixViaActiveEditor(issue, text)).toBe(true);
      expect(view.state.doc.toString()).toBe("Intro\n\n***word***");
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe(text);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("applies fresh unclosed fence autofix through CM (undoable)", () => {
    const text = "```js\nstill open\n";
    const diags = analyzeStructureDiagnostics(text);
    const unclosed = diags.find((d) => d.kind === "code-fence");
    expect(unclosed?.fix?.mode).toBe("autofix");

    const view = createView(text);
    setActiveEditorView(view);
    try {
      expect(applyDiagnosticAutofixViaActiveEditor(unclosed!)).toBe(true);
      const fixed = view.state.doc.toString();
      expect(
        analyzeStructureDiagnostics(fixed).some((d) => d.kind === "code-fence"),
      ).toBe(false);
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe(text);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("refuses stale EOF closer after buffer already closed", () => {
    const text = "```js\nstill open\n";
    const diags = analyzeStructureDiagnostics(text);
    const unclosed = diags.find((d) => d.kind === "code-fence")!;
    const once = text + "```\n";

    // Stale diagnostic from pre-fix scan must not yield a fresh autofix.
    expect(resolveFreshAutofix(once, unclosed)).toBeNull();

    const view = createView(once);
    setActiveEditorView(view);
    try {
      expect(applyDiagnosticAutofixViaActiveEditor(unclosed)).toBe(false);
      expect(view.state.doc.toString()).toBe(once);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("places caret at end of mid-doc link ) insert (not EOF)", () => {
    const text = [
      "intro",
      "before [Malformed link](https://example.com after",
      "trailing paragraph",
      "",
    ].join("\n");
    const candidates = extractLinkCandidates({ text, documentPath: null });
    const diags = mergeLinkDiagnostics(candidates, [], text);
    const linkParen = diags.find((d) => d.kind === "link-missing-paren");
    expect(linkParen?.fix?.mode).toBe("autofix");

    const caret = caretOffsetAfterAutofix(text, linkParen!.fix!);
    expect(caret).toBeGreaterThan(0);
    expect(caret).toBeLessThan(text.length + 1);

    const view = createView(text);
    setActiveEditorView(view);
    try {
      expect(applyDiagnosticAutofixViaActiveEditor(linkParen!)).toBe(true);
      const fixed = view.state.doc.toString();
      expect(fixed).toContain(")");
      expect(view.state.selection.main.head).toBe(caret);
      // Must not jump to document EOF when the edit is mid-buffer.
      expect(view.state.selection.main.head).toBeLessThan(fixed.length);
      expect(fixed.slice(caret)).toContain("trailing paragraph");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("applies trailing-whitespace suggest edits via confirmed path", () => {
    const text = "hello   \nworld\n";
    const diags = analyzeStructureDiagnostics(text);
    const trail = diags.find((d) => d.kind === "trailing-whitespace");
    expect(trail?.fix?.mode).toBe("suggest");
    expect(trail?.fix?.edits.length).toBeGreaterThan(0);

    expect(resolveFreshAutofix(text, trail!)).not.toBeNull();

    const view = createView(text);
    setActiveEditorView(view);
    try {
      expect(applyDiagnosticAutofixViaActiveEditor(trail!)).toBe(true);
      expect(view.state.doc.toString()).toBe("hello  \nworld\n");
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe(text);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it("refuses empty-edit suggest proposals (security / advisory)", () => {
    const text = ["# A", "## Dup", "## Dup"].join("\n");
    const dup = analyzeStructureDiagnostics(text).find(
      (d) => d.kind === "duplicate-heading",
    );
    expect(dup?.fix?.edits).toEqual([]);
    expect(resolveFreshAutofix(text, dup!)).toBeNull();
  });

  it("refuses stale trailing-whitespace after buffer already trimmed", () => {
    const dirty = "hello   \nworld\n";
    const trail = analyzeStructureDiagnostics(dirty).find(
      (d) => d.kind === "trailing-whitespace",
    );
    expect(trail).toBeTruthy();
    const clean = "hello\nworld\n";
    expect(resolveFreshAutofix(clean, trail!)).toBeNull();

    const view = createView(clean);
    setActiveEditorView(view);
    try {
      expect(applyDiagnosticAutofixViaActiveEditor(trail!)).toBe(false);
      expect(view.state.doc.toString()).toBe(clean);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });
});
