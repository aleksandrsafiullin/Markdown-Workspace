/**
 * Read already-rendered Mermaid SVG from the preview DOM.
 * Standalone leave (clipboard/disk) must use the dedicated strict
 * `sanitizeStandaloneSvg` contract. Preview markup is never a valid fallback.
 */

export const MERMAID_DIAGRAM_SELECTOR = ".mermaid-block__diagram svg";

/**
 * Serialize an SVG element to markup suitable for rasterization / export callers.
 * Prefers XMLSerializer; falls back to outerHTML.
 */
export function serializeSvgElement(svg: SVGSVGElement): string {
  try {
    if (typeof XMLSerializer !== "undefined") {
      const serialized = new XMLSerializer().serializeToString(svg);
      if (serialized.trim().length > 0) {
        return serialized;
      }
    }
  } catch {
    // fall through
  }
  return svg.outerHTML;
}

/**
 * Stamp concrete CSS-pixel width/height from the live element so saved SVG is
 * not left at percentage/`auto` sizes that rasterizers treat as ~300×150.
 */
export function stampSvgIntrinsicSize(svgMarkup: string, svgEl: SVGSVGElement): string {
  let width = 0;
  let height = 0;
  try {
    const rect = svgEl.getBoundingClientRect();
    width = Math.round(rect.width);
    height = Math.round(rect.height);
  } catch {
    // ignore
  }
  if (width <= 0 || height <= 0) {
    const attrW = Number.parseFloat(svgEl.getAttribute("width") ?? "");
    const attrH = Number.parseFloat(svgEl.getAttribute("height") ?? "");
    if (Number.isFinite(attrW) && attrW > 0) {
      width = Math.round(attrW);
    }
    if (Number.isFinite(attrH) && attrH > 0) {
      height = Math.round(attrH);
    }
  }
  if (width <= 0 || height <= 0) {
    return svgMarkup;
  }

  return svgMarkup.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let next = attrs
      .replace(/\swidth\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, "")
      .replace(/\sheight\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, "");
    next = `${next} width="${width}" height="${height}"`;
    return `<svg${next}>`;
  });
}

function findMermaidSvg(
  host: ParentNode | Element | null | undefined,
): SVGSVGElement | null {
  if (!host || typeof (host as ParentNode).querySelector !== "function") {
    return null;
  }
  const svg = (host as ParentNode).querySelector(MERMAID_DIAGRAM_SELECTOR);
  if (svg instanceof SVGSVGElement) {
    return svg;
  }
  if (host instanceof SVGSVGElement) {
    return host;
  }
  const nested = (host as ParentNode).querySelector("svg");
  return nested instanceof SVGSVGElement ? nested : null;
}

/**
 * Extract the first SVG under a Mermaid diagram host (or any ancestor containing one).
 * Returns `null` when no SVG is present or markup is empty.
 */
export function extractMermaidSvgMarkup(
  host: ParentNode | Element | null | undefined,
): string | null {
  const svg = findMermaidSvg(host);
  if (!svg) {
    return null;
  }
  const markup = serializeSvgElement(svg).trim();
  return markup.length > 0 ? markup : null;
}

/**
 * Serialize Mermaid SVG for clipboard/disk leave: stamp rendered size.
 * Caller must run the dedicated `sanitizeStandaloneSvg` contract.
 */
export function extractMermaidSvgForLeave(
  host: ParentNode | Element | null | undefined,
): string | null {
  const svg = findMermaidSvg(host);
  if (!svg) {
    return null;
  }
  const raw = serializeSvgElement(svg).trim();
  if (raw.length === 0) {
    return null;
  }
  return stampSvgIntrinsicSize(raw, svg);
}
