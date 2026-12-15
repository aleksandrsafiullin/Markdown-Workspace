import type { FileWatchService } from "../watch/file-watch-service";
import { resetNativeFileWatchesOnce } from "../watch/reset-native-file-watches";
import type { NormalizedFileEventBatch } from "../../domain/watch/file-watch";
import { WATCH_DEBOUNCE_MS } from "../../domain/watch/file-watch";
import { normalizeTreePath } from "../../domain/workspace/file-tree";

const TREE_STRUCTURE_KINDS = new Set(["created", "removed", "renamed"]);

export interface DirectoryInvalidation {
  /** Parent directories whose listings should be re-fetched. */
  readonly directories: readonly string[];
  /** True when the watcher dropped events — refresh all loaded roots. */
  readonly overflow: boolean;
}

export type DirectoryInvalidationListener = (
  invalidation: DirectoryInvalidation,
) => void;

/**
 * Parent directory of a file/folder path. Normalizes separators; preserves
 * a leading `/` for Unix roots and `C:/`-style drive roots.
 */
export function parentDirectoryPath(path: string): string {
  const normalized = normalizeTreePath(path);
  const index = normalized.lastIndexOf("/");
  if (index < 0) {
    return normalized;
  }
  if (index === 0) {
    return "/";
  }
  const parent = normalized.slice(0, index);
  // Keep Windows drive root as `C:/` so it still looks like a directory path.
  if (/^[A-Za-z]:$/.test(parent)) {
    return `${parent}/`;
  }
  return parent;
}

/**
 * Derive which directory listings need refresh from a normalized watch batch.
 * Ignores pure `modified` / `metadataChanged` (content/meta only).
 */
export function directoriesToInvalidateFromBatch(
  batch: NormalizedFileEventBatch,
): DirectoryInvalidation {
  const directories = new Set<string>();
  for (const event of batch.events) {
    if (!TREE_STRUCTURE_KINDS.has(event.kind)) {
      continue;
    }
    if (event.path) {
      directories.add(parentDirectoryPath(event.path));
    }
    if (event.kind === "renamed" && event.previousPath) {
      directories.add(parentDirectoryPath(event.previousPath));
    }
  }
  return {
    directories: [...directories],
    overflow: batch.overflowDropped,
  };
}

function rootPathsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every(
    (path, index) => normalizeTreePath(path) === normalizeTreePath(b[index]!),
  );
}

/**
 * Keeps a roots-mode watch over authorized workspace roots and fans out
 * structure-changing FS events to directory-invalidation listeners (file tree).
 */
export class WorkspaceRootWatchCoordinator {
  private subscriptionId: string | null = null;
  private watchedRoots: readonly string[] = [];
  private syncGeneration = 0;
  private readonly listeners = new Set<DirectoryInvalidationListener>();
  private pendingDirectories = new Set<string>();
  private pendingOverflow = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private eventLoopAbort: AbortController | null = null;

  constructor(private readonly fileWatch: FileWatchService) {}

  /**
   * Rebuild roots watch for the given canonical authorized root paths.
   * Empty → stop subscription. No-op when the set is unchanged and active.
   */
  async syncRoots(paths: readonly string[]): Promise<void> {
    await resetNativeFileWatchesOnce();
    const unique = [
      ...new Set(
        paths.filter((path) => path.length > 0).map((path) => normalizeTreePath(path)),
      ),
    ].sort();

    if (
      unique.length > 0 &&
      rootPathsEqual(unique, this.watchedRoots) &&
      this.subscriptionId
    ) {
      return;
    }

    const generation = ++this.syncGeneration;
    await this.teardownSubscription();
    if (generation !== this.syncGeneration) {
      return;
    }

    this.watchedRoots = unique;
    if (unique.length === 0) {
      return;
    }

    const subscription = await this.fileWatch.watchRoots(unique);
    if (generation !== this.syncGeneration) {
      await this.fileWatch.unwatch(subscription.subscriptionId);
      return;
    }

    this.subscriptionId = subscription.subscriptionId;
    const abort = new AbortController();
    this.eventLoopAbort = abort;

    void (async () => {
      try {
        for await (const batch of subscription.events) {
          if (abort.signal.aborted || generation !== this.syncGeneration) {
            break;
          }
          this.onBatch(batch);
        }
      } catch {
        // subscription aborted / error — ignore
      }
    })();
  }

  subscribeInvalidation(listener: DirectoryInvalidationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Currently watched root paths (normalized). */
  getWatchedRoots(): readonly string[] {
    return this.watchedRoots;
  }

  async dispose(): Promise<void> {
    this.syncGeneration += 1;
    this.watchedRoots = [];
    // Flush pending to listeners before dropping them (same as syncRoots teardown).
    await this.teardownSubscription();
    this.listeners.clear();
  }

  private onBatch(batch: NormalizedFileEventBatch): void {
    const derived = directoriesToInvalidateFromBatch(batch);
    if (derived.overflow) {
      this.pendingOverflow = true;
    }
    for (const directory of derived.directories) {
      this.pendingDirectories.add(directory);
    }
    if (!derived.overflow && derived.directories.length === 0) {
      return;
    }
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.flush();
    }, WATCH_DEBOUNCE_MS);
  }

  private flush(): void {
    const overflow = this.pendingOverflow;
    const directories = [...this.pendingDirectories];
    this.pendingDirectories.clear();
    this.pendingOverflow = false;
    if (!overflow && directories.length === 0) {
      return;
    }
    const invalidation: DirectoryInvalidation = { directories, overflow };
    for (const listener of this.listeners) {
      listener(invalidation);
    }
  }

  private clearDebounce(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private async teardownSubscription(): Promise<void> {
    // Deliver coalesced invalidations before dropping the subscription so a
    // mid-debounce syncRoots/rebuild does not lose create/remove/rename events.
    this.clearDebounce();
    this.flush();
    this.eventLoopAbort?.abort();
    this.eventLoopAbort = null;
    const id = this.subscriptionId;
    this.subscriptionId = null;
    if (id) {
      await this.fileWatch.unwatch(id);
    }
  }
}
