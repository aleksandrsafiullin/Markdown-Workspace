import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { FileWatchReconcilePort } from "../../application/ports/file-watch-reconcile-port";
import type { FileWatchReconciledBatch } from "../../domain/watch/file-watch-reconcile";
import {
  FILE_WATCH_RECONCILED_EVENT,
  isFileWatchReconciledBatch,
} from "../../domain/watch/file-watch-reconcile";
import { isTauri } from "./is-tauri";

export class TauriFileWatchReconcileAdapter implements FileWatchReconcilePort {
  async subscribeReconciled(
    handler: (batch: FileWatchReconciledBatch) => void,
    options?: { readonly subscriptionId?: string },
  ): Promise<() => void> {
    if (!isTauri()) {
      return () => undefined;
    }

    const unlisten: UnlistenFn = await listen<unknown>(
      FILE_WATCH_RECONCILED_EVENT,
      (event) => {
        if (!isFileWatchReconciledBatch(event.payload)) {
          return;
        }
        if (
          options?.subscriptionId &&
          event.payload.subscriptionId !== options.subscriptionId
        ) {
          return;
        }
        handler(event.payload);
      },
    );

    return () => {
      unlisten();
    };
  }
}

export const fileWatchReconcileAdapter = new TauriFileWatchReconcileAdapter();
