/**
 * Copy image bytes to the system clipboard.
 *
 * 1. Web ClipboardItem (`image/png`, Promise values for WebKit)
 * 2. Tauri `clipboard-manager` writeImage (WKWebView often rejects navigator write)
 *
 * PowerPoint / Notes / chat need PNG — SVG/text alone leaves Paste disabled.
 */

import { isTauri } from "../../../infrastructure/tauri/is-tauri";

export type CopyImageFailureReason =
  "unavailable" | "denied" | "unsupported" | "invalid" | "unknown";

export type CopyImageOutcome =
  | { readonly kind: "copied" }
  | { readonly kind: "failed"; readonly reason: CopyImageFailureReason };

export interface ClipboardImageParts {
  /** Primary raster payload (required for paste-as-image in most apps). */
  readonly png?: Blob;
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CLIPBOARD_PNG_MAX_BYTES = 16 * 1024 * 1024;

function asPngBlob(blob: Blob): Blob {
  return blob.type === "image/png" ? blob : new Blob([blob], { type: "image/png" });
}

async function hasPngSignature(blob: Blob): Promise<boolean> {
  if (blob.size < PNG_SIGNATURE.length || blob.size > CLIPBOARD_PNG_MAX_BYTES) {
    return false;
  }
  const prefix = new Uint8Array(
    await blob.slice(0, PNG_SIGNATURE.length).arrayBuffer(),
  );
  return PNG_SIGNATURE.every((byte, index) => prefix[index] === byte);
}

/**
 * WebKit requires ClipboardItem record values to be Promises of Blobs.
 */
function clipboardItemFromTypes(types: Record<string, Blob>): ClipboardItem {
  const record: Record<string, Promise<Blob>> = {};
  for (const [type, blob] of Object.entries(types)) {
    record[type] = Promise.resolve(blob);
  }
  return new ClipboardItem(record);
}

async function buildTypeMap(
  input: Blob | ClipboardImageParts,
): Promise<Record<string, Blob> | null> {
  const candidate = input instanceof Blob ? input : input.png;
  if (!candidate || !(await hasPngSignature(candidate))) {
    return null;
  }
  // MIME metadata is caller-controlled. The signature is authoritative and
  // only the bounded, eight-byte prefix is read before accepting the payload.
  return { "image/png": asPngBlob(candidate) };
}

function mapClipboardError(error: unknown): CopyImageFailureReason {
  if (error && typeof error === "object") {
    const name = "name" in error ? String((error as { name: unknown }).name) : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "denied";
    }
    if (name === "NotSupportedError" || name === "TypeError") {
      return "unsupported";
    }
  }
  return "unknown";
}

async function writeTypes(types: Record<string, Blob>): Promise<CopyImageOutcome> {
  try {
    await navigator.clipboard.write([clipboardItemFromTypes(types)]);
    return { kind: "copied" };
  } catch (error) {
    return { kind: "failed", reason: mapClipboardError(error) };
  }
}

/**
 * Native macOS/Windows clipboard via Tauri plugin.
 * navigator.clipboard.write(image/png) is unreliable in WKWebView.
 * Pass PNG bytes (requires tauri `image-png` Cargo feature).
 */
async function writePngViaTauri(png: Blob): Promise<CopyImageOutcome> {
  try {
    const { writeImage } = await import("@tauri-apps/plugin-clipboard-manager");
    const bytes = new Uint8Array(await png.arrayBuffer());
    if (bytes.byteLength === 0) {
      return { kind: "failed", reason: "invalid" };
    }
    await writeImage(bytes);
    return { kind: "copied" };
  } catch {
    return { kind: "failed", reason: "unsupported" };
  }
}

/**
 * Write image data to the system clipboard (web API, then Tauri native).
 */
export async function copyImageToClipboard(
  input: Blob | ClipboardImageParts,
): Promise<CopyImageOutcome> {
  let types: Record<string, Blob> | null;
  try {
    types = await buildTypeMap(input);
  } catch {
    return { kind: "failed", reason: "unsupported" };
  }

  if (!types) {
    return { kind: "failed", reason: "invalid" };
  }

  // Desktop: native first — WKWebView navigator.clipboard.write(image/png) is flaky
  // (throws or “succeeds” without a pasteable image for Notes/PPT).
  if (isTauri() && types["image/png"]) {
    const native = await writePngViaTauri(types["image/png"]);
    if (native.kind === "copied") {
      return native;
    }
  }

  const canUseWebClipboard =
    typeof navigator !== "undefined" &&
    !!navigator.clipboard &&
    typeof navigator.clipboard.write === "function" &&
    typeof ClipboardItem !== "undefined";

  if (canUseWebClipboard && types["image/png"]) {
    const pngOnly = await writeTypes({ "image/png": types["image/png"] });
    if (pngOnly.kind === "copied") {
      return pngOnly;
    }
    return pngOnly;
  }

  if (canUseWebClipboard) {
    return writeTypes(types);
  }

  return { kind: "failed", reason: "unavailable" };
}
