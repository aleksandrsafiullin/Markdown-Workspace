/**
 * Custom preview CSS security policy (FR-SET-004 / §61).
 *
 * Max length is measured in JavaScript string length (UTF-16 code units) ≤ 65536.
 * Domain-pure: no DOM, React, or Tauri.
 *
 * On success, `css` is comment-stripped (comments replaced with "") so applied/
 * persisted CSS cannot rejoin tokens via comment splitting.
 */

/** Maximum stored custom CSS length (UTF-16 code units). */
export const CUSTOM_CSS_MAX_LENGTH = 65536;

export type CustomCssErrorCode =
  | "oversize"
  | "import"
  | "url"
  | "expression"
  | "behavior"
  | "mozBinding"
  | "javascript"
  | "globalSelector";

export interface CustomCssValidationError {
  readonly code: CustomCssErrorCode;
  readonly messageKey: string;
}

export type CustomCssValidationResult =
  | { readonly ok: true; readonly css: string }
  | { readonly ok: false; readonly errors: readonly CustomCssValidationError[] };

const ERROR_KEYS: Record<CustomCssErrorCode, string> = {
  oversize: "settings.customCss.errors.oversize",
  import: "settings.customCss.errors.import",
  url: "settings.customCss.errors.url",
  expression: "settings.customCss.errors.expression",
  behavior: "settings.customCss.errors.behavior",
  mozBinding: "settings.customCss.errors.mozBinding",
  javascript: "settings.customCss.errors.javascript",
  globalSelector: "settings.customCss.errors.globalSelector",
};

function err(code: CustomCssErrorCode): CustomCssValidationError {
  return { code, messageKey: ERROR_KEYS[code] };
}

/**
 * Strip block comments with empty string (browsers delete comments with no space;
 * a space placeholder would miss comment-split tokens like `@im` + comment + `port`).
 */
function stripCssComments(input: string): string {
  return input.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Normalize common CSS identifier escapes in at-keywords (`@\69mport` → `@import`).
 * Best-effort; not a full CSS tokenizer. Used only for scanning, not returned.
 */
function decodeCssIdentEscapes(input: string): string {
  return input
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (!Number.isFinite(code) || code === 0) {
        return "";
      }
      return String.fromCodePoint(code);
    })
    .replace(/\\(.)/g, "$1");
}

/**
 * Detect `html`, `body`, or `:root` as selector tokens, including inside
 * `:is()` / `:where()` / `:not()` / `:has()` argument lists.
 * Avoid nested `\s*` (catastrophic backtracking on large whitespace sheets).
 */
function hasGlobalSelector(scanned: string): boolean {
  if (/(^|[^a-zA-Z0-9_-]):root\b/i.test(scanned)) {
    return true;
  }
  // Type selectors after list/combinator/brace/`(`/whitespace boundaries.
  const typeSelector = /(?:^|[{},;>|+~(]|\s)(html|body)(?=[\s{,>+~:#.[\])]|$)/i;
  return typeSelector.test(scanned);
}

/** Detect universal type selector `*` (not `[attr*=…]`). */
function hasUniversalSelector(scanned: string): boolean {
  return /(^|[{},;\s>|+~])\*(?=[\s{,>+~:.#[\]]|$)/.test(scanned);
}

/**
 * Validate custom preview CSS for safe local application.
 * Empty string is always OK. On failure, callers must not apply CSS.
 * On success, returns comment-stripped CSS for apply/persist.
 */
export function validateCustomCss(css: string): CustomCssValidationResult {
  if (css.length === 0) {
    return { ok: true, css };
  }

  const errors: CustomCssValidationError[] = [];

  if (css.length > CUSTOM_CSS_MAX_LENGTH) {
    errors.push(err("oversize"));
  }

  const stripped = stripCssComments(css);
  const scanned = decodeCssIdentEscapes(stripped);

  if (/@import\b/i.test(scanned)) {
    errors.push(err("import"));
  }
  if (
    /url\s*\(/i.test(scanned) ||
    /(?:-webkit-)?image-set\s*\(/i.test(scanned) ||
    /\bsrc\s*\(/i.test(scanned) ||
    /\bimage\s*\(/i.test(scanned)
  ) {
    errors.push(err("url"));
  }
  if (/expression\s*\(/i.test(scanned)) {
    errors.push(err("expression"));
  }
  if (/behavior\s*:/i.test(scanned)) {
    errors.push(err("behavior"));
  }
  if (/-moz-binding\b/i.test(scanned)) {
    errors.push(err("mozBinding"));
  }
  if (/javascript\s*:/i.test(scanned)) {
    errors.push(err("javascript"));
  }
  if (hasGlobalSelector(scanned) || hasUniversalSelector(scanned)) {
    errors.push(err("globalSelector"));
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, css: stripped };
}

/** True when stored CSS is non-empty and fails validation (startup quarantine). */
export function isCustomCssQuarantined(css: string): boolean {
  if (css.length === 0) {
    return false;
  }
  return !validateCustomCss(css).ok;
}
