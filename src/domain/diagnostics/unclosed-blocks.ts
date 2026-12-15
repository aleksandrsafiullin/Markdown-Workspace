/**
 * Line-oriented scanners for unclosed fences, HTML comments, and `$$` math.
 * Used by structure diagnostics to mask regions and emit unclosed diagnostics.
 */

import type { UnclosedDiagnostic, UnclosedDiagnosticKind } from "./types";
import { markdownRegions } from "./markdown-regions";

const FENCE_LINE = /^([ \t]{0,3})(`{3,}|~{3,})(.*)$/;
const MATH_LINE = /^[ \t]*\$\$[ \t]*$/;
const COMMENT_OPEN = /<!--/;
const COMMENT_CLOSE = /-->/;
const BLOCKQUOTE_STRIP = /^[ \t]{0,3}>[ \t]?/;

export interface UnclosedScanResult {
  readonly diagnostics: readonly UnclosedDiagnostic[];
  /** Lines inside closed or open-to-EOF fences / comments / math (0-based). */
  readonly maskedLines: ReadonlySet<number>;
}

function makeUnclosed(
  kind: UnclosedDiagnosticKind,
  line: number,
  message: string,
): UnclosedDiagnostic {
  return {
    id: `unclosed:${kind}:${line}`,
    category: "unclosed",
    kind,
    severity: "error",
    line,
    code: `unclosed.${kind}`,
    message,
  };
}

/** Strip leading blockquote markers so fences/math inside quotes are visible. */
export function stripBlockquotePrefixes(line: string): string {
  let current = line;
  for (;;) {
    const next = current.replace(BLOCKQUOTE_STRIP, "");
    if (next === current) {
      return current;
    }
    current = next;
  }
}

/**
 * Scan for unclosed code fences, HTML comments, and display-math `$$` blocks.
 * Closed regions are masked so structure lint ignores their interiors.
 */
export function scanUnclosedBlocks(
  input: string | readonly string[],
  regions?: ReturnType<typeof markdownRegions>,
): UnclosedScanResult {
  const lines = typeof input === "string" ? input.split(/\r?\n/) : input;
  const { protectedLines, blockLines } = regions ?? markdownRegions(lines, "inline");
  const diagnostics: UnclosedDiagnostic[] = [];
  const masked = new Set(protectedLines);

  let fenceMarker: string | null = null;
  let fenceLen = 0;
  let fenceStart = -1;

  let inComment = false;
  let commentStart = -1;

  let inMath = false;
  let mathStart = -1;

  for (let i = 0; i < lines.length; i += 1) {
    if (protectedLines.has(i)) continue;
    const raw = blockLines.get(i) ?? lines[i]!;
    const line = stripBlockquotePrefixes(raw);

    if (inComment) {
      masked.add(i);
      if (COMMENT_CLOSE.test(raw)) {
        inComment = false;
        commentStart = -1;
      }
      continue;
    }

    if (fenceMarker !== null) {
      masked.add(i);
      const close = line.match(/^([ \t]{0,3})(`{3,}|~{3,})[ \t]*$/);
      if (close && close[2]![0] === fenceMarker && close[2]!.length >= fenceLen) {
        fenceMarker = null;
        fenceLen = 0;
        fenceStart = -1;
      }
      continue;
    }

    if (inMath) {
      masked.add(i);
      if (MATH_LINE.test(line)) {
        inMath = false;
        mathStart = -1;
      }
      continue;
    }

    if (COMMENT_OPEN.test(raw)) {
      const openIdx = raw.indexOf("<!--");
      const closeIdx = raw.indexOf("-->", openIdx + 4);
      if (closeIdx === -1) {
        inComment = true;
        commentStart = i;
        masked.add(i);
        continue;
      }
      // Same-line closed comment — fall through for fence/math on remainder.
    }

    const fence = line.match(FENCE_LINE);
    if (fence) {
      // Opening fence may include info string; closing must be marker-only.
      fenceMarker = fence[2]![0]!;
      fenceLen = fence[2]!.length;
      fenceStart = i;
      masked.add(i);
      continue;
    }

    if (MATH_LINE.test(line)) {
      inMath = true;
      mathStart = i;
      masked.add(i);
      continue;
    }
  }

  if (fenceMarker !== null && fenceStart >= 0) {
    for (let i = fenceStart; i < lines.length; i += 1) {
      masked.add(i);
    }
    diagnostics.push(
      makeUnclosed("code-fence", fenceStart + 1, "Unclosed fenced code block"),
    );
  }

  if (inComment && commentStart >= 0) {
    for (let i = commentStart; i < lines.length; i += 1) {
      masked.add(i);
    }
    diagnostics.push(
      makeUnclosed("html-comment", commentStart + 1, "Unclosed HTML comment"),
    );
  }

  if (inMath && mathStart >= 0) {
    for (let i = mathStart; i < lines.length; i += 1) {
      masked.add(i);
    }
    diagnostics.push(
      makeUnclosed("math-block", mathStart + 1, "Unclosed display math block"),
    );
  }

  return { diagnostics, maskedLines: masked };
}
