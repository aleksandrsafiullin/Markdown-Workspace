import { assignUniqueSlugs } from "../preview/heading-slug";
import { parseHeadingsFromSource } from "../outline/document-outline";
import {
  classifyUrl,
  resolveRelativePath,
  SAFE_DATA_IMAGE_URL,
} from "../preview/url-policy";
import { attachFixProposals } from "./fix-proposals";
import type { DiagnosticSeverity, LinkCategoryDiagnostic } from "./types";

import { markdownRegions } from "./markdown-regions";
export { LARGE_FILE_CHAR_THRESHOLD } from "./markdown-regions";

export const MAX_PROBE_BATCH = 256;

export const LINK_DIAGNOSTICS_DEBOUNCE_MS = 300;

const FENCE_PATTERN = /^(`{3,}|~{3,})/;
const IMAGE_EXT_PATTERN = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const MD_EXT_PATTERN = /\.(md|markdown)$/i;

const IMAGE_LINK_PATTERN = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const INLINE_LINK_PATTERN = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/** Reference definition: `[label]: destination` */
const REF_DEF_PATTERN = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]+\S/;
/** Full/collapsed reference link or image: `[text][label]` / `![alt][label]` / `[label][]` */
const REF_LINK_PATTERN = /(!?)\[([^\]]*)\]\[([^\]]*)\]/g;
/** Scheme-prefixed destinations (may contain `)` inside data: payloads). */
const SCHEME_DEST_PATTERN =
  /(!?)\[([^\]]*)\]\(\s*((?:javascript|vbscript|file|data):[^)\s]*)/gi;
/** Reserved `.invalid` TLD — informational only; no DNS. */
const INVALID_TLD_HOST = /https?:\/\/[^\s)]+\.invalid(?:[/:?#]|$)/gi;

export type LinkDiagnosticKind =
  | "missing"
  | "outside-scope"
  | "case-mismatch"
  | "unresolved-anchor"
  | "invalid-encoding"
  | "missing-reference"
  | "missing-image-ref"
  | "link-missing-paren"
  | "link-missing-bracket"
  | "unterminated-title"
  | "invalid-autolink"
  | "image-missing-paren"
  | "image-missing-bracket"
  | "blocked-scheme"
  | "unsafe-url"
  | "suspicious-remote";

/** Mandatory detection for the corpus, including paths we lack permission to probe. */
export const LINK_MUST_KINDS: ReadonlySet<LinkDiagnosticKind> = new Set([
  "missing",
  "outside-scope",
  "unresolved-anchor",
  "invalid-encoding",
  "missing-reference",
  "missing-image-ref",
  "link-missing-paren",
  "link-missing-bracket",
  "unterminated-title",
  "invalid-autolink",
  "image-missing-paren",
  "image-missing-bracket",
  "blocked-scheme",
  "unsafe-url",
]);

export type LinkCandidateType = "document" | "image" | "anchor" | "asset";

export type LinkDiagnosticLinkType = LinkCandidateType;

export type LinkEarlyKind =
  | "unresolved-anchor"
  | "invalid-encoding"
  | "missing-reference"
  | "missing-image-ref"
  | "link-missing-paren"
  | "link-missing-bracket"
  | "unterminated-title"
  | "invalid-autolink"
  | "image-missing-paren"
  | "image-missing-bracket"
  | "blocked-scheme"
  | "unsafe-url"
  | "suspicious-remote";

export interface LinkCandidate {
  readonly href: string;
  readonly line: number;
  readonly linkType: LinkCandidateType;
  /** Absolute lexical path to probe; unset for anchors / invalid-encoding / syntax. */
  readonly resolvedPath?: string;
  /** Immediate diagnostic without probing. */
  readonly earlyKind?: LinkEarlyKind;
}

/**
 * Link diagnostic conforming to shared {@link LinkCategoryDiagnostic}.
 * Prefer this over inventing a parallel top-level union.
 */
export type LinkDiagnostic = LinkCategoryDiagnostic & {
  readonly kind: LinkDiagnosticKind;
  readonly href: string;
  /** @deprecated Optional legacy field; prefer `kind` + `href`. */
  readonly linkType?: LinkDiagnosticLinkType;
};

export type PathProbeStatus = "exists" | "missing" | "outside_scope" | "invalid";

export interface PathProbeResult {
  readonly path: string;
  readonly status: PathProbeStatus;
  readonly canonicalPath?: string | null;
  readonly caseMismatch: boolean;
}

export interface ExtractLinkCandidatesInput {
  readonly text: string;
  readonly documentPath: string | null;
}

const KIND_MESSAGE: Record<LinkDiagnosticKind, string> = {
  missing: "Missing local target",
  "outside-scope": "Path resolves outside authorized scope",
  "case-mismatch": "Path case does not match on disk",
  "unresolved-anchor": "Unresolved heading anchor",
  "invalid-encoding": "Invalid percent-encoding in path",
  "missing-reference": "Undefined link reference",
  "missing-image-ref": "Undefined image reference",
  "link-missing-paren": "Inline link missing closing parenthesis",
  "link-missing-bracket": "Link text missing closing bracket",
  "unterminated-title": "Unterminated link title quotation",
  "invalid-autolink": "Invalid autolink containing whitespace",
  "image-missing-paren": "Image missing closing parenthesis",
  "image-missing-bracket": "Image alt text missing closing bracket",
  "blocked-scheme": "Blocked URL scheme",
  "unsafe-url": "Unsafe data: URL",
  "suspicious-remote": "Suspicious .invalid remote host (no network probe)",
};

const KIND_SEVERITY: Record<LinkDiagnosticKind, DiagnosticSeverity> = {
  missing: "error",
  "outside-scope": "info",
  "case-mismatch": "warning",
  "unresolved-anchor": "error",
  "invalid-encoding": "error",
  "missing-reference": "error",
  "missing-image-ref": "error",
  "link-missing-paren": "error",
  "link-missing-bracket": "error",
  "unterminated-title": "error",
  "invalid-autolink": "error",
  "image-missing-paren": "error",
  "image-missing-bracket": "error",
  "blocked-scheme": "error",
  "unsafe-url": "error",
  "suspicious-remote": "info",
};

export function isMustLinkDiagnostic(diagnostic: LinkDiagnostic): boolean {
  return LINK_MUST_KINDS.has(diagnostic.kind);
}

function stripAngleBrackets(destination: string): string {
  const trimmed = destination.trim();
  if (trimmed.startsWith("<") && trimmed.endsWith(">") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function stripInlineCodeSpans(line: string): string {
  let result = "";
  let index = 0;
  while (index < line.length) {
    if (line[index] === "`") {
      const close = line.indexOf("`", index + 1);
      if (close === -1) {
        result += line.slice(index);
        break;
      }
      result += " ".repeat(close - index + 1);
      index = close + 1;
      continue;
    }
    result += line[index];
    index += 1;
  }
  return result;
}

