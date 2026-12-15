/**
 * Pure fix-proposal attach + apply helpers (SUITE-06).
 * Uses shared {@link FixProposal} from types — no second model.
 * Never silent-apply; UI confirms (SUITE-07).
 */

import { isDangerousUrl } from "../preview/url-policy";
import { stripBlockquotePrefixes } from "./unclosed-blocks";
import type {
  Diagnostic,
  DiagnosticPosition,
  DiagnosticRange,
  FixProposal,
  TextEdit,
  UnclosedDiagnostic,
} from "./types";

/** Allowlisted autofix machine codes (tiny set; everything else is suggest or none). */
export const AUTOFIX_CODES = [
  "unclosed.code-fence",
  "unclosed.html-comment",
  "unclosed.math-block",
  "link.link-missing-paren",
  "link.image-missing-paren",
  "link.link-missing-bracket",
  "link.image-missing-bracket",
] as const;

export type AutofixCode = (typeof AUTOFIX_CODES)[number];

const AUTOFIX_CODE_SET: ReadonlySet<string> = new Set(AUTOFIX_CODES);

/** Advisory proposals have no edits. They never rewrite user paths or invent content. */
const ADVISORIES: Readonly<Record<string, string>> = {
  "link.missing": "Check the relative path or restore the missing file",
  "link.outside-scope": "Add the folder containing the linked files to check them",
  "link.case-mismatch": "Match the capitalization of the file name",
  "link.unresolved-anchor": "Link to an existing heading",
  "link.invalid-encoding": "Check the percent encoding",
  "link.missing-reference": "Add the missing link definition",
  "link.missing-image-ref": "Add the missing image definition",
  "link.unterminated-title": "Close the quotes around the title",
  "link.invalid-autolink": "Check spaces in the URL",
  "link.link-missing-paren": "Check the closing parenthesis",
  "link.image-missing-paren": "Check the closing parenthesis",
  "link.link-missing-bracket": "Check the closing bracket",
  "link.image-missing-bracket": "Check the closing bracket",
  "structure.orphan-emphasis": "Match or escape emphasis marks",
  "structure.odd-nested-emphasis": "Check nested emphasis marks",
  "structure.unmatched-bold": "Match or escape bold marks",
  "structure.unmatched-italic": "Match or escape italic marks",
  "structure.unclosed-inline-code": "Match the backticks around the code",
  "structure.invalid-table-delimiter":
    "Separate the header from the body with a delimiter row",
  "structure.table-column-mismatch": "Match the number of header cells",
  "structure.blockquote-interrupted": "Continue the quote with >",
  "structure.mismatched-html-tag": "Balance HTML tags in nesting order",
  "structure.unclosed-details": "Close the details element",
  "structure.undefined-footnote": "Define the missing footnote",
  "structure.duplicate-footnote-definition":
    "Rename or remove duplicate footnote definitions",
  "structure.duplicate-reference-definition":
    "Rename or remove duplicate reference definitions",
  "structure.empty-heading": "Add a heading title or remove the heading marks",
};

