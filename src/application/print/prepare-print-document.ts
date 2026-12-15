/**
 * Print surface preparation (P8-02 / FR-EXPORT-004–005, FR-PREV-017).
 *
 * Reuses the P8-01 export pipeline end to end — `processMarkdown` (which already runs
 * `rehype-sanitize` with `previewSanitizeSchema`) → `applyExportHastTransforms` →
 * `hast-util-to-html` — and stops before any filesystem write. There is **no** save
 * dialog, no path authorization for a destination, and no IPC: the result is mounted in
 * the existing webview and handed to `window.print()`.
 *
 * Stylesheets are the same export strings, each passed through
 * `prepareExportStylesheet` (D12) before they may be injected into the app document.
 */

import type { Root } from "hast";
import { toHtml } from "hast-util-to-html";
import {
  buildExportFooterHtml,
  type ExportDocumentLabels,
  type ExportStylesheets,
} from "../../domain/export/build-export-html";
import { prepareExportStylesheet } from "../../domain/export/export-css";
import type { ExportWarningCode } from "../../domain/export/export-options";
import { validateCustomCss } from "../../domain/preview/custom-css-policy";
import {
  printPageRuleCss,
  toHtmlExportOptions,
  type PrintViewOptions,
} from "../../domain/print/print-options";
import type { RemoteImagePolicy } from "../../domain/settings/app-settings-v1";
import {
  applyExportHastTransforms,
  type ExportHastDeps,
} from "../export/export-hast-pipeline";
import type { LoadedExportStylesResult } from "../export/export-document-html";

/**
 * Stem handed to the asset planner. Print always maps to `assetMode: "portable"`, which
 * never plans a linked copy, so this value never reaches disk.
 */
const PRINT_ASSET_STEM = "print";

/**
 * The print destination is paper, so code blocks always use the light Shiki theme even
 * when the application runs in the dark UI theme: dark token colours on white paper are
 * unreadable and waste toner (P8-02 review H1).
 */
const PRINT_CODE_THEME = "light" as const;

/**
 * Print always omits remote images (P8-02 M3) regardless of preview policy or
 * the document-session allowlist. Preview CSP now includes `https:` so a kept
 * remote `<img>` could paint in this webview; print therefore force-blocks
 * (`remoteImagePolicy: "block"`) instead of inheriting ask/allow/session overrides.
 */
const PRINT_REMOTE_IMAGE_POLICY: RemoteImagePolicy = "block";

export interface PrintDocumentSource {
  readonly markdown: string;
  /** Canonical path of the open document, or `null` for untitled buffers. */
  readonly documentPath: string | null;
  readonly displayName: string;
}

export interface PreparePrintDocumentDeps {
  readonly processMarkdown: (
    markdown: string,
    options: { readonly showFrontMatter: boolean },
  ) => Promise<{ readonly hast: Root }>;
  readonly loadStyles: (input: {
    readonly theme: PrintViewOptions["theme"];
    readonly customCss: string | null;
  }) => LoadedExportStylesResult | Promise<LoadedExportStylesResult>;
  readonly hast: ExportHastDeps;
  /** Raw settings custom CSS; re-validated here immediately before injection (§61). */
  readonly settingsCustomCss: string;
  readonly footerLabels: ExportDocumentLabels;
  readonly now?: () => Date;
}

export interface PreparedPrintDocument {
  /** Sanitized article content plus the shared export footer. Safe to inject. */
  readonly html: string;
  /** Concatenated, `prepareExportStylesheet`-processed export CSS (D12). */
  readonly css: string;
  /** Entire content of `<style id="mw-print-page">` — one `@page` rule (D3). */
  readonly pageCss: string;
  readonly warnings: readonly ExportWarningCode[];
}

function sourceFileNameOf(documentPath: string | null): string | null {
  if (!documentPath) {
    return null;
  }
  return documentPath.replace(/\\/g, "/").split("/").pop() ?? null;
}

/**
 * Concatenate export stylesheet parts for in-app injection.
 *
 * Every part runs through `prepareExportStylesheet` — the same pass `buildExportHtml`
 * applies to its `<style>` block — so no part can terminate the host `<style>` element
 * or pull in a remote/`file://` resource.
 *
 * `katexCss` is deliberately excluded: the running application already loads
 * `katex/dist/katex.min.css` from its own bundle (`style-src 'self'`), so the print
 * surface inherits correct math styling. Injecting the export copy would only duplicate
 * ~25k of rules plus `data:` font faces the app CSP does not need (P8-02 review M1).
 */
export function preparePrintStylesheet(stylesheets: ExportStylesheets): string {
  return [
    stylesheets.baseCss,
    stylesheets.themeCss,
    stylesheets.shikiCss,
    stylesheets.customCss ?? "",
  ]
    .map((part) => prepareExportStylesheet(typeof part === "string" ? part : ""))
    .filter((part) => part.length > 0)
    .join("\n\n");
}

export async function preparePrintDocument(
  source: PrintDocumentSource,
  options: PrintViewOptions,
  deps: PreparePrintDocumentDeps,
): Promise<PreparedPrintDocument> {
  const exportOptions = toHtmlExportOptions(options);
  const warnings = new Set<ExportWarningCode>();

  let customCss: string | null = null;
  if (exportOptions.includeCustomCss && deps.settingsCustomCss.length > 0) {
    const validation = validateCustomCss(deps.settingsCustomCss);
    if (validation.ok) {
      customCss = validation.css;
    } else {
      warnings.add("customCssExcluded");
    }
  }

  const { hast } = await deps.processMarkdown(source.markdown, {
    showFrontMatter: exportOptions.includeFrontMatter,
  });

  const transformed = await applyExportHastTransforms(
    {
      hast,
      options: exportOptions,
      documentPath: source.documentPath,
      remoteImagePolicy: PRINT_REMOTE_IMAGE_POLICY,
      htmlStem: PRINT_ASSET_STEM,
      codeTheme: PRINT_CODE_THEME,
    },
    deps.hast,
  );
  for (const warning of transformed.warnings) {
    warnings.add(warning);
  }

  const bodyHtml = toHtml(transformed.hast, { allowDangerousHtml: false });

  // `katexFontsDegraded` is intentionally ignored: the embedded `data:` faces it reports
  // on belong to the export copy of the KaTeX stylesheet, which print does not inject.
  const styles = await deps.loadStyles({ theme: exportOptions.theme, customCss });

  const printedAtIso = (deps.now?.() ?? new Date()).toISOString();
  const footerHtml = buildExportFooterHtml({
    includeSourceFilename: exportOptions.includeSourceFilename,
    includeExportDate: exportOptions.includeExportDate,
    sourceFileName: sourceFileNameOf(source.documentPath),
    exportedAtIso: printedAtIso,
    labels: deps.footerLabels,
  });

  return {
    html: footerHtml.length > 0 ? `${bodyHtml}\n${footerHtml.trimEnd()}` : bodyHtml,
    css: preparePrintStylesheet(styles.stylesheets),
    pageCss: printPageRuleCss(options),
    warnings: [...warnings],
  };
}
