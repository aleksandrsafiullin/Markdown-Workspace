import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
} from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { xml } from "@codemirror/lang-xml";
import { indentUnit, syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import type { EditorFontFamily } from "../../domain/settings/app-settings-v1";
import type { EffectiveEditorSettings } from "../../domain/editor/effective-editor-settings";
import {
  createImagePasteDropExtension,
  type ImagePasteDropHandlers,
} from "./image-paste-drop";
import { syncHighlightExtension } from "./editor-sync-highlight";
import { unsavedHighlightExtension } from "./editor-unsaved-highlight";

/** Marks a transaction that syncs CodeMirror from React `value` (external reload / props). */
export const PROP_SYNC_ANNOTATION = Annotation.define<boolean>();

// Theme variables update immediately when the OS or app theme changes.
const editorSyntax = HighlightStyle.define([
  { tag: tags.meta, color: "var(--color-fg-secondary)" },
  { tag: tags.heading, fontWeight: "bold" },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, textDecoration: "underline" },
  {
    tag: [
      tags.url,
      tags.atom,
      tags.bool,
      tags.labelName,
      tags.definition(tags.variableName),
      tags.definition(tags.propertyName),
    ],
    color: "var(--editor-blue)",
  },
  {
    tag: [
      tags.keyword,
      tags.namespace,
      tags.className,
      tags.typeName,
      tags.local(tags.variableName),
    ],
    color: "var(--editor-purple)",
  },
  { tag: [tags.literal, tags.inserted], color: "var(--editor-green)" },
  {
    tag: [tags.string, tags.regexp, tags.deleted, tags.invalid],
    color: "var(--editor-red)",
  },
  { tag: [tags.comment, tags.contentSeparator], color: "var(--color-fg-secondary)" },
]);

export const editorPhrasesCompartment = new Compartment();
export const readOnlyCompartment = new Compartment();
export const lineNumbersCompartment = new Compartment();
export const lineWrapCompartment = new Compartment();
export const tabSizeCompartment = new Compartment();
export const highlightActiveLineCompartment = new Compartment();
export const themeCompartment = new Compartment();
export const indentCompartment = new Compartment();

/** Safe enum font stacks — no arbitrary CSS font injection. */
export const EDITOR_FONT_FAMILY_CSS: Record<EditorFontFamily, string> = {
  "system-mono":
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  "platform-mono": "var(--font-family-mono, monospace)",
};

export function editorFontTheme(settings: {
  readonly fontFamily: EditorFontFamily;
  readonly fontSizePx: number;
}): Extension {
  const fontFamily = EDITOR_FONT_FAMILY_CSS[settings.fontFamily];
  const fontSize = `${settings.fontSizePx}px`;
  return EditorView.baseTheme({
    "&": {
      fontSize,
    },
    ".cm-content": {
      fontFamily,
      fontSize,
    },
    ".cm-gutters": {
      fontFamily,
      fontSize,
    },
  });
}

export function editorIndentUnit(settings: {
  readonly indentWithTabs: boolean;
  readonly tabSize: number;
}): Extension {
  return indentUnit.of(settings.indentWithTabs ? "\t" : " ".repeat(settings.tabSize));
}

export function editorPreferenceExtensions(
  settings: EffectiveEditorSettings,
  options: { readonly isReadOnly?: boolean } = {},
): Extension[] {
  return [
    lineNumbersCompartment.of(settings.lineNumbers ? lineNumbers() : []),
    lineWrapCompartment.of(settings.lineWrapping ? EditorView.lineWrapping : []),
    tabSizeCompartment.of(EditorState.tabSize.of(settings.tabSize)),
    readOnlyCompartment.of(EditorState.readOnly.of(options.isReadOnly ?? false)),
    highlightActiveLineCompartment.of(
      settings.highlightActiveLine ? highlightActiveLine() : [],
    ),
    themeCompartment.of(
      editorFontTheme({
        fontFamily: settings.fontFamily,
        fontSizePx: settings.fontSizePx,
      }),
    ),
    indentCompartment.of(editorIndentUnit(settings)),
  ];
}

