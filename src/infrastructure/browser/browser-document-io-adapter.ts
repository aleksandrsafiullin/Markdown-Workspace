import type { DocumentIoPort } from "../../application/ports/document-io-port";
import {
  detectLineEndings,
  normalizeToLf,
  serializeTextForWrite,
} from "../../domain/document/line-endings";
import { sha256HexUtf8 } from "../../domain/recovery/content-hash";
import { HARD_MAX_BYTES, SOFT_MAX_BYTES } from "../../domain/document/size-limits";
import type {
  FileMetadataResult,
  ReadDocumentResult,
  SaveDocumentRequest,
  SaveDocumentResult,
} from "../../domain/document/types";
import { isWebFsPath, normalizeWebFsPath, webFsBasename } from "./web-fs-path";
import {
  webFsHandleStore,
  type WebFsFileEntry,
  type WebFsHandleStore,
} from "./web-fs-handle-store";

export interface BrowserDocumentIoAdapterOptions {
  readonly handleStore?: WebFsHandleStore;
}

/** Size / I/O failures for web document open — `messageKey` for toast mapping. */
export class BrowserDocumentIoError extends Error {
  readonly messageKey: string;

  constructor(messageKey: string, message?: string) {
    super(message ?? messageKey);
    this.name = "BrowserDocumentIoError";
    this.messageKey = messageKey;
  }
}

/**
 * No FSA write handle for this webfs path — Save should download; autosave skips.
 * Not a toastable `messageKey` error (service branches before notify).
 */
export class BrowserNoWritableHandleError extends Error {
  readonly code = "NO_WRITABLE_HANDLE" as const;

  constructor() {
    super("NO_WRITABLE_HANDLE");
    this.name = "BrowserNoWritableHandleError";
  }
}

export function isBrowserNoWritableHandleError(
  error: unknown,
): error is BrowserNoWritableHandleError {
  return (
    error instanceof BrowserNoWritableHandleError ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code: unknown }).code === "NO_WRITABLE_HANDLE")
  );
}

function isPermissionDeniedError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    (error.name === "NotAllowedError" || error.name === "SecurityError")
  );
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "AbortError"
  );
}

function encodeUtf8ForWrite(
  serialized: string,
  encoding: SaveDocumentRequest["encoding"],
): Uint8Array {
  const encoder = new TextEncoder();
  if (encoding === "utf-8") {
    return encoder.encode(serialized);
  }
  if (encoding === "utf-8-bom") {
    const body = encoder.encode(serialized);
    const out = new Uint8Array(3 + body.length);
    out[0] = 0xef;
    out[1] = 0xbb;
    out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }
  // Web MVP: UTF-8 only.
  throw new BrowserDocumentIoError("errors.writeFailed");
}

/**
 * `DocumentIoPort` for `webfs:` paths via {@link webFsHandleStore}.
 * Read always reports `isReadOnly: false` (Save-path handles writability later).
 */
export class BrowserDocumentIoAdapter implements DocumentIoPort {
  private readonly handleStore: WebFsHandleStore;

  constructor(options: BrowserDocumentIoAdapterOptions = {}) {
    this.handleStore = options.handleStore ?? webFsHandleStore;
  }

  async read(path: string): Promise<ReadDocumentResult> {
    const { file, canonicalPath, displayPath } = await this.resolveFile(path);

    if (file.size > HARD_MAX_BYTES) {
      throw new BrowserDocumentIoError("errors.webOpenTooLarge");
    }

    let rawText: string;
    try {
      rawText = await file.text();
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      if (isPermissionDeniedError(error)) {
        throw new BrowserDocumentIoError("errors.permissionDenied");
      }
      throw new BrowserDocumentIoError("errors.readFailed");
    }

    const { lineEnding, hadFinalNewline } = detectLineEndings(rawText);
    const text = normalizeToLf(rawText);
    const contentHash = await sha256HexUtf8(rawText);
    const softSizeWarning = file.size > SOFT_MAX_BYTES && file.size <= HARD_MAX_BYTES;

    return {
      text,
      encoding: "utf-8",
      lineEnding,
      hadFinalNewline,
      fingerprint: {
        byteLength: file.size,
        modifiedAtMs: file.lastModified || Date.now(),
        contentHash,
      },
      canonicalPath,
      displayPath,
      softSizeWarning,
      // Session is never RO for folder opens — lack of write handle is Save-path only.
      isReadOnly: false,
    };
  }

