import type {
  PickedWebDirectory,
  WebDirectoryCapability,
} from "../../application/ports/browser-directory-picker-port";
import {
  isWebFsPath,
  joinWebFsPath,
  makeWebFsRootPath,
  normalizeWebFsPath,
  webFsBasename,
  webFsRelativeSegments,
  webFsRootPath,
} from "./web-fs-path";

export type WebFsDirectoryEntry = {
  readonly kind: "directory";
  readonly path: string;
  readonly name: string;
  readonly capability: WebDirectoryCapability;
  readonly handle?: FileSystemDirectoryHandle;
};

export type WebFsFileEntry = {
  readonly kind: "file";
  readonly path: string;
  readonly name: string;
  /** True when a writable FSA `FileSystemFileHandle` is available. */
  readonly writable: boolean;
  readonly handle?: FileSystemFileHandle;
  /** Present for webkitdirectory blobs; optional cache for FSA after `getFile()`. */
  readonly file?: File;
};

export type WebFsEntry = WebFsDirectoryEntry | WebFsFileEntry;

type FsaRootState = {
  readonly kind: "fsa";
  readonly rootPath: string;
  readonly displayName: string;
  readonly capability: "readwrite";
  /** Absent for standalone Save As roots (file-handle only). */
  readonly handle?: FileSystemDirectoryHandle;
  /** Extra file handles registered under this root (e.g. Save As). */
  readonly fileHandles: Map<string, FileSystemFileHandle>;
};

type WebkitRootState = {
  readonly kind: "webkit";
  readonly rootPath: string;
  readonly displayName: string;
  readonly capability: "readonly";
  readonly files: Map<string, File>;
  readonly directories: Set<string>;
};

type RootState = FsaRootState | WebkitRootState;

/** Directory handle with Chromium async iteration (missing from TS DOM lib). */
type IterableDirectoryHandle = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
};

function createRootId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `root-${Date.now()}`;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "AbortError"
  );
}

function asIterableDirectory(
  handle: FileSystemDirectoryHandle,
): IterableDirectoryHandle | null {
  const candidate = handle as IterableDirectoryHandle;
  return typeof candidate.entries === "function" ? candidate : null;
}

/**
 * In-memory map of `webfs:` virtual paths → FSA handles or webkit `File` blobs.
 * Not persisted (IndexedDB is an MVP non-goal). Shared singleton: {@link webFsHandleStore}.
 */
export class WebFsHandleStore {
  private readonly roots = new Map<string, RootState>();

  /** Register a picked directory; returns the virtual root path `webfs:{id}`. */
  registerPickedDirectory(
    picked: PickedWebDirectory,
    rootId: string = createRootId(),
  ): string {
    if (picked.kind === "fsa") {
      return this.registerFsaRoot(picked.handle, {
        rootId,
        displayName: picked.displayName,
      });
    }
    return this.registerWebkitRoot(picked.files, {
      rootId,
      displayName: picked.displayName,
    });
  }

  registerFsaRoot(
    handle: FileSystemDirectoryHandle,
    options: { readonly rootId?: string; readonly displayName?: string } = {},
  ): string {
    const rootPath = makeWebFsRootPath(options.rootId ?? createRootId());
    this.roots.set(rootPath, {
      kind: "fsa",
      rootPath,
      displayName: options.displayName ?? handle.name,
      capability: "readwrite",
      handle,
      fileHandles: new Map(),
    });
    return rootPath;
  }

  registerWebkitRoot(
    files: readonly File[],
    options: { readonly rootId?: string; readonly displayName?: string } = {},
  ): string {
    const rootPath = makeWebFsRootPath(options.rootId ?? createRootId());
    const fileMap = new Map<string, File>();
    const directories = new Set<string>([rootPath]);
    let inferredName = options.displayName;

    for (const file of files) {
      const relative = file.webkitRelativePath.replace(/\\/g, "/");
      if (!relative) {
        continue;
      }
      const segments = relative.split("/").filter(Boolean);
      if (segments.length === 0) {
        continue;
      }
      if (!inferredName) {
        inferredName = segments[0];
      }
      // Drop the leading folder name from webkitRelativePath (root display name).
      const underRoot = segments.slice(1);
      if (underRoot.length === 0) {
        // File directly under the picked folder name — treat basename as child of root.
        // webkitRelativePath is always `folder/…`, so underRoot empty means a file named
        // like the folder only if path was a single segment; skip empty.
        continue;
      }

      let parent = rootPath;
      for (let i = 0; i < underRoot.length - 1; i += 1) {
        parent = joinWebFsPath(parent, underRoot[i]);
        directories.add(parent);
      }
      const filePath = joinWebFsPath(parent, underRoot[underRoot.length - 1]);
      fileMap.set(filePath, file);
    }

    this.roots.set(rootPath, {
      kind: "webkit",
      rootPath,
      displayName: inferredName ?? webFsBasename(rootPath),
      capability: "readonly",
      files: fileMap,
      directories,
    });
    return rootPath;
  }

