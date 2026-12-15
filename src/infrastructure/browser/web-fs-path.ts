/** Locked virtual-path scheme for browser workspace roots (handles stay out of domain). */
export const WEB_FS_SCHEME = "webfs:" as const;

function stripTrailingSlashes(value: string): string {
  let result = value;
  while (result.length > 1 && result.endsWith("/")) {
    result = result.slice(0, -1);
  }
  return result;
}

function splitNormalizedSegments(value: string): string[] {
  const segments: string[] = [];
  for (const piece of value.replace(/\\/g, "/").split("/")) {
    if (!piece || piece === ".") {
      continue;
    }
    if (piece === "..") {
      throw new Error("webfs path must not contain '..' segments");
    }
    segments.push(piece);
  }
  return segments;
}

/** True when `path` uses the locked `webfs:` scheme with a non-empty body. */
export function isWebFsPath(path: string): boolean {
  return path.startsWith(WEB_FS_SCHEME) && path.length > WEB_FS_SCHEME.length;
}

/**
 * Build a root virtual path: `webfs:{rootId}`.
 * `rootId` must be a single segment (no slashes).
 */
export function makeWebFsRootPath(rootId: string): string {
  const id = rootId.trim();
  if (!id || id.includes("/") || id.includes("\\")) {
    throw new Error("Invalid webFs root id");
  }
  return `${WEB_FS_SCHEME}${id}`;
}

/**
 * Join a `webfs:` base with relative POSIX segments.
 * Collapses `.`, rejects `..`, normalizes backslashes.
 */
export function joinWebFsPath(base: string, ...segments: string[]): string {
  if (!isWebFsPath(base)) {
    throw new Error("joinWebFsPath base must be a webfs: path");
  }
  const body = stripTrailingSlashes(base.slice(WEB_FS_SCHEME.length));
  const parts = splitNormalizedSegments(body);
  for (const segment of segments) {
    parts.push(...splitNormalizedSegments(segment));
  }
  if (parts.length === 0) {
    throw new Error("joinWebFsPath produced an empty path");
  }
  return `${WEB_FS_SCHEME}${parts.join("/")}`;
}

/** Parent directory path, or `null` for a root (`webfs:{id}`). */
export function webFsParentPath(path: string): string | null {
  if (!isWebFsPath(path)) {
    return null;
  }
  const body = stripTrailingSlashes(path.slice(WEB_FS_SCHEME.length));
  const idx = body.lastIndexOf("/");
  if (idx < 0) {
    return null;
  }
  return `${WEB_FS_SCHEME}${body.slice(0, idx)}`;
}

/** Basename of a `webfs:` path (root id for roots; last segment otherwise). */
export function webFsBasename(path: string): string {
  if (!isWebFsPath(path)) {
    return "";
  }
  const body = stripTrailingSlashes(path.slice(WEB_FS_SCHEME.length));
  const idx = body.lastIndexOf("/");
  return idx < 0 ? body : body.slice(idx + 1);
}

/** Root path (`webfs:{id}`) for any nested `webfs:` path, or `null` if invalid. */
export function webFsRootPath(path: string): string | null {
  if (!isWebFsPath(path)) {
    return null;
  }
  const body = stripTrailingSlashes(path.slice(WEB_FS_SCHEME.length));
  const idx = body.indexOf("/");
  const rootId = idx < 0 ? body : body.slice(0, idx);
  if (!rootId) {
    return null;
  }
  return makeWebFsRootPath(rootId);
}

/**
 * Relative segments under the root id (empty for a root path).
 * e.g. `webfs:abc/docs/note.md` → `["docs", "note.md"]`.
 */
export function webFsRelativeSegments(path: string): string[] {
  if (!isWebFsPath(path)) {
    return [];
  }
  const body = stripTrailingSlashes(path.slice(WEB_FS_SCHEME.length));
  const idx = body.indexOf("/");
  if (idx < 0) {
    return [];
  }
  return splitNormalizedSegments(body.slice(idx + 1));
}

/** Normalize separators / trailing slashes; rejects `..`. */
export function normalizeWebFsPath(path: string): string {
  if (!isWebFsPath(path)) {
    throw new Error("normalizeWebFsPath requires a webfs: path");
  }
  const body = stripTrailingSlashes(path.slice(WEB_FS_SCHEME.length));
  const parts = splitNormalizedSegments(body);
  if (parts.length === 0) {
    throw new Error("normalizeWebFsPath produced an empty path");
  }
  return `${WEB_FS_SCHEME}${parts.join("/")}`;
}
