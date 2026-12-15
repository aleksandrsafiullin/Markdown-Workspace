/**
 * Print view options and `@page` mapping (P8-02 / FR-EXPORT-004–005, FR-PREV-017).
 *
 * Domain-pure: no DOM, React, Tauri, Vite asset imports, or filesystem access. Print
 * reuses the P8-01 export pipeline, so the only new state here is the print-specific
 * page geometry plus the mapper onto `HtmlExportOptions`.
 */

import { deriveExportTitle, type HtmlExportOptions } from "../export/export-options";
import type { PreviewTheme } from "../settings/app-settings-v1";

export const PRINT_PAGE_SIZES = ["a4", "letter", "legal"] as const;

export type PrintPageSize = (typeof PRINT_PAGE_SIZES)[number];

export const PRINT_MARGIN_PRESETS = ["default", "narrow", "moderate", "wide"] as const;

export type PrintMarginPreset = (typeof PRINT_MARGIN_PRESETS)[number];

export const DEFAULT_PRINT_PAGE_SIZE: PrintPageSize = "a4";

export const DEFAULT_PRINT_MARGIN_PRESET: PrintMarginPreset = "default";

/** CSS `@page size` value per enum member. */
const PAGE_SIZE_CSS: Readonly<Record<PrintPageSize, string>> = {
  a4: "A4",
  letter: "letter",
  legal: "legal",
};

/** CSS `@page margin` value per preset. */
const MARGIN_CSS: Readonly<Record<PrintMarginPreset, string>> = {
  default: "20mm",
  narrow: "10mm",
  moderate: "15mm",
  wide: "25mm",
};

export interface PrintViewOptions {
  readonly title: string;
  readonly theme: PreviewTheme;
  readonly pageSize: PrintPageSize;
  readonly margins: PrintMarginPreset;
  readonly includeFrontMatter: boolean;
  readonly includeSourceFilename: boolean;
  readonly includePrintDate: boolean;
  readonly includeCustomCss: boolean;
}

export interface DefaultPrintViewOptionsInput {
  readonly markdown: string;
  readonly displayName: string | null;
  readonly previewTheme: PreviewTheme;
  readonly showFrontMatter: boolean;
  /** Non-empty and §61-valid settings CSS enables the custom-CSS toggle by default. */
  readonly customCssAvailable: boolean;
}

export function createDefaultPrintViewOptions(
  input: DefaultPrintViewOptionsInput,
): PrintViewOptions {
  return {
    title: deriveExportTitle(input.markdown, input.displayName),
    theme: input.previewTheme,
    pageSize: DEFAULT_PRINT_PAGE_SIZE,
    margins: DEFAULT_PRINT_MARGIN_PRESET,
    includeFrontMatter: input.showFrontMatter,
    includeSourceFilename: true,
    includePrintDate: true,
    includeCustomCss: input.customCssAvailable,
  };
}

/**
 * Locked mapper (D5): print-only geometry is stripped and `assetMode` is forced to
 * `portable`, because the print surface renders inside the app webview and can never
 * write linked asset copies to disk.
 */
export function toHtmlExportOptions(options: PrintViewOptions): HtmlExportOptions {
  return {
    title: options.title,
    theme: options.theme,
    assetMode: "portable",
    includeFrontMatter: options.includeFrontMatter,
    includeSourceFilename: options.includeSourceFilename,
    includeExportDate: options.includePrintDate,
    includeCustomCss: options.includeCustomCss,
  };
}

export function printPageSizeCss(pageSize: PrintPageSize): string {
  return PAGE_SIZE_CSS[pageSize];
}

export function printMarginCss(margins: PrintMarginPreset): string {
  return MARGIN_CSS[margins];
}

/**
 * The **entire** content of the dynamic `<style id="mw-print-page">` element (D3):
 * one `@page` rule carrying only `size` and `margin`.
 */
export function printPageRuleCss(options: {
  readonly pageSize: PrintPageSize;
  readonly margins: PrintMarginPreset;
}): string {
  return `@page {\n  size: ${printPageSizeCss(options.pageSize)};\n  margin: ${printMarginCss(
    options.margins,
  )};\n}`;
}

export function isPrintPageSize(value: unknown): value is PrintPageSize {
  return (PRINT_PAGE_SIZES as readonly string[]).includes(value as string);
}

export function isPrintMarginPreset(value: unknown): value is PrintMarginPreset {
  return (PRINT_MARGIN_PRESETS as readonly string[]).includes(value as string);
}
