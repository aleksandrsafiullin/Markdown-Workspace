import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

/** Set or clear the SYNC-04 editor cue line (independent of highlightActiveLine). */
export const setSyncHighlightLineEffect = StateEffect.define<number | null>();

function decorationsForLine(
  doc: { readonly lines: number; line: (n: number) => { from: number } },
  line: number | null,
): DecorationSet {
  if (line == null) {
    return Decoration.none;
  }
  const n = Math.min(Math.max(1, Math.floor(line)), doc.lines);
  const docLine = doc.line(n);
  return Decoration.set([
    Decoration.line({ class: "cm-sync-source-line" }).range(docLine.from),
  ]);
}

export const syncHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setSyncHighlightLineEffect)) {
        next = decorationsForLine(tr.state.doc, effect.value);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const syncHighlightTheme = EditorView.baseTheme({
  /* Left-edge cue only — full-line fill fights CM text selection visibility. */
  ".cm-sync-source-line": {
    backgroundColor: "transparent",
    boxShadow: "inset 3px 0 0 var(--color-accent, #4c8bf5)",
  },
});

export const syncHighlightExtension = [syncHighlightField, syncHighlightTheme];

export function dispatchSyncHighlightLine(view: EditorView, line: number | null): void {
  view.dispatch({
    effects: setSyncHighlightLineEffect.of(line),
  });
}