function splitHash(href: string): {
  readonly pathPart: string;
  readonly fragment: string | null;
} {
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) {
    return { pathPart: href, fragment: null };
  }
  return {
    pathPart: href.slice(0, hashIndex),
    fragment: href.slice(hashIndex + 1),
  };
}

export function tryDecodePath(
  pathPart: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false } {
  try {
    return { ok: true, value: decodeURIComponent(pathPart) };
  } catch {
    return { ok: false };
  }
}

function stripQuery(pathPart: string): string {
  const queryIndex = pathPart.indexOf("?");
  return queryIndex === -1 ? pathPart : pathPart.slice(0, queryIndex);
}

function isImageRelative(href: string): boolean {
  const { pathPart } = splitHash(href);
  return IMAGE_EXT_PATTERN.test(stripQuery(pathPart));
}

function isMarkdownRelative(href: string): boolean {
  const { pathPart } = splitHash(href);
  return MD_EXT_PATTERN.test(stripQuery(pathPart));
}

function collectHeadingSlugs(source: string): Set<string> {
  const headings = parseHeadingsFromSource(source);
  const slugs = assignUniqueSlugs(headings.map((heading) => ({ text: heading.text })));
  return new Set([...slugs.values()]);
}

function normalizeRefLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

function collectReferenceDefinitions(lines: readonly string[]): Set<string> {
  const defs = new Set<string>();
  let inFence = false;
  for (const line of lines) {
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = REF_DEF_PATTERN.exec(line);
    if (match?.[1]) {
      defs.add(normalizeRefLabel(match[1]));
    }
  }
  return defs;
}

