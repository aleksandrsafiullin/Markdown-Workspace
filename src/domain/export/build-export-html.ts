/**
 * Pure standalone-document assembly for HTML export (P8-01 / D3, D11).
 *
 * Stylesheets arrive as **strings**; this module never imports Vite `?raw` assets,
 * reads the filesystem, or re-runs the Markdown pipeline. `bodyHtml` must already be
 * sanitized (`previewSanitizeSchema`) and post-processed by the export transforms.
 */

import { validateCustomCss } from "../preview/custom-css-policy";
import {
  buildExportCsp,
  NO_REMOTE_IMAGE_SCHEMES,
  type ExportRemoteImageSchemes,
  type HtmlExportOptions,
} from "./export-options";
import { prepareExportStylesheet } from "./export-css";

export interface ExportStylesheets {
  /** Self-contained export tokens and layout. */
  readonly baseCss: string;
  /** Preview theme rules already re-scoped onto `.mw-export`. */
  readonly themeCss: string;
  /** KaTeX stylesheet with embedded `data:` woff2 faces (or empty). */
  readonly katexCss: string;
  /** Shiki theme rules, when the highlighter emits class-based output. */
  readonly shikiCss: string;
  /** Settings custom CSS, or `null` when excluded / invalid. */
  readonly customCss: string | null;
}

export interface BuildExportHtmlInput {
  readonly bodyHtml: string;
  readonly options: HtmlExportOptions;
  readonly stylesheets: ExportStylesheets;
  /** BCP-47 tag for `<html lang>`. */
  readonly lang: string;
  /** Source `.md` file name, or `null` for untitled / opted out. */
  readonly sourceFileName: string | null;
  /** ISO-8601 export timestamp, or `null` when opted out. */
  readonly exportedAtIso: string | null;
  readonly generator: string;
  /** Localized footer label prefixes. */
  readonly labels: ExportDocumentLabels;
  /**
   * Remote image schemes the transform pass actually kept. Omitted ⇒ none, so the CSP
   * stays at `img-src 'self' data:` (SEC-P8-01-008).
   */
  readonly remoteImages?: ExportRemoteImageSchemes;
}

export interface ExportDocumentLabels {
  readonly sourceFile: string;
  readonly exportDate: string;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** Strip control characters and newlines that would break a meta attribute. */
function metaValue(value: string): string {
  // eslint-disable-next-line no-control-regex
  return escapeHtml(value.replace(/[\u0000-\u001f\u007f]/g, " ").trim());
}

function styleBlock(parts: readonly string[]): string {
  const css = parts
    .map((part) => (typeof part === "string" ? prepareExportStylesheet(part) : ""))
    .filter((part) => part.length > 0)
    .join("\n\n");
  return css.length > 0 ? `  <style>\n${css}\n  </style>\n` : "";
}

/**
 * Re-validate custom CSS at assembly time (§61). Invalid input is dropped rather than
 * aborting the export; the orchestrator raises `customCssExcluded`.
 */
function resolveCustomCss(css: string | null): string {
  if (!css || css.length === 0) {
    return "";
  }
  const validation = validateCustomCss(css);
  if (!validation.ok) {
    return "";
  }
  return `/* custom preview CSS (settings) */\n${validation.css}`;
}

export interface ExportFooterInput {
  readonly includeSourceFilename: boolean;
  readonly includeExportDate: boolean;
  /** Source `.md` file name, or `null` for untitled / opted out. */
  readonly sourceFileName: string | null;
  /** ISO-8601 timestamp, or `null` when opted out. */
  readonly exportedAtIso: string | null;
  readonly labels: ExportDocumentLabels;
}

/**
 * Footer markup appended inside `article.mw-export`. Shared with the print surface
 * (P8-02), which assembles the same article in the app document instead of a file.
 * Returns `""` when both metadata toggles are off or the values are missing.
 */
export function buildExportFooterHtml(input: ExportFooterInput): string {
  const lines: string[] = [];
  if (input.includeSourceFilename && input.sourceFileName) {
    lines.push(
      `      <p class="mw-export__meta">${escapeHtml(input.labels.sourceFile)} ${escapeHtml(
        input.sourceFileName,
      )}</p>`,
    );
  }
  if (input.includeExportDate && input.exportedAtIso) {
    lines.push(
      `      <p class="mw-export__meta">${escapeHtml(input.labels.exportDate)} <time datetime="${metaValue(
        input.exportedAtIso,
      )}">${escapeHtml(input.exportedAtIso)}</time></p>`,
    );
  }
  if (lines.length === 0) {
    return "";
  }
  return `    <footer class="mw-export__footer">\n${lines.join("\n")}\n    </footer>\n`;
}

function footer(input: BuildExportHtmlInput): string {
  return buildExportFooterHtml({
    includeSourceFilename: input.options.includeSourceFilename,
    includeExportDate: input.options.includeExportDate,
    sourceFileName: input.sourceFileName,
    exportedAtIso: input.exportedAtIso,
    labels: input.labels,
  });
}

export function buildExportHtml(input: BuildExportHtmlInput): string {
  const { options } = input;
  const csp = buildExportCsp(input.remoteImages ?? NO_REMOTE_IMAGE_SCHEMES);
  const head: string[] = [
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `  <meta http-equiv="Content-Security-Policy" content="${metaValue(csp)}" />`,
    `  <title>${escapeHtml(options.title)}</title>`,
    `  <meta name="generator" content="${metaValue(input.generator)}" />`,
  ];
  if (options.includeSourceFilename && input.sourceFileName) {
    head.push(
      `  <meta name="mw-source-file" content="${metaValue(input.sourceFileName)}" />`,
    );
  }
  if (options.includeExportDate && input.exportedAtIso) {
    head.push(
      `  <meta name="mw-exported-at" content="${metaValue(input.exportedAtIso)}" />`,
    );
  }

  const styles = styleBlock([
    input.stylesheets.baseCss,
    input.stylesheets.themeCss,
    input.stylesheets.katexCss,
    input.stylesheets.shikiCss,
    resolveCustomCss(input.stylesheets.customCss),
  ]);

  return [
    "<!DOCTYPE html>",
    `<html lang="${metaValue(input.lang || "en")}"${input.lang === "ar" ? ' dir="rtl"' : ""}>`,
    "<head>",
    head.join("\n"),
    styles.length > 0 ? styles.trimEnd() : "",
    "</head>",
    "<body>",
    `  <article class="mw-export mw-export--${escapeHtml(options.theme)}" id="mw-export-root">`,
    input.bodyHtml,
    footer(input).trimEnd(),
    "  </article>",
    "</body>",
    "</html>",
    "",
  ]
    .filter((line) => line.length > 0 || line === "")
    .join("\n");
}
