/**
 * Hardened SVG sanitizer for Mermaid diagrams (P8-01 / D13 / PREV-01).
 *
 * Mermaid output is treated as untrusted: diagram labels come from the opened
 * document, and Mermaid embeds label text into `foreignObject`/`<a>` structures.
 * Parsing is DOM-based (a regex-only strip is not sufficient), followed by a
 * fail-closed scan of the serialized result.
 *
 * ## Policy split (PREV-01 / W1)
 *
 * - **Standalone** (`sanitizeStandaloneSvg`): strips `foreignObject` and `<style>`
 *   elements. SEC-P8-01-006: `<style>` is removed because the sanitized SVG is
 *   re-hydrated into hast and serialized by `hast-util-to-html`, which emits
 *   `style` content as **raw text** — so `</style><img onerror=…>` inside a
 *   diagram label would break out of the stylesheet even though `XMLSerializer`
 *   had escaped it. Geometry survives on presentation attributes.
 * - **Preview** (`sanitizePreviewSvg`): keeps `foreignObject` (labels) and
 *   `<style>` (theme/typography) because preview inserts via `innerHTML` into
 *   an SVG subtree — not the export hast raw-text path. Style text is scrubbed;
 *   active HTML inside FO (`script`, `img`, …) is still forbidden. FORBIDDEN and
 *   FAIL_CLOSED stay coherent: relaxing FORBIDDEN without FAIL_CLOSED would
 *   blank SVGs; both gates are parameterized together.
 *
 * Security Reviewer / PREV-05: if preview≠export policy remains, note in
 * `docs/architecture/threat-model.md`.
 */

export type SvgSanitizePolicy = {
  /** Keep Mermaid label hosts (`foreignObject` + XHTML children). */
  readonly allowForeignObject: boolean;
  /**
   * Keep `<style>` elements with scrubbed CSS. Export must keep this false
   * (SEC-P8-01-006 raw-text breakout). Preview may set true for theme rules.
   */
  readonly allowStyleElement: boolean;
};

const EXPORT_POLICY: SvgSanitizePolicy = {
  allowForeignObject: false,
  allowStyleElement: false,
};

const PREVIEW_POLICY: SvgSanitizePolicy = {
  allowForeignObject: true,
  allowStyleElement: true,
};

/** Always stripped — active / resource-loading surface. */
const ALWAYS_FORBIDDEN_ELEMENTS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "audio",
  "video",
  "image",
  "img",
  "link",
  "meta",
  "base",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "handler",
  "set",
  "animate",
  "animatetransform",
  "animatemotion",
]);

/** Attributes that address a resource. Only in-document references survive. */
const URL_REFERENCE_ATTRIBUTES = ["href", "xlink:href", "src", "xlink:src"];

const DANGEROUS_URL = /^(?:javascript|vbscript|data|file|blob|about):/i;

function forbiddenElements(policy: SvgSanitizePolicy): Set<string> {
  const set = new Set(ALWAYS_FORBIDDEN_ELEMENTS);
  if (!policy.allowForeignObject) {
    set.add("foreignobject");
  }
  if (!policy.allowStyleElement) {
    set.add("style");
  }
  return set;
}

/**
 * Sequences that must never survive; used as the final fail-closed gate.
 * Coordinated with `forbiddenElements` — do not list tags the policy keeps.
 */
function failClosedPattern(policy: SvgSanitizePolicy): RegExp {
  const tags = [
    "script",
    "iframe",
    "object",
    "embed",
    "img",
    "image", // ALWAYS_FORBIDDEN SVG <image>; keep fail-closed in sync (SEC-SVG-05-002)
    "audio",
    "video",
    "link",
    "meta",
    "base",
    "handler",
  ];
  if (!policy.allowForeignObject) {
    tags.push("foreignobject");
  }
  if (!policy.allowStyleElement) {
    tags.push("style");
  }
  return new RegExp(
    `<\\s*\\/?\\s*(?:${tags.join("|")})\\b|\\son[a-z-]+\\s*=|javascript\\s*:|vbscript\\s*:|<!ENTITY`,
    "i",
  );
}

/**
 * SEC-P8-01-007: URL parsers drop C0 controls and whitespace inside a URL, so
 * `java&#10;script:alert(1)` reaches the navigator as `javascript:`. Strip those code
 * points before any scheme comparison.
 */
function normalizeUrlForSchemeTest(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\ufeff]+/g, "");
}