function matchLinksOnLine(
  line: string,
  lineNumber: number,
): Array<{ href: string; line: number; isImage: boolean }> {
  const scrubbed = stripInlineCodeSpans(line);
  const matches: Array<{
    href: string;
    line: number;
    isImage: boolean;
    index: number;
  }> = [];

  IMAGE_LINK_PATTERN.lastIndex = 0;
  let imageMatch = IMAGE_LINK_PATTERN.exec(scrubbed);
  while (imageMatch) {
    matches.push({
      href: stripAngleBrackets(imageMatch[2] ?? ""),
      line: lineNumber,
      isImage: true,
      index: imageMatch.index,
    });
    imageMatch = IMAGE_LINK_PATTERN.exec(scrubbed);
  }

  INLINE_LINK_PATTERN.lastIndex = 0;
  let linkMatch = INLINE_LINK_PATTERN.exec(scrubbed);
  while (linkMatch) {
    const index = linkMatch.index;
    const precededByBang = index > 0 && scrubbed[index - 1] === "!";
    if (!precededByBang) {
      matches.push({
        href: stripAngleBrackets(linkMatch[2] ?? ""),
        line: lineNumber,
        isImage: false,
        index,
      });
    }
    linkMatch = INLINE_LINK_PATTERN.exec(scrubbed);
  }

  return matches
    .sort((a, b) => a.index - b.index)
    .map(({ href, line: matchedLine, isImage }) => ({
      href,
      line: matchedLine,
      isImage,
    }));
}

function pushEarly(
  candidates: LinkCandidate[],
  kind: LinkEarlyKind,
  href: string,
  line: number,
  linkType: LinkCandidateType,
): void {
  candidates.push({
    href,
    line,
    linkType,
    earlyKind: kind,
  });
}

function scanReferenceLinks(
  scrubbed: string,
  lineNumber: number,
  definitions: ReadonlySet<string>,
  candidates: LinkCandidate[],
): void {
  REF_LINK_PATTERN.lastIndex = 0;
  let match = REF_LINK_PATTERN.exec(scrubbed);
  while (match) {
    const isImage = match[1] === "!";
    const text = match[2] ?? "";
    const labelRaw = match[3] ?? "";
    const label = normalizeRefLabel(labelRaw.length > 0 ? labelRaw : text);
    if (label.length > 0 && !definitions.has(label)) {
      pushEarly(
        candidates,
        isImage ? "missing-image-ref" : "missing-reference",
        labelRaw.length > 0 ? labelRaw : text,
        lineNumber,
        isImage ? "image" : "document",
      );
    }
    match = REF_LINK_PATTERN.exec(scrubbed);
  }
}

function scanBlockedSchemes(
  scrubbed: string,
  lineNumber: number,
  candidates: LinkCandidate[],
): void {
  SCHEME_DEST_PATTERN.lastIndex = 0;
  let match = SCHEME_DEST_PATTERN.exec(scrubbed);
  while (match) {
    const isImage = match[1] === "!";
    const href = (match[3] ?? "").trim();
    if (/^(javascript|vbscript|file):/i.test(href)) {
      pushEarly(
        candidates,
        "blocked-scheme",
        href,
        lineNumber,
        isImage ? "image" : "document",
      );
    } else if (/^data:/i.test(href)) {
      // Allowlist first — do not use blanket `data:` danger (safe base64 images).
      if (!SAFE_DATA_IMAGE_URL.test(href)) {
        pushEarly(
          candidates,
          "unsafe-url",
          href,
          lineNumber,
          isImage ? "image" : "document",
        );
      }
    }
    match = SCHEME_DEST_PATTERN.exec(scrubbed);
  }
}

