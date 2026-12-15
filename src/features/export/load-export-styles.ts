/**
 * Stylesheet loading for standalone HTML export (P8-01 / D3.6, D11).
 *
 * Vite `?raw` / `?inline` asset loading lives here (feature layer) — never in
 * `src/domain/`. The resulting strings are handed to `buildExportHtml` as parameters.
 *
 * KaTeX fonts are embedded as `data:` woff2 faces so exported math keeps correct
 * metrics with `font-src data:` and without any network request. When a face cannot be
 * embedded its `@font-face` block is dropped (never left pointing at a dead relative
 * URL) and the caller surfaces `katexFontsUnavailable`.
 */

import katexCssRaw from "katex/dist/katex.min.css?raw";
import readingCssRaw from "../../styles/preview-reading.css?raw";
import technicalCssRaw from "../../styles/preview-technical.css?raw";
import exportBaseCssRaw from "./export-base.css?raw";

import amsRegular from "katex/dist/fonts/KaTeX_AMS-Regular.woff2?inline";
import caligraphicBold from "katex/dist/fonts/KaTeX_Caligraphic-Bold.woff2?inline";
import caligraphicRegular from "katex/dist/fonts/KaTeX_Caligraphic-Regular.woff2?inline";
import frakturBold from "katex/dist/fonts/KaTeX_Fraktur-Bold.woff2?inline";
import frakturRegular from "katex/dist/fonts/KaTeX_Fraktur-Regular.woff2?inline";
import mainBold from "katex/dist/fonts/KaTeX_Main-Bold.woff2?inline";
import mainBoldItalic from "katex/dist/fonts/KaTeX_Main-BoldItalic.woff2?inline";
import mainItalic from "katex/dist/fonts/KaTeX_Main-Italic.woff2?inline";
import mainRegular from "katex/dist/fonts/KaTeX_Main-Regular.woff2?inline";
import mathBoldItalic from "katex/dist/fonts/KaTeX_Math-BoldItalic.woff2?inline";
import mathItalic from "katex/dist/fonts/KaTeX_Math-Italic.woff2?inline";
import sansSerifBold from "katex/dist/fonts/KaTeX_SansSerif-Bold.woff2?inline";
import sansSerifItalic from "katex/dist/fonts/KaTeX_SansSerif-Italic.woff2?inline";
import sansSerifRegular from "katex/dist/fonts/KaTeX_SansSerif-Regular.woff2?inline";
import scriptRegular from "katex/dist/fonts/KaTeX_Script-Regular.woff2?inline";
import size1Regular from "katex/dist/fonts/KaTeX_Size1-Regular.woff2?inline";
import size2Regular from "katex/dist/fonts/KaTeX_Size2-Regular.woff2?inline";
import size3Regular from "katex/dist/fonts/KaTeX_Size3-Regular.woff2?inline";
import size4Regular from "katex/dist/fonts/KaTeX_Size4-Regular.woff2?inline";
import typewriterRegular from "katex/dist/fonts/KaTeX_Typewriter-Regular.woff2?inline";

import type { PreviewTheme } from "../../domain/settings/app-settings-v1";
import type { ExportStylesheets } from "../../domain/export/build-export-html";
import {
  embedKatexFonts,
  rewritePreviewThemeCss,
} from "../../domain/export/export-css";

const KATEX_FONTS: Readonly<Record<string, string>> = {
  "KaTeX_AMS-Regular": amsRegular,
  "KaTeX_Caligraphic-Bold": caligraphicBold,
  "KaTeX_Caligraphic-Regular": caligraphicRegular,
  "KaTeX_Fraktur-Bold": frakturBold,
  "KaTeX_Fraktur-Regular": frakturRegular,
  "KaTeX_Main-Bold": mainBold,
  "KaTeX_Main-BoldItalic": mainBoldItalic,
  "KaTeX_Main-Italic": mainItalic,
  "KaTeX_Main-Regular": mainRegular,
  "KaTeX_Math-BoldItalic": mathBoldItalic,
  "KaTeX_Math-Italic": mathItalic,
  "KaTeX_SansSerif-Bold": sansSerifBold,
  "KaTeX_SansSerif-Italic": sansSerifItalic,
  "KaTeX_SansSerif-Regular": sansSerifRegular,
  "KaTeX_Script-Regular": scriptRegular,
  "KaTeX_Size1-Regular": size1Regular,
  "KaTeX_Size2-Regular": size2Regular,
  "KaTeX_Size3-Regular": size3Regular,
  "KaTeX_Size4-Regular": size4Regular,
  "KaTeX_Typewriter-Regular": typewriterRegular,
};

/** Container rules for Shiki output; token colors ride on sanitized inline styles. */
const SHIKI_EXPORT_CSS = `.mw-export pre.shiki {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  padding: 0.85rem 1rem;
  overflow-x: auto;
}

.mw-export pre.shiki code {
  display: block;
  font-family: var(--font-family-mono);
}

.mw-export pre.shiki .line {
  display: block;
  min-height: 1em;
}`;

export interface LoadedExportStyles {
  readonly stylesheets: ExportStylesheets;
  /** True when at least one KaTeX face could not be embedded (degraded metrics). */
  readonly katexFontsDegraded: boolean;
}

export interface LoadExportStylesInput {
  readonly theme: PreviewTheme;
  /** §61-validated custom CSS, or `null` when excluded. */
  readonly customCss: string | null;
}

export function loadExportStyles(input: LoadExportStylesInput): LoadedExportStyles {
  const themeCss = rewritePreviewThemeCss(
    input.theme === "technical" ? technicalCssRaw : readingCssRaw,
  );
  const katex = embedKatexFonts(katexCssRaw, KATEX_FONTS);

  return {
    stylesheets: {
      baseCss: exportBaseCssRaw,
      themeCss,
      katexCss: katex.css,
      shikiCss: SHIKI_EXPORT_CSS,
      customCss: input.customCss,
    },
    katexFontsDegraded: katex.missing.length > 0,
  };
}
