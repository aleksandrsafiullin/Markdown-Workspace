import type {
  NormalizedFileEventBatch,
  WatchMode,
} from "../../domain/watch/file-watch";

export interface WatchSubscription {
  readonly subscriptionId: string;
  readonly events: AsyncIterable<NormalizedFileEventBatch>;
}

export interface FileWatchPort {
  watchFiles(paths: readonly string[]): Promise<WatchSubscription>;
  watchRoots(paths: readonly string[]): Promise<WatchSubscription>;
  unwatch(subscriptionId: string): Promise<void>;
  /** Drop every native subscription (HMR / webview remount cleanup). */
  stopAll(): Promise<{ readonly stoppedCount: number }>;
}

export type { WatchMode };
