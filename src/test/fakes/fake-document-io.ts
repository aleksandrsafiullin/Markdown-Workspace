import type { DocumentIoPort } from "../../application/ports/document-io-port";
import type {
  FileMetadataResult,
  ReadDocumentResult,
  SaveDocumentRequest,
  SaveDocumentResult,
} from "../../domain/document/types";

export class FakeDocumentIoPort implements DocumentIoPort {
  private readonly files = new Map<string, ReadDocumentResult>();
  private readonly delays = new Map<string, number>();

  seed(path: string, result: ReadDocumentResult): void {
    this.files.set(path, result);
  }

  setDelay(path: string, ms: number): void {
    this.delays.set(path, ms);
  }

  async read(path: string): Promise<ReadDocumentResult> {
    const delay = this.delays.get(path) ?? 0;
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    const file = this.files.get(path);
    if (!file) {
      throw new Error(`File not found: ${path}`);
    }
    return file;
  }

  async saveAtomic(request: SaveDocumentRequest): Promise<SaveDocumentResult> {
    const fingerprint = {
      byteLength: request.text.length,
      modifiedAtMs: Date.now(),
      contentHash: `hash-${request.text.length}`,
    };
    this.files.set(request.path, {
      text: request.text,
      encoding: request.encoding,
      lineEnding: request.lineEnding,
      hadFinalNewline: request.hadFinalNewline,
      fingerprint,
      canonicalPath: request.path,
      displayPath: request.path.split("/").pop() ?? request.path,
      softSizeWarning: false,
      isReadOnly: false,
    });
    return {
      fingerprint,
      canonicalPath: request.path,
    };
  }

  async metadata(path: string): Promise<FileMetadataResult> {
    const file = this.files.get(path);
    if (!file) {
      return {
        canonicalPath: path,
        displayPath: path,
        exists: false,
        fingerprint: null,
        encoding: null,
        lineEnding: null,
        hadFinalNewline: null,
        softSizeWarning: false,
        isReadOnly: false,
      };
    }
    return {
      canonicalPath: file.canonicalPath,
      displayPath: file.displayPath,
      exists: true,
      fingerprint: file.fingerprint,
      encoding: file.encoding,
      lineEnding: file.lineEnding,
      hadFinalNewline: file.hadFinalNewline,
      softSizeWarning: file.softSizeWarning,
      isReadOnly: file.isReadOnly,
    };
  }
}
