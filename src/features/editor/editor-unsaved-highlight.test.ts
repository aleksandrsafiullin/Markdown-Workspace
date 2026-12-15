import { describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import type { UnsavedLineDiff } from "../../domain/document/unsaved-line-diff";
import { createEditorState, createEditorView } from "./editor-extensions";
import {
  codePointOffsetToUtf16,
  dispatchUnsavedHighlight,
  unsavedHighlightField,
} from "./editor-unsaved-highlight";

function model(partial: Partial<UnsavedLineDiff>): UnsavedLineDiff {
  return {
    addedLineNumbers: partial.addedLineNumbers ?? [],
    deletedMarkers: partial.deletedMarkers ?? [],
    truncated: partial.truncated ?? false,
    intraLineAdds: partial.intraLineAdds,
    inlineDeletes: partial.inlineDeletes,
    blockDeletes: partial.blockDeletes,
  };
}

function withEditor(
  doc: string,
  fn: (view: ReturnType<typeof createEditorView>, parent: HTMLElement) => void,
): void {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = createEditorView(
    parent,
    createEditorState(doc, {
      ...DEFAULT_APP_SETTINGS_V1.editor,
      highlightActiveLine: false,
    }),
  );
  try {
    fn(view, parent);
  } finally {
    view.destroy();
    parent.remove();
  }
}

function markRanges(
  view: ReturnType<typeof createEditorView>,
): Array<{ from: number; to: number }> {
  const found: Array<{ from: number; to: number }> = [];
  view.state
    .field(unsavedHighlightField)
    .deco.between(0, view.state.doc.length, (from, to, value) => {
      if (value.spec.class === "cm-unsaved-add-mark") {
        found.push({ from, to });
      }
    });
  return found;
}

describe("codePointOffsetToUtf16 (W6)", () => {
  it("maps code-point 1 in 👍x to UTF-16 index 2", () => {
    expect(codePointOffsetToUtf16("👍x", 1)).toBe(2);
    expect("👍x".length).toBe(3);
  });

  it("clamps to [0, lineText.length]", () => {
    expect(codePointOffsetToUtf16("👍x", 0)).toBe(0);
    expect(codePointOffsetToUtf16("👍x", -4)).toBe(0);
    expect(codePointOffsetToUtf16("👍x", Number.NaN)).toBe(0);
    expect(codePointOffsetToUtf16("👍x", 99)).toBe(3);
    expect(codePointOffsetToUtf16("", 1)).toBe(0);
  });
});

describe("editor unsaved highlight (UCHG-02 / UCHGI-02)", () => {
  it("applies cm-unsaved-add on added lines via effect", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = createEditorView(
      parent,
      createEditorState("line one\nline two\nline three", {
        ...DEFAULT_APP_SETTINGS_V1.editor,
        highlightActiveLine: false,
      }),
    );

    dispatchUnsavedHighlight(view, {
      enabled: true,
      model: model({ addedLineNumbers: [2] }),
    });

    const add = parent.querySelector(".cm-unsaved-add");
    expect(add).not.toBeNull();
    expect(add?.textContent).toContain("line two");

    view.destroy();
    parent.remove();
  });

  it("places cm-unsaved-del gutter marker at beforeLine", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = createEditorView(
      parent,
      createEditorState("keep\nafter", DEFAULT_APP_SETTINGS_V1.editor),
    );

    dispatchUnsavedHighlight(view, {
      enabled: true,
      model: model({
        deletedMarkers: [{ beforeLine: 2, count: 1 }],
        blockDeletes: [{ beforeLine: 2, texts: ["removed"] }],
      }),
    });

    const del = parent.querySelector(".cm-unsaved-del") as HTMLElement | null;
    expect(del).not.toBeNull();
    expect(del?.dataset.unsavedDeleteCount).toBe("1");
    expect(parent.querySelector(".cm-unsaved-change-gutter")).not.toBeNull();

    view.destroy();
    parent.remove();
  });

  it("clears chrome when disabled or model null/empty", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = createEditorView(
      parent,
      createEditorState("a\nb\nc", DEFAULT_APP_SETTINGS_V1.editor),
    );

    dispatchUnsavedHighlight(view, {
      enabled: true,
      model: model({
        addedLineNumbers: [1],
        deletedMarkers: [{ beforeLine: 2, count: 2 }],
        blockDeletes: [{ beforeLine: 2, texts: ["x", "y"] }],
        intraLineAdds: [{ line: 3, from: 0, to: 1 }],
        inlineDeletes: [{ line: 3, at: 1, text: "z" }],
      }),
    });
    expect(parent.querySelector(".cm-unsaved-add")).not.toBeNull();
    expect(parent.querySelector(".cm-unsaved-del")).not.toBeNull();
    expect(parent.querySelector(".cm-unsaved-add-mark")).not.toBeNull();
    expect(parent.querySelector(".cm-unsaved-del-inline")).not.toBeNull();
    expect(parent.querySelector(".cm-unsaved-del-block")).not.toBeNull();

    dispatchUnsavedHighlight(view, {
      enabled: false,
      model: model({ addedLineNumbers: [1] }),
    });
    expect(parent.querySelector(".cm-unsaved-add")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-add-mark")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del-inline")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del-block")).toBeNull();

    dispatchUnsavedHighlight(view, {
      enabled: true,
      model: model({ addedLineNumbers: [1] }),
    });
    expect(parent.querySelector(".cm-unsaved-add")).not.toBeNull();

    dispatchUnsavedHighlight(view, { enabled: true, model: null });
    expect(parent.querySelector(".cm-unsaved-add")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del")).toBeNull();

    dispatchUnsavedHighlight(view, {
      enabled: true,
      model: model({ truncated: true }),
    });
    expect(parent.querySelector(".cm-unsaved-add")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-add-mark")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del-inline")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del-block")).toBeNull();

    // Gutter remains mounted (W2) even when chrome empty.
    expect(parent.querySelector(".cm-unsaved-change-gutter")).not.toBeNull();

    view.destroy();
    parent.remove();
  });

  it("skips out-of-range adds and clamps EOF delete to last line", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = createEditorView(
      parent,
      createEditorState("only\ntwo", DEFAULT_APP_SETTINGS_V1.editor),
    );

    dispatchUnsavedHighlight(view, {
      enabled: true,
      model: model({
        addedLineNumbers: [0, 99, -1],
        deletedMarkers: [{ beforeLine: 3, count: 1 }],
        blockDeletes: [{ beforeLine: 3, texts: ["gone"] }],
      }),
    });

    expect(parent.querySelector(".cm-unsaved-add")).toBeNull();
    const del = parent.querySelector(".cm-unsaved-del") as HTMLElement | null;
    expect(del).not.toBeNull();
    expect(del?.dataset.unsavedDeleteCount).toBe("1");

    dispatchUnsavedHighlight(view, {
      enabled: true,
      model: model({
        deletedMarkers: [{ beforeLine: 50, count: 1 }],
        blockDeletes: [{ beforeLine: 50, texts: ["nope"] }],
      }),
    });
    expect(parent.querySelector(".cm-unsaved-del")).toBeNull();
    expect(parent.querySelector(".cm-unsaved-del-block")).toBeNull();

    view.destroy();
    parent.remove();
  });

  it("append-at-EOL uses a mark on ! only, not a full-line add class", () => {
    withEditor("hello!", (view, parent) => {
      dispatchUnsavedHighlight(view, {
        enabled: true,
        model: model({
          intraLineAdds: [{ line: 1, from: 5, to: 6 }],
        }),
      });

      const mark = parent.querySelector(".cm-unsaved-add-mark");
      expect(mark).not.toBeNull();
      expect(mark?.textContent).toBe("!");
      expect(parent.querySelector(".cm-line.cm-unsaved-add")).toBeNull();

      const ranges = markRanges(view);
      expect(ranges).toEqual([{ from: 5, to: 6 }]);
      expect(view.state.doc.sliceString(5, 6)).toBe("!");
    });
  });

  it("inline delete widget paints text via a text node, never innerHTML", () => {
    const payload = "<img src=x onerror=alert(1)>";
    const innerHtmlOnWidget = vi.fn();
    const insertAdjacentOnWidget = vi.fn();
    const innerDesc = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "innerHTML",
    );
    const originalInsertAdjacent = Element.prototype.insertAdjacentHTML;
    const originalInnerSet = innerDesc?.set;

    Object.defineProperty(HTMLElement.prototype, "innerHTML", {
      configurable: true,
      enumerable: innerDesc?.enumerable,
      get: innerDesc?.get,
      set(this: HTMLElement, value: string) {
        if (
          this.classList?.contains("cm-unsaved-del-inline") ||
          this.classList?.contains("cm-unsaved-del-block") ||
          this.classList?.contains("cm-unsaved-del-block-row")
        ) {
          innerHtmlOnWidget(this.className, value);
        }
        originalInnerSet?.call(this, value);
      },
    });
    Element.prototype.insertAdjacentHTML = function (
      this: Element,
      position: InsertPosition,
      html: string,
    ) {
      if (
        this.classList?.contains("cm-unsaved-del-inline") ||
        this.classList?.contains("cm-unsaved-del-block") ||
        this.classList?.contains("cm-unsaved-del-block-row")
      ) {
        insertAdjacentOnWidget(this.className, position, html);
      }
      return originalInsertAdjacent.call(this, position, html);
    };

    try {
      withEditor("keep", (_view, parent) => {
        dispatchUnsavedHighlight(_view, {
          enabled: true,
          model: model({
            inlineDeletes: [{ line: 1, at: 4, text: payload }],
          }),
        });

        const el = parent.querySelector(".cm-unsaved-del-inline");
        expect(el).not.toBeNull();
        expect(el?.textContent).toBe(payload);
        expect(el?.querySelector("img")).toBeNull();
        expect(el?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
        expect(innerHtmlOnWidget).not.toHaveBeenCalled();
        expect(insertAdjacentOnWidget).not.toHaveBeenCalled();
      });
    } finally {
      if (innerDesc) {
        Object.defineProperty(HTMLElement.prototype, "innerHTML", innerDesc);
      }
      Element.prototype.insertAdjacentHTML = originalInsertAdjacent;
    }
  });

  it("block widget shows deleted line text and wraps empty rows", () => {
    withEditor("keep\nafter", (_view, parent) => {
      dispatchUnsavedHighlight(_view, {
        enabled: true,
        model: model({
          deletedMarkers: [{ beforeLine: 2, count: 2 }],
          blockDeletes: [{ beforeLine: 2, texts: ["removed", ""] }],
        }),
      });

      const block = parent.querySelector(".cm-unsaved-del-block");
      expect(block).not.toBeNull();
      const rows = block?.querySelectorAll(".cm-unsaved-del-block-row");
      expect(rows?.length).toBe(2);
      expect(rows?.[0]?.textContent).toBe("removed");
      expect(rows?.[1]?.textContent).toBe("\u00a0");
      expect(rows?.[0]?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    });
  });

  it("W7: inline + block delete widgets leave the document text unchanged", () => {
    withEditor("keep\nafter", (view) => {
      const before = view.state.doc.toString();
      dispatchUnsavedHighlight(view, {
        enabled: true,
        model: model({
          inlineDeletes: [{ line: 1, at: 4, text: "ed" }],
          blockDeletes: [{ beforeLine: 2, texts: ["removed"] }],
          deletedMarkers: [{ beforeLine: 2, count: 1 }],
        }),
      });
      expect(view.state.doc.toString()).toBe(before);
      expect(view.dom.querySelector(".cm-unsaved-del-inline")?.textContent).toBe("ed");
      expect(view.dom.querySelector(".cm-unsaved-del-block")?.textContent).toContain(
        "removed",
      );
    });
  });

  it("maps astral mark from/to as UTF-16 indexes, not code points", () => {
    const doc = "👍hello!";
    expect(doc.length).toBe(8);
    withEditor(doc, (view, parent) => {
      dispatchUnsavedHighlight(view, {
        enabled: true,
        model: model({
          intraLineAdds: [{ line: 1, from: 6, to: 7 }],
        }),
      });

      const ranges = markRanges(view);
      expect(ranges).toEqual([{ from: 7, to: 8 }]);
      expect(view.state.doc.sliceString(7, 8)).toBe("!");
      expect(parent.querySelector(".cm-unsaved-add-mark")?.textContent).toBe("!");
      expect(parent.querySelector(".cm-line.cm-unsaved-add")).toBeNull();
    });
  });

  it("maps inline delete at after an astral prefix to the UTF-16 gap", () => {
    const doc = "👍hello";
    withEditor(doc, (view, parent) => {
      dispatchUnsavedHighlight(view, {
        enabled: true,
        model: model({
          inlineDeletes: [{ line: 1, at: 6, text: "👍" }],
        }),
      });
      const widget = parent.querySelector(".cm-unsaved-del-inline");
      expect(widget?.textContent).toBe("👍");
      view.state
        .field(unsavedHighlightField)
        .deco.between(0, view.state.doc.length, (from, to, value) => {
          if (value.spec.widget) {
            expect(from).toBe(7);
            expect(to).toBe(7);
          }
        });
    });
  });

  it("skips out-of-range intra spans without throwing", () => {
    withEditor("hello", (view, parent) => {
      expect(() => {
        dispatchUnsavedHighlight(view, {
          enabled: true,
          model: model({
            intraLineAdds: [
              { line: 99, from: 0, to: 1 },
              { line: 1, from: 5, to: 5 },
              { line: 1, from: 8, to: 9 },
              { line: 0, from: 0, to: 1 },
            ],
            inlineDeletes: [{ line: 50, at: 0, text: "x" }],
          }),
        });
      }).not.toThrow();
      expect(parent.querySelector(".cm-unsaved-add-mark")).toBeNull();
      expect(parent.querySelector(".cm-unsaved-del-inline")).toBeNull();
      expect(parent.querySelector(".cm-line.cm-unsaved-add")).toBeNull();
    });
  });

  it("places an EOF block widget after the last line", () => {
    withEditor("keep", (_view, parent) => {
      dispatchUnsavedHighlight(_view, {
        enabled: true,
        model: model({
          blockDeletes: [{ beforeLine: 2, texts: ["tail"] }],
          deletedMarkers: [{ beforeLine: 2, count: 1 }],
        }),
      });
      expect(parent.querySelector(".cm-unsaved-del-block")?.textContent).toContain(
        "tail",
      );
    });
  });
});