  getRootCapability(rootPath: string): WebDirectoryCapability | undefined {
    return this.roots.get(normalizeRootKey(rootPath))?.capability;
  }

  getRootDisplayName(rootPath: string): string | undefined {
    return this.roots.get(normalizeRootKey(rootPath))?.displayName;
  }

  /**
   * Resolve a virtual path to a directory or file entry.
   * FSA walks handles on demand; webkit uses the in-memory File map.
   */
  async resolve(path: string): Promise<WebFsEntry | null> {
    if (!isWebFsPath(path)) {
      return null;
    }
    const normalized = normalizeWebFsPath(path);
    const rootKey = webFsRootPath(normalized);
    if (!rootKey) {
      return null;
    }
    const root = this.roots.get(rootKey);
    if (!root) {
      return null;
    }

    if (normalized === rootKey) {
      return {
        kind: "directory",
        path: rootKey,
        name: root.displayName,
        capability: root.capability,
        handle: root.kind === "fsa" ? root.handle : undefined,
      };
    }

    if (root.kind === "webkit") {
      return this.resolveWebkit(root, normalized);
    }
    return this.resolveFsa(root, normalized);
  }

  /**
   * List immediate children of a directory path.
   * FSA uses `entries()` when available; webkit uses the registered maps.
   */
  async listChildren(dirPath: string): Promise<readonly WebFsEntry[]> {
    const entry = await this.resolve(dirPath);
    if (!entry || entry.kind !== "directory") {
      return [];
    }
    const rootKey = webFsRootPath(entry.path);
    if (!rootKey) {
      return [];
    }
    const root = this.roots.get(rootKey);
    if (!root) {
      return [];
    }

    if (root.kind === "webkit") {
      return this.listWebkitChildren(root, entry.path);
    }
    return this.listFsaChildren(root, entry.path, entry.handle);
  }

  /** Register a writable file handle under an existing FSA root (Save As / retarget). */
  registerFileHandle(path: string, handle: FileSystemFileHandle): void {
    if (!isWebFsPath(path)) {
      throw new Error("registerFileHandle requires a webfs: path");
    }
    const normalized = normalizeWebFsPath(path);
    const rootKey = webFsRootPath(normalized);
    if (!rootKey) {
      throw new Error("registerFileHandle path has no root");
    }
    const root = this.roots.get(rootKey);
    if (!root || root.kind !== "fsa") {
      throw new Error("registerFileHandle requires an existing FSA (readwrite) root");
    }
    root.fileHandles.set(normalized, handle);
  }

  /**
   * Register a Save As / orphan writable file under a new synthetic FSA root.
   * Returns the virtual file path `webfs:{id}/{handle.name}`.
   */
  registerStandaloneFileHandle(
    handle: FileSystemFileHandle,
    options: { readonly rootId?: string } = {},
  ): string {
    const rootPath = makeWebFsRootPath(options.rootId ?? createRootId());
    const fileName = handle.name.trim() || "untitled.md";
    const filePath = joinWebFsPath(rootPath, fileName);
    this.roots.set(rootPath, {
      kind: "fsa",
      rootPath,
      displayName: fileName,
      capability: "readwrite",
      fileHandles: new Map([[filePath, handle]]),
    });
    return filePath;
  }

  removeRoot(rootPath: string): void {
    const key = normalizeRootKey(rootPath);
    this.roots.delete(key);
  }

  clear(): void {
    this.roots.clear();
  }

  private resolveWebkit(root: WebkitRootState, path: string): WebFsEntry | null {
    const file = root.files.get(path);
    if (file) {
      return {
        kind: "file",
        path,
        name: webFsBasename(path),
        writable: false,
        file,
      };
    }
    if (root.directories.has(path)) {
      return {
        kind: "directory",
        path,
        name: webFsBasename(path),
        capability: "readonly",
      };
    }
    return null;
  }

