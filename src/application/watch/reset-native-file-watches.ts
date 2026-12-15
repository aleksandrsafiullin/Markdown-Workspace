import { fileWatchAdapter } from "../../infrastructure/tauri/file-watch-adapter";

let once: Promise<void> | null = null;

/**
 * Drop orphaned native watch subscriptions once per webview lifetime.
 * Vite HMR remounts leave Rust `files`/`roots` subs alive; reconcile used to
 * emit to only the first matching id, so orphans stole live FE events.
 */
export function resetNativeFileWatchesOnce(): Promise<void> {
  if (!once) {
    once = fileWatchAdapter
      .stopAll()
      .then(() => undefined)
      .catch(() => undefined);
  }
  return once;
}
