/**
 * Resolve leave-path bytes for PreviewImage copy/save (MEDIA-03).
 * Linked SVG → PNG-only leave (W1); never emit unsanitized SVG.
 */

import type { PreviewMediaKind } from "../../../application/ports/preview-media-write-port";
import { svgToPngBlob, SVG_TO_PNG_MAX_BLOB_BYTES } from "./svg-to-png";

export const PREVIEW_IMAGE_MAX_BYTES = SVG_TO_PNG_MAX_BLOB_BYTES;

export interface PreviewImageLeaveBytes {
  readonly blob: Blob;
  readonly mediaKind: PreviewMediaKind;
  readonly defaultName: string;
}

export type PreviewImageLeaveFailure =
  "invalid" | "oversized" | "unsupported" | "canvasFailed";

export type PreviewImageLeaveResult =
  | { readonly ok: true; readonly value: PreviewImageLeaveBytes }
  | { readonly ok: false; readonly kind: PreviewImageLeaveFailure };

const DATA_URL_RE = /^data:(image\/[a-z0-9.+-]+)(?:;charset=[^;,]+)?;(base64),(.+)$/i;

const RASTER_MIME_TO_KIND: Readonly<Record<string, PreviewMediaKind>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

function extensionFor(kind: PreviewMediaKind): string {
  return kind;
}

/** Sanitize a URL/path basename into a safe default filename stem. */
export function sanitizeBasename(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "image";
  }
  const noQuery = trimmed.split(/[?#]/)[0] ?? trimmed;
  const slash = Math.max(noQuery.lastIndexOf("/"), noQuery.lastIndexOf("\\"));
  let base = slash >= 0 ? noQuery.slice(slash + 1) : noQuery;
  try {
    base = decodeURIComponent(base);
  } catch {
    // keep raw segment
  }
  const cleaned = base
    .replace(/[^\w.\-()+ ]+/g, "_")
    .replace(/\s+/g, "-")
    .replace(/_+/g, "_")
    .replace(/^[+._-]+|[+._-]+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "image";
  }
  return cleaned.slice(0, 120);
}

export function defaultNameForSrc(src: string, mediaKind: PreviewMediaKind): string {
  const ext = extensionFor(mediaKind);
  if (/^data:/i.test(src)) {
    return `image.${ext}`;
  }
  const stem = sanitizeBasename(src);
  const lower = stem.toLowerCase();
  if (lower.endsWith(`.${ext}`)) {
    return stem;
  }
  // Strip a mismatched image extension before appending the leave extension.
  const withoutExt = stem.replace(/\.(png|jpe?g|gif|webp|svg)$/i, "");
  const base = withoutExt.length > 0 ? withoutExt : "image";
  return `${base}.${ext}`;
}

export function mediaKindFromMime(mime: string): PreviewMediaKind | null {
  const normalized = mime.trim().toLowerCase().split(";")[0] ?? "";
  if (normalized === "image/svg+xml") {
    return "svg";
  }
  return RASTER_MIME_TO_KIND[normalized] ?? null;
}

export function parseDataUrlImage(
  dataUrl: string,
): { readonly mime: string; readonly bytes: Uint8Array } | null {
  const match = DATA_URL_RE.exec(dataUrl.trim());
  if (!match) {
    return null;
  }
  const mime = match[1].toLowerCase();
  const payload = match[3];
  try {
    const binary = atob(payload);
    if (binary.length > PREVIEW_IMAGE_MAX_BYTES) {
      return null;
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { mime, bytes };
  } catch {
    return null;
  }
}

function decodeSvgMarkup(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

async function imgElementToPngBlob(img: HTMLImageElement): Promise<Blob | null> {
  if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return null;
    }
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => {
        resolve(result);
      }, "image/png");
    });
    if (!blob || blob.size === 0 || blob.size > PREVIEW_IMAGE_MAX_BYTES) {
      return null;
    }
    return blob.type === "image/png"
      ? blob
      : new Blob([await blob.arrayBuffer()], { type: "image/png" });
  } catch {
    // Tainted canvas / draw failure — soft fail for callers.
    return null;
  }
}

