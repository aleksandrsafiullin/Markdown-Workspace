import type { Element as HastElement, Root as HastRoot } from "hast";
import type { Root as MdastRoot } from "mdast";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkGithubAlerts from "remark-github-alerts";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remarkSupersub from "remark-supersub";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";
import { sanitizeInlineStyle } from "../../../domain/export/export-css";
import {
  buildEditableProjections,
  type EditableProjection,
} from "../../../domain/preview/editable-projection";
import type { SourceLineEntry } from "../../../domain/preview/types";
import { previewSanitizeSchema } from "./sanitize-schema";

/**
 * Locked preview order (SUITE-02 / PREV-02 / PREV-03 / ADR-0004):
 * parse → GFM({ singleTilde: false }) → supersub → GitHub alerts (private prefix) →
 * frontmatter → math → remarkRehype(allowDangerousHtml + superscript/subscript
 * handlers) → stamp remark alert nodes (per-run nonce) → rehype-raw → slug →
 * KaTeX(trust:false) → source lines → strip forged mermaid surface → Mermaid
 * (trusted) → strip forged alert surface (public + unstamped private) →
 * trust nonce-stamped GitHub alerts (public chrome) → rehype-sanitize —
 * last tag/attr trust boundary before UI → strip dangerous inline CSS
 * `url(` / `image-set(` (SEC-UXFIX-03-001, layout mode keeps KaTeX) →
 * undouble remark+sanitize clobber on id/name.
 *
 * Clobber: remark-rehype and hast-util-sanitize both default to
 * `clobberPrefix: 'user-content-'`. Sanitize re-prefixes id/name only (not
 * href fragments), which broke GFM footnote navigation until undouble.
 *
 * Alert trust: WeakSet node-identity does not survive rehype-raw rebuilds; a
 * per-`processMarkdown` nonce on remark-owned nodes is the forge gate.
 *
 * W4: GFM@4 defaults singleTilde:true (H~2~O → strike). Lock false so
 * remark-supersub can own Pandoc ~sub~ / ^sup^ while ~~strike~~ stays GFM delete.
 */

type ToHastState = {
  all: (node: unknown) => HastElement["children"];
  patch: (from: unknown, to: HastElement) => void;
  applyData: (from: unknown, to: HastElement) => HastElement;
};

function createSupersubHandler(tagName: "sup" | "sub") {
  return (state: ToHastState, node: unknown): HastElement => {
    const result: HastElement = {
      type: "element",
      tagName,
      properties: {},
      children: state.all(node),
    };
    state.patch(node, result);
    return state.applyData(node, result);
  };
}

/** remark-supersub mdast → hast <sup>/<sub> (W4 handlers / passThrough lock). */
const supersubRehypeHandlers = {
  superscript: createSupersubHandler("sup"),
  subscript: createSupersubHandler("sub"),
};

const MERMAID_BLOCK_CLASS = "mermaid-block";

/** Private intermediate from remark-github-alerts; not product chrome. */
const PIPELINE_ALERT_PREFIX = "mw-pipeline-alert";
const ALERT_CLASS = "markdown-alert";
const ALERT_KINDS = new Set(["note", "tip", "important", "warning", "caution"]);
/** English titles emitted by remark-github-alerts (React owns localized titles). */
const ALERT_KIND_TITLES: Readonly<Record<string, string>> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};

function classListOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  if (value === undefined || value === null) {
    return [];
  }
  return String(value).split(/\s+/).filter(Boolean);
}

function setClassList(properties: Record<string, unknown>, next: string[]): void {
  if (next.length === 0) {
    delete properties.className;
  } else {
    properties.className = next;
  }
}

/**
 * Author HTML (via rehype-raw) must not forge MermaidBlock routing.
 * Strip inbound `mermaid-block` class + `dataMermaidSource` before the
 * pipeline's rehypeMermaidBlocks creates trusted nodes from fenced code.
 */
function rehypeStripForgedMermaidSurface() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      const properties = node.properties;
      if (!properties) {
        return;
      }
      if ("dataMermaidSource" in properties) {
        delete properties.dataMermaidSource;
      }
      // Defense in depth: raw parsers may leave kebab-case keys.
      if ("data-mermaid-source" in properties) {
        delete properties["data-mermaid-source"];
      }
      const classes = classListOf(properties.className);
      if (!classes.includes(MERMAID_BLOCK_CLASS)) {
        return;
      }
      setClassList(
        properties,
        classes.filter((value) => value !== MERMAID_BLOCK_CLASS),
      );
    });
  };
}

/** Per-run stamp; not allowlisted in sanitize — stripped after trust promote. */
const ALERT_TRUST_ATTR = "dataMwAlertTrust";
const ALERT_TRUST_ATTR_KEBAB = "data-mw-alert-trust";

