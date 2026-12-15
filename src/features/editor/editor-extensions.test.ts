import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { undo, undoDepth } from "@codemirror/commands";
import { getIndentUnit, indentUnit, language } from "@codemirror/language";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import {
  EDITOR_FONT_FAMILY_CSS,
  createEditorState,
  createEditorView,
  editorFontTheme,
  editorIndentUnit,
  PROP_SYNC_ANNOTATION,
  reconfigureEditorPreferences,
} from "./editor-extensions";

describe("editor-extensions preferences", () => {
  const base = DEFAULT_APP_SETTINGS_V1.editor;

  it("maps font families to safe CSS stacks only", () => {
    expect(EDITOR_FONT_FAMILY_CSS["system-mono"]).toContain("ui-monospace");
    expect(EDITOR_FONT_FAMILY_CSS["platform-mono"]).toContain("--font-family-mono");
  });

  it("builds a font theme extension for the configured size", () => {
    const theme = editorFontTheme({
      fontFamily: "system-mono",
      fontSizePx: 18,
    });
    const state = EditorState.create({
      doc: "x",
      extensions: [theme],
    });
    expect(state).toBeTruthy();
    expect(theme).toBeTruthy();
  });

  it("switches indentUnit for spaces vs tabs", () => {
    const spaces = EditorState.create({
      doc: "",
      extensions: [editorIndentUnit({ indentWithTabs: false, tabSize: 4 })],
    });
    expect(getIndentUnit(spaces)).toBe(4);
    expect(spaces.facet(indentUnit)).toBe("    ");

    const tabs = EditorState.create({
      doc: "",
      extensions: [
        EditorState.tabSize.of(4),
        editorIndentUnit({ indentWithTabs: true, tabSize: 4 }),
      ],
    });
    expect(tabs.facet(indentUnit)).toBe("\t");
  });

  it("reconfigure preserves undo history without recreating the view", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const state = createEditorState("hello", base);
    const view = createEditorView(parent, state);

    view.dispatch({
      changes: { from: 5, to: 5, insert: " world" },
    });
    expect(view.state.doc.toString()).toBe("hello world");
    expect(undoDepth(view.state)).toBeGreaterThan(0);

    reconfigureEditorPreferences(view, {
      ...base,
      lineNumbers: false,
      lineWrapping: false,
      highlightActiveLine: false,
      fontSizePx: 20,
      fontFamily: "platform-mono",
      tabSize: 4,
      indentWithTabs: true,
    });

    expect(view.state.doc.toString()).toBe("hello world");
    expect(undoDepth(view.state)).toBeGreaterThan(0);

    undo(view);
    expect(view.state.doc.toString()).toBe("hello");

    view.destroy();
    parent.remove();
  });

  it("applies indentWithTabs via reconfigure", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = createEditorView(
      parent,
      createEditorState("", { ...base, indentWithTabs: false, tabSize: 2 }),
    );

    expect(getIndentUnit(view.state)).toBe(2);

    reconfigureEditorPreferences(view, {
      ...base,
      indentWithTabs: true,
      tabSize: 4,
    });
    expect(view.state.facet(indentUnit)).toBe("\t");

    reconfigureEditorPreferences(view, {
      ...base,
      indentWithTabs: false,
      tabSize: 8,
    });
    expect(getIndentUnit(view.state)).toBe(8);

    view.destroy();
    parent.remove();
  });

  it("reconfigure updates font theme compartment", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = createEditorView(
      parent,
      createEditorState("", { ...base, fontSizePx: 14, fontFamily: "system-mono" }),
    );

    reconfigureEditorPreferences(view, {
      ...base,
      fontSizePx: 22,
      fontFamily: "platform-mono",
    });

    // View identity preserved; theme compartment reconfigured (no throw / no destroy).
    expect(view.dom.isConnected).toBe(true);
    expect(view.state.doc.toString()).toBe("");

    view.destroy();
    parent.remove();
  });

  it("language packs: markdown and xml set language facet; plain omits it", () => {
    const md = createEditorState("<svg/>", base, { language: "markdown" });
    const xmlState = createEditorState("<svg/>", base, { language: "xml" });
    const plain = createEditorState("<svg/>", base, { language: "plain" });
    const mdLang = md.facet(language);
    const xmlLang = xmlState.facet(language);
    expect(mdLang).not.toBeNull();
    expect(xmlLang).not.toBeNull();
    expect(mdLang?.name).toBe("markdown");
    expect(xmlLang?.name).toBe("xml");
    expect(mdLang?.name).not.toBe(xmlLang?.name);
    expect(plain.facet(language)).toBeNull();
  });

  it("prop-sync transactions do not call onUpdate", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const onUpdate = vi.fn();
    const view = createEditorView(
      parent,
      createEditorState("hello", base, { onUpdate }),
    );
    view.dispatch({
      changes: { from: 0, to: 5, insert: "external" },
      annotations: [PROP_SYNC_ANNOTATION.of(true)],
    });
    expect(onUpdate).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe("external");

    view.dispatch({
      changes: { from: 0, to: 8, insert: "typed" },
    });
    expect(onUpdate).toHaveBeenCalledWith("typed");
    view.destroy();
    parent.remove();
  });
});
