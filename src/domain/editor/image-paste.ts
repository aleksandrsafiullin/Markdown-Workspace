/**
 * Image paste/drop helpers (FR-EDIT-010 / P7-05).
 *
 * relativeDir validation rules — keep in sync with
 * `src-tauri/src/services/image_asset_write.rs` (`validate_relative_dir`).
 */

/** Shared with Rust `asset_io::MAX_ASSET_BYTES`. */
export const MAX_IMAGE_ASSET_BYTES = 16 * 1024 * 1024;

export const IMAGE_ASSET_EXTENSIONS = ["png", "jpg", "gif", "webp"] as const;
export type ImageAssetExtension = (typeof IMAGE_ASSET_EXTENSIONS)[number];

export const IMAGE_PASTE_MIME_ALLOWLIST = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
] as const;

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp)$/i;

export function isAllowedImageMime(mime: string): boolean {
  const normalized = mime.trim().toLowerCase();
  return (IMAGE_PASTE_MIME_ALLOWLIST as readonly string[]).includes(normalized);
}

export function extensionFromMime(mime: string): ImageAssetExtension | null {
  switch (mime.trim().toLowerCase()) {
    case "image/png":
      return "png";
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    default:
      return null;
  }
}

export function extensionFromFileName(name: string): ImageAssetExtension | null {
  const match = IMAGE_EXT_RE.exec(name);
  if (!match) {
    return null;
  }
  const ext = match[1]!.toLowerCase();
  if (ext === "jpeg") {
    return "jpg";
  }
  if (ext === "png" || ext === "jpg" || ext === "gif" || ext === "webp") {
    return ext;
  }
  return null;
}

export function isSupportedImageFile(file: File): boolean {
  if (isAllowedImageMime(file.type)) {
    return true;
  }
  if (file.type && file.type !== "application/octet-stream") {
    return false;
  }
  return extensionFromFileName(file.name) !== null;
}

export function resolveImageExtension(file: File): ImageAssetExtension | null {
  return extensionFromMime(file.type) ?? extensionFromFileName(file.name);
}

/**
 * Clamp `files.imageAssetsRelativeDir`.
 * Invalid input → `"assets"` (UX-only; Rust fails closed on write).
 *
 * Rules (keep in sync with Rust `validate_relative_dir`):
 * - non-empty after trim
 * - max 128 chars
 * - no `\`
 * - no absolute (leading `/` or Windows drive)
 * - no `..` segments
 * - no empty segments
 * - normalize to posix `/` segments
 */
export function clampImageAssetsRelativeDir(value: unknown): string {
  if (typeof value !== "string") {
    return "assets";
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) {
    return "assets";
  }
  if (trimmed.includes("\\")) {
    return "assets";
  }
  if (trimmed.startsWith("/") || /^[a-zA-Z]:/.test(trimmed)) {
    return "assets";
  }
  const segments = trimmed.split("/");
  const cleaned = segments.filter((s) => s.length > 0);
  if (cleaned.length === 0) {
    return "assets";
  }
  for (const segment of cleaned) {
    if (segment === "." || segment === "..") {
      return "assets";
    }
    if (segment.includes("\\")) {
      return "assets";
    }
  }
  return cleaned.join("/");
}

export function sanitizeImageFileStem(name: string | null | undefined): string {
  if (!name) {
    return "pasted-image";
  }
  const stem = name.replace(/\.[^.]+$/, "");
  const sanitized = stem.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/-+/g, "-");
  const trimmed = sanitized.replace(/^[-.]+|[-.]+$/g, "").slice(0, 40);
  return trimmed.length > 0 ? trimmed : "pasted-image";
}

export function altTextFromStem(stem: string): string {
  const spaced = stem.replace(/-/g, " ").trim();
  return spaced.length > 0 ? spaced : "image";
}

/** Percent-encode path segments; keep `/` separators. */
export function encodeMarkdownImagePath(relativePath: string): string {
  return relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function buildMarkdownImageSnippet(
  relativeMarkdownPath: string,
  alt: string,
): string {
  const encoded = encodeMarkdownImagePath(relativeMarkdownPath);
  return `![${alt}](${encoded})`;
}
