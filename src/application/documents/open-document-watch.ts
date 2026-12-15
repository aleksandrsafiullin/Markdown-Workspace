import type { FileWatchReconcilePort } from "../ports/file-watch-reconcile-port";
import type { FileWatchService } from "../watch/file-watch-service";
import { resetNativeFileWatchesOnce } from "../watch/reset-native-file-watches";
import type {
  FileWatchReconciledBatch,
  FileWatchReconciledEvent,
} from "../../domain/watch/file-watch-reconcile";

export type DiskReconciledListener = (event: FileWatchReconciledEvent) => void;

const PATH_LIFECYCLE_OUTCOMES = new Set([
  "externallyDeleted",
  "externallyMoved",
  "externalChange",
]);

/**
 * Keeps a files-mode watch over open saved document paths and listens for
 * `file-watch://reconciled`. Fan-out:
 * - `subscribeDiskReconciled` → `externalChange` only (ExternalReload)
 * - `subscribePathLifecycle` → deleted / moved / externalChange (path-lifecycle)
 */
export class OpenDocumentWatchCoordinator {
  private subscriptionId: string | null = null;
  private unlistenReconcile: (() => void) | null = null;
  private watchedPaths: readonly string[] = [];
  private lastExternal: FileWatchReconciledEvent | null = null;
  private readonly externalListeners = new Set<DiskReconciledListener>();
  private readonly pathLifecycleListeners = new Set<DiskReconciledListener>();
  private syncGeneration = 0;

  constructor(
    private readonly fileWatch: FileWatchService,
    private readonly reconcilePort: FileWatchReconcilePort,
  ) {}

  /**
   * Rebuild files watch for the given canonical saved paths.
   * Empty paths → stop subscription.
   */
  async syncOpenPaths(paths: readonly string[]): Promise<void> {
    await resetNativeFileWatchesOnce();
    const unique = [...new Set(paths.filter((p) => p.length > 0))].sort();
    const same =
      unique.length === this.watchedPaths.length &&
      unique.every((path, index) => path === this.watchedPaths[index]);
    if (same && this.subscriptionId) {
      return;
    }

    const generation = ++this.syncGeneration;
    await this.teardownSubscription();
    if (generation !== this.syncGeneration) {
      return;
    }

    this.watchedPaths = unique;
    if (unique.length === 0) {
      return;
    }

    const subscription = await this.fileWatch.watchFiles(unique);
    if (generation !== this.syncGeneration) {
      await this.fileWatch.unwatch(subscription.subscriptionId);
      return;
    }

    this.subscriptionId = subscription.subscriptionId;
    // Drain raw batches so the async iterable does not back-pressure.
    void (async () => {
      try {
        for await (const _batch of subscription.events) {
          // intentional no-op
        }
      } catch {
        // subscription aborted / error — ignore
      }
    })();

    this.unlistenReconcile = await this.reconcilePort.subscribeReconciled(
      (batch) => this.onReconciledBatch(batch),
      { subscriptionId: subscription.subscriptionId },
    );
  }

  /**
   * P6-03: only `outcome === "externalChange"` events.
   */
  subscribeDiskReconciled(listener: DiskReconciledListener): () => void {
    this.externalListeners.add(listener);
    return () => {
      this.externalListeners.delete(listener);
    };
  }

  /**
   * P6-07: `externallyDeleted` | `externallyMoved` | `externalChange`.
   */
  subscribePathLifecycle(listener: DiskReconciledListener): () => void {
    this.pathLifecycleListeners.add(listener);
    return () => {
      this.pathLifecycleListeners.delete(listener);
    };
  }

  getLastExternalReconciled(): FileWatchReconciledEvent | null {
    return this.lastExternal;
  }

  async dispose(): Promise<void> {
    this.syncGeneration += 1;
    await this.teardownSubscription();
    this.externalListeners.clear();
    this.pathLifecycleListeners.clear();
    this.lastExternal = null;
  }

  private onReconciledBatch(batch: FileWatchReconciledBatch): void {
    for (const event of batch.events) {
      if (event.outcome === "externalChange") {
        this.lastExternal = event;
        for (const listener of this.externalListeners) {
          listener(event);
        }
      }
      if (PATH_LIFECYCLE_OUTCOMES.has(event.outcome)) {
        for (const listener of this.pathLifecycleListeners) {
          listener(event);
        }
      }
    }
  }

  private async teardownSubscription(): Promise<void> {
    this.unlistenReconcile?.();
    this.unlistenReconcile = null;
    const id = this.subscriptionId;
    this.subscriptionId = null;
    if (id) {
      await this.fileWatch.unwatch(id);
    }
  }
}
