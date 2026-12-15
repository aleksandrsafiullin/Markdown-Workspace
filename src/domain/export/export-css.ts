/**
 * CSS safety helpers for standalone HTML export (P8-01 / D3, D4).
 *
 * Domain-pure string transforms. Callers pass stylesheet text in; this module never
 * loads modules, touches the DOM, or reaches the filesystem.
 */

/**
 * Narrow declaration allowlist applied to inline `style` attributes inside exported
 * code blocks (D3.2 option b). Anything else is dropped.
 */
export const EXPORT_CODE_STYLE_PROPERTIES = [
  "color",
  "background-color",
  "font-style",
  "font-weight",
  "text-decoration",
  "opacity",
] as const;

/**
 * Constructs that must never survive into an exported document, regardless of which
 * property carries them. A backslash is rejected outright so CSS escapes cannot
 * reassemble a blocked token (`\75 rl(` → `url(`). `image-set(` is blocked as well
 * as `url(` so preview/export inline styles cannot fetch after `img-src https:`.
 */
const DANGEROUS_CSS_VALUE =
  /url\s*\(|image-set\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|behavior\s*:|-moz-binding|@import|\\|\/\*|<\//i;

export type InlineStyleMode = "code" | "layout";

/**
 * Sanitize one inline `style` attribute value.
 *
 * `code` mode enforces the narrow property allowlist for Shiki output. `layout` mode
 * keeps geometry declarations (KaTeX needs `height`, `vertical-align`, …) but still
 * fails closed on dangerous constructs. Returns `""` when nothing survives.
 */
export function sanitizeInlineStyle(style: string, mode: InlineStyleMode): string {
  const kept: string[] = [];
  for (const rawDeclaration of style.split(";")) {
    const declaration = rawDeclaration.trim();
    if (declaration.length === 0) {
      continue;
    }
    const colon = declaration.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (property.length === 0 || value.length === 0) {
      continue;
    }
    if (DANGEROUS_CSS_VALUE.test(declaration)) {
      continue;
    }
    if (
      mode === "code" &&
      !(EXPORT_CODE_STYLE_PROPERTIES as readonly string[]).includes(property)
    ) {
      continue;
    }
    kept.push(`${property}: ${value}`);
  }
  return kept.join("; ");
}

function referencesOnlyDataUrls(chunk: string): boolean {
  const matcher = /url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi;
  let match = matcher.exec(chunk);
  while (match) {
    if (!/^data:/i.test((match[2] ?? "").trim())) {
      return false;
    }
    match = matcher.exec(chunk);
  }
  return true;
}

/**
 * Drop any declaration or at-rule prelude that references a non-`data:` URL.
 *
 * Exported documents must not fetch remote or `file://` resources, and relative
 * `url()` targets from application stylesheets would be dead links next to the
 * exported HTML.
 */
export function stripNonDataUrlDeclarations(css: string): string {
  return css.replace(
    /(^|[;{}])([^;{}]*)/g,
    (match, separator: string, chunk: string) => {
      if (!/url\s*\(/i.test(chunk) && !/@import/i.test(chunk)) {
        return match;
      }
      if (!/@import/i.test(chunk) && referencesOnlyDataUrls(chunk)) {
        return match;
      }
      return separator;
    },
  );
}

/**
 * Remove sequences that would terminate the host `<style>` element or open an HTML
 * comment when the stylesheet is inlined into the exported document.
 */
export function neutralizeStyleElementContent(css: string): string {
  return css
    .replace(/<\s*\/\s*style/gi, "")
    .replace(/<\s*script/gi, "")
    .replace(/<!--/g, "")
    .replace(/-->/g, "");
}

/**
 * Re-scope preview theme rules onto the export root so themes stay authored in one
 * place (`src/styles/preview-*.css`) instead of being duplicated for export.
 */
export function rewritePreviewThemeCss(css: string): string {
  return css
    .replace(
      /\.preview-pane--(reading|technical)\s+\.preview-document\b/g,
      ".mw-export--$1",
    )
    .replace(/\.preview-pane--(reading|technical)\b/g, ".mw-export--$1")
    .replace(/\.preview-document\b/g, ".mw-export")
    .replace(/\.preview-pane\b/g, ".mw-export");
}

export interface KatexFontEmbedResult {
  readonly css: string;
  readonly embedded: number;
  readonly missing: readonly string[];
}

/**
 * Rewrite KaTeX `@font-face` blocks to inline woff2 `data:` URIs.
 *
 * Blocks whose font file is not supplied are removed entirely rather than left with a
 * relative `url()` that would be broken (and, under `font-src data:`, blocked) in the
 * exported file. Callers surface `katexFontsUnavailable` when `missing` is non-empty.
 */
export function embedKatexFonts(
  css: string,
  fonts: Readonly<Record<string, string>>,
): KatexFontEmbedResult {
  const missing: string[] = [];
  let embedded = 0;

  const out = css.replace(/@font-face\s*\{([^}]*)\}/gi, (block, body: string) => {
    const nameMatch =
      /url\(\s*(['"]?)(?:[^)'"]*\/)?(KaTeX_[A-Za-z0-9_-]+)\.woff2\1\s*\)/i.exec(body);
    const name = nameMatch?.[2];
    if (!name) {
      return /url\s*\(/i.test(body) ? "" : block;
    }
    const dataUrl = fonts[name];
    if (!dataUrl || !dataUrl.startsWith("data:")) {
      missing.push(name);
      return "";
    }
    const rewritten = body.replace(
      /src\s*:[^;}]*/i,
      `src:url(${dataUrl}) format("woff2")`,
    );
    embedded += 1;
    return `@font-face{${rewritten}}`;
  });

  return { css: out, embedded, missing };
}

/** Full inline-safety pass for one stylesheet fragment. */
export function prepareExportStylesheet(css: string): string {
  return neutralizeStyleElementContent(stripNonDataUrlDeclarations(css)).trim();
}
