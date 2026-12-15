export interface SessionDocumentEntryV1 {
  readonly documentId: string;
  readonly canonicalPath: string | null;
  readonly displayName: string;
  /**
   * Legacy triad string for older readers. Prefer `editorVisible` /
   * `previewVisible` when present; restore still accepts this alone.
   */
  readonly viewMode: string;
  /** Present on writes after VM-01; optional for legacy session restore. */
  readonly editorVisible?: boolean;
  /** Present on writes after VM-01; optional for legacy session restore. */
  readonly previewVisible?: boolean;
  readonly isActive: boolean;
}

export interface SessionStateV1 {
  readonly schemaVersion: 1;
  readonly documents: readonly SessionDocumentEntryV1[];
  readonly activeDocumentId: string | null;
}

export interface RecentItemV1 {
  readonly canonicalPath: string;
  readonly displayName: string;
  readonly lastOpenedAtMs: number;
}

export interface RecentItemsV1 {
  readonly schemaVersion: 1;
  readonly items: readonly RecentItemV1[];
}

export const SESSION_SCHEMA_VERSION = 1 as const;
export const RECENT_SCHEMA_VERSION = 1 as const;
export const MAX_RECENT_ITEMS = 20;

export const EMPTY_SESSION_STATE_V1: SessionStateV1 = {
  schemaVersion: SESSION_SCHEMA_VERSION,
  documents: [],
  activeDocumentId: null,
};

export const EMPTY_RECENT_ITEMS_V1: RecentItemsV1 = {
  schemaVersion: RECENT_SCHEMA_VERSION,
  items: [],
};
