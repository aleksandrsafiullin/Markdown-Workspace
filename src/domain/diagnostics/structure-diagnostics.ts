/**
 * Pure domain structure + formatting diagnostics (SUITE-04).
 * Imports shared Diagnostic types — no parallel unions.
 */

import { attachFixProposals } from "./fix-proposals";
import { LARGE_FILE_CHAR_THRESHOLD, markdownRegions } from "./markdown-regions";
import type { Diagnostic, StructureDiagnostic } from "./types";
import { scanUnclosedBlocks, stripBlockquotePrefixes } from "./unclosed-blocks";

export { LARGE_FILE_CHAR_THRESHOLD };
export const STRUCTURE_DIAGNOSTICS_DEBOUNCE_MS = 300;

/** Structure kind codes (stable for tests / i18n). */
export type StructureDiagnosticKind =
  | "heading-level-jump"
  | "duplicate-heading"
  | "unmatched-bold"
  | "unmatched-italic"
  | "orphan-emphasis"
  | "odd-nested-emphasis"
  | "unclosed-inline-code"
  | "inconsistent-list-indent"
  | "suspicious-ordered-list-numbering"
  | "invalid-table-delimiter"
  | "table-column-mismatch"
  | "blockquote-interrupted"
  | "mismatched-html-tag"
  | "unclosed-details"
  | "undefined-footnote"
  | "duplicate-footnote-definition"
  | "duplicate-reference-definition"
  | "trailing-whitespace"
  | "empty-heading"
  | "heading-missing-space";

/** MUST kinds — W5 clean-corpus gate requires zero of these (error severity). */
export const STRUCTURE_MUST_KINDS: ReadonlySet<StructureDiagnosticKind> = new Set([
  "unmatched-bold",
  "unmatched-italic",
  "orphan-emphasis",
  "odd-nested-emphasis",
  "unclosed-inline-code",
  "invalid-table-delimiter",
  "table-column-mismatch",
  "mismatched-html-tag",
  "unclosed-details",
  "undefined-footnote",
  "duplicate-footnote-definition",
  "duplicate-reference-definition",
  "empty-heading",
  "heading-missing-space",
]);

export interface StructureDiagnosticsWorkerInMessage {
  readonly type: "analyze";
  readonly version: number;
  readonly documentId: string;
  readonly text: string;
}

export interface StructureDiagnosticsWorkerOutMessage {
  readonly type: "analyzed" | "error";
  readonly version: number;
  readonly documentId: string;
  readonly diagnostics?: readonly Diagnostic[];
  readonly error?: string;
}

const THEMATIC_BREAK = /^[ \t]{0,3}(\*{3,}|_{3,}|-{3,})[ \t]*$/;
const ATX_HEADING = /^(#{1,6})(?:[ \t]+(.*))?$/;
const ATX_MISSING_SPACE = /^(#{1,6})([^#\s].*)$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+/;
const ORDERED_LIST = /^([ \t]*)(\d{1,9})([.)])[ \t]+/;
const BLOCKQUOTE_PREFIX = /^[ \t]{0,3}>/;
const TABLE_ROW = /^\|(.+)\|\s*$/;
const TABLE_DELIMITER_CELL = /^:?-{3,}:?$/;
const FOOTNOTE_DEF = /^[ \t]{0,3}\[\^([^\]\s]+)\]:[ \t]/;
const FOOTNOTE_REF = /\[\^([^\]\s]+)\](?!:)/g;
const REF_DEF = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]+\S/;
const HTML_TAG = /<\/?([A-Za-z][A-Za-z0-9]*)\b[^>]*\/?>/g;

const VOID_HTML = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** Tags we track for mismatch / unclosed (best-effort, not full HTML5). */
const TRACKED_HTML = new Set([
  "div",
  "span",
  "p",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "s",
  "mark",
  "kbd",
  "details",
  "summary",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "main",
  "nav",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "blockquote",
  "pre",
  "code",
  "a",
]);

