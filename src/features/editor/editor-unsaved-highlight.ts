import {
  RangeSet,
  StateEffect,
  StateField,
  type Range,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
  type DecorationSet,
} from "@codemirror/view";
import {
  isUnsavedLineDiffEmpty,
  type UnsavedLineDiff,
} from "../../domain/document/unsaved-line-diff";
import { codePointOffsetToUtf16 } from "./unsaved-highlight-offsets";

export { codePointOffsetToUtf16 };

/** Host payload for UCHG-02 — toggle + model; rebuild decorations via effect only. */
export type UnsavedHighlightPayload = {
  readonly enabled: boolean;
  readonly model: UnsavedLineDiff | null;
};

export const setUnsavedHighlightEffect = StateEffect.define<UnsavedHighlightPayload>();

type UnsavedHighlightChrome = {
  readonly deco: DecorationSet;
  readonly gutters: RangeSet<GutterMarker>;
};

const EMPTY_CHROME: UnsavedHighlightChrome = {
  deco: Decoration.none,
  gutters: RangeSet.empty,
};

/** Delete marker in the dedicated change gutter (count-only; no deleted text). */
class UnsavedDeleteMarker extends GutterMarker {
  constructor(readonly count: number) {
    super();
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof UnsavedDeleteMarker && other.count === this.count;
  }

  override toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-unsaved-del";
    el.dataset.unsavedDeleteCount = String(this.count);
    return el;
  }
}

/** Narrow spacer so the always-mounted gutter keeps a stable minimal width. */
class UnsavedGutterSpacer extends GutterMarker {
  override eq(other: GutterMarker): boolean {
    return other instanceof UnsavedGutterSpacer;
  }

  override toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-unsaved-gutter-spacer";
    return el;
  }
}

const gutterSpacer = new UnsavedGutterSpacer();

/**
 * Inline deleted substring. Not injected into the editable doc (W7).
 * XSS: `createTextNode` only — never innerHTML / insertAdjacentHTML.
 */
class UnsavedInlineDeleteWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  override eq(other: WidgetType): boolean {
    return other instanceof UnsavedInlineDeleteWidget && other.text === this.text;
  }

  override toDOM(_view: EditorView): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-unsaved-del-inline";
    el.contentEditable = "false";
    el.appendChild(document.createTextNode(this.text));
    return el;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

/**
 * Whole-line deleted copy shown as a block widget (W5: extra vertical space /
 * SYNC-ALS Y-drift while the toggle is ON is an accepted residual).
 */
class UnsavedBlockDeleteWidget extends WidgetType {
  readonly texts: readonly string[];

  constructor(texts: readonly string[]) {
    super();
    this.texts = [...texts];
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof UnsavedBlockDeleteWidget &&
      other.texts.length === this.texts.length &&
      other.texts.every((text, index) => text === this.texts[index])
    );
  }

  override toDOM(_view: EditorView): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-unsaved-del-block";
    el.contentEditable = "false";
    for (const text of this.texts) {
      const row = document.createElement("div");
      row.className = "cm-unsaved-del-block-row";
      const raw = typeof text === "string" ? text : "";
      row.appendChild(document.createTextNode(raw.length === 0 ? "\u00a0" : raw));
      el.appendChild(row);
    }
    return el;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function mapLineOffset(
  lineText: string,
  lineFrom: number,
  codePointOffset: number,
): number {
  return lineFrom + codePointOffsetToUtf16(lineText, codePointOffset);
}

