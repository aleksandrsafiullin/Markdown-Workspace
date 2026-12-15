/**
 * Capability of a picked web directory root.
 * - `readwrite` — File System Access API directory handle (same-file Save possible).
 * - `readonly` — webkitdirectory File blobs (Save → download later; not session RO).
 */
export type WebDirectoryCapability = "readwrite" | "readonly";

/**
 * FSA directory pick result. `handle` stays in infrastructure / handle-store;
 * application code should prefer `displayName` + `capability`.
 */
export interface PickedWebDirectoryFsa {
  readonly kind: "fsa";
  readonly displayName: string;
  readonly capability: "readwrite";
  readonly handle: FileSystemDirectoryHandle;
}

/**
 * webkitdirectory fallback: files carry `webkitRelativePath` for tree rebuild.
 */
export interface PickedWebDirectoryWebkit {
  readonly kind: "webkit";
  readonly displayName: string;
  readonly capability: "readonly";
  readonly files: readonly File[];
}

export type PickedWebDirectory = PickedWebDirectoryFsa | PickedWebDirectoryWebkit;

/**
 * Browser-native directory picker (FSA primary, webkitdirectory fallback).
 * Returns `null` when the user cancels.
 */
export interface BrowserDirectoryPickerPort {
  pickDirectory(): Promise<PickedWebDirectory | null>;
}
