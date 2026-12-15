import type { RootContent } from "mdast";
import { editableMarkdownParser } from "../preview/editable-markdown";
import { isPreviewEditingLimited } from "../preview/editable-projection";
import type { FormattingAction, FormattingResult, TextSelection } from "./formatting";

interface Mark extends TextSelection {
  readonly action: FormattingAction;
  readonly body: TextSelection;
}

const MARK_TYPES: Partial<Record<RootContent["type"], FormattingAction>> = {
  strong: "bold",
  emphasis: "italic",
  delete: "strikethrough",
  inlineCode: "inlineCode",
  inlineMath: "inlineMath",
  link: "link",
  linkReference: "link",
  image: "image",
};

/** Only remove actual Markdown syntax. Identical characters may be escaped,
 * belong to adjacent words, or delimit a different style (e.g. * vs **). */
function marksAt(source: string, range: TextSelection): Mark[] {
  if (isPreviewEditingLimited(source)) {
    // The source editor still supports formatting in large files. Inspect only
    // the selected line(s) plus bounded context, never project the entire file.
    const start = Math.max(0, range.from - 4096);
    const end = Math.min(source.length, range.to + 4096);
    if (end - start > 16_384) return [];
    const lineStart = start + source.slice(start, range.from).lastIndexOf("\n") + 1;
    const lineEnd = source.slice(range.to, end).indexOf("\n");
    const local = source.slice(lineStart, lineEnd === -1 ? end : range.to + lineEnd);
    return marksAt(local, {
      from: range.from - lineStart,
      to: range.to - lineStart,
    }).map((mark) => ({
      action: mark.action,
      from: mark.from + lineStart,
      to: mark.to + lineStart,
      body: { from: mark.body.from + lineStart, to: mark.body.to + lineStart },
    }));
  }
  const marks: Mark[] = [];
  function collect(node: RootContent) {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from === undefined || to === undefined || to < range.from || from > range.to)
      return;
    if ("children" in node) node.children.forEach(collect);
    const action = MARK_TYPES[node.type];
    if (!action) return;
    let body: TextSelection;
    if (node.type === "link" || node.type === "linkReference") {
      if (source[from] !== "[") return; // Never remove an autolink's destination.
      const end = node.children[node.children.length - 1]?.position?.end.offset;
      if (end === undefined || source[end] !== "]") return;
      body = { from: from + 1, to: end };
    } else if (node.type === "image") {
      const alt = node.alt ?? "";
      if (!source.startsWith("![" + alt + "](", from)) return;
      body = { from: from + 2, to: from + 2 + alt.length };
    } else {
      const width =
        node.type === "inlineCode" || node.type === "inlineMath"
          ? (/^(?:`+|\$+)/.exec(source.slice(from, to))?.[0].length ?? 1)
          : action === "italic"
            ? 1
            : 2;
      body = { from: from + width, to: to - width };
    }
    marks.push({ from, to, body, action });
  }
  editableMarkdownParser.parse(source).children.forEach(collect);
  return marks;
}

const contains = (outer: TextSelection, inner: TextSelection) =>
  outer.from <= inner.from && outer.to >= inner.to;

/** Allow a mark only when its entire rendered body is selected at a boundary.
 * Crossing an incomplete mark or a link would separate an opener from its closer. */
export function balancedInlineRange(
  source: string,
  selection: TextSelection,
): TextSelection | null {
  let { from, to } = selection;
  const marks = marksAt(source, selection);
  if (!marks.length) return null;
  for (const mark of marks) {
    if (mark.from >= to || mark.to <= from) continue;
    if (mark.action === "link" || mark.action === "image") return null;
    if (contains(mark.body, { from, to })) continue;
    if (!contains({ from, to }, mark.body)) return null;
    from = Math.min(from, mark.from);
    to = Math.max(to, mark.to);
  }
  return { from, to };
}

export function canUnlink(source: string, selection: TextSelection): boolean {
  return (
    selection.from !== selection.to &&
    marksAt(source, selection).some(
      (mark) =>
        mark.action === "link" &&
        mark.body.from === selection.from &&
        mark.body.to === selection.to,
    )
  );
}

/** Protected objects stay read-only. Only the exact matching toolbar action
 * may remove the delimiters around a completely selected parser-owned atom. */
export function isMatchingAtom(
  source: string,
  range: TextSelection,
  action: FormattingAction,
): boolean {
  return (
    (action === "inlineCode" || action === "inlineMath" || action === "image") &&
    marksAt(source, range).some(
      (mark) =>
        mark.action === action && mark.from === range.from && mark.to === range.to,
    )
  );
}

function splitMark(
  source: string,
  mark: Mark,
  selection: TextSelection,
): FormattingResult {
  const before = source.slice(mark.body.from, selection.from);
  const after = source.slice(selection.to, mark.body.to);
  // Intraword underscores are literal in CommonMark. Use asterisks on a
  // newly split run whose new boundary falls inside a word.
  let prefix = source.slice(mark.from, mark.body.from);
  if (prefix.startsWith("_") && (/\S$/.test(before) || /^\S/.test(after))) {
    prefix = "*".repeat(prefix.length);
  }
  const suffix = prefix;
  const wrap = (s: string) => (s ? prefix + s + suffix : "");
  // Keep the separator by a selected word outside the remaining emphasis.
  // Otherwise unbolding "word" in **word!** would display literal word**!**.
  // Only peel sentence punctuation, never a link, image or style delimiter.
  const punctuation = /[.,:;!?…。，！：；？、؛،؟]/u;
  let end = before.length;
  let start = 0;
  const pairs: Record<string, string> = {
    "(": ")",
    "（": "）",
    "«": "»",
    "“": "”",
    "‘": "’",
    '"': '"',
    "'": "'",
  };
  if (
    end &&
    after.length &&
    pairs[before[end - 1]!] === after[0] &&
    before[end - 2] !== "]" &&
    before[end - 2] !== "\\"
  ) {
    end--;
    start++;
  }
  while (end && punctuation.test(before[end - 1]!) && before[end - 2] !== "\\") end--;
  while (
    start < after.length &&
    punctuation.test(after[start]!) &&
    !after.startsWith("![", start)
  )
    start++;
  const leftBody = before.slice(0, end).trimEnd();
  const rightBody = after.slice(start).trimStart();
  const left = wrap(leftBody) + before.slice(leftBody.length);
  const right = after.slice(0, after.length - rightBody.length) + wrap(rightBody);
  const body = source.slice(selection.from, selection.to);
  const from = mark.from + left.length;
  return {
    text: source.slice(0, mark.from) + left + body + right + source.slice(mark.to),
    selection: { from, to: from + body.length },
  };
}

function scriptPair(
  text: string,
  left: number,
  right: number,
  marker: string,
): boolean {
  return (
    right > left + 1 &&
    text[left] === marker &&
    text[right] === marker &&
    text[left - 1] !== marker &&
    text[right + 1] !== marker &&
    text[left - 1] !== "\\" &&
    text[right - 1] !== "\\" &&
    !text.slice(left + 1, right).includes(marker)
  );
}
export function enclosingScript(
  text: string,
  { from, to }: TextSelection,
): TextSelection | null {
  return scriptPair(text, from - 1, to, "^") || scriptPair(text, from - 1, to, "~")
    ? { from: from - 1, to: to + 1 }
    : null;
}

export function toggleExistingInlineFormat(
  text: string,
  selection: TextSelection,
  action: FormattingAction,
): FormattingResult | null {
  const { from, to } = selection;
  if (action === "superscript" || action === "subscript") {
    const marker = action === "superscript" ? "^" : "~";
    const outer = scriptPair(text, from, to - 1, marker);
    if (!outer && !scriptPair(text, from - 1, to, marker)) return null;
    const left = outer ? from : from - 1;
    const right = outer ? to - 1 : to;
    return {
      text: text.slice(0, left) + text.slice(left + 1, right) + text.slice(right + 1),
      selection: { from: left, to: right - 1 },
    };
  }
  if (!/[*_~`$[]/.test(text)) return null;
  const marks = marksAt(text, selection);
  for (const mark of marks) {
    if (mark.action !== action) continue;
    const outer = mark.from === from && mark.to === to;
    if (!outer && !contains(mark.body, selection)) continue;
    const inner = outer ? mark.body : selection;
    if (
      from !== to &&
      !contains(inner, mark.body) &&
      (action === "bold" || action === "italic" || action === "strikethrough")
    ) {
      // Include whole nested runs (including links) in the split so their
      // own syntax remains intact. Keep the original visible text selected.
      let run = selection;
      for (const other of marks) {
        if (
          other === mark ||
          !contains(mark.body, other) ||
          other.from >= run.to ||
          other.to <= run.from ||
          contains(run, other)
        )
          continue;
        if (!contains(run, other.body)) return null;
        run = { from: Math.min(run.from, other.from), to: Math.max(run.to, other.to) };
      }
      if (!contains(run, mark.body)) {
        const split = splitMark(text, mark, run);
        return {
          text: split.text,
          selection: {
            from: split.selection.from + from - run.from,
            to: split.selection.to - run.to + to,
          },
        };
      }
    }
    const shift = mark.body.from - mark.from;
    return {
      text:
        text.slice(0, mark.from) +
        text.slice(mark.body.from, mark.body.to) +
        text.slice(mark.to),
      selection: { from: inner.from - shift, to: inner.to - shift },
    };
  }
  if (
    from !== to &&
    (action === "bold" || action === "italic" || action === "strikethrough")
  ) {
    const left = marks.find((mark) => mark.action === action && mark.to === from);
    const right = marks.find((mark) => mark.action === action && mark.from === to);
    const adjacent = left ?? right;
    if (adjacent) {
      const delimiter = text.slice(adjacent.from, adjacent.body.from);
      if (right && text.slice(right.from, right.body.from) !== delimiter) return null;
      const prefix = left
        ? text.slice(0, left.body.to)
        : text.slice(0, from) + delimiter;
      const suffix = right ? text.slice(right.body.from) : delimiter + text.slice(to);
      const selected = text.slice(from, to);
      return {
        text: prefix + selected + suffix,
        selection: { from: prefix.length, to: prefix.length + selected.length },
      };
    }
  }
  return null;
}
