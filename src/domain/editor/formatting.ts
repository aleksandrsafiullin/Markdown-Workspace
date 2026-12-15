import { enclosingScript, toggleExistingInlineFormat } from "./inline-formatting";

export interface TextSelection {
  readonly from: number;
  readonly to: number;
}

export interface FormattingResult {
  readonly text: string;
  readonly selection: TextSelection;
}

export type FormattingAction =
  | "bold"
  | "italic"
  | "strikethrough"
  | "inlineCode"
  | "fencedCode"
  | "link"
  | "image"
  | "blockquote"
  | "orderedList"
  | "unorderedList"
  | "taskList"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "horizontalRule"
  | "table"
  | "inlineMath"
  | "displayMath"
  | "mermaidFence"
  | "footnote"
  | "htmlDetails"
  | "superscript"
  | "subscript"
  | "alertNote"
  | "alertTip"
  | "alertImportant"
  | "alertWarning"
  | "alertCaution";

export type AlertFormattingKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION";

interface WrapSpec {
  readonly prefix: string;
  readonly suffix: string;
  readonly placeholder?: string;
}

const WRAP_ACTIONS: Partial<Record<FormattingAction, WrapSpec>> = {
  bold: { prefix: "**", suffix: "**", placeholder: "bold" },
  italic: { prefix: "*", suffix: "*", placeholder: "italic" },
  strikethrough: { prefix: "~~", suffix: "~~", placeholder: "strike" },
  inlineCode: { prefix: "`", suffix: "`", placeholder: "code" },
  inlineMath: { prefix: "$", suffix: "$", placeholder: "math" },
  superscript: { prefix: "^", suffix: "^", placeholder: "sup" },
  subscript: { prefix: "~", suffix: "~", placeholder: "sub" },
};

const ALERT_ACTION_KINDS: Partial<Record<FormattingAction, AlertFormattingKind>> = {
  alertNote: "NOTE",
  alertTip: "TIP",
  alertImportant: "IMPORTANT",
  alertWarning: "WARNING",
  alertCaution: "CAUTION",
};

const FOOTNOTE_ID = "note";
const MERMAID_STUB = "flowchart LR\n    A --> B";
const DETAILS_CONTENT_PLACEHOLDER = "Details";

function wrapSelection(
  text: string,
  selection: TextSelection,
  spec: WrapSpec,
): FormattingResult {
  const selected = text.slice(selection.from, selection.to);
  const content = selected || spec.placeholder || "";
  const wrapped = `${spec.prefix}${content}${spec.suffix}`;
  const nextText = text.slice(0, selection.from) + wrapped + text.slice(selection.to);
  const anchor = selection.from + spec.prefix.length;
  const head = anchor + content.length;
  return {
    text: nextText,
    selection: { from: anchor, to: head },
  };
}

function trimInlineSpace(text: string, { from, to }: TextSelection): TextSelection {
  if (from !== to && text.slice(from, to).trim()) {
    while (/\s/.test(text[from]!)) from++;
    while (/\s/.test(text[to - 1]!)) to--;
  }
  return { from, to };
}

function wrapBlock(
  text: string,
  selection: TextSelection,
  spec: WrapSpec,
): FormattingResult {
  const { from, to } = selection;
  if (
    from >= spec.prefix.length &&
    text.startsWith(spec.prefix, from - spec.prefix.length) &&
    text.startsWith(spec.suffix, to)
  ) {
    return {
      text:
        text.slice(0, from - spec.prefix.length) +
        text.slice(from, to) +
        text.slice(to + spec.suffix.length),
      selection: { from: from - spec.prefix.length, to: to - spec.prefix.length },
    };
  }
  return wrapSelection(text, selection, {
    ...spec,
    prefix: (from && text[from - 1] !== "\n" ? "\n\n" : "") + spec.prefix,
    suffix: spec.suffix + (to < text.length && text[to] !== "\n" ? "\n\n" : ""),
  });
}