/** Reconfigure preference compartments without recreating the EditorView. */
export function reconfigureEditorPreferences(
  view: EditorView,
  settings: EffectiveEditorSettings,
  options: { readonly isReadOnly?: boolean } = {},
): void {
  view.dispatch({
    effects: [
      readOnlyCompartment.reconfigure(
        EditorState.readOnly.of(options.isReadOnly ?? false),
      ),
      lineNumbersCompartment.reconfigure(settings.lineNumbers ? lineNumbers() : []),
      lineWrapCompartment.reconfigure(
        settings.lineWrapping ? EditorView.lineWrapping : [],
      ),
      tabSizeCompartment.reconfigure(EditorState.tabSize.of(settings.tabSize)),
      highlightActiveLineCompartment.reconfigure(
        settings.highlightActiveLine ? highlightActiveLine() : [],
      ),
      themeCompartment.reconfigure(
        editorFontTheme({
          fontFamily: settings.fontFamily,
          fontSizePx: settings.fontSizePx,
        }),
      ),
      indentCompartment.reconfigure(editorIndentUnit(settings)),
    ],
  });
}

export function createEditorExtensions(
  settings: EffectiveEditorSettings,
  options: {
    readonly placeholderText?: string;
    readonly onUpdate?: (text: string) => void;
    /**
     * Fires on every doc change (including PROP_SYNC). Used by UCHG host
     * debounce — do not confuse with `onUpdate` (user edits only).
     */
    readonly onDocChanged?: (text: string) => void;
    readonly onSelectionChange?: (
      line: number,
      column: number,
      selectionLength: number,
    ) => void;
    readonly isReadOnly?: boolean;
    readonly imagePasteDrop?: ImagePasteDropHandlers;
    /**
     * Editor language pack. Default: markdown.
     * SVG tabs use `xml` (SVG/XML highlighting without Markdown behaviors).
     * `plain` keeps no language extension.
     */
    readonly language?: "markdown" | "plain" | "xml";
  } = {},
) {
  const languageMode = options.language ?? "markdown";
  const languageExtension =
    languageMode === "markdown" ? [markdown()] : languageMode === "xml" ? [xml()] : [];
  const extensions = [
    editorPhrasesCompartment.of([]),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    highlightSelectionMatches(),
    syntaxHighlighting(editorSyntax, { fallback: true }),
    ...languageExtension,
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    ...editorPreferenceExtensions(settings, { isReadOnly: options.isReadOnly }),
    ...syncHighlightExtension,
    ...unsavedHighlightExtension,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        const text = update.state.doc.toString();
        const fromProps = update.transactions.some((tr) =>
          tr.annotation(PROP_SYNC_ANNOTATION),
        );
        if (!fromProps) {
          options.onUpdate?.(text);
        }
        options.onDocChanged?.(text);
      }
      if (update.selectionSet || update.docChanged) {
        const main = update.state.selection.main;
        const line = update.state.doc.lineAt(main.head);
        options.onSelectionChange?.(
          line.number,
          main.head - line.from + 1,
          Math.max(0, main.to - main.from),
        );
      }
    }),
  ];

  if (options.imagePasteDrop) {
    extensions.push(createImagePasteDropExtension(options.imagePasteDrop));
  }

  if (options.placeholderText) {
    extensions.push(placeholder(options.placeholderText));
  }

  return extensions;
}

export function createEditorState(
  doc: string,
  settings: EffectiveEditorSettings,
  options: Parameters<typeof createEditorExtensions>[1] = {},
): EditorState {
  return EditorState.create({
    doc,
    extensions: createEditorExtensions(settings, options),
  });
}

export function createEditorView(parent: HTMLElement, state: EditorState): EditorView {
  return new EditorView({ state, parent });
}
