/** True when the path looks like a Markdown file by extension (case-insensitive). */
export function isMarkdownStartupPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown");
}
