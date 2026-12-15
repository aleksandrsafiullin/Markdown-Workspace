export const SIDEBAR_LAYOUT_STORAGE_KEY = "markdown-workspace.sidebar.layout.v1";
export const SIDEBAR_MIN_WIDTH = 192;
export const SIDEBAR_MAX_WIDTH = 448;
export const SIDEBAR_DEFAULT_WIDTH = 256;

interface SidebarLayout {
  readonly collapsed: boolean;
  readonly width: number;
}

const defaults: SidebarLayout = { collapsed: false, width: SIDEBAR_DEFAULT_WIDTH };

export function readSidebarLayout(): SidebarLayout {
  try {
    const value: unknown = JSON.parse(
      globalThis.localStorage?.getItem(SIDEBAR_LAYOUT_STORAGE_KEY) ?? "null",
    );
    if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
    const { collapsed, width } = value as Record<string, unknown>;
    return {
      collapsed: collapsed === true,
      width:
        typeof width === "number" &&
        width >= SIDEBAR_MIN_WIDTH &&
        width <= SIDEBAR_MAX_WIDTH
          ? width
          : SIDEBAR_DEFAULT_WIDTH,
    };
  } catch {
    return defaults;
  }
}

export function writeSidebarLayout(layout: SidebarLayout): void {
  try {
    globalThis.localStorage?.setItem(
      SIDEBAR_LAYOUT_STORAGE_KEY,
      JSON.stringify(layout),
    );
  } catch {
    // Private mode / exhausted storage should never block navigation.
  }
}
