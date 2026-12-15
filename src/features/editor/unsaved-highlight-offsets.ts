/**
 * Map a domain code-point offset on a CodeMirror line string to a UTF-16 index.
 *
 * Domain stays code-point-only. Walks `Array.from(lineText)` accumulating each
 * code point's `.length` (UTF-16 units). Clamps to `[0, lineText.length]`.
 */
export function codePointOffsetToUtf16(
  lineText: string,
  codePointOffset: number,
): number {
  if (
    lineText.length === 0 ||
    !Number.isFinite(codePointOffset) ||
    codePointOffset <= 0
  ) {
    return 0;
  }
  const points = Array.from(lineText);
  const limit = Math.min(Math.floor(codePointOffset), points.length);
  let utf16 = 0;
  for (let i = 0; i < limit; i += 1) {
    utf16 += points[i]!.length;
  }
  return utf16 > lineText.length ? lineText.length : utf16;
}
