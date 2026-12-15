import type {
  FileMetadataResult,
  ReadDocumentResult,
  SaveDocumentRequest,
  SaveDocumentAsRequest,
  SaveDocumentResult,
} from "../../domain/document/types";

export interface DocumentIoPort {
  read(path: string, authorizationGrant?: string): Promise<ReadDocumentResult>;
  saveAtomic(request: SaveDocumentRequest): Promise<SaveDocumentResult>;
  readonly saveAsAtomic?: (
    request: SaveDocumentAsRequest,
  ) => Promise<SaveDocumentResult>;
  metadata(path: string): Promise<FileMetadataResult>;
}
