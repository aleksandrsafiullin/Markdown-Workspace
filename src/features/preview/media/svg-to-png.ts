/**
 * Rasterize SVG markup to a PNG Blob via canvas.
 * PNG MAY use preview-sanitized SVG (FO labels). Bound max/min edge + blob size.
 */

/** Default max canvas edge length (px). */
export const SVG_TO_PNG_MAX_EDGE = 8192;

/**
 * Default minimum longest edge for clipboard/export raster.
 * Mermaid intrinsic SVG is often ~300–700 CSS px — without upscale Paste looks like trash.
 */
export const SVG_TO_PNG_MIN_EDGE = 2048;

/** Default max PNG blob size — mirrors asset ceiling. */
export const SVG_TO_PNG_MAX_BLOB_BYTES = 16 * 1024 * 1024;

export type SvgToPngFailureKind = "empty" | "oversized" | "canvasFailed";

export type SvgToPngResult =
  | { readonly ok: true; readonly blob: Blob }
  | { readonly ok: false; readonly kind: SvgToPngFailureKind };

export interface SvgToPngOptions {
  /** Max width or height after scale (default {@link SVG_TO_PNG_MAX_EDGE}). */
  readonly maxEdge?: number;
  /**
   * Upscale so the longest edge is at least this many px (default 0 = off).
   * Clipboard copy should pass {@link SVG_TO_PNG_MIN_EDGE}.
   */
  readonly minEdge?: number;
  /** Reject PNG blobs larger than this (default {@link SVG_TO_PNG_MAX_BLOB_BYTES}). */
  readonly maxBlobBytes?: number;
  /** Device-pixel scale factor applied before min/max edge clamp (default 1). */
  readonly scale?: number;
  /** Background fill; default transparent (omit fill). */
  readonly background?: string;
}

function parseSvgDimension(svg: string, attr: "width" | "height"): number | null {
  const re = new RegExp(`\\b${attr}\\s*=\\s*["']?([\\d.]+)`, "i");
  const match = re.exec(svg);
  if (!match) {
    return null;
  }
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function parseViewBox(svg: string): { width: number; height: number } | null {
  const match =
    /\bviewBox\s*=\s*["']?\s*([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(svg);
  if (!match) {
    return null;
  }
  const width = Number(match[3]);
  const height = Number(match[4]);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return { width, height };
}

function resolveSvgSize(svg: string): { width: number; height: number } {
  const width = parseSvgDimension(svg, "width");
  const height = parseSvgDimension(svg, "height");
  if (width && height) {
    return { width, height };
  }
  const box = parseViewBox(svg);
  if (box) {
    return box;
  }
  return { width: width ?? 300, height: height ?? 150 };
}

function ensureSvgRootXmlns(svg: string): string {
  if (/\sxmlns\s*=/.test(svg)) {
    return svg;
  }
  return svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve(image);
    };
    image.onerror = () => {
      reject(new Error("image load failed"));
    };
    image.src = url;
  });
}

function computeCanvasSize(
  intrinsic: { width: number; height: number },
  scale: number,
  minEdge: number,
  maxEdge: number,
): { width: number; height: number } | null {
  let width = intrinsic.width * scale;
  let height = intrinsic.height * scale;

  let longest = Math.max(width, height);
  if (minEdge > 0 && longest > 0 && longest < minEdge) {
    const factor = minEdge / longest;
    width *= factor;
    height *= factor;
    longest = Math.max(width, height);
  }
  if (longest > maxEdge) {
    const factor = maxEdge / longest;
    width *= factor;
    height *= factor;
  }

  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));

  if (width > maxEdge || height > maxEdge) {
    return null;
  }
  return { width, height };
}

async function canvasToPngBlob(
  image: HTMLImageElement,
  width: number,
  height: number,
  background: string | undefined,
  maxBlobBytes: number,
): Promise<SvgToPngResult> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { ok: false, kind: "canvasFailed" };
  }
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(image, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => {
      resolve(result);
    }, "image/png");
  });

  if (!blob || blob.size === 0) {
    return { ok: false, kind: "canvasFailed" };
  }
  if (blob.size > maxBlobBytes) {
    return { ok: false, kind: "oversized" };
  }
  if (blob.type === "image/png") {
    return { ok: true, blob };
  }
  return {
    ok: true,
    blob: new Blob([await blob.arrayBuffer()], { type: "image/png" }),
  };
}

/**
 * Convert an SVG string to an `image/png` Blob.
 * Tries blob: URL first, then data: URL (more reliable for Mermaid FO SVGs in WKWebView).
 */
export async function svgToPngBlob(
  svg: string,
  opts: SvgToPngOptions = {},
): Promise<SvgToPngResult> {
  const trimmed = ensureSvgRootXmlns(svg.trim());
  if (trimmed.length === 0 || !trimmed.startsWith("<")) {
    return { ok: false, kind: "empty" };
  }

  const maxEdge = opts.maxEdge ?? SVG_TO_PNG_MAX_EDGE;
  const minEdge = opts.minEdge ?? 0;
  const maxBlobBytes = opts.maxBlobBytes ?? SVG_TO_PNG_MAX_BLOB_BYTES;
  const scale = opts.scale ?? 1;

  if (
    !Number.isFinite(maxEdge) ||
    maxEdge <= 0 ||
    !Number.isFinite(minEdge) ||
    minEdge < 0 ||
    !Number.isFinite(scale) ||
    scale <= 0 ||
    !Number.isFinite(maxBlobBytes) ||
    maxBlobBytes <= 0
  ) {
    return { ok: false, kind: "oversized" };
  }

  const size = computeCanvasSize(resolveSvgSize(trimmed), scale, minEdge, maxEdge);
  if (!size) {
    return { ok: false, kind: "oversized" };
  }

  const svgBlob = new Blob([trimmed], { type: "image/svg+xml;charset=utf-8" });
  const blobUrl = URL.createObjectURL(svgBlob);
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;

  try {
    let image: HTMLImageElement;
    try {
      image = await loadImage(blobUrl);
    } catch {
      // WKWebView / Mermaid FO often fails blob: loads — data: is more reliable.
      image = await loadImage(dataUrl);
    }
    return await canvasToPngBlob(
      image,
      size.width,
      size.height,
      opts.background,
      maxBlobBytes,
    );
  } catch {
    // Last resort: lower quality without minEdge (still better than hard fail).
    if (minEdge > 0) {
      return svgToPngBlob(trimmed, { ...opts, minEdge: 0 });
    }
    return { ok: false, kind: "canvasFailed" };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
