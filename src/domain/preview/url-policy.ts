export type UrlClassification =
  | { readonly kind: "safe-external"; readonly href: string }
  | { readonly kind: "blocked"; readonly reason: string }
  | { readonly kind: "relative-md"; readonly href: string }
  | { readonly kind: "relative-asset"; readonly href: string }
  | { readonly kind: "anchor"; readonly href: string }
  | { readonly kind: "mailto"; readonly href: string }
  | { readonly kind: "remote-image"; readonly href: string };

const DANGEROUS_SCHEMES = /^(javascript|vbscript|file):/i;
/** Preview/policy allowlist — safe raster `data:` images only. */
export const SAFE_DATA_IMAGE_URL = /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i;

export function isDangerousUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) {
    return true;
  }
  if (trimmed.startsWith("#")) {
    return false;
  }
  if (DANGEROUS_SCHEMES.test(trimmed)) {
    return true;
  }
  if (/^data:/i.test(trimmed)) {
    return !SAFE_DATA_IMAGE_URL.test(trimmed);
  }
  return false;
}

export function classifyUrl(
  url: string,
  documentPath: string | null,
): UrlClassification {
  const trimmed = url.trim();
  if (!trimmed || isDangerousUrl(trimmed)) {
    return { kind: "blocked", reason: "dangerous-scheme" };
  }
  if (trimmed.startsWith("#")) {
    return { kind: "anchor", href: trimmed };
  }
  if (/^mailto:/i.test(trimmed)) {
    return { kind: "mailto", href: trimmed };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    if (/\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(trimmed)) {
      return { kind: "remote-image", href: trimmed };
    }
    return { kind: "safe-external", href: trimmed };
  }
  if (documentPath) {
    const lower = trimmed.toLowerCase();
    if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
      return { kind: "relative-md", href: trimmed };
    }
    return { kind: "relative-asset", href: trimmed };
  }
  return { kind: "blocked", reason: "no-document-context" };
}

export function resolveRelativePath(basePath: string, relative: string): string {
  const normalizedBase = basePath.replace(/\\/g, "/");
  const baseDir = normalizedBase.includes("/")
    ? normalizedBase.slice(0, normalizedBase.lastIndexOf("/"))
    : "";
  const parts = relative.replace(/\\/g, "/").split("/");
  const stack = baseDir ? baseDir.split("/") : [];
  for (const part of parts) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join("/");
}

/**
 * Normalize a resolved filesystem path for IPC: absolute, no `.` / `..` segments.
 * Returns null when the path must not cross the trust boundary.
 */
export function toAbsoluteIpcPath(path: string): string | null {
  const trimmed = path.trim();
  if (!trimmed) {
    return null;
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const isAbsolute = normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized);
  if (!isAbsolute) {
    return null;
  }
  const parts = normalized.split("/");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part === ".") {
      continue;
    }
    if (part === "..") {
      return null;
    }
    // Preserve leading empty segment for Unix absolute paths.
    if (part === "" && i === 0) {
      out.push("");
      continue;
    }
    if (part === "") {
      continue;
    }
    out.push(part);
  }
  if (out.length === 0) {
    return null;
  }
  // Unix root-only
  if (out.length === 1 && out[0] === "") {
    return "/";
  }
  return out.join("/");
}