function buildChrome(
  doc: Text,
  payload: UnsavedHighlightPayload,
): UnsavedHighlightChrome {
  if (
    !payload.enabled ||
    payload.model == null ||
    isUnsavedLineDiffEmpty(payload.model)
  ) {
    return EMPTY_CHROME;
  }

  const {
    addedLineNumbers,
    deletedMarkers,
    intraLineAdds,
    inlineDeletes,
    blockDeletes,
  } = payload.model;
  const decoRanges: Range<Decoration>[] = [];
  const seenAdds = new Set<number>();

  for (const raw of addedLineNumbers) {
    const line = Math.floor(raw);
    if (!Number.isFinite(line) || line < 1 || line > doc.lines || seenAdds.has(line)) {
      continue;
    }
    seenAdds.add(line);
    decoRanges.push(
      Decoration.line({ class: "cm-unsaved-add" }).range(doc.line(line).from),
    );
  }

  for (const span of intraLineAdds ?? []) {
    const lineNo = Math.floor(span.line);
    if (!Number.isFinite(lineNo) || lineNo < 1 || lineNo > doc.lines) {
      continue;
    }
    if (
      !Number.isFinite(span.from) ||
      !Number.isFinite(span.to) ||
      span.from >= span.to
    ) {
      continue;
    }
    const line = doc.line(lineNo);
    const from = mapLineOffset(line.text, line.from, span.from);
    const to = mapLineOffset(line.text, line.from, span.to);
    if (from >= to) {
      continue;
    }
    decoRanges.push(Decoration.mark({ class: "cm-unsaved-add-mark" }).range(from, to));
  }

  for (const del of inlineDeletes ?? []) {
    const lineNo = Math.floor(del.line);
    if (!Number.isFinite(lineNo) || lineNo < 1 || lineNo > doc.lines) {
      continue;
    }
    if (
      typeof del.text !== "string" ||
      del.text.length === 0 ||
      !Number.isFinite(del.at)
    ) {
      continue;
    }
    const line = doc.line(lineNo);
    const at = mapLineOffset(line.text, line.from, del.at);
    decoRanges.push(
      Decoration.widget({
        widget: new UnsavedInlineDeleteWidget(del.text),
        block: false,
        side: -1,
      }).range(at),
    );
  }

  for (const block of blockDeletes ?? []) {
    const before = Math.floor(block.beforeLine);
    if (!Number.isFinite(before) || before < 1) {
      continue;
    }
    if (!Array.isArray(block.texts) || block.texts.length === 0) {
      continue;
    }
    const widget = new UnsavedBlockDeleteWidget(block.texts);
    if (before === doc.lines + 1) {
      decoRanges.push(
        Decoration.widget({ widget, block: true, side: 1 }).range(
          doc.line(doc.lines).to,
        ),
      );
    } else if (before <= doc.lines) {
      decoRanges.push(
        Decoration.widget({ widget, block: true, side: -1 }).range(
          doc.line(before).from,
        ),
      );
    }
  }

  // Merge delete markers that resolve to the same doc position (e.g. last-line
  // delete + EOF sentinel both clamp to doc.lines).
  const deleteCountsByFrom = new Map<number, number>();
  for (const marker of deletedMarkers) {
    let before = Math.floor(marker.beforeLine);
    if (!Number.isFinite(before) || before < 1) {
      continue;
    }
    // EOF sentinel (doc.lines + 1) → last line; further out-of-range → skip.
    if (before > doc.lines) {
      if (before === doc.lines + 1) {
        before = doc.lines;
      } else {
        continue;
      }
    }
    const count = Math.max(1, Math.floor(marker.count));
    if (!Number.isFinite(count)) {
      continue;
    }
    const from = doc.line(before).from;
    deleteCountsByFrom.set(from, (deleteCountsByFrom.get(from) ?? 0) + count);
  }
  const gutterRanges: Range<GutterMarker>[] = [...deleteCountsByFrom.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([from, count]) => new UnsavedDeleteMarker(count).range(from));

  return {
    deco: decoRanges.length === 0 ? Decoration.none : Decoration.set(decoRanges, true),
    gutters:
      gutterRanges.length === 0 ? RangeSet.empty : RangeSet.of(gutterRanges, true),
  };
}

export const unsavedHighlightField = StateField.define<UnsavedHighlightChrome>({
  create: () => EMPTY_CHROME,
  update(value, tr) {
    // Map as safety net; host debounce rebuilds via effect (preferred path).
    let next: UnsavedHighlightChrome = {
      deco: value.deco.map(tr.changes),
      gutters: value.gutters.map(tr.changes),
    };
    for (const effect of tr.effects) {
      if (effect.is(setUnsavedHighlightEffect)) {
        next = buildChrome(tr.state.doc, effect.value);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field, (v) => v.deco),
});

const unsavedChangeGutter = gutter({
  class: "cm-unsaved-change-gutter",
  renderEmptyElements: false,
  markers: (view) => view.state.field(unsavedHighlightField).gutters,
  initialSpacer: () => gutterSpacer,
  updateSpacer: () => gutterSpacer,
});

export const unsavedHighlightTheme = EditorView.baseTheme({
  /* Low-alpha fill + left edge — avoid opaque fill that hides selection (SYNC-04 lesson). */
  ".cm-unsaved-add": {
    backgroundColor:
      "color-mix(in srgb, var(--color-unsaved-add, #16a34a) 12%, transparent)",
    boxShadow: "inset 3px 0 0 var(--color-unsaved-add, #16a34a)",
  },
  ".cm-unsaved-add-mark": {
    backgroundColor:
      "color-mix(in srgb, var(--color-unsaved-add, #16a34a) 12%, transparent)",
  },
  ".cm-unsaved-change-gutter": {
    width: "4px",
    minWidth: "4px",
    flexShrink: "0",
  },
  ".cm-unsaved-gutter-spacer": {
    width: "4px",
    height: "1px",
  },
  ".cm-unsaved-del": {
    width: "4px",
    minHeight: "100%",
    boxSizing: "border-box",
    backgroundColor: "var(--color-unsaved-del, var(--color-danger-border, #dc2626))",
  },
  ".cm-unsaved-del-inline": {
    textDecoration: "line-through",
    backgroundColor:
      "color-mix(in srgb, var(--color-unsaved-del, var(--color-danger-border, #dc2626)) 12%, transparent)",
    color: "var(--color-unsaved-del, var(--color-danger-border, #dc2626))",
    whiteSpace: "pre-wrap",
    userSelect: "none",
  },
  ".cm-unsaved-del-block": {
    display: "block",
    boxSizing: "border-box",
    width: "100%",
    maxWidth: "100%",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    textDecoration: "line-through",
    backgroundColor:
      "color-mix(in srgb, var(--color-unsaved-del, var(--color-danger-border, #dc2626)) 12%, transparent)",
    color: "var(--color-unsaved-del, var(--color-danger-border, #dc2626))",
    userSelect: "none",
  },
  ".cm-unsaved-del-block-row": {
    whiteSpace: "pre-wrap",
    minHeight: "1em",
  },
});

/** Always-mounted: empty chrome when disabled — no compartment toggle (LOCKED W2). */
export const unsavedHighlightExtension = [
  unsavedHighlightField,
  unsavedChangeGutter,
  unsavedHighlightTheme,
];

export function dispatchUnsavedHighlight(
  view: EditorView,
  payload: UnsavedHighlightPayload,
): void {
  view.dispatch({
    effects: setUnsavedHighlightEffect.of(payload),
  });
}
