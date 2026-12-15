import type { LineEnding } from "./types";

/**
 * Detect dominant line ending + trailing newline (parity with Rust
 * `document_io::detect_line_endings`).
 */
export function detectLineEndings(text: string): {
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
} {
  const crlfCount = (text.match(/\r\n/g) ?? []).length;
  const lfOnlyCount = Math.max(0, text.split("\n").length - 1 - crlfCount);
  const lineEnding: LineEnding = crlfCount > lfOnlyCount ? "crlf" : "lf";
  const hadFinalNewline = text.endsWith("\n");
  return { lineEnding, hadFinalNewline };
}

/** Normalize CR/CRLF to LF for in-memory buffers (parity with Rust `normalize_to_lf`). */
export function normalizeToLf(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/**
 * Serialize an LF in-memory buffer for write/download (parity with Rust
 * `document_io::serialize_text` UTF-8 path — encoding applied by caller).
 */
export function serializeTextForWrite(
  text: string,
  lineEnding: LineEnding,
  hadFinalNewline: boolean,
): string {
  const normalized = normalizeToLf(text);
  let withEndings =
    lineEnding === "crlf" ? normalized.replace(/\n/g, "\r\n") : normalized;
  if (hadFinalNewline && withEndings.length > 0) {
    if (lineEnding === "crlf") {
      if (!withEndings.endsWith("\r\n")) {
        withEndings += "\r\n";
      }
    } else if (!withEndings.endsWith("\n")) {
      withEndings += "\n";
    }
  }
  return withEndings;
}
