/**
 * Standalone HTML export options and shared limits (P8-01 / FR-EXPORT-001–003, 005–006).
 *
 * Domain-pure: no DOM, React, Tauri, Vite asset imports, or filesystem access.
 */

import type { PreviewTheme } from "../settings/app-settings-v1";

/** Asset packaging strategy. UI labels: Portable / Linked / Omit. */
export type ExportAssetMode = "portable" | "linked" | "omit";

export const EXPORT_ASSET_MODES = ["portable", "linked", "omit"] as const;

export const DEFAULT_EXPORT_ASSET_MODE: ExportAssetMode = "portable";

/**
 * Remote image schemes actually present in an export plan. Drives `img-src` so a
 * portable / linked / omit export never advertises network image sources
 * (SEC-P8-01-008).
 */
export interface ExportRemoteImageSchemes {
  readonly https: boolean;
  readonly http: boolean;
}

export const NO_REMOTE_IMAGE_SCHEMES: ExportRemoteImageSchemes = {
  https: false,
  http: false,
};

/**
 * Content-Security-Policy embedded in every exported document.
 *
 * `img-src 'self'` is mandatory: linked mode writes relative `img[src]` pointing at
 * the sibling `{htmlStem}-assets/` folder, which resolves as same-origin under
 * `file://`. `data:` carries portable embeds and `font-src data:` the embedded KaTeX
 * woff2 faces. Remote schemes are appended **only** when the plan actually kept a
 * remote `img[src]` of that scheme.
 */
export function buildExportCsp(
  remoteImages: ExportRemoteImageSchemes = NO_REMOTE_IMAGE_SCHEMES,
): string {
  const imgSrc = ["'self'", "data:"];
  if (remoteImages.https) {
    imgSrc.push("https:");
  }
  if (remoteImages.http) {
    imgSrc.push("http:");
  }
  return [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "script-src 'none'",
    "object-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src ${imgSrc.join(" ")}`,
    "font-src data:",
    "connect-src 'none'",
  ].join("; ");
}

/** Default policy: no remote image sources. */
export const EXPORT_CSP = buildExportCsp();

/** Per-image ceiling — mirrors Rust `MAX_ASSET_BYTES`. */
export const MAX_EXPORT_ASSET_BYTES = 16 * 1024 * 1024;

/** Soft total budget for inlined `data:` payloads in portable mode. */
export const MAX_PORTABLE_TOTAL_BYTES = 8 * 1024 * 1024;

/** Hard cap on planned linked copies — mirrors Rust `MAX_EXPORT_ASSET_COPIES`. */
export const MAX_EXPORT_ASSET_COPIES = 500;

/** Extensions eligible for portable embedding or linked copying. */
export const EXPORT_ASSET_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
] as const;

/**
 * Machine warning codes returned to the UI. The frontend maps each to
 * `export.html.warnings.<code>`; never surface raw paths.
 */
export const EXPORT_WARNING_CODES = [
  "imageOmittedNoDocumentPath",
  "imageOmittedUnsupportedType",
  "imageOmittedUnauthorized",
  "imageOmittedTooLarge",
  "imageOmittedBudgetExceeded",
  "imageOmittedCopyLimit",
  "remoteImageOmitted",
  "remoteImageOmittedAskPolicy",
  "customCssExcluded",
  "mermaidRenderFailed",
  "codeHighlightUnavailable",
  "assetCopyFailed",
  "katexFontsUnavailable",
] as const;

export type ExportWarningCode = (typeof EXPORT_WARNING_CODES)[number];

export interface HtmlExportOptions {
  readonly title: string;
  readonly theme: PreviewTheme;
  readonly assetMode: ExportAssetMode;
  readonly includeFrontMatter: boolean;
  readonly includeSourceFilename: boolean;
  readonly includeExportDate: boolean;
  readonly includeCustomCss: boolean;
}

export interface DefaultHtmlExportOptionsInput {
  readonly markdown: string;
  readonly displayName: string | null;
  readonly previewTheme: PreviewTheme;
  readonly showFrontMatter: boolean;
  /** Non-empty and §61-valid settings CSS enables the custom-CSS toggle by default. */
  readonly customCssAvailable: boolean;
}

export const UNTITLED_EXPORT_STEM = "Untitled";

function stripInlineMarkdown(value: string): string {
  return value
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~]{1,3}/g, "")
    .replace(/<[^>]*>/g, "")
    .trim();
}

function firstHeadingText(markdown: string): string | null {
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s{0,3}(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const atx = /^\s{0,3}#\s+(.+?)\s*#*\s*$/.exec(line);
    if (atx?.[1]) {
      const text = stripInlineMarkdown(atx[1]);
      if (text) {
        return text;
      }
    }
    const next = lines[index + 1];
    if (next && /^\s{0,3}=+\s*$/.test(next) && line.trim().length > 0) {
      const text = stripInlineMarkdown(line);
      if (text) {
        return text;
      }
    }
  }
  return null;
}

/** File stem without directories or a trailing extension. */
export function fileStem(name: string): string {
  const normalized = name.replace(/\\/g, "/");
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** Dialog title: first `h1`, else the document stem, else `Untitled`. */
export function deriveExportTitle(
  markdown: string,
  displayName: string | null,
): string {
  const heading = firstHeadingText(markdown);
  if (heading) {
    return heading;
  }
  const stem = displayName ? fileStem(displayName) : "";
  return stem.length > 0 ? stem : UNTITLED_EXPORT_STEM;
}

/** Suggested save-dialog file name (always `.html`). */
export function defaultExportFileName(displayName: string | null): string {
  const stem = displayName ? fileStem(displayName) : "";
  return `${stem.length > 0 ? stem : UNTITLED_EXPORT_STEM}.html`;
}

export function isHtmlDestination(path: string): boolean {
  return /\.html?$/i.test(path.trim());
}

/**
 * Ensure the chosen destination carries an HTML extension. Dialogs on some
 * platforms return an extension-less path when the user clears the suffix.
 */
export function ensureHtmlExtension(path: string): string {
  const trimmed = path.trim();
  return isHtmlDestination(trimmed) ? trimmed : `${trimmed}.html`;
}

/** Destination file name without extension (`report.html` → `report`). */
export function htmlStemFromDestination(destinationPath: string): string {
  return fileStem(destinationPath);
}

/** Canonical sibling assets folder name — hyphen, never underscore. */
export function assetsDirNameFor(htmlStem: string): string {
  return `${htmlStem}-assets`;
}

export function createDefaultHtmlExportOptions(
  input: DefaultHtmlExportOptionsInput,
): HtmlExportOptions {
  return {
    title: deriveExportTitle(input.markdown, input.displayName),
    theme: input.previewTheme,
    assetMode: DEFAULT_EXPORT_ASSET_MODE,
    includeFrontMatter: input.showFrontMatter,
    includeSourceFilename: true,
    includeExportDate: true,
    includeCustomCss: input.customCssAvailable,
  };
}

export function isExportAssetMode(value: unknown): value is ExportAssetMode {
  return (EXPORT_ASSET_MODES as readonly string[]).includes(value as string);
}