function structureDiag(
  kind: StructureDiagnosticKind,
  line: number,
  severity: "error" | "warning",
  message: string,
  column?: number,
  /** Extra id segment (tag name, footnote/ref id) to avoid same-line collisions. */
  disambiguator?: string,
): StructureDiagnostic {
  const range =
    column !== undefined
      ? {
          start: { line, column },
          end: { line, column: column + 1 },
        }
      : undefined;
  const idParts = ["structure", kind, String(line)];
  if (column !== undefined) {
    idParts.push(String(column));
  }
  if (disambiguator !== undefined && disambiguator.length > 0) {
    idParts.push(disambiguator);
  }
  return {
    id: idParts.join(":"),
    category: "structure",
    kind,
    severity,
    line,
    range,
    code: `structure.${kind}`,
    message,
  };
}

function isMasked(masked: ReadonlySet<number>, lineIndex: number): boolean {
  return masked.has(lineIndex);
}

function stripEscapesForScan(line: string): string {
  // Replace \X with spaces so delimiters after backslash are ignored.
  let out = "";
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\" && i + 1 < line.length) {
      out += "  ";
      i += 1;
      continue;
    }
    out += line[i];
  }
  return out;
}

/**
 * Strip inline code spans; return cleaned line + whether an unclosed opener remains.
 * Uses CommonMark-ish backtick-run matching.
 */
function stripInlineCode(line: string): {
  readonly cleaned: string;
  readonly unclosedColumn: number | null;
} {
  // Columns, remark positions and editor transactions all use UTF-16 offsets.
  const chars = line.split("");
  const out: string[] = [];
  let i = 0;
  let unclosedColumn: number | null = null;

  while (i < chars.length) {
    if (chars[i] === "`") {
      let run = 0;
      const start = i;
      while (i < chars.length && chars[i] === "`") {
        run += 1;
        i += 1;
      }
      // Find matching closer of same length.
      let j = i;
      let found = -1;
      while (j < chars.length) {
        if (chars[j] === "`") {
          let closeRun = 0;
          const closeStart = j;
          while (j < chars.length && chars[j] === "`") {
            closeRun += 1;
            j += 1;
          }
          if (closeRun === run) {
            found = closeStart;
            break;
          }
          continue;
        }
        j += 1;
      }
      if (found === -1) {
        unclosedColumn = start + 1;
        // Leave remainder as spaces so emphasis isn't scanned inside.
        for (let k = start; k < chars.length; k += 1) {
          out.push(" ");
        }
        break;
      }
      for (let k = start; k < j; k += 1) {
        out.push(" ");
      }
      i = j;
      continue;
    }
    out.push(chars[i]!);
    i += 1;
  }

  return { cleaned: out.join(""), unclosedColumn };
}

