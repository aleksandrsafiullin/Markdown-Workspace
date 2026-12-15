import type { FileWatchReconciledBatch } from "../../domain/watch/file-watch-reconcile";

export type FileWatchReconcileUnsubscribe = () => void;

export interface FileWatchReconcilePort {
  /**
   * Subscribe to `file-watch://reconciled` batches.
   * Adapter filters by optional subscriptionId when provided.
   */
  subscribeReconciled(
    handler: (batch: FileWatchReconciledBatch) => void,
    options?: { readonly subscriptionId?: string },
  ): Promise<FileWatchReconcileUnsubscribe>;
}