/**
 * Build leave bytes from the already-resolved preview `imageSrc` (data URL or
 * allowed remote URL). Prefer original raster MIME; SVG → PNG only (W1).
 */
export async function resolvePreviewImageLeaveBytes(input: {
  readonly imageSrc: string;
  readonly imgEl: HTMLImageElement | null;
}): Promise<PreviewImageLeaveResult> {
  const src = input.imageSrc.trim();
  if (!src) {
    return { ok: false, kind: "invalid" };
  }

  if (/^data:/i.test(src)) {
    const parsed = parseDataUrlImage(src);
    if (!parsed) {
      return { ok: false, kind: "invalid" };
    }
    if (parsed.bytes.byteLength > PREVIEW_IMAGE_MAX_BYTES) {
      return { ok: false, kind: "oversized" };
    }

    const kind = mediaKindFromMime(parsed.mime);
    if (!kind) {
      return { ok: false, kind: "unsupported" };
    }

    if (kind === "svg") {
      const markup = decodeSvgMarkup(parsed.bytes);
      if (!markup) {
        return { ok: false, kind: "invalid" };
      }
      // W1: linked SVG leave is PNG-only (no unsanitized SVG on clipboard/disk).
      const png = await svgToPngBlob(markup);
      if (!png.ok) {
        return {
          ok: false,
          kind: png.kind === "oversized" ? "oversized" : "canvasFailed",
        };
      }
      return {
        ok: true,
        value: {
          blob: png.blob,
          mediaKind: "png",
          defaultName: defaultNameForSrc(src, "png"),
        },
      };
    }

    const mime =
      kind === "jpg" ? "image/jpeg" : (`image/${kind}` as `image/${typeof kind}`);
    return {
      ok: true,
      value: {
        blob: new Blob([parsed.bytes], { type: mime }),
        mediaKind: kind,
        defaultName: defaultNameForSrc(src, kind),
      },
    };
  }

  // Remote / non-data: rasterize the already-rendered <img> (no re-fetch).
  if (!input.imgEl) {
    return { ok: false, kind: "invalid" };
  }
  const png = await imgElementToPngBlob(input.imgEl);
  if (!png) {
    return { ok: false, kind: "canvasFailed" };
  }
  return {
    ok: true,
    value: {
      blob: png,
      mediaKind: "png",
      defaultName: defaultNameForSrc(src, "png"),
    },
  };
}

/** Convert an arbitrary image blob to PNG via an offscreen Image + canvas. */
export async function rasterBlobToPng(blob: Blob): Promise<Blob | null> {
  if (blob.type === "image/png") {
    return blob;
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        resolve(img);
      };
      img.onerror = () => {
        reject(new Error("load failed"));
      };
      img.src = url;
    });
    return imgElementToPngBlob(image);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function saveFiltersForMediaKind(
  mediaKind: PreviewMediaKind,
): readonly { readonly name: string; readonly extensions: readonly string[] }[] {
  switch (mediaKind) {
    case "png":
      return [
        { name: "PNG", extensions: ["png"] },
        { name: "All files", extensions: ["*"] },
      ];
    case "jpg":
      return [
        { name: "JPEG", extensions: ["jpg"] },
        { name: "All files", extensions: ["*"] },
      ];
    case "jpeg":
      return [
        { name: "JPEG", extensions: ["jpeg"] },
        { name: "All files", extensions: ["*"] },
      ];
    case "gif":
      return [
        { name: "GIF", extensions: ["gif"] },
        { name: "All files", extensions: ["*"] },
      ];
    case "webp":
      return [
        { name: "WebP", extensions: ["webp"] },
        { name: "All files", extensions: ["*"] },
      ];
    case "svg":
      return [
        { name: "SVG", extensions: ["svg"] },
        { name: "All files", extensions: ["*"] },
      ];
    default: {
      const _exhaustive: never = mediaKind;
      return _exhaustive;
    }
  }
}
