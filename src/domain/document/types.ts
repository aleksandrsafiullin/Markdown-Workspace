import type { ExternalChangeState } from "../conflict/external-change";

export type DocumentId = string;
export type WorkspaceRootId = string;

export type ViewMode = "read" | "split" | "edit";
export type LineEnding = "lf" | "crlf";
export type SupportedEncoding = "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be";

export interface DiskFingerprint {
  readonly byteLength: number;
  readonly modifiedAtMs: number;
  readonly contentHash: string;
  readonly fileId?: string;
}

export interface DocumentLocation {
  readonly canonicalPath: string;
  readonly displayPath: string;
  readonly workspaceRootId?: WorkspaceRootId;
}

export interface DocumentSession {
  readonly id: DocumentId;
  readonly location: DocumentLocation | null;
  readonly displayName: string;
  readonly text: string;
  readonly baseText: string;
  readonly diskFingerprint: DiskFingerprint | null;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
  readonly isDirty: boolean;
  readonly isReadOnly: boolean;
  /** Per-document; invariant with `previewVisible`: at least one true. */
  readonly editorVisible: boolean;
  /** Per-document; invariant with `editorVisible`: at least one true. */
  readonly previewVisible: boolean;
  readonly externalChange: ExternalChangeState;
  readonly recoveryRevision: number;
  readonly lastExplicitSaveAtMs: number | null;
}

export interface ReadDocumentResult {
  readonly text: string;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
  readonly fingerprint: DiskFingerprint;
  readonly canonicalPath: string;
  readonly displayPath: string;
  readonly softSizeWarning: boolean;
  readonly isReadOnly: boolean;
}

export interface SaveDocumentRequest {
  readonly path: string;
  readonly text: string;
  readonly expectedFingerprint: DiskFingerprint | null;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
}

export interface SaveDocumentAsRequest {
  readonly leaseId: string;
  readonly text: string;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
}

export interface SaveDocumentResult {
  readonly fingerprint: DiskFingerprint;
  readonly canonicalPath: string;
}

export interface FileMetadataResult {
  readonly canonicalPath: string;
  readonly displayPath: string;
  readonly exists: boolean;
  readonly fingerprint: DiskFingerprint | null;
  readonly encoding: SupportedEncoding | null;
  readonly lineEnding: LineEnding | null;
  readonly hadFinalNewline: boolean | null;
  readonly softSizeWarning: boolean;
  readonly isReadOnly: boolean;
}
