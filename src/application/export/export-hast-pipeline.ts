/**
 * Post-sanitize HAST transforms for standalone HTML export (P8-01 / D12).
 *
 * Locked order: `processMarkdown` (which already runs `rehype-sanitize` with
 * `previewSanitizeSchema`) → these transforms → `hast-util-to-html`.
 *
 * `previewSanitizeSchema` is **not** re-run afterwards: its `src` protocol list is
 * `http`/`https` only and would strip the legitimate portable `data:` embeds produced
 * here. Instead every `img[src]` this pass writes is restricted to an authorized
 * `data:image/(png|jpeg|gif|webp)` payload, a relative linked path, or an allowed
 * remote `http(s)` URL, and every surviving inline `style` is re-sanitized.
 */

import type { Element, ElementContent, Root, RootContent } from "hast";
import {
  planExportAssets,
  type ExportAssetCopy,
  type ExportImageAction,
  type ExportImageCandidate,
} from "../../domain/export/asset-plan";
import {
  MAX_EXPORT_ASSET_BYTES,
  MAX_PORTABLE_TOTAL_BYTES,
  type ExportRemoteImageSchemes,
  type ExportWarningCode,
  type HtmlExportOptions,
} from "../../domain/export/export-options";
import { sanitizeInlineStyle } from "../../domain/export/export-css";
import type { RemoteImagePolicy } from "../../domain/settings/app-settings-v1";

/** Only these payload types may be inlined by portable mode. */
const ALLOWED_EMBED_DATA_URL =
  /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/;

const EDITOR_ONLY_PROPERTIES = [
  "dataSourceLine",
  "dataMermaidSource",
  "dataAssetPath",
  "dataRemoteBlocked",
] as const;

export interface ExportAssetBytes {
  readonly dataUrl: string;
  readonly byteLength: number;
}

export interface ExportHastLabels {
  /** Accessible placeholder text for omitted images. */
  readonly imageOmitted: string;
  /** Heading text for a failed Mermaid diagram. */
  readonly mermaidFailed: string;
}

export interface ExportHastDeps {
  readonly highlightCode: (
    code: string,
    language: string,
    theme: "light" | "dark",
  ) => Promise<Element | null>;
  readonly renderMermaid: (source: string) => Promise<Element | null>;
  readonly readAsset: (absolutePath: string) => Promise<ExportAssetBytes | null>;
  /**
   * Authorize/canonicalize a local asset path. Return null when PathAuth fails so
   * linked mode can omit + warn instead of hard-failing the whole export.
   */
  readonly resolveAssetPath: (absolutePath: string) => Promise<string | null>;
  readonly labels: ExportHastLabels;
}

export interface ExportHastInput {
  readonly hast: Root;
  readonly options: HtmlExportOptions;
  readonly documentPath: string | null;
  readonly remoteImagePolicy: RemoteImagePolicy;
  readonly htmlStem: string;
  readonly codeTheme: "light" | "dark";
}

export interface ExportHastResult {
  readonly hast: Root;
  readonly copies: readonly ExportAssetCopy[];
  readonly warnings: readonly ExportWarningCode[];
  /**
   * Remote image schemes actually written into the document. The CSP `img-src` is built
   * from this, so a portable / linked / omit export never advertises network sources
   * (SEC-P8-01-008).
   */
  readonly remoteImages: ExportRemoteImageSchemes;
}

interface Located<T> {
  readonly node: T;
  readonly parent: Root | Element;
}

function isElement(node: RootContent | ElementContent): node is Element {
  return node.type === "element";
}

function classListOf(node: Element): string[] {
  const value = node.properties?.className;
  if (Array.isArray(value)) {
    return value.map(String);
  }
  if (value == null) {
    return [];
  }
  return String(value).split(/\s+/).filter(Boolean);
}

function textContentOf(node: Element): string {
  let out = "";
  for (const child of node.children) {
    if (child.type === "text") {
      out += child.value;
    } else if (child.type === "element") {
      out += textContentOf(child);
    }
  }
  return out;
}

function replaceChild(
  parent: Root | Element,
  target: RootContent | ElementContent,
  replacement: RootContent | ElementContent,
): void {
  const index = (parent.children as Array<RootContent | ElementContent>).indexOf(
    target,
  );
  if (index >= 0) {
    (parent.children as Array<RootContent | ElementContent>)[index] = replacement;
  }
}