  private async resolveFsa(
    root: FsaRootState,
    path: string,
  ): Promise<WebFsEntry | null> {
    const registered = root.fileHandles.get(path);
    if (registered) {
      return {
        kind: "file",
        path,
        name: webFsBasename(path),
        writable: true,
        handle: registered,
      };
    }

    const segments = webFsRelativeSegments(path);
    if (segments.length === 0) {
      return {
        kind: "directory",
        path: root.rootPath,
        name: root.displayName,
        capability: "readwrite",
        handle: root.handle,
      };
    }

    // Standalone Save As roots have no directory handle — only registered files.
    if (!root.handle) {
      return null;
    }

    let directory = root.handle;
    for (let i = 0; i < segments.length - 1; i += 1) {
      try {
        directory = await directory.getDirectoryHandle(segments[i]);
      } catch (error) {
        if (isAbortError(error)) {
          throw error;
        }
        return null;
      }
    }

    const leaf = segments[segments.length - 1];
    try {
      const fileHandle = await directory.getFileHandle(leaf);
      return {
        kind: "file",
        path,
        name: leaf,
        writable: true,
        handle: fileHandle,
      };
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      // not a file — try directory
    }

    try {
      const dirHandle = await directory.getDirectoryHandle(leaf);
      return {
        kind: "directory",
        path,
        name: leaf,
        capability: "readwrite",
        handle: dirHandle,
      };
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      return null;
    }
  }

  private listWebkitChildren(root: WebkitRootState, dirPath: string): WebFsEntry[] {
    const prefix = `${dirPath}/`;
    const childDirs = new Map<string, WebFsDirectoryEntry>();
    const childFiles: WebFsFileEntry[] = [];

    for (const dir of root.directories) {
      if (!dir.startsWith(prefix)) {
        continue;
      }
      const rest = dir.slice(prefix.length);
      if (!rest || rest.includes("/")) {
        continue;
      }
      childDirs.set(dir, {
        kind: "directory",
        path: dir,
        name: rest,
        capability: "readonly",
      });
    }

    for (const [filePath, file] of root.files) {
      if (!filePath.startsWith(prefix)) {
        continue;
      }
      const rest = filePath.slice(prefix.length);
      if (!rest || rest.includes("/")) {
        continue;
      }
      childFiles.push({
        kind: "file",
        path: filePath,
        name: rest,
        writable: false,
        file,
      });
    }

    return [...childDirs.values(), ...childFiles].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  private async listFsaChildren(
    root: FsaRootState,
    dirPath: string,
    handle: FileSystemDirectoryHandle | undefined,
  ): Promise<WebFsEntry[]> {
    if (!handle) {
      // Synthetic root with only registered file handles.
      return this.listOrphanFileHandles(root, dirPath);
    }

    const iterable = asIterableDirectory(handle);
    if (!iterable) {
      return this.listOrphanFileHandles(root, dirPath);
    }

    const seen = new Set<string>();
    const results: WebFsEntry[] = [];
    for await (const [name, child] of iterable.entries()) {
      const childPath = joinWebFsPath(dirPath, name);
      seen.add(childPath);
      if (child.kind === "directory") {
        results.push({
          kind: "directory",
          path: childPath,
          name,
          capability: "readwrite",
          handle: child as FileSystemDirectoryHandle,
        });
      } else {
        const fileHandle =
          root.fileHandles.get(childPath) ?? (child as FileSystemFileHandle);
        results.push({
          kind: "file",
          path: childPath,
          name,
          writable: true,
          handle: fileHandle,
        });
      }
    }

    // Save As / retarget may register file handles not present in directory entries.
    for (const [filePath, fileHandle] of root.fileHandles) {
      if (seen.has(filePath) || !filePath.startsWith(`${dirPath}/`)) {
        continue;
      }
      const rest = filePath.slice(dirPath.length + 1);
      if (!rest || rest.includes("/")) {
        continue;
      }
      results.push({
        kind: "file",
        path: filePath,
        name: rest,
        writable: true,
        handle: fileHandle,
      });
    }

    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  private listOrphanFileHandles(root: FsaRootState, dirPath: string): WebFsEntry[] {
    const prefix = `${dirPath}/`;
    const results: WebFsEntry[] = [];
    for (const [filePath, fileHandle] of root.fileHandles) {
      if (!filePath.startsWith(prefix)) {
        continue;
      }
      const rest = filePath.slice(prefix.length);
      if (!rest || rest.includes("/")) {
        continue;
      }
      results.push({
        kind: "file",
        path: filePath,
        name: rest,
        writable: true,
        handle: fileHandle,
      });
    }
    return results.sort((a, b) => a.name.localeCompare(b.name));
  }
}

function normalizeRootKey(rootPath: string): string {
  if (!isWebFsPath(rootPath)) {
    return rootPath;
  }
  return normalizeWebFsPath(rootPath);
}

/** Shared singleton — import this into workspace-store and document-store (WF-02/03). */
export const webFsHandleStore = new WebFsHandleStore();