function scanSuspiciousRemote(
  scrubbed: string,
  lineNumber: number,
  candidates: LinkCandidate[],
): void {
  INVALID_TLD_HOST.lastIndex = 0;
  let match = INVALID_TLD_HOST.exec(scrubbed);
  while (match) {
    pushEarly(
      candidates,
      "suspicious-remote",
      match[0]!,
      lineNumber,
      /!\[[^\]]*\]\(/.test(scrubbed.slice(Math.max(0, match.index - 40), match.index))
        ? "image"
        : "document",
    );
    match = INVALID_TLD_HOST.exec(scrubbed);
  }
}

/** Destinations that look like URLs/paths — filters prose like `[foo(bar)]`. */
function isUrlishDestination(dest: string): boolean {
  const trimmed = dest.trim();
  if (!trimmed) {
    return false;
  }
  if (/^(https?:\/\/|mailto:|javascript:|data:|vbscript:)/i.test(trimmed)) {
    return true;
  }
  if (/^(\.?\.?\/|\/|[A-Za-z]:[\\/])/.test(trimmed)) {
    return true;
  }
  // Relative file-ish: has an extension or known asset path segment
  if (/\.[A-Za-z0-9]{1,10}([?#].*)?$/i.test(stripAngleBrackets(trimmed))) {
    return true;
  }
  return false;
}

/**
 * Best-effort malformed inline link/image scanners (oracle items 7–12).
 * Match-scoped: a well-formed link elsewhere on the line must not suppress a bad sibling.
 */
function scanMalformedSyntax(
  scrubbed: string,
  lineNumber: number,
  candidates: LinkCandidate[],
): void {
  // Image missing `)` : `![alt](dest` with no `)` before EOL (match-scoped via `$`)
  const imgMissingParen = scrubbed.match(/!\[[^\]]*\]\([^)\n]*$/);
  if (imgMissingParen) {
    pushEarly(
      candidates,
      "image-missing-paren",
      imgMissingParen[0]!,
      lineNumber,
      "image",
    );
  }

  // Image alt missing `]` : `![alt(urlish)` — require URL-ish dest
  {
    const pattern = /!\[([^\]\n]*)\(([^)\n]+)\)/g;
    let match = pattern.exec(scrubbed);
    while (match) {
      const dest = match[2] ?? "";
      if (isUrlishDestination(dest)) {
        pushEarly(candidates, "image-missing-bracket", match[0]!, lineNumber, "image");
      }
      match = pattern.exec(scrubbed);
    }
  }

  // Link missing `)` : `[text](dest` at EOL, not preceded by `!`
  const linkMissingParen = scrubbed.match(/(?<!!)\[[^\]]+\]\([^)\n]*$/);
  if (linkMissingParen) {
    pushEarly(
      candidates,
      "link-missing-paren",
      linkMissingParen[0]!,
      lineNumber,
      "document",
    );
  }

  // Link text missing `]` : `[text(urlish)` — require URL-ish dest; ignore prose `[foo(bar)]`
  {
    const pattern = /(?<!!)\[([^\]\n]*)\(([^)\n]+)\)/g;
    let match = pattern.exec(scrubbed);
    while (match) {
      const dest = match[2] ?? "";
      if (isUrlishDestination(dest)) {
        pushEarly(
          candidates,
          "link-missing-bracket",
          match[0]!,
          lineNumber,
          "document",
        );
      }
      match = pattern.exec(scrubbed);
    }
  }

  // Unterminated title: `[text](url "title…)` / EOL with opening `"` and no closing `"`
  const unterminated = scrubbed.match(/(?<!!)\[[^\]]+\]\([^)"]+"[^"]*$/);
  if (unterminated) {
    pushEarly(
      candidates,
      "unterminated-title",
      unterminated[0]!,
      lineNumber,
      "document",
    );
  }

  // Invalid autolink with whitespace: `<https://… …>`
  const autoMatch = scrubbed.match(/<(https?:\/\/[^>\n]*\s[^>\n]*)>/i);
  if (autoMatch) {
    pushEarly(candidates, "invalid-autolink", autoMatch[0]!, lineNumber, "document");
  }
}

/**
 * Extract in-scope link candidates from markdown source.
 * Includes probe targets, undefined refs, malformed syntax, and blocked schemes.
 * Remote http(s)/mailto ignored for probing; `.invalid` may emit informational candidates.
 */
export function extractLinkCandidates(
  input: ExtractLinkCandidatesInput,
): LinkCandidate[] {
  const { text, documentPath } = input;
  const lines = text.split(/\r?\n/);
  const { prose, syntax } = markdownRegions(lines, "links");
  const headingSlugs = collectHeadingSlugs(text);
  const definitions = collectReferenceDefinitions(lines);
  const candidates: LinkCandidate[] = [];
  let inFence = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = prose.get(index) ?? lines[index]!;
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }

    const lineNumber = index + 1;
    const scrubbed = stripInlineCodeSpans(line);

    scanReferenceLinks(scrubbed, lineNumber, definitions, candidates);
    scanBlockedSchemes(scrubbed, lineNumber, candidates);
    scanSuspiciousRemote(scrubbed, lineNumber, candidates);
    const unchecked = syntax.get(index);
    if (unchecked !== undefined) scanMalformedSyntax(unchecked, lineNumber, candidates);

    for (const match of matchLinksOnLine(line, lineNumber)) {
      const classified = classifyUrl(match.href, documentPath);
      if (classified.kind === "blocked") {
        // Covered by scanBlockedSchemes (handles data: with nested `)`).
        continue;
      }
      if (
        classified.kind === "safe-external" ||
        classified.kind === "mailto" ||
        classified.kind === "remote-image"
      ) {
        continue;
      }

      if (classified.kind === "anchor") {
        const fragment = classified.href.slice(1);
        const normalized = fragment.toLowerCase();
        if (!headingSlugs.has(fragment) && !headingSlugs.has(normalized)) {
          candidates.push({
            href: match.href,
            line: lineNumber,
            linkType: "anchor",
            earlyKind: "unresolved-anchor",
          });
        }
        continue;
      }

      if (!documentPath) {
        continue;
      }

      const { pathPart } = splitHash(match.href);
      const decoded = tryDecodePath(pathPart);
      if (!decoded.ok) {
        candidates.push({
          href: match.href,
          line: lineNumber,
          linkType: match.isImage ? "image" : "document",
          earlyKind: "invalid-encoding",
        });
        continue;
      }

      if (classified.kind === "relative-md" || isMarkdownRelative(decoded.value)) {
        const resolvedPath = resolveRelativePath(documentPath, decoded.value);
        candidates.push({
          href: match.href,
          line: lineNumber,
          linkType: "document",
          resolvedPath,
        });
        continue;
      }

      if (
        match.isImage ||
        isImageRelative(decoded.value) ||
        isImageRelative(match.href)
      ) {
        if (!isImageRelative(decoded.value) && !isImageRelative(match.href)) {
          // Fall through to relative-asset handling below.
        } else {
          const resolvedPath = resolveRelativePath(documentPath, decoded.value);
          candidates.push({
            href: match.href,
            line: lineNumber,
            linkType: "image",
            resolvedPath,
          });
          continue;
        }
      }

      // Relative assets (e.g. .txt) — probe for missing-local oracle coverage.
      if (classified.kind === "relative-asset") {
        const resolvedPath = resolveRelativePath(documentPath, decoded.value);
        candidates.push({
          href: match.href,
          line: lineNumber,
          linkType: isImageRelative(decoded.value) ? "image" : "asset",
          resolvedPath,
        });
      }
    }
  }

  return candidates;
}