function omittedImagePlaceholder(alt: string, label: string): Element {
  return {
    type: "element",
    tagName: "span",
    properties: {
      className: ["mw-export-image-omitted"],
      role: "img",
      "aria-label": alt.length > 0 ? alt : label,
    },
    children: [{ type: "text", value: label }],
  };
}

function mermaidFallback(source: string, label: string): Element {
  return {
    type: "element",
    tagName: "pre",
    properties: { className: ["mermaid-block", "mermaid-fallback"] },
    children: [
      {
        type: "element",
        tagName: "code",
        properties: {},
        children: [{ type: "text", value: `${label}\n${source}` }],
      },
    ],
  };
}

function languageOf(code: Element): string {
  for (const className of classListOf(code)) {
    if (className.startsWith("language-")) {
      return className.slice("language-".length);
    }
  }
  return "text";
}

function collectDescendants(node: Element, into: Set<Element>): void {
  into.add(node);
  for (const child of node.children) {
    if (isElement(child)) {
      collectDescendants(child, into);
    }
  }
}

interface Collected {
  readonly images: Array<Located<Element>>;
  readonly codeBlocks: Array<Located<Element>>;
  readonly mermaid: Array<Located<Element>>;
}

function collect(root: Root): Collected {
  const images: Array<Located<Element>> = [];
  const codeBlocks: Array<Located<Element>> = [];
  const mermaid: Array<Located<Element>> = [];

  const walk = (parent: Root | Element): void => {
    for (const child of [...parent.children]) {
      if (!isElement(child)) {
        continue;
      }
      if (child.tagName === "img") {
        images.push({ node: child, parent });
        continue;
      }
      if (typeof child.properties?.dataMermaidSource === "string") {
        mermaid.push({ node: child, parent });
        continue;
      }
      if (child.tagName === "pre") {
        const code = child.children.find(
          (candidate): candidate is Element =>
            isElement(candidate) && candidate.tagName === "code",
        );
        if (code) {
          codeBlocks.push({ node: child, parent });
          continue;
        }
      }
      walk(child);
    }
  };

  walk(root);
  return { images, codeBlocks, mermaid };
}

function stripEditorOnlyProperties(root: Root): void {
  const walk = (parent: Root | Element): void => {
    for (const child of parent.children) {
      if (!isElement(child)) {
        continue;
      }
      if (child.properties) {
        for (const key of EDITOR_ONLY_PROPERTIES) {
          delete child.properties[key];
        }
      }
      walk(child);
    }
  };
  walk(root);
}

function sanitizeStyles(root: Root, codeScoped: ReadonlySet<Element>): void {
  const walk = (parent: Root | Element): void => {
    for (const child of parent.children) {
      if (!isElement(child)) {
        continue;
      }
      const style = child.properties?.style;
      if (typeof style === "string" && child.properties) {
        const cleaned = sanitizeInlineStyle(
          style,
          codeScoped.has(child) ? "code" : "layout",
        );
        if (cleaned.length > 0) {
          child.properties.style = cleaned;
        } else {
          delete child.properties.style;
        }
      }
      walk(child);
    }
  };
  walk(root);
}

interface AppliedImageActions {
  readonly copies: ExportAssetCopy[];
  readonly remoteImages: ExportRemoteImageSchemes;
}