const FENCE_OPEN = /^([ \t]{0,3})(`{3,}|~{3,})(.*)$/;
const ATX_MISSING_SPACE = /^(#{1,6})([^#\s].*)$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+/;
const ORDERED_LIST = /^([ \t]*)(\d{1,9})([.)])[ \t]+/;

/** Dominant newline for inserts — never normalize the whole buffer. */
export function detectInsertNewline(text: string): "\r\n" | "\n" {
  const crlfCount = (text.match(/\r\n/g) ?? []).length;
  const lfOnlyCount = Math.max(0, text.split("\n").length - 1 - crlfCount);
  return crlfCount > lfOnlyCount ? "\r\n" : "\n";
}

function lineContents(text: string): string[] {
  return text.split(/\r?\n/);
}

function eofPosition(text: string): DiagnosticPosition {
  if (text.length === 0) {
    return { line: 1, column: 1 };
  }
  const lines = lineContents(text);
  const last = lines[lines.length - 1]!;
  return { line: lines.length, column: last.length + 1 };
}

function emptyRangeAt(pos: DiagnosticPosition): DiagnosticRange {
  return { start: pos, end: pos };
}

/**
 * Convert 1-based position to absolute UTF-16 offset.
 * Column is clamped to the line body (excluding `\r`/`\n`).
 */
export function positionToOffset(text: string, pos: DiagnosticPosition): number {
  if (pos.line < 1) {
    return 0;
  }
  const lines = lineContents(text);
  if (pos.line > lines.length) {
    return text.length;
  }

  let offset = 0;
  for (let i = 0; i < pos.line - 1; i += 1) {
    offset += lines[i]!.length;
    // Reconstruct separator length from original text.
    if (offset < text.length && text[offset] === "\r" && text[offset + 1] === "\n") {
      offset += 2;
    } else if (offset < text.length && text[offset] === "\n") {
      offset += 1;
    }
  }

  const line = lines[pos.line - 1]!;
  const col = Math.min(Math.max(pos.column - 1, 0), line.length);
  return offset + col;
}

function applyEdits(text: string, edits: readonly TextEdit[]): string {
  if (edits.length === 0) {
    return text;
  }
  // Apply from end → start so earlier offsets stay valid.
  const ordered = [...edits].sort((a, b) => {
    const aStart = positionToOffset(text, a.range.start);
    const bStart = positionToOffset(text, b.range.start);
    return bStart - aStart;
  });

  let result = text;
  for (const edit of ordered) {
    const start = positionToOffset(result, edit.range.start);
    const end = positionToOffset(result, edit.range.end);
    const from = Math.min(start, end);
    const to = Math.max(start, end);
    result = result.slice(0, from) + edit.newText + result.slice(to);
  }
  return result;
}

/**
 * Apply an autofix proposal. Suggest-mode proposals are no-ops (never silent rewrite).
 * Preserves existing CRLF/LF bytes outside inserted spans.
 */
export function applyAutofix(text: string, proposal: FixProposal): string {
  if (proposal.mode !== "autofix") {
    return text;
  }
  return applyEdits(text, proposal.edits);
}

/**
 * Apply user-confirmed proposal edits regardless of mode.
 * Empty-edit suggests remain no-ops (advisory only).
 */
export function applyConfirmedFix(text: string, proposal: FixProposal): string {
  if (proposal.edits.length === 0) {
    return text;
  }
  return applyEdits(text, proposal.edits);
}

function appendCloserAtEof(text: string, closer: string): TextEdit {
  const nl = detectInsertNewline(text);
  const endsWithNl = text.endsWith("\n");
  const insertion = endsWithNl ? `${closer}${nl}` : `${nl}${closer}${nl}`;
  const pos = eofPosition(text);
  return { range: emptyRangeAt(pos), newText: insertion };
}

function fenceCloserFromOpenerLine(line: string): string | null {
  const match = stripBlockquotePrefixes(line).match(FENCE_OPEN);
  if (!match?.[2]) {
    return null;
  }
  return match[2];
}

function proposeUnclosed(
  text: string,
  diagnostic: UnclosedDiagnostic,
): FixProposal | null {
  const lines = lineContents(text);
  const openerLine = lines[diagnostic.line - 1] ?? "";

  let closer: string;
  let title: string;
  if (diagnostic.kind === "code-fence") {
    const marker = fenceCloserFromOpenerLine(openerLine);
    if (!marker) {
      return null;
    }
    closer = marker;
    title = "Close fenced code block";
  } else if (diagnostic.kind === "html-comment") {
    closer = "-->";
    title = "Close HTML comment";
  } else {
    closer = "$$";
    title = "Close display math block";
  }

  const quote = openerLine.slice(
    0,
    openerLine.length - stripBlockquotePrefixes(openerLine).length,
  );
  if (
    quote &&
    lines
      .slice(diagnostic.line)
      .some(
        (line, index, rest) =>
          (line !== "" || index < rest.length - 1) && !line.startsWith(quote),
      )
  ) {
    // The blockquote already ended. A closer at EOF would create a new block.
    return suggestProposal(diagnostic, title);
  }
  closer = quote + closer;
  return {
    id: `fix:${diagnostic.id}`,
    mode: "autofix",
    title,
    description: `Insert ${closer} at end of file`,
    edits: [appendCloserAtEof(text, closer)],
  };
}

/**
 * Insert a single character at 1-based column on a line (exclusive end = same).
 */
function insertCharEdit(line: number, column: number, ch: string): TextEdit {
  const pos = { line, column };
  return { range: emptyRangeAt(pos), newText: ch };
}

function proposeMissingParen(line: string, diagnostic: Diagnostic): FixProposal | null {
  const href = diagnostic.category === "link" ? diagnostic.href : undefined;
  if (!href || !line.endsWith(href)) return null;
  const tail = href.slice(href.indexOf("](") + 2);
  const match = tail.match(/^\s*([^\s()"<>]+)(?:\s+"[^"]*")?/);
  if (!match || isDangerousUrl(match[1]!) || /[("]/.test(tail.slice(match[0].length))) {
    return null;
  }
  const insertCol = line.length - tail.length + match[0].length + 1;

  const isImage = diagnostic.kind === "image-missing-paren";
  return {
    id: `fix:${diagnostic.id}`,
    mode: "autofix",
    title: isImage ? "Insert missing image )" : "Insert missing link )",
    description: "Append closing parenthesis",
    edits: [insertCharEdit(diagnostic.line, insertCol, ")")],
  };
}

function proposeMissingBracket(
  line: string,
  diagnostic: Diagnostic,
): FixProposal | null {
  const href =
    "href" in diagnostic && typeof diagnostic.href === "string" ? diagnostic.href : "";
  if (
    !href ||
    line.indexOf(href) === -1 ||
    line.indexOf(href) !== line.lastIndexOf(href)
  ) {
    return null;
  }

  // `[text(dest)` / `![alt(dest)` — insert `]` immediately before `(` of destination.
  const parenIdx = href.search(/\([^)\n]*\)\s*$/);
  if (parenIdx === -1 || isDangerousUrl(href.slice(parenIdx + 1, -1))) {
    return null;
  }
  const absoluteCol = line.indexOf(href) + parenIdx + 1;

  const isImage = diagnostic.kind === "image-missing-bracket";
  return {
    id: `fix:${diagnostic.id}`,
    mode: "autofix",
    title: isImage ? "Insert missing image ]" : "Insert missing link ]",
    description: "Insert closing bracket before destination",
    edits: [insertCharEdit(diagnostic.line, absoluteCol, "]")],
  };
}

function suggestProposal(
  diagnostic: Diagnostic,
  title: string,
  description?: string,
  edits: readonly TextEdit[] = [],
  example?: string,
): FixProposal {
  return {
    id: `fix:${diagnostic.id}`,
    mode: "suggest",
    title,
    description: example ? `${description} Example: ${example}` : description,
    edits,
  };
}

/** Only suggest an insertion for one clear opener and a plain-text suffix.
 * A shortened closer (e.g. `***word*`) needs just the missing marks. */
function proposeInlineCloser(line: string, diagnostic: Diagnostic): FixProposal | null {
  if (!diagnostic.range) return null;
  const start = diagnostic.range.start.column - 1;
  if (start > 0 && !/\s/.test(line[start - 1]!)) return null;
  const end = line.trimEnd().length;
  const suffix = line.slice(start, end);
  const marks = suffix.match(/^(\*{1,3}|_{1,3}|`{1,2})/)?.[0];
  if (!marks) return null;
  const marker = marks[0]!;
  const body = suffix.slice(marks.length);
  const tail = body.match(/[*_`]+$/)?.[0] ?? "";
  const content = body.slice(0, body.length - tail.length);
  if (
    !content ||
    content.trim() !== content ||
    /[*_`\\[\]<>$~]/.test(content) ||
    !marks.startsWith(tail) ||
    tail.length >= marks.length ||
    (marker === "`" && tail.length > 0)
  )
    return null;
  return suggestProposal(
    diagnostic,
    "Close inline formatting",
    "Insert the missing closing marks at the end of the line.",
    [insertCharEdit(diagnostic.line, end + 1, marks.slice(tail.length))],
  );
}

