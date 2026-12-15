import { editableMarkdownParser as parser } from "../../domain/preview/editable-markdown";
import type { Root } from "mdast";
import type { ChangeDesc } from "@codemirror/state";
import {
  buildEditableProjections,
  isPreviewEditingLimited,
  locatePreviewSourceSelection,
  previewEndProjection,
  previewTokenPrefixProjection,
  type EditableProjection,
} from "../../domain/preview/editable-projection";

/** Only an unchanged sibling can be used while the worker catches up. Check
 * exact source coordinates and block identity even for identical paragraphs. */
export function unchangedSiblingProjection(
  rendered: string,
  live: string,
  blocks: readonly EditableProjection[],
  origin: EditableProjection,
  domText: string,
  changes: ChangeDesc,
): EditableProjection | null {
  if (
    origin.synthetic ||
    origin.ambiguous ||
    origin.text !== domText ||
    changes.length !== rendered.length ||
    changes.newLength !== live.length ||
    changes.touchesRange(origin.from, origin.to) ||
    isPreviewEditingLimited(live) ||
    isPreviewEditingLimited(rendered)
  )
    return null;
  const fresh = buildEditableProjections(parser.parse(live) as Root, live);
  const candidate = fresh[blocks.indexOf(origin)];
  return fresh.length === blocks.length &&
    candidate &&
    !candidate.ambiguous &&
    candidate.from === changes.mapPos(origin.from) &&
    candidate.to === changes.mapPos(origin.to) &&
    candidate.kind === origin.kind &&
    candidate.tag === origin.tag &&
    candidate.continuation === origin.continuation &&
    candidate.text === domText &&
    live.slice(candidate.from, candidate.to) === rendered.slice(origin.from, origin.to)
    ? candidate
    : null;
}

function isBlankGap(tree: Root, source: string, offset: number): boolean {
  return (
    (source.length === 0 ||
      (source.slice(0, offset).endsWith("\n\n") &&
        (source.slice(offset).trim().length === 0 ||
          source.slice(offset).startsWith("\n\n")))) &&
    !tree.children.some((child) => {
      const from = child.position?.start.offset;
      const to = child.position?.end.offset;
      return from !== undefined && to !== undefined && from <= offset && offset <= to;
    })
  );
}

/** An append surface must not insert prose inside an unfinished opaque block. */
export function isSafePreviewAppendBoundary(source: string, prefix: string): boolean {
  if (
    isPreviewEditingLimited(source) ||
    (prefix !== "" && prefix !== "\n" && prefix !== "\n\n")
  )
    return false;
  const prospective = source + prefix;
  // Parse only the bounded existing source plus its separator. No character
  // projection is needed, even if the accepted next paste crosses the rich limit.
  return isBlankGap(parser.parse(prospective) as Root, prospective, prospective.length);
}

/** Reclaim a complete parser block after an intentional pointer or caret move
 * leaves a temporary inline-token caret. No stale rendered coordinates are reused. */
export function pointerEditableProjection(
  source: string,
  origin: EditableProjection,
  domText: string,
): EditableProjection | null {
  if (origin.synthetic || isPreviewEditingLimited(source)) return null;
  const tree = parser.parse(source) as Root;
  return (
    buildEditableProjections(tree, source).find(
      (candidate) =>
        candidate.from === origin.from &&
        candidate.kind === origin.kind &&
        candidate.tag === origin.tag &&
        candidate.text === domText,
    ) ?? null
  );
}

export function pendingEditableSelection(
  source: string,
  selection: { from: number; to: number },
): {
  block: EditableProjection;
  from: number;
  to: number;
  domFrom: number;
  domTo: number;
  displayText: string;
  blankGap: boolean;
} | null {
  if (isPreviewEditingLimited(source)) return null;
  const tree = parser.parse(source) as Root;
  const blocks = buildEditableProjections(tree, source);
  const blankGap =
    selection.from === selection.to && isBlankGap(tree, source, selection.from);
  if (blankGap) {
    blocks.push({
      from: selection.from,
      to: selection.from,
      emptyOffset: selection.from,
      text: "",
      characters: [],
      continuation: "",
      kind: "paragraph",
      tag: "p",
    });
  }
  for (const block of blocks) {
    const offsets = locatePreviewSourceSelection(block, selection);
    if (offsets?.beforeSyntax) {
      const prefix = previewTokenPrefixProjection(block, offsets.from);
      if (prefix)
        return {
          block: prefix.block,
          from: offsets.from - prefix.start,
          to: offsets.to - prefix.start,
          domFrom: offsets.from,
          domTo: offsets.to,
          displayText: block.text,
          blankGap: false,
        };
    } else if (offsets)
      return offsets.afterSyntax
        ? {
            block: previewEndProjection(block),
            from: 0,
            to: 0,
            domFrom: offsets.from,
            domTo: offsets.to,
            displayText: block.text,
            blankGap: false,
          }
        : {
            block,
            from: offsets.from,
            to: offsets.to,
            domFrom: offsets.from,
            domTo: offsets.to,
            displayText: block.text,
            blankGap,
          };
  }
  return null;
}
