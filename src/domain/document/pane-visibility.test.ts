import { describe, expect, it } from "vitest";
import {
  clampPaneVisibility,
  deriveViewMode,
  migrateLegacyViewMode,
  paneVisibilityFromViewMode,
  paneVisibilityStatusKind,
  resolveSessionPaneVisibility,
  toggleEditorVisibility,
  togglePreviewVisibility,
} from "./pane-visibility";

describe("pane-visibility", () => {
  it("migrates legacy viewMode triad", () => {
    expect(migrateLegacyViewMode("read")).toEqual({
      editorVisible: false,
      previewVisible: true,
    });
    expect(migrateLegacyViewMode("edit")).toEqual({
      editorVisible: true,
      previewVisible: false,
    });
    expect(migrateLegacyViewMode("split")).toEqual({
      editorVisible: true,
      previewVisible: true,
    });
    expect(migrateLegacyViewMode("bogus")).toEqual({
      editorVisible: false,
      previewVisible: true,
    });
    expect(migrateLegacyViewMode(undefined)).toEqual({
      editorVisible: false,
      previewVisible: true,
    });
  });

  it("derives viewMode inverse of migration (round-trip for wire compat)", () => {
    for (const mode of ["read", "edit", "split"] as const) {
      expect(deriveViewMode(migrateLegacyViewMode(mode))).toBe(mode);
      expect(deriveViewMode(paneVisibilityFromViewMode(mode))).toBe(mode);
    }
  });

  it("clamps both-off to preview first", () => {
    expect(
      clampPaneVisibility({ editorVisible: false, previewVisible: false }),
    ).toEqual({ editorVisible: false, previewVisible: true });
  });

  it("toggleEditorVisibility no-ops when editor is last pane", () => {
    const onlyEditor = { editorVisible: true, previewVisible: false };
    expect(toggleEditorVisibility(onlyEditor)).toEqual(onlyEditor);
    expect(
      toggleEditorVisibility({ editorVisible: true, previewVisible: true }),
    ).toEqual({ editorVisible: false, previewVisible: true });
  });

  it("togglePreviewVisibility no-ops when preview is last pane", () => {
    const onlyPreview = { editorVisible: false, previewVisible: true };
    expect(togglePreviewVisibility(onlyPreview)).toEqual(onlyPreview);
    expect(
      togglePreviewVisibility({ editorVisible: true, previewVisible: true }),
    ).toEqual({ editorVisible: true, previewVisible: false });
  });

  it("resolves session entry preferring booleans over legacy viewMode", () => {
    expect(
      resolveSessionPaneVisibility({
        editorVisible: false,
        previewVisible: true,
        viewMode: "edit",
      }),
    ).toEqual({ editorVisible: false, previewVisible: true });
    expect(resolveSessionPaneVisibility({ viewMode: "edit" })).toEqual({
      editorVisible: true,
      previewVisible: false,
    });
    expect(
      resolveSessionPaneVisibility({
        editorVisible: false,
        previewVisible: false,
        viewMode: "edit",
      }),
    ).toEqual({ editorVisible: false, previewVisible: true });
  });

  it("derives status kind for Both / Editor / Preview", () => {
    expect(
      paneVisibilityStatusKind({ editorVisible: true, previewVisible: true }),
    ).toBe("both");
    expect(
      paneVisibilityStatusKind({ editorVisible: true, previewVisible: false }),
    ).toBe("editor");
    expect(
      paneVisibilityStatusKind({ editorVisible: false, previewVisible: true }),
    ).toBe("preview");
  });
});