/** `#id` and `url(#id)` keep gradient/marker/clip-path geometry working. */
function isInternalReference(normalized: string): boolean {
  return /^#[^\s]+$/.test(normalized) || /^url\(#[^)\s]+\)$/i.test(normalized);
}

function containsExternalUrlFunction(normalized: string): boolean {
  const lower = normalized.toLowerCase();
  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf("url(", cursor);
    if (start < 0) {
      return false;
    }
    const end = lower.indexOf(")", start + 4);
    if (end < 0 || !isInternalReference(lower.slice(start, end + 1))) {
      return true;
    }
    cursor = end + 1;
  }
  return false;
}

function containsAmbiguousCssToken(value: string): boolean {
  return value.includes("\\") || value.includes("/*") || value.includes("*/");
}

function standaloneAttributesContainAmbiguousCss(root: Element): boolean {
  const elements = [root, ...root.querySelectorAll("*")];
  return elements.some((element) =>
    [...element.attributes].some((attribute) =>
      containsAmbiguousCssToken(attribute.value),
    ),
  );
}

function sanitizeSvgStyleText(css: string): string {
  return css
    .replace(/@import[^;}]*;?/gi, "")
    .replace(/url\s*\([^)]*\)/gi, "none")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/javascript\s*:/gi, "")
    .replace(/-moz-binding[^;}]*;?/gi, "");
}

function sanitizeStyleAttribute(element: Element, attribute: Attr): void {
  const cleaned = sanitizeSvgStyleText(attribute.value);
  // `<` in declaration text is a breakout signal (e.g. raw-text / attribute escape).
  // Do not ban `>` — CSS child combinators (`text.actor>tspan`) are valid and required
  // for Mermaid sequence-diagram theme rules.
  if (cleaned.trim().length === 0 || /</.test(cleaned)) {
    element.removeAttribute(attribute.name);
    return;
  }
  element.setAttribute(attribute.name, cleaned);
}

function sanitizeStyleElement(element: Element): boolean {
  const cleaned = sanitizeSvgStyleText(element.textContent ?? "");
  // Reject `<` only (stylesheet / HTML breakout). Keep `>` child combinators used by
  // Mermaid 11 sequence CSS (e.g. `#id text.actor>tspan{…}` + `.messageLine0{stroke:…}`).
  if (/</.test(cleaned)) {
    element.remove();
    return false;
  }
  element.textContent = cleaned;
  return true;
}

/**
 * Mermaid places HTML labels inside SVG `foreignObject` nodes. Mermaid 11
 * serializes HTML line breaks as `<br>` (HTML-valid, XML-invalid), while this
 * sanitizer intentionally parses the complete payload as XML. Normalize only
 * the non-resource `br` void element so multiline labels remain parseable;
 * active/resource elements continue through the normal sanitizer unchanged.
 */
function normalizeHtmlVoidBreaksForXml(svg: string): string {
  return svg.replace(/<br\b([^<>]*?)(?:\/?)>/gi, (_match, attributes: string) => {
    return `<br${attributes}/>`;
  });
}

function sanitizeElement(
  element: Element,
  policy: SvgSanitizePolicy,
  forbidden: Set<string>,
): boolean {
  const tag = element.tagName.toLowerCase().replace(/^svg:/, "");
  if (forbidden.has(tag)) {
    element.remove();
    return false;
  }

  if (tag === "style" && policy.allowStyleElement) {
    if (!sanitizeStyleElement(element)) {
      return false;
    }
  }

  for (const attribute of [...element.attributes]) {
    const name = attribute.name.toLowerCase();
    const normalized = normalizeUrlForSchemeTest(attribute.value.trim());

    if (name.startsWith("on")) {
      element.removeAttribute(attribute.name);
      continue;
    }
    if (name === "style") {
      sanitizeStyleAttribute(element, attribute);
      continue;
    }
    if (URL_REFERENCE_ATTRIBUTES.includes(name)) {
      // Allowlist: must not address anything outside the document.
      if (!isInternalReference(normalized)) {
        element.removeAttribute(attribute.name);
      }
      continue;
    }
    // SVG paint/filter/mask/marker attributes can load URLs even though they
    // are not named href/src. Keep only same-document url(#id) references.
    if (containsExternalUrlFunction(normalized)) {
      element.removeAttribute(attribute.name);
      continue;
    }
    // Defence in depth: no remaining attribute has a reason to carry an active scheme.
    if (DANGEROUS_URL.test(normalized)) {
      element.removeAttribute(attribute.name);
    }
  }

  for (const child of [...element.children]) {
    sanitizeElement(child, policy, forbidden);
  }
  return true;
}

