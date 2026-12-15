export interface FileOperationResult {
  readonly canonicalPath: string;
  readonly displayPath: string;
  readonly previousPath?: string;
  readonly parentPath: string;
  readonly isDir: boolean;
}

// Only a drive or UNC prefix gives backslashes separator semantics.
// POSIX permits a literal backslash inside a file or directory name.
export function comparablePath(path: string): string {
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? path.replace(/\\/g, "/") : path;
}

function relativeSuffix(path: string, base: string): string | null {
  if (!base) return null;
  const parent = comparablePath(base).replace(/\/+$/, "");
  const child = comparablePath(path);
  if (child === parent) return "";
  return child.startsWith(parent + "/") ? path.slice(parent.length) : null;
}

export function pathAffectsDocument(docPath: string, operationPath: string): boolean {
  return relativeSuffix(docPath, operationPath) !== null;
}

export function uniquePathSuffix(oldPath: string, newBasePath: string): string {
  return relativeSuffix(oldPath, newBasePath) ?? "";
}

export function parentDirectory(path: string): string {
  const normalized = comparablePath(path);
  const index = normalized.lastIndexOf("/");
  if (index < 0) return path;
  // Preserve the root separator and the native spelling of the parent.
  const isRoot =
    index === 0 || (normalized[index - 1] === ":" && !path.startsWith("/"));
  return path.slice(0, isRoot ? index + 1 : index);
}