function replaceLineRangeEdit(
  line: number,
  startColumn: number,
  endColumn: number,
  newText: string,
): TextEdit {
  return {
    range: {
      start: { line, column: startColumn },
      end: { line, column: endColumn },
    },
    newText,
  };
}

function proposeTrailingWhitespace(line: string, diagnostic: Diagnostic): FixProposal {
  const start = line.replace(/[ \t]+$/, "").length;
  const end = line.endsWith("  ") ? line.length - 2 : line.length;
  const edits =
    start < end ? [replaceLineRangeEdit(diagnostic.line, start + 1, end + 1, "")] : [];
  return suggestProposal(
    diagnostic,
    "Trim trailing whitespace",
    "Trim excess spaces while preserving Markdown hard breaks.",
    edits,
  );
}

function proposeListIndent(
  line: string,
  diagnostic: Diagnostic,
  parent?: number,
): FixProposal {
  const listMatch = line.match(LIST_ITEM);
  let edits: TextEdit[] = [];

  if (listMatch && parent !== undefined) {
    const indent = listMatch[1]!.length;
    const delta = indent - parent;
    if (delta === 1) {
      // Add one leading space → delta 2.
      edits = [insertCharEdit(diagnostic.line, 1, " ")];
    } else if (delta === 3 && indent > 0) {
      // Remove one leading space → delta 2.
      edits = [replaceLineRangeEdit(diagnostic.line, 1, 2, "")];
    }
  }

  return suggestProposal(
    diagnostic,
    "Normalize list indentation",
    "Use consistent 2- or 4-space nested list indents.",
    edits,
  );
}

