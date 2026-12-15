import { useSyncExternalStore } from "react";

/**
 * Ephemeral process-memory UI flag for “Show unsaved changes”.
 * Default OFF; not AppSettings / session restore.
 */
type Listener = () => void;

let enabled = false;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getUnsavedHighlightEnabled(): boolean {
  return enabled;
}

export function setUnsavedHighlightEnabled(next: boolean): void {
  if (enabled === next) {
    return;
  }
  enabled = next;
  emit();
}

export function toggleUnsavedHighlightEnabled(): void {
  setUnsavedHighlightEnabled(!enabled);
}

export function subscribeUnsavedHighlightUi(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getUnsavedHighlightUiSnapshot(): boolean {
  return enabled;
}

export function useUnsavedHighlightEnabled(): boolean {
  return useSyncExternalStore(
    subscribeUnsavedHighlightUi,
    getUnsavedHighlightUiSnapshot,
    getUnsavedHighlightUiSnapshot,
  );
}

/** Test helper — resets to default OFF without clearing subscribers. */
export function resetUnsavedHighlightUiStoreForTests(): void {
  enabled = false;
  emit();
}
