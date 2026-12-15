export function normalizeWorkspacePath(path: string): string {
  let normalized = path.replace(/\\/g, "/");
  while (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function isSameWorkspacePath(left: string, right: string): boolean {
  return normalizeWorkspacePath(left) === normalizeWorkspacePath(right);
}

export function isNestedWorkspacePath(parent: string, child: string): boolean {
  const normalizedParent = normalizeWorkspacePath(parent);
  const normalizedChild = normalizeWorkspacePath(child);
  if (normalizedParent === normalizedChild) {
    return false;
  }
  if (normalizedParent === "/" || normalizedChild === "/") {
    return normalizedParent.startsWith("/") && normalizedChild.startsWith("/");
  }
  return (
    normalizedChild.startsWith(`${normalizedParent}/`) ||
    normalizedParent.startsWith(`${normalizedChild}/`)
  );
}
