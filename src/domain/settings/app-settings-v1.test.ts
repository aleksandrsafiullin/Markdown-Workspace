import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS_V1,
  clampAppSettingsV1,
  mergeWithDefaults,
  validateSettingsPayload,
} from "./app-settings-v1";

describe("app-settings-v1", () => {
  it("returns defaults for empty payload", () => {
    const result = validateSettingsPayload(null);
    expect(result.settings).toEqual(DEFAULT_APP_SETTINGS_V1);
    expect(result.quarantined).toBe(false);
  });

  it("defaults recoveryIdleMs to 2000", () => {
    expect(DEFAULT_APP_SETTINGS_V1.files.recoveryIdleMs).toBe(2000);
    expect(DEFAULT_APP_SETTINGS_V1.files.recoveryRetentionDays).toBe(14);
    expect(DEFAULT_APP_SETTINGS_V1.files.recoveryEnabled).toBe(true);
  });

  it("defaults autosaveOriginal OFF and idle 30000", () => {
    expect(DEFAULT_APP_SETTINGS_V1.files.autosaveOriginal).toBe(false);
    expect(DEFAULT_APP_SETTINGS_V1.files.autosaveIdleMs).toBe(30_000);
  });

  it("merges partial settings with defaults", () => {
    const merged = mergeWithDefaults({
      locale: "ru",
      appearance: { appTheme: "dark" },
    });
    expect(merged.locale).toBe("ru");
    expect(merged.appearance.appTheme).toBe("dark");
    expect(merged.appearance.paneOrder).toBe("editor-preview");
    expect(merged.editor.fontSizePx).toBe(DEFAULT_APP_SETTINGS_V1.editor.fontSizePx);
  });

  it("defaults and merges appearance.paneOrder", () => {
    expect(DEFAULT_APP_SETTINGS_V1.appearance.paneOrder).toBe("editor-preview");
    expect(
      mergeWithDefaults({ appearance: { paneOrder: "preview-editor" } }).appearance
        .paneOrder,
    ).toBe("preview-editor");
    expect(
      mergeWithDefaults({ appearance: { paneOrder: "bogus" } }).appearance.paneOrder,
    ).toBe("editor-preview");
    expect(
      clampAppSettingsV1({
        ...DEFAULT_APP_SETTINGS_V1,
        appearance: {
          ...DEFAULT_APP_SETTINGS_V1.appearance,
          paneOrder: "not-a-order" as unknown as "editor-preview",
        },
      }).appearance.paneOrder,
    ).toBe("editor-preview");
  });

  it("clamps numeric values", () => {
    const clamped = clampAppSettingsV1({
      ...DEFAULT_APP_SETTINGS_V1,
      editor: {
        ...DEFAULT_APP_SETTINGS_V1.editor,
        fontSizePx: 100,
      },
      files: {
        ...DEFAULT_APP_SETTINGS_V1.files,
        recoveryRetentionDays: 9999,
      },
    });
    expect(clamped.editor.fontSizePx).toBe(32);
    expect(clamped.files.recoveryRetentionDays).toBe(365);
  });

  it("clamps customCss length to 65536", () => {
    const oversize = "a".repeat(65537);
    const clamped = clampAppSettingsV1({
      ...DEFAULT_APP_SETTINGS_V1,
      preview: {
        ...DEFAULT_APP_SETTINGS_V1.preview,
        customCss: oversize,
      },
    });
    expect(clamped.preview.customCss.length).toBe(65536);
    const merged = mergeWithDefaults({
      preview: { customCss: oversize },
    });
    expect(merged.preview.customCss.length).toBe(65536);
  });

  it("clamps fontSizePx to 10–32 and tabSize to 2|4|8", () => {
    expect(
      clampAppSettingsV1({
        ...DEFAULT_APP_SETTINGS_V1,
        editor: { ...DEFAULT_APP_SETTINGS_V1.editor, fontSizePx: 9 },
      }).editor.fontSizePx,
    ).toBe(10);
    expect(
      clampAppSettingsV1({
        ...DEFAULT_APP_SETTINGS_V1,
        editor: { ...DEFAULT_APP_SETTINGS_V1.editor, fontSizePx: 33 },
      }).editor.fontSizePx,
    ).toBe(32);
    expect(
      mergeWithDefaults({
        editor: { tabSize: 3 },
      }).editor.tabSize,
    ).toBe(DEFAULT_APP_SETTINGS_V1.editor.tabSize);
    expect(mergeWithDefaults({ editor: { tabSize: 8 } }).editor.tabSize).toBe(8);
  });

  it("defaults preview typography and clamps previewFontSizePx independently of editor", () => {
    expect(DEFAULT_APP_SETTINGS_V1.preview.lineNumbers).toBe(false);
    expect(DEFAULT_APP_SETTINGS_V1.preview.fontSizePx).toBe(16);
    expect(DEFAULT_APP_SETTINGS_V1.preview.fontFamily).toBe("system-sans");

    // Editor 10 stays valid; preview rejects/clamps below 12 independently.
    const editorAtMin = clampAppSettingsV1({
      ...DEFAULT_APP_SETTINGS_V1,
      editor: { ...DEFAULT_APP_SETTINGS_V1.editor, fontSizePx: 10 },
      preview: { ...DEFAULT_APP_SETTINGS_V1.preview, fontSizePx: 10 },
    });
    expect(editorAtMin.editor.fontSizePx).toBe(10);
    expect(editorAtMin.preview.fontSizePx).toBe(12);

    expect(
      clampAppSettingsV1({
        ...DEFAULT_APP_SETTINGS_V1,
        preview: { ...DEFAULT_APP_SETTINGS_V1.preview, fontSizePx: 11 },
      }).preview.fontSizePx,
    ).toBe(12);
    expect(
      clampAppSettingsV1({
        ...DEFAULT_APP_SETTINGS_V1,
        preview: { ...DEFAULT_APP_SETTINGS_V1.preview, fontSizePx: 29 },
      }).preview.fontSizePx,
    ).toBe(28);
    expect(
      clampAppSettingsV1({
        ...DEFAULT_APP_SETTINGS_V1,
        editor: { ...DEFAULT_APP_SETTINGS_V1.editor, fontSizePx: 32 },
      }).editor.fontSizePx,
    ).toBe(32);

    const merged = mergeWithDefaults({
      preview: {
        lineNumbers: true,
        fontSizePx: 20,
        fontFamily: "serif",
      },
    });
    expect(merged.preview.lineNumbers).toBe(true);
    expect(merged.preview.fontSizePx).toBe(20);
    expect(merged.preview.fontFamily).toBe("serif");
    expect(merged.schemaVersion).toBe(1);

    expect(
      mergeWithDefaults({ preview: { fontFamily: "comic-sans" } }).preview.fontFamily,
    ).toBe("system-sans");
    expect(mergeWithDefaults({ preview: {} }).preview.lineNumbers).toBe(false);
    expect(mergeWithDefaults({ preview: {} }).preview.fontSizePx).toBe(16);
  });

  it("merges missing highlightActiveLine and largeFileOverrides", () => {
    const merged = mergeWithDefaults({
      schemaVersion: 1,
      editor: {
        fontFamily: "platform-mono",
        fontSizePx: 16,
        lineWrapping: false,
        lineNumbers: false,
        tabSize: 4,
        indentWithTabs: true,
      },
    });
    expect(merged.editor.highlightActiveLine).toBe(true);
    expect(merged.editor.largeFileOverrides).toEqual({
      disableLineNumbers: true,
      disableActiveLineHighlight: true,
      forceLineWrapping: true,
    });
    expect(merged.editor.fontFamily).toBe("platform-mono");
    expect(merged.editor.indentWithTabs).toBe(true);
  });

  it("accepts explicit highlightActiveLine and largeFileOverrides", () => {
    const merged = mergeWithDefaults({
      editor: {
        highlightActiveLine: false,
        largeFileOverrides: {
          disableLineNumbers: false,
          disableActiveLineHighlight: false,
          forceLineWrapping: false,
        },
      },
    });
    expect(merged.editor.highlightActiveLine).toBe(false);
    expect(merged.editor.largeFileOverrides.disableLineNumbers).toBe(false);
    expect(merged.editor.largeFileOverrides.forceLineWrapping).toBe(false);
  });

  it("defaults and clamps imageAssetsRelativeDir", () => {
    expect(DEFAULT_APP_SETTINGS_V1.files.imageAssetsRelativeDir).toBe("assets");
    expect(mergeWithDefaults({ files: {} }).files.imageAssetsRelativeDir).toBe(
      "assets",
    );
    expect(
      mergeWithDefaults({ files: { imageAssetsRelativeDir: "notes/media" } }).files
        .imageAssetsRelativeDir,
    ).toBe("notes/media");
    expect(
      mergeWithDefaults({ files: { imageAssetsRelativeDir: "../escape" } }).files
        .imageAssetsRelativeDir,
    ).toBe("assets");
  });

  it("defaults onboardingDismissed to false and merges additive flag", () => {
    expect(DEFAULT_APP_SETTINGS_V1.onboardingDismissed).toBe(false);
    expect(mergeWithDefaults({}).onboardingDismissed).toBe(false);
    expect(mergeWithDefaults({ onboardingDismissed: true }).onboardingDismissed).toBe(
      true,
    );
  });

  it("flags corrupt payloads", () => {
    const result = validateSettingsPayload("invalid");
    expect(result.quarantined).toBe(true);
    expect(result.settings).toEqual(DEFAULT_APP_SETTINGS_V1);
  });
});
