import { LARGE_FILE_CHAR_THRESHOLD } from "../diagnostics/link-diagnostics";
import type { FormattingAction } from "../editor/formatting";
/** Parser-owned source coordinates. Never derive these from author HTML attributes. */
export interface SourceCharacter {
  readonly from: number;
  readonly to: number;
  readonly token: number;
  readonly protected: boolean;
  readonly nested: boolean;
}
export interface EditableProjection {
  readonly from: number;
  readonly to: number;
  readonly synthetic?: boolean;
  readonly ambiguous?: boolean;
  readonly sourcePrefix?: string;
  readonly tag: string;
  readonly kind: "paragraph" | "heading" | "listItem" | "tableCell";
  readonly text: string;
  readonly characters: readonly SourceCharacter[];
  readonly emptyOffset: number;
  readonly continuation: string;
}
interface ParseNode {
  readonly type: string;
  readonly value?: string;
  readonly checked?: boolean | null;
  readonly depth?: number;
  readonly children?: readonly ParseNode[];
  readonly position?: {
    readonly start: { readonly offset?: number };
    readonly end: { readonly offset?: number };
  };
}
const OPAQUE = new Set([
  "image",
  "imageReference",
  "inlineMath",
  "inlineCode",
  "footnoteReference",
  "html",
  "break",
]);
const ESCAPE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
function coordinates(node: ParseNode): { from: number; to: number } | null {
  const from = node.position?.start.offset;
  const to = node.position?.end.offset;
  return from === undefined || to === undefined ? null : { from, to };
}

/** remark-supersub transforms decoded text after parsing and drops its offsets.
 * Mirror its two passes without losing each visible character's source range. */