async function applyImageActions(
  images: ReadonlyArray<Located<Element>>,
  actions: readonly ExportImageAction[],
  deps: ExportHastDeps,
  warnings: Set<ExportWarningCode>,
): Promise<AppliedImageActions> {
  const byId = new Map(images.map((entry, index) => [String(index), entry]));
  let embeddedTotal = 0;
  let keepsHttps = false;
  let keepsHttp = false;
  const copies: ExportAssetCopy[] = [];
  /** Deduplicate identical authorized sources → one copy plan entry. */
  const copyBySource = new Map<string, string>();

  for (const action of actions) {
    const located = byId.get(action.id);
    if (!located) {
      continue;
    }
    const properties = located.node.properties ?? {};
    const alt = typeof properties.alt === "string" ? properties.alt : "";

    const omit = (warning: ExportWarningCode | null): void => {
      if (warning) {
        warnings.add(warning);
      }
      replaceChild(
        located.parent,
        located.node,
        omittedImagePlaceholder(alt, deps.labels.imageOmitted),
      );
    };

    if (action.kind === "omit") {
      omit(action.warning);
      continue;
    }
    if (action.kind === "keep-remote") {
      if (/^https:/i.test(action.src)) {
        keepsHttps = true;
      } else if (/^http:/i.test(action.src)) {
        keepsHttp = true;
      }
      properties.src = action.src;
      located.node.properties = properties;
      continue;
    }
    if (action.kind === "link-local") {
      const authorized = await deps.resolveAssetPath(action.sourcePath);
      if (!authorized) {
        omit("imageOmittedUnauthorized");
        continue;
      }
      const existing = copyBySource.get(authorized);
      const relativeDest = existing ?? action.relativeDest;
      if (!existing) {
        copyBySource.set(authorized, relativeDest);
        copies.push({ sourcePath: authorized, relativeDest });
      }
      properties.src = relativeDest;
      located.node.properties = properties;
      continue;
    }

    const authorized = await deps.resolveAssetPath(action.sourcePath);
    if (!authorized) {
      omit("imageOmittedUnauthorized");
      continue;
    }
    const asset = await deps.readAsset(authorized);
    if (!asset) {
      omit("imageOmittedUnauthorized");
      continue;
    }
    if (asset.byteLength > MAX_EXPORT_ASSET_BYTES) {
      omit("imageOmittedTooLarge");
      continue;
    }
    if (!ALLOWED_EMBED_DATA_URL.test(asset.dataUrl)) {
      omit("imageOmittedUnsupportedType");
      continue;
    }
    if (embeddedTotal + asset.byteLength > MAX_PORTABLE_TOTAL_BYTES) {
      omit("imageOmittedBudgetExceeded");
      continue;
    }
    embeddedTotal += asset.byteLength;
    properties.src = asset.dataUrl;
    located.node.properties = properties;
  }

  return { copies, remoteImages: { https: keepsHttps, http: keepsHttp } };
}

export async function applyExportHastTransforms(
  input: ExportHastInput,
  deps: ExportHastDeps,
): Promise<ExportHastResult> {
  const warnings = new Set<ExportWarningCode>();
  const root = input.hast;
  const { images, codeBlocks, mermaid } = collect(root);

  // Mermaid → hardened SVG (or escaped source); never a script.
  for (const located of mermaid) {
    const source = String(located.node.properties?.dataMermaidSource ?? "");
    const svg = await deps.renderMermaid(source);
    if (svg) {
      replaceChild(located.parent, located.node, {
        type: "element",
        tagName: "div",
        properties: { className: ["mermaid-block"] },
        children: [svg],
      });
    } else {
      warnings.add("mermaidRenderFailed");
      replaceChild(
        located.parent,
        located.node,
        mermaidFallback(source, deps.labels.mermaidFailed),
      );
    }
  }

  // Shiki highlighting; remaining inline styles pass the narrow code allowlist below.
  const codeScoped = new Set<Element>();
  for (const located of codeBlocks) {
    const code = located.node.children.find(
      (candidate): candidate is Element =>
        isElement(candidate) && candidate.tagName === "code",
    );
    if (!code) {
      continue;
    }
    const highlighted = await deps.highlightCode(
      textContentOf(code),
      languageOf(code),
      input.codeTheme,
    );
    if (!highlighted) {
      warnings.add("codeHighlightUnavailable");
      collectDescendants(located.node, codeScoped);
      continue;
    }
    if (highlighted.properties) {
      delete highlighted.properties.tabIndex;
      delete highlighted.properties.tabindex;
    }
    collectDescendants(highlighted, codeScoped);
    replaceChild(located.parent, located.node, highlighted);
  }

  const plan = planExportAssets({
    candidates: images.map<ExportImageCandidate>((entry, index) => ({
      id: String(index),
      src:
        typeof entry.node.properties?.src === "string" ? entry.node.properties.src : "",
    })),
    assetMode: input.options.assetMode,
    documentPath: input.documentPath,
    remoteImagePolicy: input.remoteImagePolicy,
    htmlStem: input.htmlStem,
  });
  for (const warning of plan.warnings) {
    warnings.add(warning);
  }

  const applied = await applyImageActions(images, plan.actions, deps, warnings);

  stripEditorOnlyProperties(root);
  sanitizeStyles(root, codeScoped);

  return {
    hast: root,
    copies: applied.copies,
    warnings: [...warnings],
    remoteImages: applied.remoteImages,
  };
}