export function uniqueProbePaths(candidates: readonly LinkCandidate[]): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const candidate of candidates) {
    if (!candidate.resolvedPath || candidate.earlyKind) {
      continue;
    }
    if (seen.has(candidate.resolvedPath)) {
      continue;
    }
    seen.add(candidate.resolvedPath);
    paths.push(candidate.resolvedPath);
  }
  return paths;
}

export function chunkPaths(
  paths: readonly string[],
  size = MAX_PROBE_BATCH,
): string[][] {
  if (size <= 0) {
    return [paths.slice()];
  }
  const chunks: string[][] = [];
  for (let index = 0; index < paths.length; index += size) {
    chunks.push(paths.slice(index, index + size));
  }
  return chunks;
}

export interface LinkDiagnosticsWorkerInMessage {
  readonly type: "extract";
  readonly version: number;
  readonly documentId: string;
  readonly text: string;
  readonly documentPath: string | null;
}

export interface LinkDiagnosticsWorkerOutMessage {
  readonly type: "extracted" | "error";
  readonly version: number;
  readonly documentId: string;
  readonly candidates?: LinkCandidate[];
  readonly error?: string;
}

function diagnosticId(
  kind: LinkDiagnosticKind,
  href: string,
  resolvedPath: string | undefined,
  line: number,
): string {
  return `${kind}|${resolvedPath ?? href}|${line}`;
}

