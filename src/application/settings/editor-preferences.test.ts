import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { applyEditorPatch, toggleEditorSetting } from "./editor-preferences";

describe("editor-preferences", () => {
  it("toggles boolean editor prefs", () => {
    const next = toggleEditorSetting(DEFAULT_APP_SETTINGS_V1.editor, "lineWrapping");
    expect(next.lineWrapping).toBe(!DEFAULT_APP_SETTINGS_V1.editor.lineWrapping);
    expect(next.lineNumbers).toBe(DEFAULT_APP_SETTINGS_V1.editor.lineNumbers);
  });

  it("applies a patch and clamps font size", () => {
    const next = applyEditorPatch(DEFAULT_APP_SETTINGS_V1, {
      fontSizePx: 99,
      highlightActiveLine: false,
    });
    expect(next.editor.fontSizePx).toBe(32);
    expect(next.editor.highlightActiveLine).toBe(false);
  });
});
