/**
 * Mermaid pre-rendering for standalone HTML export (P8-01 / D13).
 */

import type { Element } from "hast";
import { renderMermaidSecurely } from "../../infrastructure/mermaid/secure-mermaid-render";
import { sanitizeStandaloneSvg } from "./svg-sanitize";
import { domElementToHast } from "./shiki-export";

let renderCounter = 0;

export async function renderMermaidForExport(source: string): Promise<string | null> {
  const trimmed = source.trim();
  if (trimmed.length === 0) {
    return null;
  }
  renderCounter += 1;
  const rendered = await renderMermaidSecurely(
    `mw-export-mermaid-${renderCounter}`,
    trimmed,
    "default",
  );
  if (!rendered) {
    return null;
  }
  return sanitizeStandaloneSvg(rendered.svg);
}

/** Render Mermaid to a sanitized hast SVG element (or null on failure). */
export async function renderMermaidElementForExport(
  source: string,
): Promise<Element | null> {
  const svg = await renderMermaidForExport(source);
  if (!svg || typeof DOMParser === "undefined") {
    return null;
  }
  try {
    const document = new DOMParser().parseFromString(svg, "image/svg+xml");
    if (document.getElementsByTagName("parsererror").length > 0) {
      return null;
    }
    const root = document.documentElement;
    if (!root || root.tagName.toLowerCase() !== "svg") {
      return null;
    }
    return domElementToHast(root);
  } catch {
    return null;
  }
}
