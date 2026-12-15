import { useLayoutEffect, useState } from "react";
import { measureSourceLineOffsets, type MeasuredSourceLine } from "../source-line-dom";

/** Soft cap on gutter digit columns for author-forged huge line attrs. */
export const PREVIEW_LINE_GUTTER_MAX_DIGITS = 6;

export function previewLineGutterDigits(maxLine: number): number {
  if (!Number.isFinite(maxLine) || maxLine < 1) {
    return 1;
  }
  return Math.min(PREVIEW_LINE_GUTTER_MAX_DIGITS, String(Math.floor(maxLine)).length);
}

/** Display-only clamp so forged attrs cannot explode gutter chrome. */
export function formatPreviewLineNumber(line: number): string {
  if (!Number.isFinite(line)) {
    return "";
  }
  const clamped = Math.max(1, Math.floor(line));
  const maxDisplay = 10 ** PREVIEW_LINE_GUTTER_MAX_DIGITS - 1;
  return String(Math.min(clamped, maxDisplay));
}

export interface PreviewLineNumbersProps {
  /**
   * Document subtree that owns `[data-source-line]` blocks
   * (`.preview-document`). Used for ResizeObserver scope.
   */
  readonly root: HTMLElement;
  /**
   * Scrollport / measure root (`.preview-pane`). Number `top` values are in
   * this element's scroll-content coordinates so the absolute gutter aligns
   * with blocks in the full-width article.
   */
  readonly scrollRoot: HTMLElement;
  /** Identity that changes when preview HAST/content remounts. */
  readonly revision: unknown;
}

/**
 * Block-start source-line gutter labels (Markdown lines, not wrap rows).
 * Decorative (`aria-hidden`); activation is via document click on blocks
 * (pointer-events none so clicks reach `[data-source-line]` hosts).
 *
 * Renders as an overlay column at the left edge of `scrollRoot` — does not
 * consume flex width or shift `.preview-document`.
 */
export function PreviewLineNumbers({
  root,
  scrollRoot,
  revision,
}: PreviewLineNumbersProps) {
  const [labels, setLabels] = useState<readonly MeasuredSourceLine[]>([]);

  useLayoutEffect(() => {
    let cancelled = false;

    const runMeasure = () => {
      if (!cancelled) {
        setLabels(measureSourceLineOffsets(scrollRoot));
      }
    };

    const frame = requestAnimationFrame(runMeasure);

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            runMeasure();
          });
    observer?.observe(scrollRoot);
    if (root !== scrollRoot) {
      observer?.observe(root);
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [root, scrollRoot, revision]);

  const maxLine = labels.reduce((max, entry) => Math.max(max, entry.line), 1);
  const digits = previewLineGutterDigits(maxLine);

  useLayoutEffect(() => {
    scrollRoot.style.setProperty("--preview-gutter-ch", `${digits}ch`);
    return () => {
      scrollRoot.style.removeProperty("--preview-gutter-ch");
    };
  }, [scrollRoot, digits]);

  return (
    <div className="preview-line-gutter" aria-hidden="true">
      {labels.map(({ line, offsetTop }) => (
        <span
          key={line}
          className="preview-line-gutter__num"
          style={{ top: offsetTop }}
        >
          {formatPreviewLineNumber(line)}
        </span>
      ))}
    </div>
  );
}
