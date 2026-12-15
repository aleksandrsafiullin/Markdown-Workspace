import type { Element, ElementContent, Properties, Root } from "hast";
import { createHighlighter, type Highlighter } from "shiki";
import { sanitizeInlineStyle } from "../../domain/export/export-css";

let highlighterPromise: Promise<Highlighter> | null = null;

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: ["github-light", "github-dark"],
      langs: [
        "text",
        "javascript",
        "typescript",
        "rust",
        "json",
        "markdown",
        "bash",
        "html",
        "css",
        "python",
        "yaml",
        "toml",
        "xml",
        "sql",
      ],
    });
  }
  return highlighterPromise;
}

function sanitizeHastStyles(node: Element, mode: "code" | "layout"): void {
  const style = node.properties?.style;
  if (typeof style === "string" && node.properties) {
    const cleaned = sanitizeInlineStyle(style, mode);
    if (cleaned) {
      node.properties.style = cleaned;
    } else {
      delete node.properties.style;
    }
  }
  for (const child of node.children) {
    if (child.type === "element") {
      sanitizeHastStyles(child, mode);
    }
  }
}

/**
 * Highlight fenced code to a hast Element. Inline styles pass the code allowlist.
 */
export async function highlightCodeElementForExport(
  code: string,
  language: string,
  theme: "light" | "dark",
): Promise<Element | null> {
  try {
    const highlighter = await getHighlighter();
    const loaded = highlighter.getLoadedLanguages();
    const lang = loaded.includes(language as (typeof loaded)[number])
      ? language
      : "text";
    const shikiTheme = theme === "dark" ? "github-dark" : "github-light";
    const root = highlighter.codeToHast(code, { lang, theme: shikiTheme }) as Root;
    const element = root.children.find(
      (child): child is Element => child.type === "element",
    );
    if (!element) {
      return null;
    }
    sanitizeHastStyles(element, "code");
    return element;
  } catch {
    return null;
  }
}

/** String HTML path kept for security fixture tests. */
export async function highlightCodeForExport(
  code: string,
  language: string,
  dark: boolean,
): Promise<string> {
  const element = await highlightCodeElementForExport(
    code,
    language,
    dark ? "dark" : "light",
  );
  if (!element) {
    return `<pre class="shiki"><code>${escapeText(code)}</code></pre>`;
  }
  const { toHtml } = await import("hast-util-to-html");
  return toHtml(element);
}

export function enforceShikiStylePolicy(html: string): string {
  return html.replace(
    /\sstyle=(["'])([\s\S]*?)\1/gi,
    (_m, quote: string, style: string) => {
      const sanitized = sanitizeInlineStyle(style, "code");
      if (!sanitized) {
        return "";
      }
      return ` style=${quote}${sanitized}${quote}`;
    },
  );
}

function escapeText(code: string): string {
  return code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function propertiesFromDom(element: globalThis.Element): Properties {
  const properties: Properties = {};
  for (const attribute of element.attributes) {
    const name = attribute.name;
    if (name === "class") {
      properties.className = attribute.value.split(/\s+/).filter(Boolean);
    } else if (name === "style") {
      properties.style = attribute.value;
    } else {
      properties[name] = attribute.value;
    }
  }
  return properties;
}

export function domElementToHast(element: globalThis.Element): Element {
  const children: ElementContent[] = [];
  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      children.push({ type: "text", value: child.textContent ?? "" });
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      children.push(domElementToHast(child as globalThis.Element));
    }
  }
  return {
    type: "element",
    tagName: element.tagName.toLowerCase(),
    properties: propertiesFromDom(element),
    children,
  };
}
