export const SIDEBAR_PANE_IDS = [
  "roots",
  "files",
  "outline",
  "recent",
  "diagnostics",
] as const;

export type SidebarPaneId = (typeof SIDEBAR_PANE_IDS)[number];
export type SidebarPaneHeights = Partial<Record<SidebarPaneId, number>>;

export interface SidebarPanePreference {
  readonly height: number;
  /** Intrinsic demand when the user resized; changed content returns to auto. */
  readonly contentHeight: number;
}

export type SidebarPanePreferences = Partial<
  Record<SidebarPaneId, SidebarPanePreference>
>;

export interface SidebarPaneMetric {
  readonly id: SidebarPaneId;
  readonly minimum: number;
  readonly preferred: number;
  readonly collapsed: boolean;
}

export const SIDEBAR_HEIGHTS_STORAGE_KEY = "markdown-workspace.sidebar.heights.v2";
const MAX_STORED_HEIGHT = 10_000;
const MAX_CONTENT_HEIGHT = 100_000_000;

function validPreference(value: unknown): value is SidebarPanePreference {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const preference = value as Record<string, unknown>;
  return (
    typeof preference.height === "number" &&
    Number.isFinite(preference.height) &&
    preference.height >= 24 &&
    preference.height <= MAX_STORED_HEIGHT &&
    typeof preference.contentHeight === "number" &&
    Number.isFinite(preference.contentHeight) &&
    preference.contentHeight >= 24 &&
    preference.contentHeight <= MAX_CONTENT_HEIGHT
  );
}

export function readSidebarPanePreferences(): SidebarPanePreferences {
  try {
    const value: unknown = JSON.parse(
      globalThis.localStorage?.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY) ?? "null",
    );
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const record = value as Record<string, unknown>;
    const preferences: SidebarPanePreferences = {};
    for (const id of SIDEBAR_PANE_IDS) {
      const preference = record[id];
      if (validPreference(preference)) {
        preferences[id] = {
          height: preference.height,
          contentHeight: preference.contentHeight,
        };
      }
    }
    return preferences;
  } catch {
    return {};
  }
}

export function writeSidebarPanePreferences(preferences: SidebarPanePreferences): void {
  try {
    const bounded: SidebarPanePreferences = {};
    for (const id of SIDEBAR_PANE_IDS) {
      const preference = preferences[id];
      if (validPreference(preference)) {
        bounded[id] = {
          height: preference.height,
          contentHeight: preference.contentHeight,
        };
      }
    }
    globalThis.localStorage?.setItem(
      SIDEBAR_HEIGHTS_STORAGE_KEY,
      JSON.stringify(bounded),
    );
  } catch {
    // Layout preferences are optional in private mode / exhausted storage.
  }
}

/** Max-min fair allocation: short sections keep their content height. */
export function allocateSidebarPaneHeights(
  panes: readonly SidebarPaneMetric[],
  available: number,
  manual: SidebarPanePreferences,
): SidebarPaneHeights {
  const heights: SidebarPaneHeights = {};
  let remaining = Math.max(
    0,
    available - panes.reduce((sum, pane) => sum + pane.minimum, 0),
  );
  const pending = panes.map((pane) => {
    heights[pane.id] = pane.minimum;
    const preference = manual[pane.id];
    // Also tolerates old numeric in-memory state during development hot reload.
    const preferred =
      validPreference(preference) && preference.contentHeight === pane.preferred
        ? preference.height
        : pane.preferred;
    return {
      id: pane.id,
      demand: pane.collapsed ? 0 : Math.max(0, preferred - pane.minimum),
    };
  });
  let hungry = pending.filter((pane) => pane.demand > 0);
  while (hungry.length && remaining > 0.01) {
    const share = remaining / hungry.length;
    for (const pane of hungry) {
      const addition = Math.min(share, pane.demand);
      heights[pane.id] = (heights[pane.id] ?? 0) + addition;
      pane.demand -= addition;
      remaining -= addition;
    }
    hungry = hungry.filter((pane) => pane.demand > 0);
  }
  return heights;
}

export function sidebarBoundaryRange(
  panes: readonly SidebarPaneMetric[],
  heights: SidebarPaneHeights,
  boundary: number,
  available: number,
): { minimum: number; maximum: number; value: number } {
  const before = panes.slice(0, boundary + 1);
  const after = panes.slice(boundary + 1);
  const sum = (items: readonly SidebarPaneMetric[], minimum: boolean) =>
    items.reduce(
      (total, pane) => total + (minimum ? pane.minimum : (heights[pane.id] ?? 0)),
      0,
    );
  return {
    minimum: sum(before, true),
    maximum: Math.max(available, sum(panes, false)) - sum(after, true),
    value: sum(before, false),
  };
}

/** Move a boundary, borrowing from the nearest open neighbours first. */
export function resizeSidebarBoundary(
  panes: readonly SidebarPaneMetric[],
  heights: SidebarPaneHeights,
  boundary: number,
  delta: number,
  available: number,
): SidebarPaneHeights {
  const before = panes.slice(0, boundary + 1).filter((pane) => !pane.collapsed);
  const after = panes.slice(boundary + 1).filter((pane) => !pane.collapsed);
  if (!before.length || !after.length) return heights;
  const range = sidebarBoundaryRange(panes, heights, boundary, available);
  const movement = Math.max(
    range.minimum - range.value,
    Math.min(range.maximum - range.value, delta),
  );
  const donors = movement >= 0 ? after : [...before].reverse();
  const receiver = movement >= 0 ? before[before.length - 1] : after[0];
  const next = { ...heights };
  let remaining = Math.abs(movement);
  for (const pane of donors) {
    const height = next[pane.id] ?? pane.minimum;
    const taken = Math.min(remaining, height - pane.minimum);
    next[pane.id] = height - taken;
    remaining -= taken;
  }
  // Positive movement can also use unallocated space below compact sections.
  next[receiver.id] = (next[receiver.id] ?? receiver.minimum) + Math.abs(movement);
  return next;
}

/** A collapsed panel keeps its last expanded preference when neighbours move. */
export function rememberSidebarPaneHeights(
  panes: readonly SidebarPaneMetric[],
  heights: SidebarPaneHeights,
  previous: SidebarPanePreferences,
): SidebarPanePreferences {
  const next = { ...previous };
  for (const pane of panes) {
    const height = heights[pane.id];
    if (!pane.collapsed && height !== undefined) {
      next[pane.id] = { height, contentHeight: pane.preferred };
    }
  }
  return next;
}
