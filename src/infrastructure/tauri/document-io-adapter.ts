import type { DocumentIoPort } from "../../application/ports/document-io-port";
import type {
  FileMetadataResult,
  ReadDocumentResult,
  SaveDocumentRequest,
  SaveDocumentAsRequest,
  SaveDocumentResult,
} from "../../domain/document/types";
import type {
  AuthorizedRootsResponse,
  CanonicalizePathResponse,
  NativeFileSelectionResponse,
  SaveLeaseResponse,
} from "./contracts";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export async function selectNativeFile(): Promise<NativeFileSelectionResponse | null> {
  return invokeCommand<NativeFileSelectionResponse | null>("select_native_file");
}

export async function selectSaveLease(
  operation: "document.saveAs" | "previewMedia.write" | "export.html",
  defaultName?: string,
  forbiddenPath?: string,
): Promise<SaveLeaseResponse | null> {
  return invokeCommand<SaveLeaseResponse | null>("select_save_lease", {
    operation,
    defaultName,
    forbiddenPath,
  });
}

export async function listAuthorizedRoots(): Promise<AuthorizedRootsResponse> {
  return invokeCommand<AuthorizedRootsResponse>("list_authorized_roots");
}

export async function canonicalizeAuthorizedPath(
  path: string,
): Promise<CanonicalizePathResponse> {
  return invokeCommand<CanonicalizePathResponse>("canonicalize_authorized_path", {
    path,
  });
}

export class TauriDocumentIoAdapter implements DocumentIoPort {
  async read(path: string, authorizationGrant?: string): Promise<ReadDocumentResult> {
    if (!isTauri()) {
      throw new Error("Document I/O requires the Tauri runtime");
    }
    return invokeCommand<ReadDocumentResult>("read_document", {
      path,
      grantId: authorizationGrant,
    });
  }

  async saveAtomic(request: SaveDocumentRequest): Promise<SaveDocumentResult> {
    if (!isTauri()) {
      throw new Error("Document I/O requires the Tauri runtime");
    }
    return invokeCommand<SaveDocumentResult>("save_document_atomic", { request });
  }

  async saveAsAtomic(request: SaveDocumentAsRequest): Promise<SaveDocumentResult> {
    if (!isTauri()) {
      throw new Error("Document I/O requires the Tauri runtime");
    }
    return invokeCommand<SaveDocumentResult>("save_document_as_atomic", { request });
  }

  async metadata(path: string): Promise<FileMetadataResult> {
    if (!isTauri()) {
      throw new Error("Document I/O requires the Tauri runtime");
    }
    return invokeCommand<FileMetadataResult>("get_document_metadata", { path });
  }
}

export const documentIoAdapter = new TauriDocumentIoAdapter();
