import type { AppErrorDto } from "../errors/app-error";

export const MAX_FILE_INDEX = 10_000;
export const FILE_INDEX_BATCH_EVENT = "workspace-file-index://batch";
export const FILE_INDEX_FINISHED_EVENT = "workspace-file-index://finished";

export const RECENT_BOOST_BASE = 1_000;
export const RECENT_BOOST_STEP = 50;
export const MAX_QUICK_OPEN_RESULTS = 50;

export interface WorkspaceFileIndexRequest {
  readonly indexId: string;
  readonly roots: readonly string[] | null;
}

export interface QuickOpenFileEntry {
  readonly path: string;
  readonly fileName: string;
  readonly rootRelativePath: string;
  readonly rootId: string;
}

export interface WorkspaceFileIndexBatch {
  readonly indexId: string;
  readonly entries: readonly QuickOpenFileEntry[];
  readonly filesSoFar: number;
  readonly truncated: boolean;
}

export interface WorkspaceFileIndexFinished {
  readonly indexId: string;
  readonly totalFiles: number;
  readonly truncated: boolean;
  readonly cancelled: boolean;
  readonly filesSkipped: number;
  readonly error?: AppErrorDto;
}

export interface StartWorkspaceFileIndexResponse {
  readonly indexId: string;
  readonly started: boolean;
}

export interface QuickOpenRankedResult {
  readonly entry: QuickOpenFileEntry;
  readonly score: number;
  readonly label: string;
  readonly detail: string | null;
}

export function createWorkspaceFileIndexRequest(
  indexId: string,
  roots: readonly string[] | null = null,
): WorkspaceFileIndexRequest {
  return { indexId, roots };
}

export function isWorkspaceFileIndexBatch(
  value: unknown,
): value is WorkspaceFileIndexBatch {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.indexId === "string" &&
    Array.isArray(record.entries) &&
    typeof record.filesSoFar === "number" &&
    typeof record.truncated === "boolean"
  );
}

export function isWorkspaceFileIndexFinished(
  value: unknown,
): value is WorkspaceFileIndexFinished {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.indexId === "string" &&
    typeof record.totalFiles === "number" &&
    typeof record.truncated === "boolean" &&
    typeof record.cancelled === "boolean" &&
    typeof record.filesSkipped === "number"
  );
}

export function fuzzyMatchScore(query: string, text: string): number {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    return 0;
  }

  const normalizedText = text.toLowerCase();
  let queryIndex = 0;
  let score = 0;
  let consecutive = 0;
  let lastMatchIndex = -2;

  for (let textIndex = 0; textIndex < normalizedText.length; textIndex += 1) {
    if (normalizedText[textIndex] !== normalizedQuery[queryIndex]) {
      consecutive = 0;
      continue;
    }

    if (textIndex === lastMatchIndex + 1) {
      consecutive += 1;
    } else {
      consecutive = 0;
    }

    score += 1 + consecutive * 2;
    if (textIndex === 0) {
      score += 10;
    }
    if (queryIndex === 0 && textIndex === 0) {
      score += 5;
    }

    lastMatchIndex = textIndex;
    queryIndex += 1;
    if (queryIndex >= normalizedQuery.length) {
      break;
    }
  }

  if (queryIndex < normalizedQuery.length) {
    return -1;
  }

  if (normalizedText.startsWith(normalizedQuery)) {
    score += 20;
  }

  score -= (normalizedText.length - normalizedQuery.length) * 0.1;
  return score;
}

function recentBoost(path: string, recentPaths: readonly string[]): number {
  const index = recentPaths.indexOf(path);
  if (index < 0) {
    return 0;
  }
  return RECENT_BOOST_BASE - index * RECENT_BOOST_STEP;
}

function basenameCounts(entries: readonly QuickOpenFileEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const key = entry.fileName.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function displayRootLabel(rootId: string): string {
  const normalized = rootId.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? rootId;
}

export function formatQuickOpenLabel(
  entry: QuickOpenFileEntry,
  duplicateBasenames: ReadonlySet<string>,
): { readonly label: string; readonly detail: string | null } {
  const label = entry.fileName;
  if (!duplicateBasenames.has(entry.fileName.toLowerCase())) {
    return { label, detail: entry.rootRelativePath };
  }

  const parent = parentDirectoryLabel(entry.rootRelativePath);
  return {
    label,
    detail: parent.length > 0 ? parent : displayRootLabel(entry.rootId),
  };
}

function parentDirectoryLabel(rootRelativePath: string): string {
  const normalized = rootRelativePath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  if (slash <= 0) {
    return "";
  }
  return normalized.slice(0, slash);
}

export function rankQuickOpenResults(
  query: string,
  entries: readonly QuickOpenFileEntry[],
  recentPaths: readonly string[],
): QuickOpenRankedResult[] {
  const trimmed = query.trim();
  const duplicateBasenames = new Set<string>();
  const counts = basenameCounts(entries);
  for (const [basename, count] of counts) {
    if (count > 1) {
      duplicateBasenames.add(basename);
    }
  }

  const ranked: QuickOpenRankedResult[] = [];

  for (const entry of entries) {
    const fuzzyScore =
      trimmed.length === 0
        ? 0
        : Math.max(
            fuzzyMatchScore(trimmed, entry.fileName),
            fuzzyMatchScore(trimmed, entry.rootRelativePath) * 0.8,
          );

    if (trimmed.length > 0 && fuzzyScore < 0) {
      continue;
    }

    const { label, detail } = formatQuickOpenLabel(entry, duplicateBasenames);
    const score = fuzzyScore + recentBoost(entry.path, recentPaths);

    ranked.push({
      entry,
      score,
      label,
      detail,
    });
  }

  ranked.sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    return left.entry.fileName.localeCompare(right.entry.fileName);
  });

  if (trimmed.length === 0) {
    return ranked.slice(0, MAX_QUICK_OPEN_RESULTS);
  }

  return ranked.filter((result) => result.score > 0).slice(0, MAX_QUICK_OPEN_RESULTS);
}
