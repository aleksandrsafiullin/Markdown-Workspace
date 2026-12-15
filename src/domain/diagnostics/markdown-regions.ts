import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";

/** Soft-large pause gate and maximum parser input per diagnostic pass. */
export const LARGE_FILE_CHAR_THRESHOLD = 100_000;

const parser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkFrontmatter, ["yaml", "toml"])
  .use(remarkMath);

// remark-frontmatter also emits TOML, which is optional in the mdast types.
const frontmatter = new Set(["yaml", "toml"]);
const opaque = new Set([
  "code",
  "inlineCode",
  "math",
  "inlineMath",
  "html",
  ...frontmatter,
]);

function maskEscapedOpeners(chars: string[]): void {
  for (let j = 0; j < chars.length; j++) {
    if (chars[j] !== "\\") continue;
    j++;
    if (chars[j] === "[" || chars[j] === "<") chars[j] = " ";
  }
}

/**
 * Keep UTF-16 positions while excluding syntax owned by the Markdown parser.
 * Large manual scans parse whole paragraphs in bounded batches. Do not guess
 * about unmatched marks inside an oversized paragraph that cannot be parsed.
 */
export function markdownRegions(lines: readonly string[], mode: "inline" | "links") {
  const literal = new Map<number, Uint8Array>();
  const protectedLines = new Set<number>();
  const blockLines = new Map<number, string>();
  const prose = new Map<number, string>();
  const syntax = new Map<number, string>();

  function parseBatch(first: number, end: number): void {
    if (first >= end) return;
    const source = lines.slice(first, end).join("\n");
    if (mode === "links" && !/[[<]/.test(source)) return;
    // micromark removes a leading BOM from its offsets; the editor retains it.
    const bom = source.startsWith("\uFEFF") ? 1 : 0;
    const tree = parser.parse(source.slice(bom));
    const marks = new Uint8Array(source.length);
    visit(tree, (node) => {
      if (
        node.position?.start.offset === undefined ||
        node.position.end.offset === undefined
      )
        return;
      const start = node.position.start.offset + bom;
      const stop = node.position.end.offset + bom;
      if (mode === "inline") {
        // Delimiters consumed by any combination of strong/emphasis are
        // outside text nodes. A partial run leaves only the extra marks.
        if (node.type === "text") marks.fill(1, start, stop);
        if (node.type === "inlineCode" || node.type === "inlineMath") {
          marks.fill(2, start, stop);
        }
        if (
          frontmatter.has(node.type) ||
          (node.type === "code" && !/^(?:```|~~~)/.test(source.slice(start, start + 3)))
        ) {
          // Keep fenced code visible to the separate unclosed-fence scanner.
          for (let i = node.position.start.line; i <= node.position.end.line; i++) {
            protectedLines.add(first + i - 1);
          }
        }
      } else if (opaque.has(node.type)) {
        marks.fill(2, start, stop);
      } else if (
        (node.type === "link" && source[start] === "[") ||
        node.type === "image"
      ) {
        // Bracketed links may legitimately cross lines. Still inspect their
        // destinations for policy issues, but never offer to repair the syntax.
        marks.fill(1, start, stop);
      }
    });
    let offset = 0;
    for (let i = first; i < end; i += 1) {
      const line = lines[i]!;
      const flags = marks.subarray(offset, offset + line.length);
      offset += line.length + 1;
      if (mode === "inline") {
        if (/[*_`]/.test(line)) literal.set(i, flags);
        if (flags.includes(2) || line.includes("\\<!--")) {
          const chars = line.split("");
          for (let j = 0; j < flags.length; j++) {
            if (flags[j] === 2) chars[j] = " ";
          }
          maskEscapedOpeners(chars);
          blockLines.set(i, chars.join(""));
        }
      } else if (/[[<]/.test(line) || line.includes(".invalid")) {
        const chars = line.split("");
        for (let j = 0; j < flags.length; j += 1) {
          if (flags[j] === 2) chars[j] = " ";
        }
        prose.set(i, chars.join(""));
        for (let j = 0; j < flags.length; j += 1) {
          if (flags[j] === 1) chars[j] = " ";
        }
        maskEscapedOpeners(chars);
        syntax.set(i, chars.join(""));
      }
    }
  }

  for (let first = 0; first < lines.length;) {
    let end = first;
    let boundary = first;
    let size = 0;
    while (
      end < lines.length &&
      size + lines[end]!.length <= LARGE_FILE_CHAR_THRESHOLD
    ) {
      size += lines[end]!.length + 1;
      if (!lines[end]!.trim()) boundary = end + 1;
      end++;
    }
    if (end === lines.length || lines[end]!.length > LARGE_FILE_CHAR_THRESHOLD) {
      parseBatch(first, end);
      first = end + 1;
    } else if (boundary > first) {
      parseBatch(first, boundary);
      first = boundary;
    } else {
      while (end < lines.length && lines[end]!.trim()) end++;
      first = end + 1;
    }
  }
  return { literal, protectedLines, blockLines, prose, syntax };
}