function scanEmphasis(
  line: string,
  literal: Uint8Array,
  lineNo: number,
  push: (d: StructureDiagnostic) => void,
): void {
  // Strip blockquote + list markers so `* item` is not treated as italic.
  let work = stripBlockquotePrefixes(line);
  const listPrefix = work.match(LIST_ITEM);
  if (listPrefix) {
    work = work.slice(listPrefix[0].length);
  }

  if (THEMATIC_BREAK.test(line) || THEMATIC_BREAK.test(work)) {
    return;
  }

  const scanned = stripEscapesForScan(work);
  const { cleaned, unclosedColumn } = stripInlineCode(scanned);
  if (
    unclosedColumn !== null &&
    literal[line.length - work.length + unclosedColumn - 1] === 1
  ) {
    // Column is relative to `work`; approximate with list/quote offset.
    const offset = line.length - work.length;
    push(
      structureDiag(
        "unclosed-inline-code",
        lineNo,
        "error",
        "Unclosed inline code delimiter",
        unclosedColumn + offset,
      ),
    );
  }

  const chars = cleaned.split("");
  const offset = line.length - work.length;
  const firstContent = cleaned.search(/\S/);
  const endContent = cleaned.trimEnd().length;
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    if (ch !== "*" && ch !== "_") {
      i += 1;
      continue;
    }
    const marker = ch;
    let length = 0;
    const start = i;
    while (i < chars.length && chars[i] === marker) {
      length += 1;
      i += 1;
    }

    if (!literal.subarray(start + offset, i + offset).includes(1)) continue;
    // A file glob, identifier or multiplication operator is not an
    // incomplete style. Avoid extending formatting over unrelated prose.
    const before = chars[start - 1] ?? " ";
    const after = chars[i] ?? " ";
    if (marker === "_" && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after))
      continue;
    if (marker === "*" && /\d/.test(before) && /\d/.test(after)) continue;
    if (
      (marker === "*" && (after === "." || after === "/" || before === "/")) ||
      (marker === "_" && /^[\p{L}\p{N}_-]+\.[\p{L}\p{N}]+/u.test(cleaned.slice(i)))
    )
      continue;

    const column = start + 1 + offset;
    if (firstContent < start && i === endContent && length <= 2) {
      push(
        structureDiag(
          "orphan-emphasis",
          lineNo,
          "error",
          "Orphan emphasis delimiter",
          column,
        ),
      );
      continue;
    }
    // Spaced operators (e.g. 2 * 3) and decorative separators cannot open
    // or close emphasis. Keep the terminal orphan case above.
    if (/\s/.test(cleaned[start - 1] ?? " ") && /\s/.test(cleaned[i] ?? " ")) {
      continue;
    }

    if (length >= 3) {
      push(
        structureDiag(
          "odd-nested-emphasis",
          lineNo,
          "error",
          "Odd nested emphasis delimiters",
          column,
        ),
      );
    } else if (length === 2) {
      push(
        structureDiag(
          "unmatched-bold",
          lineNo,
          "error",
          "Unmatched bold delimiter",
          column,
        ),
      );
    } else {
      push(
        structureDiag(
          "unmatched-italic",
          lineNo,
          "error",
          "Unmatched italic delimiter",
          column,
        ),
      );
    }
  }
}

function splitTableCells(rowInner: string): string[] {
  // Split on unescaped | ; ignore pipes inside backticks (best-effort).
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < rowInner.length; i += 1) {
    const ch = rowInner[i]!;
    if (ch === "`") {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === "\\" && !inCode && i + 1 < rowInner.length) {
      current += ch + rowInner[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isDelimiterRow(cells: readonly string[]): boolean {
  if (cells.length === 0) {
    return false;
  }
  return cells.every((cell) => TABLE_DELIMITER_CELL.test(cell.trim()));
}

function looksLikeTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.includes("|", 1);
}

interface HtmlStackEntry {
  readonly tag: string;
  readonly line: number;
  readonly column: number;
}

/** Blank out HTML comments so tags inside comments are not stacked. */
function stripHtmlComments(line: string): string {
  let result = "";
  let i = 0;
  while (i < line.length) {
    const open = line.indexOf("<!--", i);
    if (open === -1) {
      result += line.slice(i);
      break;
    }
    result += line.slice(i, open);
    const close = line.indexOf("-->", open + 4);
    if (close === -1) {
      result += " ".repeat(line.length - open);
      break;
    }
    result += " ".repeat(close + 3 - open);
    i = close + 3;
  }
  return result;
}

function scanHtmlTags(
  line: string,
  lineNo: number,
  stack: HtmlStackEntry[],
  push: (d: StructureDiagnostic) => void,
): void {
  // Comments then inline code — same masking as footnotes/emphasis (length-preserving).
  const withoutComments = stripHtmlComments(line);
  const { cleaned: scanned } = stripInlineCode(stripEscapesForScan(withoutComments));
  HTML_TAG.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTML_TAG.exec(scanned)) !== null) {
    const full = match[0]!;
    const tag = match[1]!.toLowerCase();
    if (!TRACKED_HTML.has(tag) || VOID_HTML.has(tag)) {
      continue;
    }
    if (full.endsWith("/>")) {
      continue;
    }
    const column = match.index + 1;
    const isClose = full.startsWith("</");
    if (isClose) {
      let found = -1;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]!.tag === tag) {
          found = i;
          break;
        }
      }
      if (found === -1) {
        push(
          structureDiag(
            "mismatched-html-tag",
            lineNo,
            "error",
            `Closing </${tag}> without matching opener`,
            column,
            tag,
          ),
        );
      } else {
        for (let i = stack.length - 1; i > found; i -= 1) {
          const orphan = stack[i]!;
          const kind =
            orphan.tag === "details" ? "unclosed-details" : "mismatched-html-tag";
          push(
            structureDiag(
              kind,
              orphan.line,
              "error",
              orphan.tag === "details"
                ? "Unclosed <details> element"
                : `Unclosed or mismatched <${orphan.tag}> tag`,
              orphan.column,
              orphan.tag,
            ),
          );
        }
        stack.length = found;
      }
    } else {
      stack.push({ tag, line: lineNo, column });
    }
  }
}

