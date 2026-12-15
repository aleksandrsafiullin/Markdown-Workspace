/** Extensions matching Tauri dialog Markdown save/open filters (without leading dots). */
export const MARKDOWN_EXTENSIONS = ["md", "markdown", "mdown", "mkd"] as const;

export type MarkdownExtension = (typeof MARKDOWN_EXTENSIONS)[number];

/**
 * `accept` attribute for `<input type="file">` — derived from {@link MARKDOWN_EXTENSIONS}
 * plus `text/markdown` MIME hint.
 */
export const MARKDOWN_FILE_ACCEPT = [
  ...MARKDOWN_EXTENSIONS.map((ext) => `.${ext}`),
  "text/markdown",
].join(",");

/** True when `name` ends with a known Markdown extension (case-insensitive). */
export function isMarkdownFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return MARKDOWN_EXTENSIONS.some((ext) => lower.endsWith(`.${ext}`));
}
