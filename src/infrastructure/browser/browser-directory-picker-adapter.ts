import type {
  BrowserDirectoryPickerPort,
  PickedWebDirectory,
} from "../../application/ports/browser-directory-picker-port";
import { PICKER_UNRESOLVED_CANCEL_MS } from "./browser-file-picker-adapter";

/** Stable i18n key — strings land in WF-04. */
export const WEB_DIRECTORY_PICKER_UNSUPPORTED_KEY =
  "errors.webDirectoryPickerUnsupported" as const;

type ShowDirectoryPickerOptions = {
  readonly mode?: "read" | "readwrite";
};

type WindowWithDirectoryPicker = Window & {
  showDirectoryPicker?: (
    options?: ShowDirectoryPickerOptions,
  ) => Promise<FileSystemDirectoryHandle>;
};

/**
 * Raised when neither FSA `showDirectoryPicker` nor `webkitdirectory` is available.
 */
export class WebDirectoryPickerUnsupportedError extends Error {
  readonly messageKey = WEB_DIRECTORY_PICKER_UNSUPPORTED_KEY;

  constructor() {
    super(WEB_DIRECTORY_PICKER_UNSUPPORTED_KEY);
    this.name = "WebDirectoryPickerUnsupportedError";
  }
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "AbortError"
  );
}

function getShowDirectoryPicker():
  | ((options?: ShowDirectoryPickerOptions) => Promise<FileSystemDirectoryHandle>)
  | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  const fn = (window as WindowWithDirectoryPicker).showDirectoryPicker;
  return typeof fn === "function" ? fn.bind(window) : undefined;
}

function supportsWebkitDirectory(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const input = document.createElement("input");
  return "webkitdirectory" in input;
}

function displayNameFromWebkitFiles(files: readonly File[]): string | null {
  for (const file of files) {
    const relative = file.webkitRelativePath.replace(/\\/g, "/");
    const first = relative.split("/").find(Boolean);
    if (first) {
      return first;
    }
  }
  return null;
}

/**
 * Browser directory picker: File System Access API first, then webkitdirectory.
 * No Tauri imports — safe for `pnpm dev` web shell.
 */
export class BrowserDirectoryPickerAdapter implements BrowserDirectoryPickerPort {
  async pickDirectory(): Promise<PickedWebDirectory | null> {
    const showDirectoryPicker = getShowDirectoryPicker();
    if (showDirectoryPicker) {
      return this.pickWithFileSystemAccess(showDirectoryPicker);
    }
    if (supportsWebkitDirectory()) {
      return this.pickWithWebkitDirectory();
    }
    throw new WebDirectoryPickerUnsupportedError();
  }

  private async pickWithFileSystemAccess(
    showDirectoryPicker: (
      options?: ShowDirectoryPickerOptions,
    ) => Promise<FileSystemDirectoryHandle>,
  ): Promise<PickedWebDirectory | null> {
    try {
      let handle: FileSystemDirectoryHandle;
      try {
        handle = await showDirectoryPicker({ mode: "readwrite" });
      } catch (error) {
        if (isAbortError(error)) {
          return null;
        }
        // Some engines reject unknown `mode` with TypeError — retry bare.
        if (!(error instanceof TypeError)) {
          throw error;
        }
        handle = await showDirectoryPicker();
      }
      return {
        kind: "fsa",
        displayName: handle.name,
        capability: "readwrite",
        handle,
      };
    } catch (error) {
      if (isAbortError(error)) {
        return null;
      }
      throw error;
    }
  }

  private pickWithWebkitDirectory(): Promise<PickedWebDirectory | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.webkitdirectory = true;

      let settled = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = (): void => {
        input.removeEventListener("change", onChange);
        input.removeEventListener("cancel", onCancel);
        window.removeEventListener("focus", onWindowFocus);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        if (fallbackTimer !== undefined) {
          clearTimeout(fallbackTimer);
          fallbackTimer = undefined;
        }
      };

      const settle = (result: PickedWebDirectory | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(result);
      };

      const scheduleUnresolvedCancel = (): void => {
        if (settled || fallbackTimer !== undefined) {
          return;
        }
        fallbackTimer = setTimeout(() => {
          fallbackTimer = undefined;
          settle(null);
        }, PICKER_UNRESOLVED_CANCEL_MS);
      };

      const onWindowFocus = (): void => {
        scheduleUnresolvedCancel();
      };

      const onVisibilityChange = (): void => {
        if (document.visibilityState === "visible") {
          scheduleUnresolvedCancel();
        }
      };

      const onChange = (): void => {
        const list = input.files;
        if (!list || list.length === 0) {
          settle(null);
          return;
        }
        const files = Array.from(list);
        const displayName = displayNameFromWebkitFiles(files);
        if (!displayName) {
          settle(null);
          return;
        }
        settle({
          kind: "webkit",
          displayName,
          capability: "readonly",
          files,
        });
      };

      const onCancel = (): void => {
        settle(null);
      };

      input.addEventListener("change", onChange);
      input.addEventListener("cancel", onCancel);
      window.addEventListener("focus", onWindowFocus);
      document.addEventListener("visibilitychange", onVisibilityChange);
      input.click();
    });
  }
}

export const browserDirectoryPickerAdapter = new BrowserDirectoryPickerAdapter();
