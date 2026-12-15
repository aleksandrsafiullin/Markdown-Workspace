import type {
  BrowserFilePickerPort,
  PickMarkdownFilesOptions,
} from "../../application/ports/browser-file-picker-port";
import {
  isOpenableTextDocumentName,
  OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT,
} from "../../domain/document/svg-filename";

/**
 * After the window regains focus / becomes visible, wait this long for
 * `change` / `cancel` before treating an unresolved dialog as cancel.
 * Some browsers dismiss the picker without either event.
 */
export const PICKER_UNRESOLVED_CANCEL_MS = 300;

/**
 * Hidden `<input type="file">` picker for non-Tauri Open.
 * No Tauri imports — safe for browser / `pnpm dev` web shell.
 */
export class BrowserFilePickerAdapter implements BrowserFilePickerPort {
  async pickMarkdownFiles(
    options: PickMarkdownFilesOptions = {},
  ): Promise<File[] | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT;
      input.multiple = options.multiple ?? false;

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

      const settle = (files: File[] | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(files);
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
        const openable = Array.from(list).filter((file) =>
          isOpenableTextDocumentName(file.name),
        );
        settle(openable.length > 0 ? openable : null);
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

export const browserFilePickerAdapter = new BrowserFilePickerAdapter();
