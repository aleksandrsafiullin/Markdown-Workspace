import type { FileWatchPort, WatchSubscription } from "../ports/file-watch-port";

interface RootSubscriptionRecord {
  readonly subscriptionId: string;
  readonly roots: readonly string[];
  readonly subscription: WatchSubscription;
}

function rootPathsEqual(a: string, b: string): boolean {
  const norm = (value: string): string => value.replace(/\\/g, "/").replace(/\/+$/, "");
  return norm(a) === norm(b);
}

export class FileWatchService {
  private readonly rootSubscriptions = new Map<string, RootSubscriptionRecord>();
  private readonly fileSubscriptions = new Set<string>();

  constructor(private readonly port: FileWatchPort) {}

  async watchFiles(paths: readonly string[]): Promise<WatchSubscription> {
    const subscription = await this.port.watchFiles(paths);
    this.fileSubscriptions.add(subscription.subscriptionId);
    return subscription;
  }

  async watchRoots(paths: readonly string[]): Promise<WatchSubscription> {
    const canonicalRoots = paths.map((path) => path);
    const subscription = await this.port.watchRoots(canonicalRoots);
    this.rootSubscriptions.set(subscription.subscriptionId, {
      subscriptionId: subscription.subscriptionId,
      roots: canonicalRoots,
      subscription,
    });
    return subscription;
  }

  async unwatch(subscriptionId: string): Promise<void> {
    this.rootSubscriptions.delete(subscriptionId);
    this.fileSubscriptions.delete(subscriptionId);
    await this.port.unwatch(subscriptionId);
  }

  /** Clear all native watches (orphans from webview remount / Vite HMR). */
  async stopAll(): Promise<{ readonly stoppedCount: number }> {
    this.rootSubscriptions.clear();
    this.fileSubscriptions.clear();
    return this.port.stopAll();
  }

  /**
   * Stops every roots-mode subscription that covers `canonicalRootPath`.
   * Called from WorkspaceService.removeRoot after the root is removed.
   */
  async stopSubscriptionsForRoot(canonicalRootPath: string): Promise<void> {
    const toStop: string[] = [];
    for (const record of this.rootSubscriptions.values()) {
      if (record.roots.some((root) => rootPathsEqual(root, canonicalRootPath))) {
        toStop.push(record.subscriptionId);
      }
    }
    for (const subscriptionId of toStop) {
      await this.unwatch(subscriptionId);
    }
  }

  activeRootSubscriptionIds(): readonly string[] {
    return [...this.rootSubscriptions.keys()];
  }
}

export function createFileWatchService(port: FileWatchPort): FileWatchService {
  return new FileWatchService(port);
}
