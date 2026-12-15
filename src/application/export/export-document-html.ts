/**
 * Standalone HTML export use case (P8-01 / FR-EXPORT-001–003, 005–006).
 *
 * Owns the sequence: save dialog → path authorization → single Markdown pipeline run →
 * post-sanitize export transforms → document assembly → Rust atomic write.
 *
 * The active **in-memory buffer** is exported. The source Markdown is never written,
 * saved, or marked clean by this path, and untitled documents are supported.
 */

import type { Root } from "hast";
import { toHtml } from "hast-util-to-html";
import { validateCustomCss } from "../../domain/preview/custom-css-policy";
import {
  buildExportHtml,
  type ExportDocumentLabels,
  type ExportStylesheets,
} from "../../domain/export/build-export-html";
import {
  defaultExportFileName,
  ensureHtmlExtension,
  htmlStemFromDestination,
  isHtmlDestination,
  MAX_EXPORT_ASSET_COPIES,
  type ExportWarningCode,
  type HtmlExportOptions,
} from "../../domain/export/export-options";
import { EXPORT_WARNING_CODES } from "../../domain/export/export-options";
import type { RemoteImagePolicy } from "../../domain/settings/app-settings-v1";
import type { ExportPort } from "../ports/export-port";
import { applyExportHastTransforms, type ExportHastDeps } from "./export-hast-pipeline";

export interface HtmlExportSource {
  readonly markdown: string;
  /** Canonical path of the open document, or `null` for untitled buffers. */
  readonly documentPath: string | null;
  readonly displayName: string;
}

export interface LoadedExportStylesResult {
  readonly stylesheets: ExportStylesheets;
  readonly katexFontsDegraded: boolean;
}

export interface HtmlExportDeps {
  readonly exportPort: ExportPort;
  readonly selectSaveLease: (
    operation: "export.html",
    defaultName?: string,
    forbiddenPath?: string,
  ) => Promise<{ readonly leaseId: string; readonly displayPath: string } | null>;
  readonly processMarkdown: (
    markdown: string,
    options: { readonly showFrontMatter: boolean },
  ) => Promise<{ readonly hast: Root }>;
  readonly loadStyles: (input: {
    readonly theme: HtmlExportOptions["theme"];
    readonly customCss: string | null;
  }) => LoadedExportStylesResult | Promise<LoadedExportStylesResult>;
  readonly hast: ExportHastDeps;
  /** Raw settings custom CSS; re-validated here immediately before export (§61). */
  readonly settingsCustomCss: string;
  readonly remoteImagePolicy: RemoteImagePolicy;
  readonly codeTheme: "light" | "dark";
  readonly lang: string;
  readonly footerLabels: ExportDocumentLabels;
  readonly generator: string;
  readonly saveDialogTitle?: string;
  readonly now?: () => Date;
}

export type HtmlExportOutcome =
  | { readonly kind: "cancelled" }
  | {
      readonly kind: "exported";
      readonly canonicalPath: string;
      readonly bytesWritten: number;
      readonly assetsCopied: number;
      readonly warnings: readonly ExportWarningCode[];
    }
  | {
      readonly kind: "failed";
      readonly messageKey: string;
      readonly error?: unknown;
    };

function messageKeyOf(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null) {
    const dto = (error as { dto?: { messageKey?: unknown } }).dto;
    if (dto && typeof dto.messageKey === "string") {
      return dto.messageKey;
    }
    const direct = (error as { messageKey?: unknown }).messageKey;
    if (typeof direct === "string") {
      return direct;
    }
  }
  return fallback;
}

function isExportWarningCode(value: string): value is ExportWarningCode {
  return (EXPORT_WARNING_CODES as readonly string[]).includes(value);
}

export async function exportDocumentHtml(
  source: HtmlExportSource,
  options: HtmlExportOptions,
  deps: HtmlExportDeps,
): Promise<HtmlExportOutcome> {
  let lease: { readonly leaseId: string; readonly displayPath: string } | null;
  try {
    lease = await deps.selectSaveLease(
      "export.html",
      defaultExportFileName(source.displayName),
      source.documentPath ?? undefined,
    );
  } catch (error) {
    return {
      kind: "failed",
      messageKey: messageKeyOf(error, "errors.exportFailed"),
      error,
    };
  }
  if (!lease) {
    return { kind: "cancelled" };
  }

  const destinationPath = ensureHtmlExtension(lease.displayPath);
  if (!isHtmlDestination(destinationPath)) {
    return { kind: "failed", messageKey: "export.html.errors.invalidExtension" };
  }
  if (
    source.documentPath &&
    source.documentPath.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ===
      destinationPath.toLowerCase()
  ) {
    return { kind: "failed", messageKey: "export.html.errors.sameAsSource" };
  }
  const warnings = new Set<ExportWarningCode>();

  let customCss: string | null = null;
  if (options.includeCustomCss && deps.settingsCustomCss.length > 0) {
    const validation = validateCustomCss(deps.settingsCustomCss);
    if (validation.ok) {
      customCss = validation.css;
    } else {
      warnings.add("customCssExcluded");
    }
  }

  try {
    const { hast } = await deps.processMarkdown(source.markdown, {
      showFrontMatter: options.includeFrontMatter,
    });

    const htmlStem = htmlStemFromDestination(destinationPath);
    const transformed = await applyExportHastTransforms(
      {
        hast,
        options,
        documentPath: source.documentPath,
        remoteImagePolicy: deps.remoteImagePolicy,
        htmlStem,
        codeTheme: deps.codeTheme,
      },
      deps.hast,
    );
    for (const warning of transformed.warnings) {
      warnings.add(warning);
    }

    if (transformed.copies.length > MAX_EXPORT_ASSET_COPIES) {
      return { kind: "failed", messageKey: "errors.exportFailed" };
    }

    const bodyHtml = toHtml(transformed.hast, { allowDangerousHtml: false });

    const styles = await deps.loadStyles({ theme: options.theme, customCss });
    if (styles.katexFontsDegraded) {
      warnings.add("katexFontsUnavailable");
    }

    const exportedAt = (deps.now?.() ?? new Date()).toISOString();
    const html = buildExportHtml({
      bodyHtml,
      options,
      stylesheets: styles.stylesheets,
      lang: deps.lang,
      sourceFileName: source.documentPath
        ? (source.documentPath.replace(/\\/g, "/").split("/").pop() ?? null)
        : null,
      exportedAtIso: exportedAt,
      generator: deps.generator,
      labels: deps.footerLabels,
      remoteImages: transformed.remoteImages,
    });

    const response = await deps.exportPort.exportStandaloneHtml({
      leaseId: lease.leaseId,
      html,
      assetCopies: transformed.copies,
    });

    for (const warning of response.warnings) {
      if (isExportWarningCode(warning)) {
        warnings.add(warning);
      } else {
        warnings.add("assetCopyFailed");
      }
    }

    return {
      kind: "exported",
      canonicalPath: response.canonicalPath,
      bytesWritten: response.bytesWritten,
      assetsCopied: response.assetsCopied,
      warnings: [...warnings],
    };
  } catch (error) {
    return {
      kind: "failed",
      messageKey: messageKeyOf(error, "errors.exportFailed"),
      error,
    };
  }
}
