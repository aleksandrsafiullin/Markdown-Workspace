import type { DocumentId } from "../../domain/document/types";
import type {
  DirtyRecoveryDoc,
  RecoveryDocProtectionState,
  RecoveryProtectionAggregate,
  RecoveryProtectionErrorReason,
} from "../../domain/recovery/recovery-protection-status";
import {
  computeRecoveryProtectionAggregate,
  isRecoveryClaimingProtection,
} from "../../domain/recovery/recovery-protection-status";

export type RecoveryProtectionListener = (
  aggregate: RecoveryProtectionAggregate,
) => void;

export class RecoveryProtectionService {
  private readonly perDoc = new Map<DocumentId, RecoveryDocProtectionState>();
  private enabled = true;
  private dirtyDocs: readonly DirtyRecoveryDoc[] = [];
  private aggregate: RecoveryProtectionAggregate = { kind: "clean" };
  private readonly listeners = new Set<RecoveryProtectionListener>();
  private previousUnavailable = false;

  subscribe(listener: RecoveryProtectionListener): () => void {
    this.listeners.add(listener);
    listener(this.aggregate);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAggregate(): RecoveryProtectionAggregate {
    return this.aggregate;
  }

  getPerDocState(documentId: DocumentId): RecoveryDocProtectionState | null {
    return this.perDoc.get(documentId) ?? null;
  }

  isClaimingProtection(): boolean {
    return isRecoveryClaimingProtection(this.aggregate);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.recompute();
  }

  setDirtyDocs(dirtyDocs: readonly DirtyRecoveryDoc[]): void {
    this.dirtyDocs = dirtyDocs;
    this.recompute();
  }

  markWriteSuccess(
    documentId: DocumentId,
    revision: number,
    contentHash: string,
    atMs = Date.now(),
  ): void {
    this.perDoc.set(documentId, {
      lastOkAtMs: atMs,
      lastOkRevision: revision,
      lastOkContentHash: contentHash,
      lastError: null,
    });
    this.recompute();
  }

  markWriteFailure(
    documentId: DocumentId,
    reason: RecoveryProtectionErrorReason,
    retryable: boolean,
  ): void {
    const previous = this.perDoc.get(documentId);
    this.perDoc.set(documentId, {
      lastOkAtMs: previous?.lastOkAtMs ?? null,
      lastOkRevision: previous?.lastOkRevision ?? null,
      lastOkContentHash: previous?.lastOkContentHash ?? null,
      lastError: { reason, retryable },
    });
    this.recompute();
  }

  clearDocument(documentId: DocumentId): void {
    this.perDoc.delete(documentId);
    this.recompute();
  }

  /**
   * Drop durable-ok so a still-dirty doc becomes `pending` (e.g. Rust GC removed its blob).
   */
  invalidateDurableOk(documentId: DocumentId): void {
    const previous = this.perDoc.get(documentId);
    if (!previous) {
      this.perDoc.set(documentId, {
        lastOkAtMs: null,
        lastOkRevision: null,
        lastOkContentHash: null,
        lastError: null,
      });
      this.recompute();
      return;
    }
    this.perDoc.set(documentId, {
      lastOkAtMs: null,
      lastOkRevision: null,
      lastOkContentHash: null,
      lastError: null,
    });
    this.recompute();
  }

  clearAll(): void {
    this.perDoc.clear();
    this.recompute();
  }

  private recompute(): void {
    this.aggregate = computeRecoveryProtectionAggregate({
      enabled: this.enabled,
      dirtyDocs: this.dirtyDocs,
      perDoc: this.perDoc,
    });
    for (const listener of this.listeners) {
      listener(this.aggregate);
    }
  }

  /** True on first transition into aggregate unavailable (for notification). */
  consumeUnavailableTransition(): boolean {
    const isUnavailable = this.aggregate.kind === "unavailable";
    const shouldNotify = isUnavailable && !this.previousUnavailable;
    this.previousUnavailable = isUnavailable;
    return shouldNotify;
  }
}

export { isRecoveryClaimingProtection };
