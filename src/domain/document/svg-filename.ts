import { isMarkdownFileName, MARKDOWN_FILE_ACCEPT } from "./markdown-filename";

/** Extensions for SVG text documents (without leading dots). */
export const SVG_EXTENSIONS = ["svg"] as const;

export type SvgExtension = (typeof SVG_EXTENSIONS)[number];

/**
 * `accept` attribute fragment for SVG — derived from {@link SVG_EXTENSIONS}
 * plus `image/svg+xml` MIME hint.
 */
export const SVG_FILE_ACCEPT = [
  ...SVG_EXTENSIONS.map((ext) => `.${ext}`),
  "image/svg+xml",
].join(",");

/**
 * Combined `<input type="file" accept>` for openable text documents
 * (Markdown + SVG).
 */
export const OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT = [
  MARKDOWN_FILE_ACCEPT,
  SVG_FILE_ACCEPT,
].join(",");

/** True when `name` ends with a known SVG extension (case-insensitive). */
export function isSvgFileName(name: string | null | undefined): boolean {
  if (typeof name !== "string" || name.length === 0) {
    return false;
  }
  const lower = name.toLowerCase();
  return SVG_EXTENSIONS.some((ext) => lower.endsWith(`.${ext}`));
}

/**
 * True when `name` is an openable text document (Markdown or SVG).
 * Prefer this over duplicating `md || svg` at call sites.
 */
export function isOpenableTextDocumentName(name: string): boolean {
  return isMarkdownFileName(name) || isSvgFileName(name);
}

/**
 * Active-document SVG check: display name or on-disk path ends with `.svg`.
 */
export function isSvgDocumentRef(doc: {
  readonly displayName?: string | null;
  readonly location?: { readonly canonicalPath?: string | null } | null;
}): boolean {
  if (isSvgFileName(doc.displayName)) {
    return true;
  }
  const path = doc.location?.canonicalPath;
  return Boolean(path && isSvgFileName(path));
}

/**
 * Suggested Save As / download file name — preserves Markdown or SVG extensions;
 * otherwise appends `.md` (untitled / extensionless).
 */
export function suggestDocumentFileName(displayName: string): string {
  if (isMarkdownFileName(displayName) || isSvgFileName(displayName)) {
    return displayName;
  }
  return `${displayName}.md`;
}