export interface AnalyzeStructureOptions {
  /** When true, skip soft-large early return (tests / forced scan). */
  readonly force?: boolean;
}

/**
 * Analyze Markdown source for structure / unclosed diagnostics.
 * Soft-large: returns [] when text exceeds LARGE_FILE_CHAR_THRESHOLD unless `force`.
 */
export function analyzeStructureDiagnostics(
  text: string,
  options: AnalyzeStructureOptions = {},
): Diagnostic[] {
  if (!options.force && text.length > LARGE_FILE_CHAR_THRESHOLD) {
    return [];
  }

  const lines = text.split(/\r?\n/);
  const regions = markdownRegions(lines, "inline");
  const { diagnostics: unclosed, maskedLines } = scanUnclosedBlocks(lines, regions);
  const { literal } = regions;
  const out: Diagnostic[] = [...unclosed];
  const seenIds = new Set(out.map((d) => d.id));

  // Capture scanner state once. Fix generation must never rescan all prior lines
  // for every list item or heading when the user confirms one proposal.
  const contextById = new Map<string, number>();
  const push = (d: StructureDiagnostic, context?: number): void => {
    if (seenIds.has(d.id)) {
      return;
    }
    if (context !== undefined) contextById.set(d.id, context);
    seenIds.add(d.id);
    out.push(d);
  };

  // --- Footnote defs / refs + reference defs (whole-doc, skip masked) ---
  const footnoteDefs = new Map<string, number[]>();
  const footnoteRefs: { id: string; line: number; column: number }[] = [];
  const refDefs = new Map<string, number[]>();

  const htmlStack: HtmlStackEntry[] = [];
  let prevHeadingLevel: number | null = null;
  const headingTexts = new Map<string, number>();

  // Ordered-list tracking per indent key.
  let orderedIndent: number | null = null;
  let orderedExpected = 1;

  // List indent stack of absolute indent widths for nested bullets.
  const listIndents: number[] = [];

  // Blockquote: track if we were in a quote block.
  let inBlockquote = false;

  // Table state
  let tableHeaderCols: number | null = null;
  let tableExpectDelimiter = false;

  for (let i = 0; i < lines.length; i += 1) {
    if (isMasked(maskedLines, i)) {
      // Reset some block state across fences.
      inBlockquote = false;
      tableHeaderCols = null;
      tableExpectDelimiter = false;
      orderedIndent = null;
      listIndents.length = 0;
      continue;
    }

    const line = lines[i]!;
    const lineNo = i + 1;
    const trimmed = line.trimEnd();

    // Trailing whitespace (SHOULD)
    if (/[ \t]$/.test(line) && line.trim().length > 0 && !/\S {2}$/.test(line)) {
      push(
        structureDiag("trailing-whitespace", lineNo, "warning", "Trailing whitespace"),
      );
    }

    // Blank line resets some contexts
    if (trimmed.trim().length === 0) {
      inBlockquote = false;
      tableHeaderCols = null;
      tableExpectDelimiter = false;
      orderedIndent = null;
      listIndents.length = 0;
      continue;
    }

    // Footnote definition
    const fnDef = line.match(FOOTNOTE_DEF);
    if (fnDef) {
      const id = fnDef[1]!;
      const list = footnoteDefs.get(id) ?? [];
      list.push(lineNo);
      footnoteDefs.set(id, list);
    }

    // Reference definition (not footnote)
    const refDef = line.match(REF_DEF);
    if (refDef && !line.match(FOOTNOTE_DEF)) {
      const id = refDef[1]!.toLowerCase();
      const list = refDefs.get(id) ?? [];
      list.push(lineNo);
      refDefs.set(id, list);
    }

    // Footnote references in line
    FOOTNOTE_REF.lastIndex = 0;
    let fnRef: RegExpExecArray | null;
    const scanLine = stripEscapesForScan(line);
    const { cleaned: noCode } = stripInlineCode(scanLine);
    while ((fnRef = FOOTNOTE_REF.exec(noCode)) !== null) {
      footnoteRefs.push({
        id: fnRef[1]!,
        line: lineNo,
        column: fnRef.index + 1,
      });
    }

    // Headings
    const missingSpace = line.match(ATX_MISSING_SPACE);
    if (missingSpace && !line.match(/^#{1,6}$/)) {
      // ##NotAHeading — only when no space after hashes
      push(
        structureDiag(
          "heading-missing-space",
          lineNo,
          "error",
          "Heading marker missing required separating space",
        ),
      );
    }

    const atx = line.match(ATX_HEADING);
    if (atx && !missingSpace) {
      const level = atx[1]!.length;
      const textPart = (atx[2] ?? "").replace(/\s+#+\s*$/, "").trim();
      if (textPart.length === 0) {
        push(structureDiag("empty-heading", lineNo, "error", "Empty heading"));
      } else {
        if (prevHeadingLevel !== null && level > prevHeadingLevel + 1) {
          push(
            structureDiag(
              "heading-level-jump",
              lineNo,
              "warning",
              `Heading level jumps from H${prevHeadingLevel} to H${level}`,
            ),
            prevHeadingLevel,
          );
        }
        prevHeadingLevel = level;
        const key = textPart.toLowerCase();
        const first = headingTexts.get(key);
        if (first !== undefined) {
          push(
            structureDiag(
              "duplicate-heading",
              lineNo,
              "warning",
              "Duplicate heading text",
            ),
          );
        } else {
          headingTexts.set(key, lineNo);
        }
      }
      inBlockquote = false;
      tableHeaderCols = null;
      tableExpectDelimiter = false;
      continue;
    }

    // Tables
    if (looksLikeTableRow(trimmed) || TABLE_ROW.test(trimmed)) {
      const inner = trimmed.replace(/^\|/, "").replace(/\|\s*$/, "");
      const cells = splitTableCells(inner);

      if (tableExpectDelimiter) {
        if (!isDelimiterRow(cells)) {
          push(
            structureDiag(
              "invalid-table-delimiter",
              lineNo,
              "error",
              "Invalid table delimiter row",
            ),
          );
        } else if (tableHeaderCols !== null && cells.length !== tableHeaderCols) {
          push(
            structureDiag(
              "table-column-mismatch",
              lineNo,
              "error",
              "Table delimiter column count mismatch",
            ),
          );
        }
        tableExpectDelimiter = false;
        // Keep tableHeaderCols for body rows
      } else if (tableHeaderCols === null) {
        // Potential header
        tableHeaderCols = cells.length;
        tableExpectDelimiter = true;
      } else {
        // Body row
        if (cells.length !== tableHeaderCols) {
          push(
            structureDiag(
              "table-column-mismatch",
              lineNo,
              "error",
              "Table row has inconsistent column count",
            ),
          );
        }
      }
      inBlockquote = false;
      // Still scan HTML/emphasis on table lines? Skip emphasis in tables for FP.
      scanHtmlTags(line, lineNo, htmlStack, push);
      continue;
    } else if (tableHeaderCols !== null || tableExpectDelimiter) {
      tableHeaderCols = null;
      tableExpectDelimiter = false;
    }

    // Blockquote interrupt (SHOULD)
    const isQuote = BLOCKQUOTE_PREFIX.test(line);
    if (inBlockquote && !isQuote) {
      push(
        structureDiag(
          "blockquote-interrupted",
          lineNo,
          "warning",
          "Blockquote unexpectedly interrupted",
        ),
      );
    }
    inBlockquote = isQuote;

    // Lists
    const listMatch = line.match(LIST_ITEM);
    if (listMatch) {
      const indent = listMatch[1]!.length;
      const ordered = line.match(ORDERED_LIST);
      if (ordered) {
        const num = Number(ordered[2]);
        const oIndent = ordered[1]!.length;
        if (orderedIndent === null || oIndent !== orderedIndent) {
          orderedIndent = oIndent;
          orderedExpected = num;
        }
        if (num !== orderedExpected) {
          push(
            structureDiag(
              "suspicious-ordered-list-numbering",
              lineNo,
              "warning",
              `Suspicious ordered list number ${num} (expected ${orderedExpected})`,
            ),
            orderedExpected,
          );
        }
        orderedExpected = num + 1;
      } else {
        orderedIndent = null;
      }

      // Inconsistent indent: relative to parent, CommonMark wants 2+ spaces;
      // flag 1-space or 3-space when siblings use 2/4 (corpus 08 pattern).
      if (listIndents.length === 0) {
        listIndents.push(indent);
      } else {
        const parent = listIndents[listIndents.length - 1]!;
        if (indent > parent) {
          const delta = indent - parent;
          if (delta === 1 || delta === 3) {
            push(
              structureDiag(
                "inconsistent-list-indent",
                lineNo,
                "warning",
                "Inconsistent nested list indentation",
              ),
              parent,
            );
          }
          listIndents.push(indent);
        } else if (indent < parent) {
          while (
            listIndents.length > 0 &&
            listIndents[listIndents.length - 1]! > indent
          ) {
            listIndents.pop();
          }
          if (
            listIndents.length === 0 ||
            listIndents[listIndents.length - 1] !== indent
          ) {
            listIndents.push(indent);
          }
        }
      }
    } else if (!isQuote) {
      orderedIndent = null;
      listIndents.length = 0;
    }

    // HTML tags
    scanHtmlTags(line, lineNo, htmlStack, push);

    // Emphasis / inline code (skip pure thematic breaks)
    const flags = literal.get(i);
    if (flags) scanEmphasis(line, flags, lineNo, push);
  }

  // Remaining HTML stack
  for (const entry of htmlStack) {
    const kind = entry.tag === "details" ? "unclosed-details" : "mismatched-html-tag";
    push(
      structureDiag(
        kind,
        entry.line,
        "error",
        entry.tag === "details"
          ? "Unclosed <details> element"
          : `Unclosed <${entry.tag}> tag`,
        entry.column,
        entry.tag,
      ),
    );
  }

  // Duplicate footnote defs
  for (const [id, linesHit] of footnoteDefs) {
    if (linesHit.length > 1) {
      for (let k = 1; k < linesHit.length; k += 1) {
        push(
          structureDiag(
            "duplicate-footnote-definition",
            linesHit[k]!,
            "error",
            `Duplicate footnote definition [^${id}]`,
            undefined,
            id,
          ),
        );
      }
    }
  }

  // Undefined footnotes
  for (const ref of footnoteRefs) {
    if (!footnoteDefs.has(ref.id)) {
      push(
        structureDiag(
          "undefined-footnote",
          ref.line,
          "error",
          `Undefined footnote [^${ref.id}]`,
          ref.column,
          ref.id,
        ),
      );
    }
  }

  // Duplicate reference defs
  for (const [id, linesHit] of refDefs) {
    if (linesHit.length > 1) {
      for (let k = 1; k < linesHit.length; k += 1) {
        push(
          structureDiag(
            "duplicate-reference-definition",
            linesHit[k]!,
            "error",
            `Duplicate reference definition [${id}]`,
            undefined,
            id,
          ),
        );
      }
    }
  }

  const sorted = out.sort((a, b) => a.line - b.line || a.id.localeCompare(b.id));
  return attachFixProposals(text, sorted, contextById);
}

/** True if diagnostic is a MUST finding for W5 (error severity structure/unclosed). */
export function isMustDiagnostic(d: Diagnostic): boolean {
  if (d.severity !== "error") {
    return false;
  }
  return d.category === "structure" || d.category === "unclosed";
}
