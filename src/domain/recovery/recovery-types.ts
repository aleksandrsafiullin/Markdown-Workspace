import type { DocumentId, LineEnding, SupportedEncoding } from "../document/types";

export const RECOVERY_SCHEMA_VERSION = 1 as const;

export type RecoveryGeneration = "current" | "previous";

export interface RecoveryManifestEntryV1 {
  readonly snapshotId: string;
  readonly documentId: DocumentId;
  readonly displayName: string;
  readonly canonicalPath: string | null;
  readonly revision: number;
  readonly capturedAtMs: number;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
  readonly baseContentHash: string | null;
  readonly generation: RecoveryGeneration;
  readonly blobChecksum: string;
}

export interface RecoverySnapshotSummary {
  readonly snapshotId: string;
  readonly documentId: DocumentId;
  readonly displayName: string;
  readonly canonicalPath: string | null;
  readonly revision: number;
  readonly capturedAtMs: number;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
  readonly baseContentHash: string | null;
  readonly generation: RecoveryGeneration;
}

/** @deprecated Prefer snapshotId — kept for selectLatestSnapshot callers. */
export type RecoverySnapshotSummaryLegacy = RecoverySnapshotSummary & {
  readonly id?: string;
};

export interface RecoverySnapshot {
  readonly schemaVersion: typeof RECOVERY_SCHEMA_VERSION;
  readonly snapshotId: string;
  readonly documentId: DocumentId;
  readonly displayName: string;
  readonly canonicalPath: string | null;
  readonly revision: number;
  readonly capturedAtMs: number;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
  readonly baseContentHash: string | null;
  readonly contentHash: string;
  readonly text: string;
  readonly checksum: string;
}

/** Startup recovery choices. */
export type RecoveryStartupAction =
  | { readonly kind: "restore"; readonly snapshotId: string }
  | { readonly kind: "save_as"; readonly snapshotId: string }
  | { readonly kind: "discard"; readonly snapshotId: string };

export function selectLatestSnapshot(
  snapshots: readonly RecoverySnapshotSummary[],
  documentId: DocumentId,
): RecoverySnapshotSummary | null {
  const matches = snapshots.filter((snapshot) => snapshot.documentId === documentId);
  if (matches.length === 0) {
    return null;
  }
  return matches.reduce((latest, current) =>
    current.revision > latest.revision ? current : latest,
  );
}
