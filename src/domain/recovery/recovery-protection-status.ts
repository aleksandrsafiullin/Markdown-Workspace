import type { DocumentId } from "../document/types";

export type RecoveryProtectionErrorReason =
  "write_failed" | "budget" | "corruption" | "io";

export interface RecoveryDocProtectionState {
  readonly lastOkAtMs: number | null;
  readonly lastOkRevision: number | null;
  readonly lastOkContentHash: string | null;
  readonly lastError: {
    readonly reason: RecoveryProtectionErrorReason;
    readonly retryable: boolean;
  } | null;
}

export type RecoveryProtectionAggregate =
  | { readonly kind: "disabled" }
  | {
      readonly kind: "unavailable";
      readonly reason: RecoveryProtectionErrorReason;
      readonly retryable: boolean;
    }
  | { readonly kind: "pending"; readonly documentIds: readonly DocumentId[] }
  | { readonly kind: "protected" }
  | { readonly kind: "clean" };

export interface DirtyRecoveryDoc {
  readonly documentId: DocumentId;
  readonly recoveryRevision: number;
}

/**
 * Aggregate precedence (D8.2): disabled > unavailable > pending > protected > clean.
 */
export function computeRecoveryProtectionAggregate(input: {
  readonly enabled: boolean;
  readonly dirtyDocs: readonly DirtyRecoveryDoc[];
  readonly perDoc: ReadonlyMap<DocumentId, RecoveryDocProtectionState>;
}): RecoveryProtectionAggregate {
  if (!input.enabled) {
    return { kind: "disabled" };
  }

  if (input.dirtyDocs.length === 0) {
    return { kind: "clean" };
  }

  for (const doc of input.dirtyDocs) {
    const state = input.perDoc.get(doc.documentId);
    if (
      state?.lastError &&
      (state.lastOkRevision === null || state.lastOkRevision < doc.recoveryRevision)
    ) {
      return {
        kind: "unavailable",
        reason: state.lastError.reason,
        retryable: state.lastError.retryable,
      };
    }
  }

  const pendingIds: DocumentId[] = [];
  for (const doc of input.dirtyDocs) {
    const state = input.perDoc.get(doc.documentId);
    const okForRevision =
      state?.lastOkRevision !== null &&
      state?.lastOkRevision !== undefined &&
      state.lastOkRevision >= doc.recoveryRevision;
    if (!okForRevision) {
      pendingIds.push(doc.documentId);
    }
  }

  if (pendingIds.length > 0) {
    return { kind: "pending", documentIds: pendingIds };
  }

  return { kind: "protected" };
}

export function isRecoveryClaimingProtection(
  aggregate: RecoveryProtectionAggregate,
): boolean {
  return aggregate.kind === "protected";
}