/** Toggle a family of block markers, retaining indentation and unrelated syntax. */
function prefixLines(
  text: string,
  selection: TextSelection,
  linePrefix: string,
  ordered = false,
): FormattingResult {
  const start =
    selection.from === 0 ? 0 : text.lastIndexOf("\n", selection.from - 1) + 1;
  const endIndex = text.indexOf("\n", Math.max(selection.from, selection.to - 1));
  const end = endIndex === -1 ? text.length : endIndex;
  const headings = linePrefix.startsWith("#");
  const quote = linePrefix === "> ";
  const marker = headings
    ? /^#{1,6}(?:[ \t]+|$)/
    : quote
      ? /^>[ \t]?/
      : /^(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
  const lines = text
    .slice(start, end)
    .split("\n")
    .map((line) => {
      const indent = /^[ \t]*/.exec(line)![0];
      const content = line.slice(indent.length);
      const old = marker.exec(content)?.[0] ?? "";
      const task = /\[[ xX]\]/.test(old);
      const matches =
        old !== "" &&
        (headings
          ? old.trim() === linePrefix.trim()
          : quote
            ? true
            : ordered
              ? /^\d/.test(old) && !task
              : linePrefix === "- [ ] "
                ? task
                : !task && !/^\d/.test(old));
      return { line, indent, content, old, matches };
    });
  const blankCaret =
    selection.from === selection.to && lines.length === 1 && !lines[0]!.content;
  const remove =
    !blankCaret && lines.every(({ content, matches }) => !content || matches);
  let count = 0;
  const next = lines.map(({ line, indent, content, old, matches }) => {
    if (!content && !blankCaret) return line;
    const marker = ordered ? String(++count) + ". " : linePrefix;
    const prefix = remove ? "" : matches ? old : marker;
    return indent + prefix + content.slice(old.length);
  });
  const prefixed = next.join("\n");
  const nextText = text.slice(0, start) + prefixed + text.slice(end);
  // Keep text selected rather than selecting the new markup. It is invisible in
  // the rendered view, so a selection including it cannot be restored there.
  const mapOffset = (offset: number, index: number) => {
    const { line, indent, old } = lines[index]!;
    const delta = next[index]!.length - line.length;
    const originalStart = index === 0 ? start : end - line.length;
    const nextStart =
      index === 0 ? start : start + prefixed.length - next[index]!.length;
    return (
      nextStart + Math.max(indent.length + old.length, offset - originalStart) + delta
    );
  };
  return {
    text: nextText,
    selection: {
      from: mapOffset(selection.from, 0),
      to: mapOffset(Math.min(selection.to, end), lines.length - 1),
    },
  };
}

/** CM content column: indent + marker + at least one space (`1. ` → 3, `10. ` → 4). */
function orderedListContentColumn(line: string): number | null {
  const match = /^(\s*)(\d+\.)(\s*)(.*)$/.exec(line);
  if (!match) {
    return null;
  }
  const indent = match[1] ?? "";
  const marker = match[2] ?? "";
  const pad = match[3] ?? "";
  const rest = match[4] ?? "";
  // `1.item` has no space after the marker — not a list item.
  if (pad.length === 0 && rest.length > 0) {
    return null;
  }
  return indent.length + marker.length + Math.max(pad.length, 1);
}

function insertSnippetAt(
  text: string,
  index: number,
  snippet: string,
): FormattingResult {
  const nextText = text.slice(0, index) + snippet + text.slice(index);
  const caret = index + snippet.length;
  return {
    text: nextText,
    selection: { from: caret, to: caret },
  };
}

/**
 * Collapsed caret on/after an ordered item (or the empty line immediately under
 * one) inserts a nested list marker indented to the parent content column.
 * Range selections keep prefixLines toggle behavior.
 */
function nestListUnderOrdered(
  text: string,
  selection: TextSelection,
  itemPrefix: string,
): FormattingResult | null {
  if (selection.from !== selection.to) {
    return null;
  }

  const caret = selection.from;
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const newlineAt = text.indexOf("\n", caret);
  const lineEnd = newlineAt === -1 ? text.length : newlineAt;
  const line = text.slice(lineStart, lineEnd);

  const columnOnLine = orderedListContentColumn(line);
  if (columnOnLine !== null) {
    return insertSnippetAt(text, lineEnd, `\n${" ".repeat(columnOnLine)}${itemPrefix}`);
  }

  if (line.trim().length > 0 || lineStart === 0) {
    return null;
  }

  const prevEnd = lineStart - 1;
  const prevStart = text.lastIndexOf("\n", prevEnd - 1) + 1;
  const previous = text.slice(prevStart, prevEnd);
  const parentColumn = orderedListContentColumn(previous);
  if (parentColumn === null) {
    return null;
  }

  const snippet = `${" ".repeat(parentColumn)}${itemPrefix}`;
  const nextText = text.slice(0, lineStart) + snippet + text.slice(lineEnd);
  const caretAt = lineStart + snippet.length;
  return {
    text: nextText,
    selection: { from: caretAt, to: caretAt },
  };
}

function insertSnippet(
  text: string,
  selection: TextSelection,
  snippet: string,
): FormattingResult {
  const nextText = text.slice(0, selection.from) + snippet + text.slice(selection.to);
  return {
    text: nextText,
    selection: { from: selection.from, to: selection.from + snippet.length },
  };
}

function insertFootnote(text: string, selection: TextSelection): FormattingResult {
  const ref = `[^${FOOTNOTE_ID}]`;
  const defMarker = `[^${FOOTNOTE_ID}]:`;
  let nextText = text.slice(0, selection.from) + ref + text.slice(selection.to);
  const idFrom = selection.from + 2;
  const idTo = idFrom + FOOTNOTE_ID.length;

  if (!nextText.includes(defMarker)) {
    const needsBlankLine =
      nextText.length === 0 || nextText.endsWith("\n\n")
        ? ""
        : nextText.endsWith("\n")
          ? "\n"
          : "\n\n";
    nextText = `${nextText}${needsBlankLine}${defMarker} `;
  }

  return {
    text: nextText,
    selection: { from: idFrom, to: idTo },
  };
}

function insertHtmlDetails(text: string, selection: TextSelection): FormattingResult {
  return wrapBlock(text, selection, {
    prefix: "<details>\n<summary>Summary</summary>\n\n",
    suffix: "\n\n</details>\n",
    placeholder: DETAILS_CONTENT_PLACEHOLDER,
  });
}

function insertAlert(
  text: string,
  selection: TextSelection,
  kind: AlertFormattingKind,
): FormattingResult {
  const selected = text.slice(selection.from, selection.to);
  const separator =
    selection.from > 0 && text[selection.from - 1] !== "\n" ? "\n\n" : "";
  const header = `${separator}> [!${kind}]\n`;
  const tail =
    (selection.to < text.length && text[selection.to] !== "\n" ? "\n\n" : "") +
    text.slice(selection.to);
  if (!selected) {
    const bodyPrefix = "> ";
    const snippet = `${header}${bodyPrefix}`;
    const nextText = text.slice(0, selection.from) + snippet + tail;
    const caret = selection.from + snippet.length;
    return {
      text: nextText,
      selection: { from: caret, to: caret },
    };
  }

  const body = selected
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  const snippet = `${header}${body}`;
  const nextText = text.slice(0, selection.from) + snippet + tail;
  const bodyFrom = selection.from + header.length + 2; // skip leading "> "
  const firstLine = selected.split("\n")[0] ?? "";
  return {
    text: nextText,
    selection: { from: bodyFrom, to: bodyFrom + firstLine.length },
  };
}

export function applyFormatting(
  text: string,
  selection: TextSelection,
  action: FormattingAction,
): FormattingResult {
  const wrapSpec = WRAP_ACTIONS[action];
  if (wrapSpec || action === "link" || action === "image") {
    selection = trimInlineSpace(text, selection);
    // The script extension operates on individual text nodes, so emphasis
    // belongs outside a complete ^sup^ or ~sub~ span.
    if (
      wrapSpec &&
      (action === "bold" || action === "italic" || action === "strikethrough")
    ) {
      const script = enclosingScript(text, selection);
      if (script && (action !== "strikethrough" || text[script.from] !== "~")) {
        const result =
          toggleExistingInlineFormat(text, script, action) ??
          wrapSelection(text, script, wrapSpec);
        return {
          text: result.text,
          selection: { from: result.selection.from + 1, to: result.selection.to - 1 },
        };
      }
    }
    const toggled = toggleExistingInlineFormat(text, selection, action);
    if (toggled) return toggled;
    if (wrapSpec) {
      if (action === "inlineCode") {
        const selected = text.slice(selection.from, selection.to);
        // Use a longer fence for a literal backtick inside inline code.
        const ticks = (selected.match(/`+/g) ?? []).reduce(
          (longest, run) => Math.max(longest, run.length),
          0,
        );
        if (ticks) {
          const fence = "`".repeat(ticks + 1);
          const space = /^`|`$/.test(selected) ? " " : "";
          return wrapSelection(text, selection, {
            prefix: fence + space,
            suffix: space + fence,
          });
        }
      }
      return wrapSelection(text, selection, wrapSpec);
    }
  }

  switch (action) {
    case "fencedCode":
      return wrapBlock(text, selection, {
        prefix: "```\n",
        suffix: "\n```",
        placeholder: "code",
      });
    case "link":
      return wrapSelection(text, selection, {
        prefix: "[",
        suffix: "](url)",
        placeholder: "text",
      });
    case "image":
      return wrapSelection(text, selection, {
        prefix: "![",
        suffix: "](url)",
        placeholder: "alt",
      });
    case "blockquote":
      return prefixLines(text, selection, "> ");
    case "unorderedList":
      return (
        nestListUnderOrdered(text, selection, "- ") ??
        prefixLines(text, selection, "- ")
      );
    case "orderedList":
      return prefixLines(text, selection, "", true);
    case "taskList":
      return (
        nestListUnderOrdered(text, selection, "- [ ] ") ??
        prefixLines(text, selection, "- [ ] ")
      );
    case "heading1":
      return prefixLines(text, selection, "# ");
    case "heading2":
      return prefixLines(text, selection, "## ");
    case "heading3":
      return prefixLines(text, selection, "### ");
    case "heading4":
      return prefixLines(text, selection, "#### ");
    case "heading5":
      return prefixLines(text, selection, "##### ");
    case "heading6":
      return prefixLines(text, selection, "###### ");
    case "horizontalRule":
      return insertSnippet(text, selection, "\n\n---\n\n");
    case "table":
      return insertSnippet(
        text,
        selection,
        "\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n",
      );
    case "displayMath":
      return wrapBlock(text, selection, {
        prefix: "$$\n",
        suffix: "\n$$",
        placeholder: "math",
      });
    case "mermaidFence":
      return wrapBlock(text, selection, {
        prefix: "```mermaid\n",
        suffix: "\n```",
        placeholder: MERMAID_STUB,
      });
    case "footnote":
      return insertFootnote(text, selection);
    case "htmlDetails":
      return insertHtmlDetails(text, selection);
    case "alertNote":
    case "alertTip":
    case "alertImportant":
    case "alertWarning":
    case "alertCaution": {
      const kind = ALERT_ACTION_KINDS[action];
      if (!kind) {
        return { text, selection };
      }
      return insertAlert(text, selection, kind);
    }
  }

  return { text, selection };
}

export function countLinesAndColumns(
  text: string,
  offset: number,
): { readonly line: number; readonly column: number } {
  const safeOffset = Math.max(0, Math.min(offset, text.length));
  const before = text.slice(0, safeOffset);
  const lines = before.split("\n");
  const line = lines.length;
  const column = (lines[lines.length - 1]?.length ?? 0) + 1;
  return { line, column };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

export function countCharacters(text: string): number {
  return [...text].length;
}
