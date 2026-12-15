import { formatShortcut } from "./format-shortcut";

export interface ShortcutReferenceEntry {
  readonly id: string;
  readonly label: string;
  readonly category: string;
  readonly shortcuts: readonly string[];
}

function shortcutMatchesQuery(shortcut: string, normalized: string): boolean {
  if (shortcut.toLowerCase().includes(normalized)) {
    return true;
  }
  // Match both Ctrl+… and ⌘… display forms regardless of host platform.
  const win = formatShortcut(shortcut, "Win32").toLowerCase();
  const mac = formatShortcut(shortcut, "MacIntel").toLowerCase();
  return win.includes(normalized) || mac.includes(normalized);
}

/**
 * Filter command shortcut entries by label, id, category, or shortcut chord.
 * Empty/whitespace query returns all entries that have at least one shortcut.
 * Chord matching includes registry form (`Mod+S`) and formatted display (`Ctrl+S` / `⌘S`).
 */
export function filterShortcutReference(
  entries: readonly ShortcutReferenceEntry[],
  query: string,
): ShortcutReferenceEntry[] {
  const withShortcuts = entries.filter((entry) => entry.shortcuts.length > 0);
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [...withShortcuts];
  }
  return withShortcuts.filter((entry) => {
    if (entry.label.toLowerCase().includes(normalized)) {
      return true;
    }
    if (entry.id.toLowerCase().includes(normalized)) {
      return true;
    }
    if (entry.category.toLowerCase().includes(normalized)) {
      return true;
    }
    return entry.shortcuts.some((shortcut) =>
      shortcutMatchesQuery(shortcut, normalized),
    );
  });
}

export function sortShortcutReference(
  entries: readonly ShortcutReferenceEntry[],
): ShortcutReferenceEntry[] {
  return [...entries].sort((a, b) => {
    const categoryCmp = a.category.localeCompare(b.category);
    if (categoryCmp !== 0) {
      return categoryCmp;
    }
    return a.label.localeCompare(b.label);
  });
}
