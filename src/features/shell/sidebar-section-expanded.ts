import type { SidebarPaneId } from "./sidebar-pane-layout";

export const SIDEBAR_SECTIONS_STORAGE_KEY = "markdown-workspace.sidebar.sections.v1";

export type SidebarSectionId = SidebarPaneId;
export type SidebarSectionExpandedState = Readonly<Record<SidebarSectionId, boolean>>;

export const DEFAULT_SIDEBAR_SECTION_EXPANDED: SidebarSectionExpandedState = {
  roots: true,
  files: true,
  outline: true,
  recent: true,
  diagnostics: true,
};

function readFlag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Load section expanded flags; invalid / missing → all expanded. */
export function readSidebarSectionExpanded(): SidebarSectionExpandedState {
  try {
    const raw = globalThis.localStorage?.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SIDEBAR_SECTION_EXPANDED;
    }
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_SIDEBAR_SECTION_EXPANDED;
    }
    const record = parsed as Record<string, unknown>;
    return {
      roots: readFlag(record.roots, true),
      files: readFlag(record.files, true),
      outline: readFlag(record.outline, true),
      recent: readFlag(record.recent, true),
      diagnostics: readFlag(record.diagnostics, true),
    };
  } catch {
    return DEFAULT_SIDEBAR_SECTION_EXPANDED;
  }
}

export function writeSidebarSectionExpanded(state: SidebarSectionExpandedState): void {
  try {
    globalThis.localStorage?.setItem(
      SIDEBAR_SECTIONS_STORAGE_KEY,
      JSON.stringify(state),
    );
  } catch {
    // Quota / private mode — non-fatal.
  }
}