  /**
   * Same-handle FSA write. `expectedFingerprint` is **ignored** for webfs MVP
   * (no Tauri conflict IPC). No writable handle → {@link BrowserNoWritableHandleError}.
   */
  async saveAtomic(request: SaveDocumentRequest): Promise<SaveDocumentResult> {
    if (!isWebFsPath(request.path)) {
      throw new BrowserDocumentIoError("errors.invalidPath");
    }
    const canonicalPath = normalizeWebFsPath(request.path);
    // expectedFingerprint intentionally unused — documented STATUS WF-04.

    let entry;
    try {
      entry = await this.handleStore.resolve(canonicalPath);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      if (isPermissionDeniedError(error)) {
        throw new BrowserDocumentIoError("errors.permissionDenied");
      }
      throw new BrowserDocumentIoError("errors.writeFailed");
    }

    if (!entry || entry.kind !== "file" || !entry.writable || !entry.handle) {
      throw new BrowserNoWritableHandleError();
    }

    const serialized = serializeTextForWrite(
      request.text,
      request.lineEnding,
      request.hadFinalNewline,
    );
    const bytes = encodeUtf8ForWrite(serialized, request.encoding);

    try {
      const writable = await entry.handle.createWritable();
      try {
        await writable.write(bytes);
        await writable.close();
      } catch (error) {
        try {
          await writable.abort();
        } catch {
          // ignore abort failure after write error
        }
        throw error;
      }
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      if (isPermissionDeniedError(error)) {
        throw new BrowserDocumentIoError("errors.permissionDenied");
      }
      if (error instanceof BrowserDocumentIoError) {
        throw error;
      }
      throw new BrowserDocumentIoError("errors.writeFailed");
    }

    let file: File;
    try {
      file = await entry.handle.getFile();
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        throw new BrowserDocumentIoError("errors.permissionDenied");
      }
      // Fallback fingerprint from written bytes when getFile fails post-write.
      const contentHash = await sha256HexUtf8(serialized);
      return {
        fingerprint: {
          byteLength: bytes.byteLength,
          modifiedAtMs: Date.now(),
          contentHash,
        },
        canonicalPath,
      };
    }

    const contentHash = await sha256HexUtf8(serialized);
    return {
      fingerprint: {
        byteLength: file.size,
        modifiedAtMs: file.lastModified || Date.now(),
        contentHash,
      },
      canonicalPath,
    };
  }

  async metadata(path: string): Promise<FileMetadataResult> {
    if (!isWebFsPath(path)) {
      return missingMetadata(path);
    }
    const canonicalPath = normalizeWebFsPath(path);
    const displayPath = webFsBasename(canonicalPath) || canonicalPath;

    let entry;
    try {
      entry = await this.handleStore.resolve(canonicalPath);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      if (isPermissionDeniedError(error)) {
        throw new BrowserDocumentIoError("errors.permissionDenied");
      }
      return missingMetadata(canonicalPath, displayPath);
    }

    if (!entry || entry.kind !== "file") {
      return {
        canonicalPath,
        displayPath,
        exists: false,
        fingerprint: null,
        encoding: null,
        lineEnding: null,
        hadFinalNewline: null,
        softSizeWarning: false,
        isReadOnly: false,
      };
    }

    let file: File;
    try {
      file = await materializeFile(entry);
    } catch (error) {
      if (error instanceof BrowserDocumentIoError) {
        throw error;
      }
      if (isAbortError(error)) {
        throw error;
      }
      if (isPermissionDeniedError(error)) {
        throw new BrowserDocumentIoError("errors.permissionDenied");
      }
      return missingMetadata(canonicalPath, displayPath);
    }

    return {
      canonicalPath,
      displayPath: entry.name || displayPath,
      exists: true,
      fingerprint: {
        byteLength: file.size,
        modifiedAtMs: file.lastModified || Date.now(),
        contentHash: "",
      },
      encoding: "utf-8",
      lineEnding: null,
      hadFinalNewline: null,
      softSizeWarning: file.size > SOFT_MAX_BYTES && file.size <= HARD_MAX_BYTES,
      isReadOnly: false,
    };
  }

  private async resolveFile(path: string): Promise<{
    readonly file: File;
    readonly canonicalPath: string;
    readonly displayPath: string;
  }> {
    if (!isWebFsPath(path)) {
      throw new BrowserDocumentIoError("errors.invalidPath");
    }
    const canonicalPath = normalizeWebFsPath(path);
    const displayPath = webFsBasename(canonicalPath) || canonicalPath;

    let entry;
    try {
      entry = await this.handleStore.resolve(canonicalPath);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      if (isPermissionDeniedError(error)) {
        throw new BrowserDocumentIoError("errors.permissionDenied");
      }
      throw new BrowserDocumentIoError("errors.readFailed");
    }

    if (!entry || entry.kind !== "file") {
      throw new BrowserDocumentIoError("errors.fileNotFound");
    }

    const file = await materializeFile(entry);
    return {
      file,
      canonicalPath,
      displayPath: entry.name || displayPath,
    };
  }
}

async function materializeFile(entry: WebFsFileEntry): Promise<File> {
  if (entry.file) {
    return entry.file;
  }
  if (!entry.handle) {
    throw new BrowserDocumentIoError("errors.fileNotFound");
  }
  try {
    return await entry.handle.getFile();
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    if (isPermissionDeniedError(error)) {
      throw new BrowserDocumentIoError("errors.permissionDenied");
    }
    throw new BrowserDocumentIoError("errors.readFailed");
  }
}

function missingMetadata(
  canonicalPath: string,
  displayPath: string = canonicalPath,
): FileMetadataResult {
  return {
    canonicalPath,
    displayPath,
    exists: false,
    fingerprint: null,
    encoding: null,
    lineEnding: null,
    hadFinalNewline: null,
    softSizeWarning: false,
    isReadOnly: false,
  };
}

/** Shared singleton — same `webFsHandleStore` as workspace-store. */
export const browserDocumentIoAdapter = new BrowserDocumentIoAdapter();