function scriptBoundaries(value: string): Set<number> {
  const markers = new Set<number>();
  function pairs(marker: string, start: number, end: number) {
    const found: number[] = [];
    for (let at = start; at < end; at++) {
      if (value[at] === marker) found.push(at);
    }
    if (found.length % 2 !== 0) return;
    for (const index of found) markers.add(index);
  }
  pairs("^", 0, value.length);
  let start = 0;
  for (const end of [...markers, value.length]) {
    pairs("~", start, end);
    start = end + 1;
  }
  return markers;
}
/** Escape inserted literal text; existing source is never normalized. */
export function escapePreviewText(text: string): string {
  return [...text].map((char) => (ESCAPE.test(char) ? `\\${char}` : char)).join("");
}
/** Bound per-character allocation before traversing parser nodes. Larger documents retain source editing. */
export function isPreviewEditingLimited(source: string): boolean {
  return source.length > LARGE_FILE_CHAR_THRESHOLD;
}
export function buildEditableProjections(
  tree: ParseNode,
  source: string,
): EditableProjection[] {
  if (isPreviewEditingLimited(source)) return [];
  const blocks: EditableProjection[] = [];
  let token = 0;
  function block(
    node: ParseNode,
    kind: EditableProjection["kind"],
    tag: string,
    inline: readonly ParseNode[],
    continuation = "",
    firstQuoteParagraph = false,
  ) {
    const range = coordinates(node);
    if (!range) return;
    let text = "";
    const characters: SourceCharacter[] = [];
    let ambiguous = false;
    function collect(child: ParseNode, nested: boolean) {
      const part = coordinates(child);
      if (!part) return;
      if (OPAQUE.has(child.type)) {
        text += "\uFFFC";
        characters.push({ ...part, token: token++, protected: true, nested });
      } else if (child.type === "text") {
        const raw = source.slice(part.from, part.to);
        const value = child.value ?? raw;
        const tokenId = token++;
        const startCharacter = characters.length;
        let rawAt = 0;
        let valueAt = 0;
        while (valueAt < value.length) {
          if (
            valueAt > 0 &&
            value[valueAt - 1] === "\n" &&
            raw[rawAt] !== value[valueAt]
          ) {
            const prefix =
              /^(?:(?:[ \t]*>[ \t]?)+)?[ \t]*/.exec(raw.slice(rawAt))?.[0] ?? "";
            if (raw[rawAt + prefix.length] === value[valueAt]) rawAt += prefix.length;
            else ambiguous = true;
          }
          const start = rawAt;
          if (
            raw[rawAt] === "\\" &&
            rawAt + 1 < raw.length &&
            ESCAPE.test(raw[rawAt + 1] ?? "")
          )
            rawAt++;
          if (raw[rawAt] === "&") {
            const entity = /^&(?:#x[\da-f]+|#\d+|[a-z][a-z\d]+);/i.exec(
              raw.slice(rawAt),
            );
            if (entity) {
              rawAt += entity[0].length;
              // Named entities can decode to two UTF-16 units. The next literal anchors the suffix.
              const numeric = /^&#(x[\da-f]+|\d+);$/i.exec(entity[0]);
              const number = numeric
                ? Number.parseInt(
                    numeric[1]!.replace(/^x/i, ""),
                    /^x/i.test(numeric[1]!) ? 16 : 10,
                  )
                : null;
              const knownLengths: Record<string, number> = {
                "&NotEqualTilde;": 2,
                "&fjlig;": 2,
                "&ThickSpace;": 2,
              };
              let decodedLength =
                number !== null
                  ? number > 0xffff && number <= 0x10ffff
                    ? 2
                    : 1
                  : knownLengths[entity[0]];
              if (decodedLength === undefined) {
                // Unknown named runs are indivisible when their individual decoded widths are ambiguous.
                const run =
                  /^(?:&(?:#x[\da-f]+|#\d+|[a-z][a-z\d]+);)+/i.exec(
                    raw.slice(start),
                  )?.[0] ?? entity[0];
                rawAt = start + run.length;
                const suffix = raw.slice(rawAt);
                const literal =
                  suffix
                    .split(/&(?:#x[\da-f]+|#\d+|[a-z][a-z\d]+);/i)[0]
                    ?.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1") ?? "";
                const anchor = literal
                  ? value.indexOf(literal, valueAt + 1)
                  : value.length;
                decodedLength = anchor >= 0 ? anchor - valueAt : 1;
              }
              for (let i = 0; i < Math.max(1, decodedLength); i++) {
                characters.push({
                  from: part.from + start,
                  to: part.from + rawAt,
                  token: tokenId,
                  protected: false,
                  nested,
                });
                text += value[valueAt++] ?? "";
              }
              continue;
            }
          }
          if (raw[rawAt] !== value[valueAt]) ambiguous = true;
          rawAt = Math.min(raw.length, rawAt + 1);
          characters.push({
            from: part.from + start,
            to: part.from + rawAt,
            token: tokenId,
            protected: false,
            nested,
          });
          text += value[valueAt++] ?? "";
        }
        if (value.includes("^") || value.includes("~")) {
          const boundaries = scriptBoundaries(value);
          if (boundaries.size) {
            const mapped = characters.splice(startCharacter);
            text = text.slice(0, startCharacter);
            let scriptToken = tokenId;
            let depth = 0;
            for (const [index, char] of mapped.entries()) {
              if (boundaries.has(index)) {
                scriptToken = token++;
                depth ^= value[index] === "^" ? 1 : 2;
              } else {
                text += value[index];
                characters.push({
                  ...char,
                  token: scriptToken,
                  nested: nested || depth !== 0,
                });
              }
            }
          }
        }
      } else {
        for (const grandchild of child.children ?? []) collect(grandchild, true);
      }
    }
    inline.forEach((child) => collect(child, false));
    // GFM renders a space after the disabled checkbox. The space is selectable
    // in the DOM but must never allow editing the task marker itself.
    if (node.checked != null && characters.length) {
      const at = coordinates(node.children?.[0] ?? node)?.from ?? range.from;
      characters.unshift({
        from: at - 1,
        to: at,
        protected: true,
        nested: false,
        token: token++,
      });
      text = " " + text;
    }
    // Alert headers become non-editable chrome, outside the paragraph body.
    if (firstQuoteParagraph && kind === "paragraph") {
      const header = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][^\n]*\n\s*/i.exec(
        text,
      );
      if (header) {
        text = text.slice(header[0].length);
        characters.splice(0, header[0].length);
      }
    }
    // Raw HTML inline nodes have browser-dependent DOM shape; retain the safe read-only renderer.
    if (inline.some((child) => child.type === "html")) return;
    let emptyOffset = characters[0]?.from ?? range.to;
    if (!characters.length && (kind === "heading" || kind === "listItem")) {
      const marker =
        kind === "heading"
          ? /^ {0,3}#{1,6}(?:[ \t]+|$)/.exec(source.slice(range.from))
          : /^(?:[-+*]|\d+[.)])(?:[ \t]+|$)/.exec(source.slice(range.from));
      emptyOffset = range.from + (marker?.[0].length ?? 0);
    }
    blocks.push({
      ...range,
      tag,
      kind,
      text,
      characters,
      ambiguous,
      emptyOffset,
      continuation,
    });
  }
  function walk(node: ParseNode, parent?: ParseNode) {
    if (node.type === "footnoteDefinition") return;
    if (node.type === "listItem") {
      const children = node.children ?? [];
      if (children.length <= 1 && (!children[0] || children[0].type === "paragraph")) {
        const range = coordinates(node);
        const marker = range
          ? /^(\s*)([-+*]|\d+[.)])(\s+)(?:\[[ xX]\]\s+)?/.exec(
              source.slice(range.from, range.to),
            )
          : null;
        const physicalIndent = range
          ? source.slice(source.lastIndexOf("\n", range.from - 1) + 1, range.from)
          : "";
        const continued = marker
          ? `${physicalIndent}${marker[1]}${/^\d/.test(marker[2] ?? "") ? `${Number.parseInt(marker[2] ?? "1", 10) + 1}.` : marker[2]}${marker[3]}`
          : "- ";
        block(node, "listItem", "li", children[0]?.children ?? [], continued);
        return;
      }
    }
    if (
      node.type === "paragraph" &&
      parent?.type !== "listItem" &&
      parent?.type !== "footnoteDefinition"
    )
      block(
        node,
        "paragraph",
        "p",
        node.children ?? [],
        parent?.type === "blockquote"
          ? source.slice(
              source.lastIndexOf("\n", (coordinates(node)?.from ?? 0) - 1) + 1,
              coordinates(node)?.from ?? 0,
            )
          : "",
        parent?.type === "blockquote" && parent.children?.[0] === node,
      );
    if (node.type === "heading")
      block(
        node,
        "heading",
        `h${node.depth ?? 1}`,
        node.children ?? [],
        parent?.type === "blockquote"
          ? source.slice(
              source.lastIndexOf("\n", (coordinates(node)?.from ?? 0) - 1) + 1,
              coordinates(node)?.from ?? 0,
            )
          : "",
      );
    if (node.type === "tableCell") block(node, "tableCell", "td", node.children ?? []);
    for (const child of node.children ?? []) walk(child, node);
  }
  walk(tree);
  return blocks;
}
export interface PreviewSourceSelection {
  readonly from: number;
  readonly to: number;
}
/** Reverse lookup keeps source affinity after a parser-owned closing delimiter. */
export function locatePreviewSourceSelection(
  block: EditableProjection,
  selection: PreviewSourceSelection,
): { from: number; to: number; afterSyntax: boolean; beforeSyntax?: boolean } | null {
  if (
    block.ambiguous ||
    selection.from < block.from ||
    selection.to > block.to ||
    selection.to < selection.from
  )
    return null;
  const fromIndex = block.characters.findIndex((char) => char.to > selection.from);
  const toIndex = block.characters.findIndex((char) => char.from >= selection.to);
  const from = fromIndex < 0 ? block.text.length : fromIndex;
  const to = toIndex < 0 ? block.text.length : toIndex;
  const mapped = mapPreviewSelection(block, from, to);
  if (mapped?.from === selection.from && mapped.to === selection.to)
    return { from, to, afterSyntax: false };
  if (mapped && from < to && selection.from <= mapped.from && mapped.to <= selection.to)
    return { from, to, afterSyntax: false };
  if (
    selection.from === selection.to &&
    from > 0 &&
    !block.characters[from - 1]?.protected &&
    block.characters[from - 1]?.to === selection.from
  )
    return { from, to: from, afterSyntax: false, beforeSyntax: true };
  if (
    selection.from === selection.to &&
    selection.from === block.to &&
    (block.characters[block.characters.length - 1]?.to ?? block.emptyOffset) < block.to
  )
    return { from: block.text.length, to: block.text.length, afterSyntax: true };
  return null;
}
/** Keep a caret inside its current token without consuming the following syntax. */
export function previewTokenPrefixProjection(
  block: EditableProjection,
  end: number,
): { block: EditableProjection; start: number } | null {
  const last = block.characters[end - 1];
  if (
    !last ||
    last.protected ||
    !mapPreviewSelection(block, end, end) ||
    (/[\uD800-\uDBFF]/.test(block.text[end - 1] ?? "") &&
      /[\uDC00-\uDFFF]/.test(block.text[end] ?? ""))
  )
    return null;
  let start = end - 1;
  while (start > 0 && block.characters[start - 1]?.token === last.token) start--;
  const first = block.characters[start]!;
  return {
    start,
    block: {
      ...block,
      from: first.from,
      to: last.to,
      emptyOffset: first.from,
      text: block.text.slice(start, end),
      characters: block.characters.slice(start, end),
      synthetic: false,
      sourcePrefix: undefined,
    },
  };
}
/** Separate plain token: never extend an inline character through its closing syntax. */
export function previewEndProjection(block: EditableProjection): EditableProjection {
  return {
    ...block,
    from: block.to,
    emptyOffset: block.to,
    text: "",
    characters: [],
    synthetic: false,
    sourcePrefix: undefined,
  };
}
export function mapPreviewSelection(
  block: EditableProjection,
  from: number,
  to: number,
): PreviewSourceSelection | null {
  if (block.ambiguous || from < 0 || to < from || to > block.text.length) return null;
  if (
    (from > 0 &&
      from < block.characters.length &&
      block.characters[from - 1]?.from === block.characters[from]?.from) ||
    (to > 0 &&
      to < block.characters.length &&
      block.characters[to - 1]?.from === block.characters[to]?.from)
  )
    return null;
  if (from === to) {
    const next = block.characters[from];
    const prev = block.characters[from - 1];
    return {
      from: next?.from ?? prev?.to ?? block.emptyOffset,
      to: next?.from ?? prev?.to ?? block.emptyOffset,
    };
  }
  const chars = block.characters.slice(from, to);
  if (chars.some((char) => char.protected)) return null;
  const first = chars[0];
  const last = chars[chars.length - 1];
  return first && last ? { from: first.from, to: last.to } : null;
}
export function minimalTextChange(
  before: string,
  after: string,
): { from: number; to: number; insert: string } {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from])
    from++;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (oldEnd > from && newEnd > from && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return { from, to: oldEnd, insert: after.slice(from, newEnd) };
}
/** Input may alter a single source token, preserving surrounding delimiter/destination syntax. */
export function canReplacePreviewRange(
  block: EditableProjection,
  from: number,
  to: number,
): boolean {
  const chars = block.characters.slice(from, to);
  return (
    mapPreviewSelection(block, from, to) !== null &&
    chars.every((char) => !char.protected && char.token === chars[0]?.token)
  );
}
export function patchProjection(
  block: EditableProjection,
  from: number,
  to: number,
  insert: string,
  sourceInsert: string,
): EditableProjection | null {
  if (block.text.length - (to - from) + insert.length > LARGE_FILE_CHAR_THRESHOLD)
    return null;
  const range = mapPreviewSelection(block, from, to);
  if (!range) return null;
  const shift = sourceInsert.length - (range.to - range.from);
  const token =
    block.characters[from]?.token ?? block.characters[from - 1]?.token ?? -1;
  const nested =
    block.characters[from]?.nested ?? block.characters[from - 1]?.nested ?? false;
  const added: SourceCharacter[] = [];
  let offset =
    range.from + (block.text.length === 0 ? (block.sourcePrefix?.length ?? 0) : 0);
  for (let i = 0; i < insert.length; i++) {
    const length = escapePreviewText(insert[i] ?? "").length;
    added.push({ from: offset, to: offset + length, token, nested, protected: false });
    offset += length;
  }
  return {
    ...block,
    from:
      block.text.length === 0
        ? range.from + (block.sourcePrefix?.length ?? 0)
        : block.from,
    sourcePrefix: undefined,
    to: block.to + shift,
    text: block.text.slice(0, from) + insert + block.text.slice(to),
    characters: [
      ...block.characters.slice(0, from),
      ...added,
      ...block.characters
        .slice(to)
        .map((char) => ({ ...char, from: char.from + shift, to: char.to + shift })),
    ],
  };
}