function isPublicAlertClass(value: string): boolean {
  return value === ALERT_CLASS || value.startsWith(`${ALERT_CLASS}-`);
}

function isPrivateAlertClass(value: string): boolean {
  return (
    value === PIPELINE_ALERT_PREFIX || value.startsWith(`${PIPELINE_ALERT_PREFIX}-`)
  );
}

function alertClassList(properties: Record<string, unknown> | undefined): string[] {
  if (!properties) {
    return [];
  }
  const fromClassName = classListOf(properties.className);
  if (fromClassName.length > 0) {
    return fromClassName;
  }
  // mdast-util-to-hast may leave hProperties.class before normalization.
  return classListOf(properties.class);
}

function readAlertTrust(
  properties: Record<string, unknown> | undefined,
): string | undefined {
  if (!properties) {
    return undefined;
  }
  const value = properties[ALERT_TRUST_ATTR] ?? properties[ALERT_TRUST_ATTR_KEBAB];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function clearAlertTrust(properties: Record<string, unknown>): void {
  delete properties[ALERT_TRUST_ATTR];
  delete properties[ALERT_TRUST_ATTR_KEBAB];
}

function normalizeClassNameProperty(properties: Record<string, unknown>): void {
  if (properties.className === undefined && properties.class !== undefined) {
    properties.className = classListOf(properties.class);
    delete properties.class;
  }
}

function stampAlertNode(node: HastElement, trustNonce: string): void {
  const properties = node.properties ?? {};
  node.properties = properties;
  properties[ALERT_TRUST_ATTR] = trustNonce;
  normalizeClassNameProperty(properties);
}

/**
 * Stamp remark→hast alert containers (and private-class descendants such as
 * `-title`) with a per-run nonce *before* rehype-raw. Private-prefix class alone
 * is forgeable; the nonce is not guessable from HTML. Descendant stamps keep
 * title markers through rehypeStripForgedAlertSurface so trust can drop them.
 */
function rehypeStampPipelineAlerts(trustNonce: string) {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      if (node.tagName !== "div") {
        return;
      }
      const properties = node.properties ?? {};
      node.properties = properties;
      const classes = alertClassList(properties);
      if (!classes.includes(PIPELINE_ALERT_PREFIX)) {
        return;
      }
      stampAlertNode(node, trustNonce);
      visit(node, "element", (descendant) => {
        if (descendant === node) {
          return;
        }
        const descendantClasses = alertClassList(
          descendant.properties as Record<string, unknown> | undefined,
        );
        if (descendantClasses.some(isPrivateAlertClass)) {
          stampAlertNode(descendant, trustNonce);
        }
      });
    });
  };
}

/**
 * Strip public alert chrome from every node. Strip private pipeline markers
 * from unstamped (author-forged) nodes only — nonce-stamped remark nodes keep
 * private classes for rehypeTrustGithubAlerts. Drop forged/mismatched trust attrs.
 */
function rehypeStripForgedAlertSurface(trustNonce: string) {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      const properties = node.properties;
      if (!properties) {
        return;
      }
      if ("dataAlertKind" in properties) {
        delete properties.dataAlertKind;
      }
      if ("data-alert-kind" in properties) {
        delete properties["data-alert-kind"];
      }

      const stamped = readAlertTrust(properties) === trustNonce;
      if (!stamped) {
        clearAlertTrust(properties);
      }

      const classes = alertClassList(properties);
      const next = classes.filter((value) => {
        if (isPublicAlertClass(value)) {
          return false;
        }
        if (isPrivateAlertClass(value) && !stamped) {
          return false;
        }
        return true;
      });
      if (next.length !== classes.length || properties.class !== undefined) {
        setClassList(properties, next);
        delete properties.class;
      }
    });
  };
}

function plainTextOf(node: HastElement["children"][number] | HastElement): string {
  if (node.type === "text") {
    return node.value;
  }
  if (node.type !== "element") {
    return "";
  }
  return node.children.map(plainTextOf).join("");
}

function isOcticonClass(value: string): boolean {
  return value === "octicon" || value.startsWith("octicon-");
}

function elementHasOcticon(node: HastElement): boolean {
  let found = false;
  visit(node, "element", (child) => {
    if (found) {
      return;
    }
    const classes = alertClassList(
      child.properties as Record<string, unknown> | undefined,
    );
    if (classes.some(isOcticonClass)) {
      found = true;
    }
  });
  return found;
}

