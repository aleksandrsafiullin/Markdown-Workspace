import type { MeasuredSourceLine } from "./source-line-dom";

export type { MeasuredSourceLine } from "./source-line-dom";

export interface ScrollSyncTarget {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

function clampScrollTop(value: number, preview: ScrollSyncTarget): number {
  const maxScroll = Math.max(preview.scrollHeight - preview.clientHeight, 0);
  return Math.min(Math.max(value, 0), maxScroll);
}

function findNearestEntryAtOrBefore(
  editorLine: number,
  entries: readonly MeasuredSourceLine[],
): MeasuredSourceLine | null {
  if (entries.length === 0) {
    return null;
  }
  const line = Math.max(1, Math.floor(editorLine));
  let best = entries[0]!;
  for (const entry of entries) {
    if (entry.line <= line) {
      best = entry;
    } else {
      break;
    }
  }
  return best;
}

/**
 * Map an editor source line to preview `scrollTop` so the nearest block with
 * `data-source-line ≤ line` sits at the **start** of the preview client area
 * (padding-aware), not a document-length ratio.
 *
 * `paddingTop` is subtracted so `scrollTop = offsetTop - paddingTop` places the
 * block flush with the padded content start (same policy as continuous sync).
 */
export function mapEditorLineToPreviewScroll(
  editorLine: number,
  entries: readonly MeasuredSourceLine[],
  preview: ScrollSyncTarget,
  paddingTop = 0,
): number {
  const best = findNearestEntryAtOrBefore(editorLine, entries);
  if (best == null) {
    return 0;
  }

  return clampScrollTop(best.offsetTop - paddingTop, preview);
}

/**
 * Map an editor source line to preview `scrollTop` so the nearest block’s
 * **vertical center** sits at the **viewport center**.
 *
 * Document / scrollTop-space formula (when `height > 0`):
 *   `scrollTop = offsetTop + height/2 - clientHeight/2`
 * which satisfies `offsetTop + height/2 ≈ scrollTop + clientHeight/2`.
 *
 * `paddingTop` is accepted for API parity with the start mapper but is **not**
 * subtracted here: center targets the geometric client mid-line. When
 * `height` is `0`/missing, falls back to {@link mapEditorLineToPreviewScroll}
 * (start + padding policy).
 */
export function mapEditorLineToPreviewScrollCenter(
  editorLine: number,
  entries: readonly MeasuredSourceLine[],
  preview: ScrollSyncTarget,
  paddingTop = 0,
): number {
  const best = findNearestEntryAtOrBefore(editorLine, entries);
  if (best == null) {
    return 0;
  }

  const height = Number.isFinite(best.height) ? Math.max(0, best.height) : 0;
  if (height === 0) {
    return mapEditorLineToPreviewScroll(editorLine, entries, preview, paddingTop);
  }

  return clampScrollTop(
    best.offsetTop + height / 2 - preview.clientHeight / 2,
    preview,
  );
}

/**
 * Map preview scroll position to the nearest source line whose block starts at
 * or above the start of the preview client area (padding-aware).
 */
export function mapPreviewScrollToEditorLine(
  scrollTop: number,
  entries: readonly MeasuredSourceLine[],
  _preview: ScrollSyncTarget,
  paddingTop = 0,
): number {
  if (entries.length === 0) {
    return 1;
  }

  const viewportStart = Math.max(0, scrollTop) + paddingTop;
  let best = entries[0]!;
  for (const entry of entries) {
    if (entry.offsetTop <= viewportStart + 0.5) {
      best = entry;
    } else {
      break;
    }
  }
  return best.line;
}
