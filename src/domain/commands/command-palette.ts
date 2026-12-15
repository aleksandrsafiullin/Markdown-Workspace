import { fuzzyMatchScore } from "../search/quick-open";

export type CommandPaletteCategory =
  | "file"
  | "edit"
  | "view"
  | "navigate"
  | "format"
  | "search"
  | "window"
  | "help"
  | "app";

export interface CommandPaletteEntry {
  readonly id: string;
  readonly label: string;
  readonly category: CommandPaletteCategory;
  readonly shortcuts: readonly string[];
  readonly enabled: boolean;
  readonly disabledReason?: string;
}

export interface RankedCommandPaletteEntry {
  readonly entry: CommandPaletteEntry;
  readonly score: number;
}

export const COMMAND_CATEGORY_ORDER: readonly CommandPaletteCategory[] = [
  "file",
  "edit",
  "view",
  "navigate",
  "format",
  "search",
  "window",
  "help",
  "app",
] as const;

function categoryRank(category: CommandPaletteCategory): number {
  const index = COMMAND_CATEGORY_ORDER.indexOf(category);
  return index < 0 ? COMMAND_CATEGORY_ORDER.length : index;
}

/**
 * Rank commands for the palette. Empty query → stable category then label order.
 * Non-empty → fuzzy match on label with optional id/category boost; drop non-matches.
 */
export function rankCommands(
  query: string,
  commands: readonly CommandPaletteEntry[],
): RankedCommandPaletteEntry[] {
  const trimmed = query.trim();

  if (trimmed.length === 0) {
    return [...commands]
      .sort((left, right) => {
        const categoryDelta =
          categoryRank(left.category) - categoryRank(right.category);
        if (categoryDelta !== 0) {
          return categoryDelta;
        }
        return left.label.localeCompare(right.label);
      })
      .map((entry) => ({ entry, score: 0 }));
  }

  const ranked: RankedCommandPaletteEntry[] = [];

  for (const entry of commands) {
    const labelScore = fuzzyMatchScore(trimmed, entry.label);
    const idScore = fuzzyMatchScore(trimmed, entry.id) * 0.75;
    const categoryScore = fuzzyMatchScore(trimmed, entry.category) * 0.5;
    const score = Math.max(labelScore, idScore, categoryScore);

    if (score < 0) {
      continue;
    }

    ranked.push({ entry, score });
  }

  ranked.sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    const categoryDelta =
      categoryRank(left.entry.category) - categoryRank(right.entry.category);
    if (categoryDelta !== 0) {
      return categoryDelta;
    }
    return left.entry.label.localeCompare(right.entry.label);
  });

  return ranked;
}
