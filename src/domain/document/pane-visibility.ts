import type { ViewMode } from "./types";

/** Per-document pane flags; invariant: at least one true. */
export interface PaneVisibility {
  readonly editorVisible: boolean;
  readonly previewVisible: boolean;
}

export const DEFAULT_PANE_VISIBILITY: PaneVisibility = {
  editorVisible: false,
  previewVisible: true,
};

/** Clamp both-off → the preview-first default (domain last-pane invariant). */
export function clampPaneVisibility(value: PaneVisibility): PaneVisibility {
  if (!value.editorVisible && !value.previewVisible) {
    return DEFAULT_PANE_VISIBILITY;
  }
  return value;
}

/**
 * Legacy triad → booleans.
 * Explicit legacy choices are preserved; absent/unknown modes use preview first.
 */
export function migrateLegacyViewMode(value: unknown): PaneVisibility {
  if (value === "read") {
    return { editorVisible: false, previewVisible: true };
  }
  if (value === "edit") {
    return { editorVisible: true, previewVisible: false };
  }
  if (value === "split") {
    return { editorVisible: true, previewVisible: true };
  }
  return DEFAULT_PANE_VISIBILITY;
}

/** Inverse of migration — used for session wire compat writes only (not DocumentSession). */
export function deriveViewMode(visibility: PaneVisibility): ViewMode {
  const { editorVisible, previewVisible } = clampPaneVisibility(visibility);
  if (editorVisible && previewVisible) {
    return "split";
  }
  if (previewVisible) {
    return "read";
  }
  return "edit";
}

/** Map triad → booleans (same as migrate; typed for callers). */
export function paneVisibilityFromViewMode(mode: ViewMode): PaneVisibility {
  return migrateLegacyViewMode(mode);
}

/** Toggle editor; no-op when it would hide the last visible pane. */
export function toggleEditorVisibility(visibility: PaneVisibility): PaneVisibility {
  const current = clampPaneVisibility(visibility);
  if (current.editorVisible && !current.previewVisible) {
    return current;
  }
  return {
    editorVisible: !current.editorVisible,
    previewVisible: current.previewVisible,
  };
}

/** Toggle preview; no-op when it would hide the last visible pane. */
export function togglePreviewVisibility(visibility: PaneVisibility): PaneVisibility {
  const current = clampPaneVisibility(visibility);
  if (current.previewVisible && !current.editorVisible) {
    return current;
  }
  return {
    editorVisible: current.editorVisible,
    previewVisible: !current.previewVisible,
  };
}

/**
 * Session restore: prefer boolean fields when both present; else migrate `viewMode`.
 * `schemaVersion` stays 1.
 */
export function resolveSessionPaneVisibility(entry: {
  readonly editorVisible?: unknown;
  readonly previewVisible?: unknown;
  readonly viewMode?: unknown;
}): PaneVisibility {
  if (
    typeof entry.editorVisible === "boolean" &&
    typeof entry.previewVisible === "boolean"
  ) {
    return clampPaneVisibility({
      editorVisible: entry.editorVisible,
      previewVisible: entry.previewVisible,
    });
  }
  return migrateLegacyViewMode(entry.viewMode);
}

/** Compact status label helper for status bar. */
export type PaneVisibilityStatusKind = "both" | "editor" | "preview";

export function paneVisibilityStatusKind(
  visibility: PaneVisibility,
): PaneVisibilityStatusKind {
  const { editorVisible, previewVisible } = clampPaneVisibility(visibility);
  if (editorVisible && previewVisible) {
    return "both";
  }
  if (editorVisible) {
    return "editor";
  }
  return "preview";
}
