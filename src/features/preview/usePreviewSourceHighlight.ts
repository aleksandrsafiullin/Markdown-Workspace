import { useLayoutEffect } from "react";
import { findNearestSourceLineHost } from "./source-line-dom";

export const PREVIEW_SOURCE_LINE_ACTIVE_CLASS = "preview-source-line--active";

/**
 * Apply `preview-source-line--active` to the nearest `[data-source-line]` host
 * for `highlightLine`. ClassList only — never inject author HTML / onclick.
 */
export function usePreviewSourceHighlight(
  root: HTMLElement | null,
  highlightLine: number | null,
  revision: unknown,
): void {
  useLayoutEffect(() => {
    if (!root) {
      return;
    }

    const previous = root.querySelectorAll(`.${PREVIEW_SOURCE_LINE_ACTIVE_CLASS}`);
    for (const el of previous) {
      el.classList.remove(PREVIEW_SOURCE_LINE_ACTIVE_CLASS);
    }

    if (highlightLine == null) {
      return;
    }

    const host = findNearestSourceLineHost(root, highlightLine);
    host?.classList.add(PREVIEW_SOURCE_LINE_ACTIVE_CLASS);
  }, [root, highlightLine, revision]);
}
