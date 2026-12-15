import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS_V1 } from "../settings/app-settings-v1";
import {
  LARGE_FILE_CHAR_THRESHOLD,
  effectiveEditorSettings,
} from "./effective-editor-settings";

describe("effectiveEditorSettings", () => {
  const base = DEFAULT_APP_SETTINGS_V1.editor;

  it("passes through prefs below the large-file threshold", () => {
    const effective = effectiveEditorSettings(
      {
        ...base,
        lineNumbers: true,
        highlightActiveLine: true,
        lineWrapping: false,
      },
      { charLength: LARGE_FILE_CHAR_THRESHOLD },
    );
    expect(effective.lineNumbers).toBe(true);
    expect(effective.highlightActiveLine).toBe(true);
    expect(effective.lineWrapping).toBe(false);
  });

  it("applies default large-file overrides above threshold", () => {
    const effective = effectiveEditorSettings(
      {
        ...base,
        lineNumbers: true,
        highlightActiveLine: true,
        lineWrapping: false,
      },
      { charLength: LARGE_FILE_CHAR_THRESHOLD + 1 },
    );
    expect(effective.lineNumbers).toBe(false);
    expect(effective.highlightActiveLine).toBe(false);
    expect(effective.lineWrapping).toBe(true);
  });

  it("respects disabled override flags", () => {
    const effective = effectiveEditorSettings(
      {
        ...base,
        lineNumbers: true,
        highlightActiveLine: true,
        lineWrapping: false,
        largeFileOverrides: {
          disableLineNumbers: false,
          disableActiveLineHighlight: false,
          forceLineWrapping: false,
        },
      },
      { charLength: LARGE_FILE_CHAR_THRESHOLD + 1 },
    );
    expect(effective.lineNumbers).toBe(true);
    expect(effective.highlightActiveLine).toBe(true);
    expect(effective.lineWrapping).toBe(false);
  });

  it("preserves stored user prefs on the returned object fields that are not overridden", () => {
    const effective = effectiveEditorSettings(
      {
        ...base,
        fontSizePx: 18,
        tabSize: 4,
        indentWithTabs: true,
        fontFamily: "platform-mono",
      },
      { charLength: LARGE_FILE_CHAR_THRESHOLD + 1 },
    );
    expect(effective.fontSizePx).toBe(18);
    expect(effective.tabSize).toBe(4);
    expect(effective.indentWithTabs).toBe(true);
    expect(effective.fontFamily).toBe("platform-mono");
  });
});
