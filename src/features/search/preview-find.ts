import { Text as EditorText } from "@codemirror/state";
import { SearchCursor } from "@codemirror/search";

export const PREVIEW_FIND_LIMIT = 1000;

const EXCLUDED =
  'button, input, textarea, select, script, style, svg, math, [hidden], [aria-hidden="true"], [data-preview-caret-filler], .sr-only, .code-block__toolbar, .mermaid-block__toolbar';
const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, pre, td, th, dt, dd, blockquote";

/** Read rendered text without inserting markup into React/contenteditable DOM. */
export function findPreviewRanges(
  root: HTMLElement,
  query: string,
  caseSensitive: boolean,
): { ranges: Range[]; truncated: boolean } {
  if (!query) return { ranges: [], truncated: false };
  const nodes: { node: Text; from: number; to: number }[] = [];
  const chunks: string[] = [];
  let length = 0;
  let lastBlock: Element | null = null;
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) =>
        node instanceof Element && node.matches(EXCLUDED)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    },
  );
  const separator = () => {
    chunks.push("\n");
    length += 1;
  };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) {
      if (node.tagName === "BR") separator();
      continue;
    }
    if (!(node instanceof globalThis.Text) || !node.data) continue;
    const block = node.parentElement?.closest(BLOCK) ?? root;
    if (lastBlock && block !== lastBlock) separator();
    lastBlock = block;
    nodes.push({ node, from: length, to: length + node.length });
    chunks.push(node.data);
    length += node.length;
  }

  const text = EditorText.of(chunks.join("").split("\n"));
  const cursor = new SearchCursor(
    text,
    query,
    0,
    text.length,
    caseSensitive ? undefined : (value) => value.toLowerCase(),
  );
  const ranges: Range[] = [];
  let startIndex = 0;
  let endIndex = 0;
  for (cursor.next(); !cursor.done; cursor.next()) {
    const { from, to } = cursor.value;
    if (ranges.length === PREVIEW_FIND_LIMIT) return { ranges, truncated: true };
    while (startIndex < nodes.length && nodes[startIndex]!.to <= from) startIndex++;
    endIndex = Math.max(startIndex, endIndex);
    while (endIndex < nodes.length && nodes[endIndex]!.to < to) endIndex++;
    const start = nodes[startIndex];
    const end = nodes[endIndex];
    if (!start || !end || from < start.from || to > end.to) continue;
    const range = root.ownerDocument.createRange();
    range.setStart(start.node, from - start.from);
    range.setEnd(end.node, to - end.from);
    ranges.push(range);
  }
  return { ranges, truncated: false };
}

/** Scroll containers, never focus or change the user's editing selection. */
export function scrollPreviewRangeIntoView(range: Range, scrollRoot: HTMLElement) {
  // Native disclosure state is UI-only; revealing a result never edits Markdown.
  for (
    let node = range.startContainer.parentElement;
    node && scrollRoot.contains(node);
    node = node.parentElement
  ) {
    if (node instanceof HTMLDetailsElement) node.open = true;
    if (node === scrollRoot) break;
  }
  for (
    let node = range.startContainer.parentElement;
    node && scrollRoot.contains(node);
    node = node.parentElement
  ) {
    const rect = range.getBoundingClientRect();
    const bounds = node.getBoundingClientRect();
    if (node === scrollRoot) {
      node.scrollTop += rect.top - bounds.top - (node.clientHeight - rect.height) / 2;
    }
    if (node.scrollWidth > node.clientWidth) {
      if (rect.left < bounds.left) node.scrollLeft += rect.left - bounds.left;
      else if (rect.right > bounds.right) node.scrollLeft += rect.right - bounds.right;
    }
    if (node === scrollRoot) break;
  }
}

export interface PreviewFindRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly active: boolean;
}

/** Visible rectangles are clipped to nested code scrollers and the preview pane. */
export function previewFindRects(
  ranges: readonly Range[],
  activeIndex: number,
  scrollRoot: HTMLElement,
): PreviewFindRect[] {
  const rootBounds = scrollRoot.getBoundingClientRect();
  const result: PreviewFindRect[] = [];
  ranges.forEach((range, index) => {
    if (!range.startContainer.isConnected) return;
    const bounds = range.getBoundingClientRect();
    if (
      bounds.bottom <= rootBounds.top ||
      bounds.top >= rootBounds.bottom ||
      bounds.right <= rootBounds.left ||
      bounds.left >= rootBounds.right
    )
      return;
    let clip = {
      top: rootBounds.top,
      left: rootBounds.left,
      right: rootBounds.right,
      bottom: rootBounds.bottom,
    };
    for (
      let parent = range.startContainer.parentElement;
      parent && parent !== scrollRoot;
      parent = parent.parentElement
    ) {
      const style = getComputedStyle(parent);
      const bounds = parent.getBoundingClientRect();
      if (/auto|scroll|hidden|clip/.test(style.overflowX)) {
        clip = {
          ...clip,
          left: Math.max(clip.left, bounds.left),
          right: Math.min(clip.right, bounds.right),
        };
      }
      if (/auto|scroll|hidden|clip/.test(style.overflowY)) {
        clip = {
          ...clip,
          top: Math.max(clip.top, bounds.top),
          bottom: Math.min(clip.bottom, bounds.bottom),
        };
      }
    }
    for (const rect of range.getClientRects()) {
      const top = Math.max(rect.top, clip.top);
      const left = Math.max(rect.left, clip.left);
      const right = Math.min(rect.right, clip.right);
      const bottom = Math.min(rect.bottom, clip.bottom);
      if (right <= left || bottom <= top) continue;
      result.push({
        top: top - rootBounds.top + scrollRoot.scrollTop - scrollRoot.clientTop,
        left: left - rootBounds.left + scrollRoot.scrollLeft - scrollRoot.clientLeft,
        width: right - left,
        height: bottom - top,
        active: index === activeIndex,
      });
    }
  });
  return result;
}