const INLINE_FORMATS = new Set<FormattingAction>([
  "bold",
  "italic",
  "strikethrough",
  "inlineCode",
  "inlineMath",
  "superscript",
  "subscript",
  "link",
  "image",
]);
export function canFormatPreviewSelection(
  block: EditableProjection,
  from: number,
  to: number,
  action: FormattingAction,
): boolean {
  // These commands alter line prefixes only. A selection may cross inline
  // styles in the same line without editing any of their delimiters.
  if (
    block.kind !== "tableCell" &&
    mapPreviewSelection(block, from, to) &&
    !block.text.slice(from, to).includes("\n")
  ) {
    if (action === "blockquote") return block.kind !== "listItem";
    if (action === "unorderedList" || action === "orderedList" || action === "taskList")
      return block.kind === "listItem" || !block.continuation;
    if (action.startsWith("heading"))
      return block.kind !== "listItem" && !block.continuation;
  }
  if (!canReplacePreviewRange(block, from, to)) return false;
  const nested =
    from === to
      ? ((block.characters[from] ?? block.characters[from - 1])?.nested ?? false)
      : block.characters.slice(from, to).some((char) => char.nested);
  if ((action === "link" || action === "image") && nested) return false;
  if (INLINE_FORMATS.has(action)) return true;
  if (block.kind === "tableCell") return false;
  return block.kind !== "listItem" && !block.continuation && !nested;
}