/**
 * Decode the escapes that an HTML raw-text/RCDATA context would resolve, so the
 * fail-closed scan cannot be bypassed by markup that only looks inert while
 * XML-escaped. A false positive here degrades to escaped source text, never to markup.
 */
function decodeForFailClosedScan(value: string): string {
  return value
    .replace(/&#x([0-9a-f]{1,6});?/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d{1,7});?/g, (match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&lt;?/gi, "<")
    .replace(/&gt;?/gi, ">")
    .replace(/&quot;?/gi, '"')
    .replace(/&apos;?/gi, "'")
    .replace(/&amp;?/gi, "&");
}

/**
 * Sanitize a Mermaid-produced SVG string under the given policy. Returns `null`
 * when the payload cannot be parsed or still trips the fail-closed scan — callers
 * must show error/fallback UI, never blank success (`?? ""`).
 */
export function sanitizeSvg(svg: string, policy: SvgSanitizePolicy): string | null {
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    return null;
  }
  const trimmed = normalizeHtmlVoidBreaksForXml(svg.trim());
  if (!trimmed.startsWith("<")) {
    return null;
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(trimmed)) {
    return null;
  }

  let document: Document;
  try {
    document = new DOMParser().parseFromString(trimmed, "image/svg+xml");
  } catch {
    return null;
  }

  if (document.getElementsByTagName("parsererror").length > 0) {
    return null;
  }

  const root = document.documentElement;
  if (!root || root.tagName.toLowerCase().replace(/^svg:/, "") !== "svg") {
    return null;
  }
  // Standalone SVG must be in the SVG namespace. A foreign default namespace
  // or undeclared prefixed namespace can change how a later consumer parses
  // otherwise harmless-looking markup.
  if (root.getAttribute("xmlns") !== "http://www.w3.org/2000/svg") {
    return null;
  }
  for (const attribute of [...root.attributes]) {
    if (
      attribute.name.toLowerCase().startsWith("xmlns:") &&
      attribute.value !== "http://www.w3.org/1999/xlink"
    ) {
      return null;
    }
  }

  // CSS escapes and comments can assemble `url(...)` only after tokenization
  // (`u\72l`, `url\28`, `u/**/rl`). Standalone output rejects the entire SVG
  // instead of trying to maintain a second CSS parser/canonicalizer. Preview
  // keeps its existing visual policy and is never used as a leave fallback.
  if (
    !policy.allowForeignObject &&
    !policy.allowStyleElement &&
    standaloneAttributesContainAmbiguousCss(root)
  ) {
    return null;
  }

  const forbidden = forbiddenElements(policy);
  if (!sanitizeElement(root, policy, forbidden)) {
    return null;
  }

  let serialized: string;
  try {
    serialized = new XMLSerializer().serializeToString(root);
  } catch {
    return null;
  }

  const failClosed = failClosedPattern(policy);
  // Scan the XML form *and* the form an HTML parser (or `hast-util-to-html` raw-text
  // element) would see after entity resolution.
  if (
    failClosed.test(serialized) ||
    failClosed.test(decodeForFailClosedScan(serialized))
  ) {
    return null;
  }
  return serialized;
}

/** Export / print path — strict SEC-P8-01-006 (no FO, no style elements). */
export function sanitizeExportSvg(svg: string): string | null {
  return sanitizeStandaloneSvg(svg);
}

/**
 * Dedicated sanitizer for SVG that leaves the WebView (disk or clipboard).
 * Standalone bytes are opened in a new browser/document context, so they must
 * not retain preview-only foreignObject labels, styles, or resource surfaces.
 * Rejection is fail-closed; callers must not fall back to preview markup.
 */
export function sanitizeStandaloneSvg(svg: string): string | null {
  return sanitizeSvg(svg, EXPORT_POLICY);
}

/**
 * Preview Mermaid path — preserves FO labels + scrubbed `<style>` theme rules.
 * Active content still fail-closed. Do not use for export HTML.
 */
export function sanitizePreviewSvg(svg: string): string | null {
  return sanitizeSvg(svg, PREVIEW_POLICY);
}
