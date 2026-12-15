/**
 * Unsaved line-diff projection for the editor change gutter (UCHG / UCHGI).
 *
 * Compares `DocumentSession.baseText` (last save / open baseline) to the live
 * buffer. Line Myers hunks are walked as contiguous remove-then-add regions;
 * paired replaces yield intra-line add ranges and inline delete spans (code-point
 * space). Unpaired adds stay in `addedLineNumbers`; unpaired removes become
 * `blockDeletes` (deletedMarkers are count-only, derived).
 *
 * Non-goals: no author / who / Git blame, no conflict three-way semantics —
 * only unsaved add/delete vs last save. UTF-16 mapping is a host concern (UCHGI-02).
 */

import { MAX_CONFLICT_DIFF_LINES } from "../conflict/limits";
import {
  diffLines,
  isMyersAborted,
  myersDiff,
  splitDisplayLines,
  type LineDiffHunk,
} from "../conflict/line-diff";

/** Alias of the shared conflict line bound — do not duplicate the literal. */
export const UNSAVED_DIFF_MAX_LINES = MAX_CONFLICT_DIFF_LINES;

/** Per-line code-point cap for char Myers; oversize pairs use whole-line fallback. */
export const UNSAVED_INTRA_LINE_MAX_CODE_POINTS = 1024;

/** Hard-abort char Myers when edit distance `d` would exceed this. */
export const UNSAVED_INTRA_LINE_MAX_MYERS_D = 256;

/** Max successful char-Myers pairs per `computeUnsavedLineDiff` call. */
export const UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS = 64;

export type UnsavedDeletedMarker = {
  /** 1-based line in the **current** doc that the deleted span sits before; `doc.lines + 1` at EOF. */
  readonly beforeLine: number;
  /** Number of consecutive removed baseline lines (count-only; derived from `blockDeletes`). */
  readonly count: number;
};

export type UnsavedIntraLineAdd = {
  readonly line: number; // 1-based current
  readonly from: number; // inclusive code-point index
  readonly to: number; // exclusive code-point index
};

export type UnsavedInlineDelete = {
  readonly line: number; // 1-based current
  readonly at: number; // code-point gap index
  readonly text: string; // deleted substring (widget copy; never session.text)
};

export type UnsavedBlockDelete = {
  readonly beforeLine: number; // same sentinel as deletedMarkers (doc.lines+1 at EOF)
  readonly texts: readonly string[]; // deleted baseline lines, order preserved
};

/**
 * Stable projection for CodeMirror decorations.
 * Empty chrome ⇒ host must clear (even if lifecycle `isDirty` is true —
 * e.g. CR-only drift where `splitDisplayLines` forms match).
 *
 * New UCHGI fields are optional on the type so existing CM test helpers still
 * satisfy this shape; `computeUnsavedLineDiff` always populates them.
 */
export type UnsavedLineDiff = {
  /** 1-based unpaired whole-line adds in the current document. Modify / paired-replace lines must not appear here except fallback. */
  readonly addedLineNumbers: readonly number[];
  /** Deletions anchored to the next surviving current line (or EOF sentinel); count-only, derived from `blockDeletes`. */
  readonly deletedMarkers: readonly UnsavedDeletedMarker[];
  /** True when either side exceeds `UNSAVED_DIFF_MAX_LINES`; markers are empty. */
  readonly truncated: boolean;
  readonly intraLineAdds?: readonly UnsavedIntraLineAdd[];
  readonly inlineDeletes?: readonly UnsavedInlineDelete[];
  readonly blockDeletes?: readonly UnsavedBlockDelete[];
};

function emptyDiff(truncated = false): UnsavedLineDiff {
  return {
    addedLineNumbers: [],
    deletedMarkers: [],
    truncated,
    intraLineAdds: [],
    inlineDeletes: [],
    blockDeletes: [],
  };
}

function isEmptyArray(items: readonly unknown[] | undefined): boolean {
  return items == null || items.length === 0;
}

/**
 * True when there is nothing to paint: no unpaired adds, no intra-line adds,
 * no inline deletes, no block deletes. Missing/empty arrays count as empty.
 * Gutter counts alone (`deletedMarkers`) must not keep chrome non-empty.
 * Prefer this (and/or `splitDisplayLines` equality) over raw `text === baseText`
 * for chrome clear — CR-only dirty may still yield an empty model.
 */
export function isUnsavedLineDiffEmpty(model: UnsavedLineDiff): boolean {
  return (
    isEmptyArray(model.addedLineNumbers) &&
    isEmptyArray(model.intraLineAdds) &&
    isEmptyArray(model.inlineDeletes) &&
    isEmptyArray(model.blockDeletes)
  );
}

/**
 * Project baseline vs live buffer into add/delete markers plus intra-line spans.
 *
 * Line equality uses `splitDisplayLines` (same as `diffLines`): trailing CR is
 * stripped per line, so CR-only dirty yields empty markers even when raw strings
 * differ. Oversized inputs refuse Myers entirely (`truncated: true`, empty markers).
 *
 * @param baseText - Session baseline (`DocumentSession.baseText`), not conflict merge base.
 * @param currentText - Live editor buffer text.
 */
