import type { SearchMatch } from "./workspace-search";

/** Keep in sync with `.search-panel__result` min-height in SearchPanel.css */
export const SEARCH_RESULT_ROW_HEIGHT_PX = 40 as const;

export interface SearchResultRow {
  readonly key: string;
  readonly match: SearchMatch;
}

export function buildSearchResultRows(
  matches: readonly SearchMatch[],
): SearchResultRow[] {
  return matches.map((match) => ({
    key: `${match.path}:${match.lineNumber}:${match.column}:${match.matchText}`,
    match,
  }));
}
