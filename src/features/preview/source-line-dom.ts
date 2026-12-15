/** Block-ish tags that own a source line for scroll sync / outline. */
const BLOCK_SOURCE_LINE_TAGS = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "PRE",
  "TABLE",
  "BLOCKQUOTE",
  "HR",
  "SECTION",
  "ARTICLE",
  "TR",
  "DIV",
]);

export interface MeasuredSourceLine {
  readonly line: number;
  readonly offsetTop: number;
  /** Border-box height of the winning block host paired with `offsetTop`. */
  readonly height: number;
}

/** Strict digit-only `data-source-line` (rejects partial parses like `"12abc"`). */
const SOURCE_LINE_ATTR_RE = /^\d+$/;

/** Parse and clamp a `data-source-line` attribute to a 1-based line integer. */
export function parseSourceLineAttr(value: string | null | undefined): number | null {
  if (value == null || value === "" || !SOURCE_LINE_ATTR_RE.test(value)) {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.max(1, parsed);
}

/** Clamp a source line into the document's 1..maxLines range. */
export function clampSourceLineToDocument(line: number, maxLines: number): number {
  const max = Math.max(1, Math.floor(maxLines));
  if (!Number.isFinite(line)) {
    return 1;
  }
  return Math.min(Math.max(1, Math.floor(line)), max);
}

/** Interactive preview controls that must not trigger source-line navigation. */
const PREVIEW_INTERACTIVE_SELECTOR = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "summary",
  "label",
  '[role="button"]',
  '[role="link"]',
  '[contenteditable="true"]',
  ".code-block__toolbar",
  "[data-preview-chrome]",
].join(", ");

export function isPreviewInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.closest(PREVIEW_INTERACTIVE_SELECTOR) != null;
}

/**
 * True when the window selection is non-collapsed and both ends lie inside
 * `root` (preview document). Used to skip source-line activate after drag-select
 * so CodeMirror focus does not collapse the selection (EPX-02).
 */
export function previewHasNonCollapsedSelection(root: ParentNode): boolean {
  const selection = window.getSelection();
  if (selection == null || selection.isCollapsed || selection.rangeCount === 0) {
    return false;
  }
  const { anchorNode, focusNode } = selection;
  if (anchorNode == null || focusNode == null) {
    return false;
  }
  return root.contains(anchorNode) && root.contains(focusNode);
}

/**
 * Resolve a preview pointer target to a source line on a **block** host
 * (`isBlockSourceLineElement`), walking past inline/author `[data-source-line]`.
 * Skips links, buttons, code-block toolbar chrome, and other interactive controls.
 */
export function resolvePreviewSourceLineFromTarget(
  target: EventTarget | null,
): number | null {
  if (!(target instanceof Element) || isPreviewInteractiveTarget(target)) {
    return null;
  }
  let current: Element | null = target;
  while (current) {
    const host: Element | null = current.closest("[data-source-line]");
    if (!(host instanceof HTMLElement)) {
      return null;
    }
    if (isBlockSourceLineElement(host)) {
      return parseSourceLineAttr(host.getAttribute("data-source-line"));
    }
    current = host.parentElement;
  }
  return null;
}

/**
 * Nearest block host with `data-source-line ≤ targetLine` (preview highlight mapping).
 * Headings: attribute lives on inner `h*`, not `.preview-heading`.
 */
export function findNearestSourceLineHost(
  root: HTMLElement,
  targetLine: number,
): HTMLElement | null {
  const line = Math.max(1, Math.floor(targetLine));
  const nodes = root.querySelectorAll("[data-source-line]");
  let best: { el: HTMLElement; line: number } | null = null;

  for (const node of nodes) {
    if (!(node instanceof HTMLElement) || !isBlockSourceLineElement(node)) {
      continue;
    }
    const parsed = parseSourceLineAttr(node.getAttribute("data-source-line"));
    if (parsed === null || parsed > line) {
      continue;
    }
    if (!best || parsed > best.line) {
      best = { el: node, line: parsed };
    }
  }

  return best?.el ?? null;
}

export function isBlockSourceLineElement(el: HTMLElement): boolean {
  return BLOCK_SOURCE_LINE_TAGS.has(el.tagName);
}

export function readPaddingTop(root: HTMLElement): number {
  const raw = getComputedStyle(root).paddingTop;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Offset of `el` within the scrollable content of `root` (scrollTop-space).
 * Prefers getBoundingClientRect; falls back to parentElement offsetTop walk (jsdom).
 */
export function offsetTopWithinScrollRoot(el: HTMLElement, root: HTMLElement): number {
  const elRect = el.getBoundingClientRect();
  const rootRect = root.getBoundingClientRect();
  const hasLayout =
    elRect.height !== 0 ||
    elRect.width !== 0 ||
    rootRect.height !== 0 ||
    rootRect.width !== 0 ||
    elRect.top !== 0 ||
    rootRect.top !== 0;

  if (hasLayout) {
    return elRect.top - rootRect.top + root.scrollTop;
  }

  let top = 0;
  let node: HTMLElement | null = el;
  while (node && node !== root) {
    top += node.offsetTop;
    node = node.parentElement;
  }
  return top;
}

/**
 * Border-box height of a source-line host.
 * Prefers getBoundingClientRect; falls back to offsetHeight (jsdom).
 */
export function heightOfSourceLineHost(el: HTMLElement): number {
  const rect = el.getBoundingClientRect();
  if (rect.height !== 0 || rect.width !== 0) {
    return Math.max(0, rect.height);
  }
  const offsetHeight = el.offsetHeight;
  return Number.isFinite(offsetHeight) ? Math.max(0, offsetHeight) : 0;
}

/** Collect block-level `[data-source-line]` offsets inside the preview scroll root. */
export function measureSourceLineOffsets(root: HTMLElement): MeasuredSourceLine[] {
  const nodes = root.querySelectorAll("[data-source-line]");
  const byLine = new Map<number, { offsetTop: number; height: number }>();

  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) {
      continue;
    }
    if (!isBlockSourceLineElement(node)) {
      continue;
    }
    const line = parseSourceLineAttr(node.getAttribute("data-source-line"));
    if (line === null) {
      continue;
    }
    const offsetTop = offsetTopWithinScrollRoot(node, root);
    const existing = byLine.get(line);
    // Smaller offsetTop wins; height is always taken from that same host.
    if (existing === undefined || offsetTop < existing.offsetTop) {
      byLine.set(line, {
        offsetTop,
        height: heightOfSourceLineHost(node),
      });
    }
  }

  return [...byLine.entries()]
    .map(([line, { offsetTop, height }]) => ({ line, offsetTop, height }))
    .sort((a, b) => a.line - b.line);
}