export function computeUnsavedLineDiff(
  baseText: string,
  currentText: string,
): UnsavedLineDiff {
  const baseLines = splitDisplayLines(baseText);
  const currentLines = splitDisplayLines(currentText);

  if (
    baseLines.length > UNSAVED_DIFF_MAX_LINES ||
    currentLines.length > UNSAVED_DIFF_MAX_LINES
  ) {
    return emptyDiff(true);
  }

  if (baseLines.length === currentLines.length) {
    let identical = true;
    for (let i = 0; i < baseLines.length; i += 1) {
      if (baseLines[i] !== currentLines[i]) {
        identical = false;
        break;
      }
    }
    if (identical) {
      return emptyDiff();
    }
  }

  const hunks = diffLines(baseText, currentText);
  const addedLineNumbers: number[] = [];
  const intraLineAdds: UnsavedIntraLineAdd[] = [];
  const inlineDeletes: UnsavedInlineDelete[] = [];
  const blockDeletes: UnsavedBlockDelete[] = [];
  const deletedMarkers: UnsavedDeletedMarker[] = [];

  /** 0-based count of current lines already accounted for. */
  let currentLine = 0;
  let pairedSuccesses = 0;

  const pushBlockDelete = (beforeLine: number, texts: readonly string[]): void => {
    if (texts.length === 0) {
      return;
    }
    blockDeletes.push({ beforeLine, texts: [...texts] });
    deletedMarkers.push({ beforeLine, count: texts.length });
  };

  const fallbackPair = (baseline: string, line: number): void => {
    addedLineNumbers.push(line);
    pushBlockDelete(line, [baseline]);
  };

  const pairReplace = (baseline: string, current: string, line: number): void => {
    const basePts = Array.from(baseline);
    const currentPts = Array.from(current);
    if (
      basePts.length > UNSAVED_INTRA_LINE_MAX_CODE_POINTS ||
      currentPts.length > UNSAVED_INTRA_LINE_MAX_CODE_POINTS ||
      pairedSuccesses >= UNSAVED_INTRA_LINE_MAX_PAIRED_DIFFS
    ) {
      fallbackPair(baseline, line);
      return;
    }

    const charDiff = myersDiff(basePts, currentPts, {
      maxD: UNSAVED_INTRA_LINE_MAX_MYERS_D,
    });
    if (isMyersAborted(charDiff)) {
      fallbackPair(baseline, line);
      return;
    }

    pairedSuccesses += 1;
    const projected = projectCharHunks(charDiff.hunks, line);
    intraLineAdds.push(...projected.adds);
    inlineDeletes.push(...projected.deletes);
  };

  const processRegion = (removed: string[], added: string[]): void => {
    const nPair = Math.min(removed.length, added.length);
    for (let i = 0; i < nPair; i += 1) {
      currentLine += 1;
      pairReplace(removed[i]!, added[i]!, currentLine);
    }
    if (removed.length > nPair) {
      pushBlockDelete(currentLine + 1, removed.slice(nPair));
    }
    for (let i = nPair; i < added.length; i += 1) {
      currentLine += 1;
      addedLineNumbers.push(currentLine);
    }
  };

  let index = 0;
  while (index < hunks.length) {
    const hunk = hunks[index]!;
    if (hunk.kind === "equal") {
      currentLine += 1;
      index += 1;
      continue;
    }

    const removed: string[] = [];
    while (index < hunks.length && hunks[index]!.kind === "remove") {
      removed.push(hunks[index]!.text);
      index += 1;
    }
    const added: string[] = [];
    while (index < hunks.length && hunks[index]!.kind === "add") {
      added.push(hunks[index]!.text);
      index += 1;
    }
    processRegion(removed, added);
  }

  return {
    addedLineNumbers,
    deletedMarkers,
    truncated: false,
    intraLineAdds,
    inlineDeletes,
    blockDeletes,
  };
}

function projectCharHunks(
  hunks: ReadonlyArray<LineDiffHunk>,
  line: number,
): { adds: UnsavedIntraLineAdd[]; deletes: UnsavedInlineDelete[] } {
  const adds: UnsavedIntraLineAdd[] = [];
  const deletes: UnsavedInlineDelete[] = [];
  let pos = 0;
  let addFrom: number | null = null;
  let deleteAt: number | null = null;
  let deleteParts: string[] = [];

  const flushAdds = (): void => {
    if (addFrom !== null && pos > addFrom) {
      adds.push({ line, from: addFrom, to: pos });
    }
    addFrom = null;
  };

  const flushDeletes = (): void => {
    if (deleteAt !== null && deleteParts.length > 0) {
      deletes.push({ line, at: deleteAt, text: deleteParts.join("") });
    }
    deleteAt = null;
    deleteParts = [];
  };

  for (const hunk of hunks) {
    const tokenLen = Array.from(hunk.text).length;
    if (hunk.kind === "equal") {
      flushAdds();
      flushDeletes();
      pos += tokenLen;
      continue;
    }
    if (hunk.kind === "add") {
      flushDeletes();
      if (addFrom === null) {
        addFrom = pos;
      }
      pos += tokenLen;
      continue;
    }
    flushAdds();
    if (deleteAt === null) {
      deleteAt = pos;
    }
    deleteParts.push(hunk.text);
  }

  flushAdds();
  flushDeletes();
  return { adds, deletes };
}