function isPluginAlertTitleRow(child: HastElement, kind: string): boolean {
  const titleClass = `${PIPELINE_ALERT_PREFIX}-title`;
  const childClasses = alertClassList(child.properties as Record<string, unknown>);
  if (childClasses.includes(titleClass)) {
    return true;
  }
  if (child.tagName !== "p") {
    return false;
  }
  if (elementHasOcticon(child)) {
    return true;
  }
  const expected = ALERT_KIND_TITLES[kind];
  if (!expected) {
    return false;
  }
  return plainTextOf(child).trim().toLowerCase() === expected.toLowerCase();
}

function stripOcticonChrome(node: HastElement): void {
  const nextChildren: HastElement["children"] = [];
  for (const child of node.children) {
    if (child.type === "element") {
      const classes = alertClassList(child.properties as Record<string, unknown>);
      if (classes.some(isOcticonClass)) {
        continue;
      }
      stripOcticonChrome(child);
    }
    nextChildren.push(child);
  }
  node.children = nextChildren;
}

/**
 * Promote nonce-stamped remark-github-alerts nodes to trusted public chrome and
 * drop plugin English title/icon rows — React PreviewAlert owns titles.
 */
function rehypeTrustGithubAlerts(trustNonce: string) {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      const properties = node.properties;
      if (!properties || node.tagName !== "div") {
        return;
      }
      if (readAlertTrust(properties) !== trustNonce) {
        clearAlertTrust(properties);
        return;
      }
      const classes = alertClassList(properties);
      if (!classes.includes(PIPELINE_ALERT_PREFIX)) {
        clearAlertTrust(properties);
        return;
      }
      const kindClass = classes.find((value) =>
        value.startsWith(`${PIPELINE_ALERT_PREFIX}-`),
      );
      const kind = kindClass?.slice(`${PIPELINE_ALERT_PREFIX}-`.length).toLowerCase();
      if (!kind || !ALERT_KINDS.has(kind)) {
        clearAlertTrust(properties);
        return;
      }

      let droppedTitle = false;
      node.children = node.children.filter((child) => {
        if (child.type !== "element") {
          return true;
        }
        if (!droppedTitle && isPluginAlertTitleRow(child, kind)) {
          droppedTitle = true;
          return false;
        }
        return true;
      });

      for (const child of node.children) {
        if (child.type === "element") {
          stripOcticonChrome(child);
        }
      }

      clearAlertTrust(properties);
      properties.dataAlertKind = kind;
      setClassList(properties, [
        ALERT_CLASS,
        `${ALERT_CLASS}--${kind}`,
        ...classes.filter((value) => !isPrivateAlertClass(value)),
      ]);
      delete properties.class;
    });
  };
}

export interface PipelineOptions {
  readonly showFrontMatter: boolean;
}

export interface PipelineResult {
  readonly hast: HastRoot;
  readonly editableBlocks: readonly EditableProjection[];
  readonly markdown: string;
  readonly frontMatter: string | null;
  readonly sourceMap: readonly SourceLineEntry[];
}

function remarkStripFrontmatter(show: boolean) {
  return (tree: MdastRoot) => {
    if (show) {
      return;
    }
    visit(tree, "yaml", (_node, index, parent) => {
      if (parent && typeof index === "number") {
        parent.children.splice(index, 1);
      }
    });
  };
}

function rehypeSourceLines() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      const line = node.position?.start?.line;
      if (line) {
        node.properties = node.properties ?? {};
        node.properties.dataSourceLine = String(line);
      }
    });
  };
}

function rehypeMermaidBlocks() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node, index, parent) => {
      if (node.tagName !== "pre" || !parent || typeof index !== "number") {
        return;
      }
      const code = node.children.find(
        (child) => child.type === "element" && child.tagName === "code",
      );
      if (!code || code.type !== "element") {
        return;
      }
      const className = code.properties?.className;
      const classes = Array.isArray(className)
        ? className.map(String)
        : className
          ? [String(className)]
          : [];
      if (!classes.some((value) => value === "language-mermaid")) {
        return;
      }
      const text = code.children
        .filter((child) => child.type === "text")
        .map((child) => child.value)
        .join("");
      parent.children[index] = {
        type: "element",
        tagName: "div",
        properties: {
          className: [MERMAID_BLOCK_CLASS],
          dataMermaidSource: text,
          dataSourceLine: node.properties?.dataSourceLine,
        },
        children: [],
      };
    });
  };
}

/**
 * remark-rehype already prefixes footnote/heading clobber ids with
 * `user-content-`; hast-util-sanitize then prefixes id/name again. Strip one
 * doubled prefix so `#user-content-fn-1` hrefs match definition ids. Keep
 * sanitize's clobberPrefix so author HTML ids still get a single prefix.
 */
const CLOBBER_PREFIX = "user-content-";
const DOUBLED_CLOBBER_PREFIX = `${CLOBBER_PREFIX}${CLOBBER_PREFIX}`;

