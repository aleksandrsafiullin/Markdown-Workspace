import type { MeasuredSourceLine } from "../preview/source-line-dom";
import {
  mapEditorLineToPreviewScroll,
  mapEditorLineToPreviewScrollCenter,
  mapPreviewScrollToEditorLine,
  type ScrollSyncTarget,
} from "../preview/scroll-sync";
import { measureSourceLineOffsets, readPaddingTop } from "../preview/source-line-dom";

export function clampOutlineLine(line: number, maxLine: number): number {
  return Math.min(Math.max(1, line), maxLine);
}

export function countDocumentLines(text: string): number {
  if (text.length === 0) {
    return 1;
  }
  return text.split(/\n/u).length;
}

export interface OutlinePreviewNavigateOptions {
  readonly entries?: readonly MeasuredSourceLine[];
  readonly paddingTop?: number;
}

type PreviewScrollElement = HTMLElement | (ScrollSyncTarget & { scrollTop: number });

function resolveNavigateContext(
  preview: PreviewScrollElement,
  options?: OutlinePreviewNavigateOptions,
): { readonly entries: readonly MeasuredSourceLine[]; readonly paddingTop: number } {
  const isElement =
    typeof HTMLElement !== "undefined" && preview instanceof HTMLElement;
  return {
    entries: options?.entries ?? (isElement ? measureSourceLineOffsets(preview) : []),
    paddingTop: options?.paddingTop ?? (isElement ? readPaddingTop(preview) : 0),
  };
}

/**
 * Start-align preview so the block for `line` sits at the top of the preview
 * viewport (padding-aware offset mapping). Kept for continuous / legacy start
 * policy (ALS-03); explicit navigate/selection uses center.
 */
export function navigatePreviewToOutlineLine(
  line: number,
  maxLine: number,
  preview: PreviewScrollElement,
  options?: OutlinePreviewNavigateOptions,
): number {
  const targetLine = clampOutlineLine(line, maxLine);
  const { entries, paddingTop } = resolveNavigateContext(preview, options);

  preview.scrollTop = mapEditorLineToPreviewScroll(
    targetLine,
    entries,
    preview,
    paddingTop,
  );
  return targetLine;
}

/**
 * Center-align preview so the block for `line` shares the viewport mid-line
 * (ALS-01 mapper). Used by Outline / caret / preview activate co-align.
 */
export function navigatePreviewToOutlineLineCenter(
  line: number,
  maxLine: number,
  preview: PreviewScrollElement,
  options?: OutlinePreviewNavigateOptions,
): number {
  const targetLine = clampOutlineLine(line, maxLine);
  const { entries, paddingTop } = resolveNavigateContext(preview, options);

  preview.scrollTop = mapEditorLineToPreviewScrollCenter(
    targetLine,
    entries,
    preview,
    paddingTop,
  );
  return targetLine;
}

/** Default px slack for click spam-gate “already center-aligned” checks. */
export const PREVIEW_CENTER_ALIGN_TOLERANCE_PX = 8;

/**
 * True when preview `scrollTop` is within tolerance of the ALS-01 center
 * mapper for `line` (used to skip redundant same-line click co-align).
 */
export function isPreviewApproximatelyCenterAligned(
  line: number,
  maxLine: number,
  preview: PreviewScrollElement,
  options?: OutlinePreviewNavigateOptions & {
    readonly tolerancePx?: number;
  },
): boolean {
  const targetLine = clampOutlineLine(line, maxLine);
  const { entries, paddingTop } = resolveNavigateContext(preview, options);
  const expected = mapEditorLineToPreviewScrollCenter(
    targetLine,
    entries,
    preview,
    paddingTop,
  );
  const tolerance = options?.tolerancePx ?? PREVIEW_CENTER_ALIGN_TOLERANCE_PX;
  return Math.abs(preview.scrollTop - expected) <= tolerance;
}

function findNearestMeasuredEntryAtOrBefore(
  line: number,
  entries: readonly MeasuredSourceLine[],
): MeasuredSourceLine | null {
  if (entries.length === 0) {
    return null;
  }
  const target = Math.max(1, Math.floor(line));
  let best = entries[0]!;
  for (const entry of entries) {
    if (entry.line <= target) {
      best = entry;
    } else {
      break;
    }
  }
  return best;
}

/**
 * True when the nearest preview block for `line` intersects the viewport
 * (optional inset margin). Used by edit-follow to decide whether caret
 * co-align is needed after free-scroll desync or layout growth.
 */
export function isPreviewSourceLineInView(
  line: number,
  maxLine: number,
  preview: PreviewScrollElement,
  options?: OutlinePreviewNavigateOptions & {
    readonly marginPx?: number;
  },
): boolean {
  const targetLine = clampOutlineLine(line, maxLine);
  const { entries } = resolveNavigateContext(preview, options);
  const best = findNearestMeasuredEntryAtOrBefore(targetLine, entries);
  // Unmeasured / mid-remount: do not claim out-of-view (would center-yank on
  // edit during preview rebuild). Callers treat true as "no follow needed".
  if (best == null) {
    return true;
  }
  const margin = Math.max(0, options?.marginPx ?? 0);
  const viewTop = preview.scrollTop + margin;
  const viewBottom = preview.scrollTop + preview.clientHeight - margin;
  const blockTop = best.offsetTop;
  const blockBottom = best.offsetTop + Math.max(1, best.height);
  return blockBottom > viewTop && blockTop < viewBottom;
}

export function outlineLineFromPreviewScroll(
  preview: HTMLElement | ScrollSyncTarget,
  options?: OutlinePreviewNavigateOptions,
): number {
  const { entries, paddingTop } = resolveNavigateContext(
    preview as PreviewScrollElement,
    options,
  );

  return mapPreviewScrollToEditorLine(preview.scrollTop, entries, preview, paddingTop);
}