function proposeOrderedNumbering(
  line: string,
  diagnostic: Diagnostic,
  expected?: number,
): FixProposal {
  const ordered = line.match(ORDERED_LIST);
  let edits: TextEdit[] = [];

  if (ordered && expected !== undefined) {
    const prefix = ordered[1]!;
    const numText = ordered[2]!;
    if (Number(numText) !== expected) {
      const startCol = prefix.length + 1;
      edits = [
        replaceLineRangeEdit(
          diagnostic.line,
          startCol,
          startCol + numText.length,
          String(expected),
        ),
      ];
    }
  }

  return suggestProposal(
    diagnostic,
    "Fix ordered list numbering",
    "Renumber ordered list items to the expected sequence.",
    edits,
  );
}

function proposeHeadingLevelJump(
  line: string,
  diagnostic: Diagnostic,
  prev?: number,
): FixProposal {
  const atx = line.match(/^(#{1,6})(.*)$/);
  let edits: TextEdit[] = [];

  if (prev !== undefined && atx) {
    const currentLevel = atx[1]!.length;
    const targetLevel = prev + 1;
    if (currentLevel > targetLevel && targetLevel >= 1 && targetLevel <= 6) {
      edits = [
        replaceLineRangeEdit(
          diagnostic.line,
          1,
          currentLevel + 1,
          "#".repeat(targetLevel),
        ),
      ];
    }
  }

  return suggestProposal(
    diagnostic,
    "Adjust heading level",
    "Avoid skipping heading levels (e.g. H1 → H2, not H1 → H4).",
    edits,
    "## Section",
  );
}

function proposeHeadingMissingSpace(line: string, diagnostic: Diagnostic): FixProposal {
  const missing = line.match(ATX_MISSING_SPACE);
  const edits =
    missing && !line.match(/^#{1,6}$/)
      ? [insertCharEdit(diagnostic.line, missing[1]!.length + 1, " ")]
      : [];

  return suggestProposal(
    diagnostic,
    "Insert space after heading marker",
    "ATX headings require a space between # markers and the title.",
    edits,
  );
}

function proposeSuggest(
  line: string,
  diagnostic: Diagnostic,
  context?: number,
): FixProposal | null {
  switch (diagnostic.code) {
    case "structure.unmatched-bold":
    case "structure.unmatched-italic":
    case "structure.odd-nested-emphasis":
    case "structure.unclosed-inline-code":
      return proposeInlineCloser(line, diagnostic);
    case "structure.heading-level-jump":
      return proposeHeadingLevelJump(line, diagnostic, context);
    case "structure.duplicate-heading":
      return suggestProposal(
        diagnostic,
        "Rename duplicate heading",
        "Duplicate heading text may produce colliding anchors; make titles unique.",
      );
    case "structure.trailing-whitespace":
      return proposeTrailingWhitespace(line, diagnostic);
    case "structure.inconsistent-list-indent":
      return proposeListIndent(line, diagnostic, context);
    case "structure.suspicious-ordered-list-numbering":
      return proposeOrderedNumbering(line, diagnostic, context);
    case "structure.heading-missing-space":
      return proposeHeadingMissingSpace(line, diagnostic);
    case "link.blocked-scheme":
      // Never autofix javascript:/vbscript: into a navigable URL.
      return suggestProposal(
        diagnostic,
        "Remove or replace blocked URL scheme",
        "Replace javascript:/vbscript: with a safe https:// URL, or remove the link. Autofix will not rewrite this scheme.",
        [],
        "[label](https://example.com)",
      );
    case "link.unsafe-url":
      return suggestProposal(
        diagnostic,
        "Replace unsafe data: URL",
        "Use a safe relative/local image path or an allowlisted data:image/*;base64 URL.",
      );
    case "link.suspicious-remote":
      return suggestProposal(
        diagnostic,
        "Review .invalid remote host",
        "Hosts under .invalid are reserved and unreachable; replace with a real URL or remove.",
      );
    default:
      return null;
  }
}

/**
 * Compute a fix proposal for a single diagnostic, or null when none applies.
 */
export function proposeFix(
  text: string,
  diagnostic: Diagnostic,
  lines: readonly string[] = lineContents(text),
  context?: number,
): FixProposal | null {
  if (diagnostic.category === "unclosed") {
    return proposeUnclosed(text, diagnostic);
  }

  const line = lines[diagnostic.line - 1] ?? "";
  if (AUTOFIX_CODE_SET.has(diagnostic.code)) {
    if (
      diagnostic.kind === "link-missing-paren" ||
      diagnostic.kind === "image-missing-paren"
    ) {
      const edit = proposeMissingParen(line, diagnostic);
      if (edit) return edit;
    }
    if (
      diagnostic.kind === "link-missing-bracket" ||
      diagnostic.kind === "image-missing-bracket"
    ) {
      const edit = proposeMissingBracket(line, diagnostic);
      if (edit) return edit;
    }
  }

  const suggestion = proposeSuggest(line, diagnostic, context);
  if (suggestion) return suggestion;
  const title = ADVISORIES[diagnostic.code];
  return title ? suggestProposal(diagnostic, title) : null;
}

/**
 * Attach optional `fix` on each diagnostic (pure; does not mutate input).
 */
export function attachFixProposals(
  text: string,
  diagnostics: readonly Diagnostic[],
  contextById?: ReadonlyMap<string, number>,
): Diagnostic[] {
  if (!diagnostics.length) return [];
  const lines = lineContents(text);
  return diagnostics.map((diagnostic) => {
    if (diagnostic.fix) {
      return diagnostic;
    }
    const fix = proposeFix(text, diagnostic, lines, contextById?.get(diagnostic.id));
    if (!fix) {
      return diagnostic;
    }
    return { ...diagnostic, fix };
  });
}

/** True when code is in the autofix allowlist. */
export function isAutofixCode(code: string): code is AutofixCode {
  return AUTOFIX_CODE_SET.has(code);
}
