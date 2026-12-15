export type NavigationSource =
  "link" | "anchor" | "outline" | "search" | "quick-open" | "tab";

export interface NavigationEntry {
  readonly documentId?: string;
  readonly path?: string;
  readonly line?: number;
  readonly column?: number;
  readonly matchLength?: number;
  readonly anchorId?: string;
  readonly source: NavigationSource;
  readonly recordedAtMs: number;
}

export const MAX_NAVIGATION_HISTORY = 100;

export interface NavigationHistoryState {
  readonly entries: readonly NavigationEntry[];
  /** Index of the current tip; `-1` when the stack is empty. */
  readonly index: number;
}

export function createNavigationHistory(): NavigationHistoryState {
  return { entries: [], index: -1 };
}

export function getNavigationTip(
  state: NavigationHistoryState,
): NavigationEntry | null {
  if (state.index < 0 || state.index >= state.entries.length) {
    return null;
  }
  return state.entries[state.index] ?? null;
}

export function entryEquals(
  a: NavigationEntry | null | undefined,
  b: NavigationEntry | null | undefined,
): boolean {
  if (!a || !b) {
    return false;
  }

  const sameDocument = sameDocumentIdentity(a, b);
  if (!sameDocument) {
    return false;
  }

  if (a.anchorId !== undefined || b.anchorId !== undefined) {
    return a.anchorId === b.anchorId;
  }

  return (a.line ?? 1) === (b.line ?? 1) && (a.column ?? 1) === (b.column ?? 1);
}

function sameDocumentIdentity(a: NavigationEntry, b: NavigationEntry): boolean {
  if (a.documentId !== undefined && b.documentId !== undefined) {
    return a.documentId === b.documentId;
  }
  if (a.path !== undefined && b.path !== undefined) {
    return a.path === b.path;
  }
  return false;
}

/**
 * Push a new tip. Equal-to-tip pushes are no-ops (index and forward stack unchanged).
 * Otherwise clears forward entries, appends, and trims oldest when over max.
 */
export function pushNavigation(
  state: NavigationHistoryState,
  entry: NavigationEntry,
): NavigationHistoryState {
  const tip = getNavigationTip(state);
  if (entryEquals(tip, entry)) {
    return state;
  }

  const kept = state.index >= 0 ? state.entries.slice(0, state.index + 1) : [];
  const nextEntries = [...kept, entry];
  const trimmed =
    nextEntries.length > MAX_NAVIGATION_HISTORY
      ? nextEntries.slice(nextEntries.length - MAX_NAVIGATION_HISTORY)
      : nextEntries;

  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}

export function canGoBack(state: NavigationHistoryState): boolean {
  return state.index >= 1;
}

export function canGoForward(state: NavigationHistoryState): boolean {
  return state.index >= 0 && state.index < state.entries.length - 1;
}

export function goBack(
  state: NavigationHistoryState,
): { readonly state: NavigationHistoryState; readonly entry: NavigationEntry } | null {
  if (!canGoBack(state)) {
    return null;
  }
  const index = state.index - 1;
  const entry = state.entries[index];
  if (!entry) {
    return null;
  }
  return { state: { ...state, index }, entry };
}

export function goForward(
  state: NavigationHistoryState,
): { readonly state: NavigationHistoryState; readonly entry: NavigationEntry } | null {
  if (!canGoForward(state)) {
    return null;
  }
  const index = state.index + 1;
  const entry = state.entries[index];
  if (!entry) {
    return null;
  }
  return { state: { ...state, index }, entry };
}

/** Remove the entry at `index` and clamp the current index. */
export function pruneEntryAtIndex(
  state: NavigationHistoryState,
  index: number,
): NavigationHistoryState {
  if (index < 0 || index >= state.entries.length) {
    return state;
  }

  const entries = state.entries.filter((_, i) => i !== index);
  if (entries.length === 0) {
    return createNavigationHistory();
  }

  let nextIndex: number;
  if (index < state.index) {
    nextIndex = state.index - 1;
  } else {
    nextIndex = Math.min(state.index, entries.length - 1);
  }

  return {
    entries,
    index: Math.max(0, nextIndex),
  };
}
