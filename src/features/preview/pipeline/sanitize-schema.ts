import { defaultSchema, type Schema } from "hast-util-sanitize";

/**
 * Extends hast-util-sanitize `defaultSchema` for preview/export.
 * Suite-backed tags already covered without re-adding:
 * - `kbd`, `table`/`thead`/`tbody`/`tr`/`th`/`td`, `details`, `summary` — defaultSchema
 * Custom adds: KaTeX MathML tags + `mark` (+ a few structural extras).
 * Event handlers / `script` stay denied; URL protocols stay http(s)/mailto for href,
 * http(s) for src (relative paths without a scheme still pass safeProtocol).
 * `strip` removes tag + descendants (not just unwrap) for high-risk containers.
 *
 * Mermaid: `dataMermaidSource` stays allowlisted so pipeline-created nodes
 * survive sanitize. Author forgeries are stripped *before* rehypeMermaidBlocks
 * (`rehypeStripForgedMermaidSurface` in markdown-pipeline.ts).
 *
 * Alerts: `dataAlertKind` + `markdown-alert*` classes survive sanitize for
 * PreviewAlert routing. Author forgeries of public *and* private pipeline
 * markers are stripped unless stamped with a per-run trust nonce (not
 * allowlisted here). `rehypeTrustGithubAlerts` promotes stamped nodes only.
 *
 * KaTeX / SEC-SUITE02-002 (Low, accepted): `span[style]` remains allowlisted —
 * rehype-katex emits inline styles for layout (not author `<style>` passthrough).
 * SEC-UXFIX-03-001: after sanitize, `rehypeSanitizeInlineStyles` strips `url(` /
 * `image-set(` in layout mode so author `background:url(https:…)` cannot fetch
 * under webview-global `img-src https:`. KaTeX geometry survives.
 *
 * SEC-SUITE02-001: `picture` / `source` dropped from tagNames — defaultSchema
 * allows `source.srcSet` with no protocol gate (`javascript:` / `data:`).
 * Suite corpus does not require `<picture>`/`<source>`.
 */
const katexTagNames = [
  "math",
  "semantics",
  "mrow",
  "mi",
  "mo",
  "mn",
  "msup",
  "msub",
  "mfrac",
  "msqrt",
  "mroot",
  "mtable",
  "mtr",
  "mtd",
  "mtext",
  "mspace",
  "annotation",
] as const;

/** Tags whose content must not leak into the sanitized tree as text. */
const stripTagNames = [
  ...(defaultSchema.strip ?? []),
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "textarea",
  "template",
  "link",
  "meta",
  "base",
  "noscript",
] as const;

const defaultTagNames = (defaultSchema.tagNames ?? []).filter(
  (tag) => tag !== "picture" && tag !== "source",
);

const { source: _dropSourceAttrs, ...defaultAttributesWithoutSource } =
  defaultSchema.attributes ?? {};

export const previewSanitizeSchema: Schema = {
  ...defaultSchema,
  strip: [...stripTagNames],
  tagNames: [
    ...defaultTagNames,
    ...katexTagNames,
    "section",
    "nav",
    "details",
    "summary",
    "figure",
    "figcaption",
    "mark",
    "del",
    "ins",
    "sub",
    "sup",
    "abbr",
  ],
  attributes: {
    ...defaultAttributesWithoutSource,
    "*": [
      ...(defaultSchema.attributes?.["*"] ?? []),
      "className",
      "id",
      "dataSourceLine",
      "dataMermaidSource",
      "dataAlertKind",
      "dataMathDisplay",
      "dataFootnoteRef",
      "dataFootnoteBackref",
    ],
    a: [...(defaultSchema.attributes?.a ?? []), "href", "title", "rel", "id"],
    img: [
      ...(defaultSchema.attributes?.img ?? []),
      "src",
      "alt",
      "title",
      "width",
      "height",
      "loading",
      "dataAssetPath",
      "dataRemoteBlocked",
    ],
    code: [...(defaultSchema.attributes?.code ?? []), "className"],
    pre: [...(defaultSchema.attributes?.pre ?? []), "className"],
    span: [...(defaultSchema.attributes?.span ?? []), "className", "style"],
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      "className",
      "dataMermaidSource",
      "dataAlertKind",
    ],
    math: ["xmlns", "display"],
    annotation: ["encoding"],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto"],
    src: ["http", "https"],
  },
};
