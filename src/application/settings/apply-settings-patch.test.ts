import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS_V1,
  type AppSettingsV1,
} from "../../domain/settings/app-settings-v1";
import {
  applySettingsPatch,
  resetSection,
  sectionSupportsReset,
  wasClamped,
} from "./apply-settings-patch";

function withCustomCss(css: string): AppSettingsV1 {
  return {
    ...DEFAULT_APP_SETTINGS_V1,
    preview: {
      ...DEFAULT_APP_SETTINGS_V1.preview,
      customCss: css,
      syncScroll: false,
      showFrontMatter: false,
      remoteImagePolicy: "block",
      lineNumbers: true,
      fontSizePx: 22,
      fontFamily: "system-mono",
    },
  };
}

describe("resetSection owned keys", () => {
  it("preview reset does not clear customCss", () => {
    const before = withCustomCss("body { color: red; }");
    const next = resetSection(before, "preview");
    expect(next.preview.customCss).toBe("body { color: red; }");
    expect(next.preview.syncScroll).toBe(DEFAULT_APP_SETTINGS_V1.preview.syncScroll);
    expect(next.preview.showFrontMatter).toBe(
      DEFAULT_APP_SETTINGS_V1.preview.showFrontMatter,
    );
    expect(next.preview.remoteImagePolicy).toBe(
      DEFAULT_APP_SETTINGS_V1.preview.remoteImagePolicy,
    );
    expect(next.preview.lineNumbers).toBe(DEFAULT_APP_SETTINGS_V1.preview.lineNumbers);
    expect(next.preview.fontSizePx).toBe(DEFAULT_APP_SETTINGS_V1.preview.fontSizePx);
    expect(next.preview.fontFamily).toBe(DEFAULT_APP_SETTINGS_V1.preview.fontFamily);
  });

  it("advanced reset clears only customCss", () => {
    const before = withCustomCss("body { color: red; }");
    const next = resetSection(before, "advanced");
    expect(next.preview.customCss).toBe("");
    expect(next.preview.syncScroll).toBe(false);
    expect(next.preview.showFrontMatter).toBe(false);
    expect(next.preview.remoteImagePolicy).toBe("block");
    expect(next.preview.lineNumbers).toBe(true);
    expect(next.preview.fontSizePx).toBe(22);
    expect(next.preview.fontFamily).toBe("system-mono");
  });

  it("editor reset restores entire editor object", () => {
    const before = applySettingsPatch(DEFAULT_APP_SETTINGS_V1, {
      editor: {
        fontSizePx: 20,
        lineWrapping: false,
        largeFileOverrides: { forceLineWrapping: false },
      },
    });
    const next = resetSection(before, "editor");
    expect(next.editor).toEqual(DEFAULT_APP_SETTINGS_V1.editor);
  });

  it("files reset restores files object without touching preview", () => {
    const before = {
      ...withCustomCss("x"),
      files: {
        ...DEFAULT_APP_SETTINGS_V1.files,
        recoveryEnabled: false,
        autosaveOriginal: true,
      },
    };
    const next = resetSection(before, "files");
    expect(next.files).toEqual(DEFAULT_APP_SETTINGS_V1.files);
    expect(next.preview.customCss).toBe("x");
  });

  it("privacy has no section reset", () => {
    expect(sectionSupportsReset("privacy")).toBe(false);
    const before = withCustomCss("keep");
    expect(resetSection(before, "privacy")).toBe(before);
  });

  it("general / appearance / updates reset owned keys only", () => {
    const before = applySettingsPatch(withCustomCss("keep"), {
      locale: "ru",
      appearance: { appTheme: "dark", reducedMotion: "on" },
      updates: { automaticChecks: false },
    });
    expect(resetSection(before, "general").locale).toBe("system");
    expect(resetSection(before, "general").preview.customCss).toBe("keep");
    expect(resetSection(before, "appearance").appearance).toEqual(
      DEFAULT_APP_SETTINGS_V1.appearance,
    );
    expect(resetSection(before, "updates").updates).toEqual(
      DEFAULT_APP_SETTINGS_V1.updates,
    );
  });
});

describe("applySettingsPatch", () => {
  it("clamps numeric editor font size", () => {
    const next = applySettingsPatch(DEFAULT_APP_SETTINGS_V1, {
      editor: { fontSizePx: 99 },
    });
    expect(next.editor.fontSizePx).toBe(32);
    expect(wasClamped(99, next.editor.fontSizePx)).toBe(true);
  });

  it("clamps preview font size with previewFontSizePx range", () => {
    const next = applySettingsPatch(DEFAULT_APP_SETTINGS_V1, {
      preview: { fontSizePx: 99 },
    });
    expect(next.preview.fontSizePx).toBe(28);
    expect(wasClamped(99, next.preview.fontSizePx)).toBe(true);

    const tooSmall = applySettingsPatch(DEFAULT_APP_SETTINGS_V1, {
      preview: { fontSizePx: 10 },
    });
    expect(tooSmall.preview.fontSizePx).toBe(12);
  });
});