function undoubleClobberValue(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith(DOUBLED_CLOBBER_PREFIX)) {
    return undefined;
  }
  return value.slice(CLOBBER_PREFIX.length);
}

function rehypeUndoubleClobberPrefix() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      const properties = node.properties;
      if (!properties) {
        return;
      }
      const nextId = undoubleClobberValue(properties.id);
      if (nextId !== undefined) {
        properties.id = nextId;
      }
      const nextName = undoubleClobberValue(properties.name);
      if (nextName !== undefined) {
        properties.name = nextName;
      }
    });
  };
}

/**
 * Post-sanitize: drop `url(` / `image-set(` (and other dangerous CSS) from
 * inline styles so author HTML cannot fetch via `span[style]` now that WebView
 * CSP allows `img-src https:` (SEC-UXFIX-03-001). Layout mode keeps KaTeX
 * geometry (`height`, `vertical-align`, …).
 */
function rehypeSanitizeInlineStyles() {
  return (tree: HastRoot) => {
    visit(tree, "element", (node) => {
      const properties = node.properties;
      if (!properties) {
        return;
      }
      const style = properties.style;
      if (typeof style !== "string") {
        return;
      }
      const cleaned = sanitizeInlineStyle(style, "layout");
      if (cleaned.length > 0) {
        properties.style = cleaned;
      } else {
        delete properties.style;
      }
    });
  };
}

function buildSourceMap(tree: HastRoot): SourceLineEntry[] {
  const entries: SourceLineEntry[] = [];
  visit(tree, "element", (node) => {
    const line = node.properties?.dataSourceLine;
    const id = node.properties?.id;
    if (line && id && typeof id === "string") {
      entries.push({ line: Number(line), elementId: id });
    }
  });
  return entries;
}

function extractFrontMatter(markdown: string): string | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  return match?.[1]?.trim() ?? null;
}

/** Preserve parser positions around KaTeX's replacement nodes for protected inline editing. */
function rehypePreserveEditableMath(blocks: () => readonly EditableProjection[]) {
  return (tree: HastRoot) => {
    visit(tree, "element", (node, index, parent) => {
      if (
        !parent ||
        typeof index !== "number" ||
        node.tagName !== "code" ||
        !classListOf(node.properties.className).includes("math-inline")
      )
        return;
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (
        !blocks().some((block) =>
          block.characters.some(
            (char) => char.protected && char.from === start && char.to === end,
          ),
        )
      )
        return;
      parent.children[index] = {
        type: "element",
        tagName: "span",
        properties: {},
        position: node.position,
        children: [node],
      };
      return SKIP;
    });
  };
}

export async function processMarkdown(
  markdown: string,
  options: PipelineOptions,
): Promise<PipelineResult> {
  /** Remark-owned alert stamp for this run — not forgeable without guessing. */
  const alertTrustNonce = `mw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

  let editableBlocks: readonly EditableProjection[] = [];
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm, { singleTilde: false })
    .use(remarkSupersub)
    .use(remarkGithubAlerts, { classPrefix: PIPELINE_ALERT_PREFIX })
    .use(remarkFrontmatter, ["yaml", "toml"])
    .use(() => remarkStripFrontmatter(options.showFrontMatter))
    .use(remarkMath)
    .use(remarkRehype, {
      allowDangerousHtml: true,
      // Custom mdast types from remark-supersub are outside core MdastNodes.
      handlers: supersubRehypeHandlers,
      passThrough: ["superscript", "subscript"],
    } as never)
    .use(() => rehypeStampPipelineAlerts(alertTrustNonce))
    .use(rehypeRaw)
    .use(rehypeSlug)
    .use(() => rehypePreserveEditableMath(() => editableBlocks))
    .use(rehypeKatex, { trust: false })
    .use(rehypeSourceLines)
    .use(rehypeStripForgedMermaidSurface)
    .use(rehypeMermaidBlocks)
    .use(() => rehypeStripForgedAlertSurface(alertTrustNonce))
    .use(() => rehypeTrustGithubAlerts(alertTrustNonce))
    .use(rehypeSanitize, previewSanitizeSchema)
    .use(rehypeSanitizeInlineStyles)
    .use(rehypeUndoubleClobberPrefix);

  const tree = processor.parse(markdown);
  editableBlocks = buildEditableProjections(tree as MdastRoot, markdown);
  const hast = (await processor.run(tree)) as HastRoot;
  const sourceMap = buildSourceMap(hast);

  return {
    hast,
    editableBlocks,
    markdown,
    frontMatter: extractFrontMatter(markdown),
    sourceMap,
  };
}
