import type { LineEnding, SupportedEncoding } from "../../domain/document/types";
import type {
  RecoverySnapshot,
  RecoverySnapshotSummary,
} from "../../domain/recovery/recovery-types";

export interface WriteRecoverySnapshotInput {
  readonly documentId: string;
  readonly displayName: string;
  readonly canonicalPath: string | null;
  readonly revision: number;
  readonly text: string;
  readonly encoding: SupportedEncoding;
  readonly lineEnding: LineEnding;
  readonly hadFinalNewline: boolean;
  readonly baseContentHash: string | null;
  readonly retentionDays: number;
}

export interface WriteRecoverySnapshotResult {
  readonly snapshotId: string;
  readonly contentHash: string;
  readonly capturedAtMs: number;
  readonly generation: "current" | "previous";
  readonly totalBlobBytes: number;
  /** Docs that lost durable recovery coverage due to GC during this write. */
  readonly deletedDocumentIds: readonly string[];
}

export interface ListRecoverySnapshotsInput {
  readonly documentId?: string;
  readonly retentionDays: number;
}

export interface ListRecoverySnapshotsResult {
  readonly snapshots: readonly RecoverySnapshotSummary[];
  readonly deletedDocumentIds: readonly string[];
}

export interface RecoveryPort {
  writeSnapshot(
    input: WriteRecoverySnapshotInput,
  ): Promise<WriteRecoverySnapshotResult>;
  listSnapshots(
    input: ListRecoverySnapshotsInput,
  ): Promise<ListRecoverySnapshotsResult>;
  readSnapshot(snapshotId: string): Promise<RecoverySnapshot>;
  deleteSnapshot(
    selector: { snapshotId: string } | { documentId: string },
  ): Promise<void>;
  clearAll(): Promise<void>;
}
