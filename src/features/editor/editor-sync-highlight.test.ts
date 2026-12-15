import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { createEditorState, createEditorView } from "./editor-extensions";
import { dispatchSyncHighlightLine } from "./editor-sync-highlight";

describe("editor sync highlight (SYNC-04)", () => {
  it("shows cm-sync-source-line when highlightActiveLine is false", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = createEditorView(
      parent,
      createEditorState("line one\nline two\nline three", {
        ...DEFAULT_APP_SETTINGS_V1.editor,
        highlightActiveLine: false,
      }),
    );

    expect(parent.querySelector(".cm-activeLine")).toBeNull();

    dispatchSyncHighlightLine(view, 2);
    const cue = parent.querySelector(".cm-sync-source-line");
    expect(cue).not.toBeNull();
    expect(parent.querySelector(".cm-activeLine")).toBeNull();
    // Left-edge mark only — no selection-like fill on the line.
    const style = getComputedStyle(cue!);
    expect(
      style.backgroundColor === "transparent" ||
        style.backgroundColor === "rgba(0, 0, 0, 0)",
    ).toBe(true);

    dispatchSyncHighlightLine(view, null);
    expect(parent.querySelector(".cm-sync-source-line")).toBeNull();

    view.destroy();
    parent.remove();
  });
});