function toLinkDiagnostic(
  kind: LinkDiagnosticKind,
  href: string,
  line: number,
  linkType: LinkDiagnosticLinkType,
  resolvedPath?: string,
): LinkDiagnostic {
  return {
    id: diagnosticId(kind, href, resolvedPath, line),
    category: "link",
    kind,
    severity: KIND_SEVERITY[kind],
    line,
    code: `link.${kind}`,
    message: KIND_MESSAGE[kind],
    href,
    resolvedPath,
    linkType,
  };
}

/**
 * Merge extract candidates with probe results into shared link diagnostics.
 * Deduplicates by (kind, resolvedPath|href, line).
 * When `text` is provided, attaches optional {@link FixProposal} (SUITE-06).
 */
export function mergeLinkDiagnostics(
  candidates: readonly LinkCandidate[],
  probeResults: readonly PathProbeResult[],
  text?: string,
): LinkDiagnostic[] {
  const probeByPath = new Map<string, PathProbeResult>();
  for (const result of probeResults) {
    probeByPath.set(result.path, result);
  }

  const diagnostics: LinkDiagnostic[] = [];
  const seen = new Set<string>();

  const push = (diagnostic: LinkDiagnostic): void => {
    if (seen.has(diagnostic.id)) {
      return;
    }
    seen.add(diagnostic.id);
    diagnostics.push(diagnostic);
  };

  for (const candidate of candidates) {
    if (candidate.earlyKind) {
      push(
        toLinkDiagnostic(
          candidate.earlyKind,
          candidate.href,
          candidate.line,
          candidate.linkType,
        ),
      );
      continue;
    }

    if (!candidate.resolvedPath) {
      continue;
    }

    const probe = probeByPath.get(candidate.resolvedPath);
    if (!probe) {
      continue;
    }

    let kind: LinkDiagnosticKind | null = null;
    if (probe.status === "outside_scope") {
      kind = "outside-scope";
    } else if (probe.status === "missing" || probe.status === "invalid") {
      kind = "missing";
    } else if (probe.status === "exists" && probe.caseMismatch) {
      kind = "case-mismatch";
    }

    if (!kind) {
      continue;
    }

    push(
      toLinkDiagnostic(
        kind,
        candidate.href,
        candidate.line,
        candidate.linkType,
        candidate.resolvedPath,
      ),
    );
  }

  if (text === undefined) {
    return diagnostics;
  }
  return attachFixProposals(text, diagnostics) as LinkDiagnostic[];
}
