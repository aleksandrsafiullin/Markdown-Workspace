import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  DialogPort,
  OpenFileDialogOptions,
  OpenFolderDialogOptions,
  SaveFileDialogOptions,
} from "../../application/ports/dialog-port";
import {
  MARKDOWN_SAVE_FILTERS,
  OPEN_DOCUMENT_FILTERS,
} from "../../domain/document/document-dialog-filters";
import { i18n } from "../localization/init-i18n";
import { isTauri } from "./is-tauri";

export {
  MARKDOWN_SAVE_FILTERS,
  OPEN_DOCUMENT_FILTERS,
  SVG_SAVE_FILTERS,
} from "../../domain/document/document-dialog-filters";

/**
 * Raised when a native dialog is requested outside the Tauri runtime.
 * Cancel remains `null`; only unavailable / plugin failures throw.
 */
export class DialogUnavailableError extends Error {
  readonly messageKey = "errors.dialogDesktopOnly";

  constructor() {
    super("errors.dialogDesktopOnly");
    this.name = "DialogUnavailableError";
  }
}

function requireTauriDialogs(): void {
  if (!isTauri()) {
    throw new DialogUnavailableError();
  }
}

function localizedFilterName(name: string): string {
  if (name !== "All files" || !i18n.isInitialized) return name;
  return i18n.t("nativeDialog.allFiles");
}

export class TauriDialogAdapter implements DialogPort {
  async openFile(options: OpenFileDialogOptions = {}): Promise<string[] | null> {
    requireTauriDialogs();
    const selected = await open({
      title: options.title,
      multiple: options.multiple ?? false,
      filters: OPEN_DOCUMENT_FILTERS.map((filter) => ({
        name: localizedFilterName(filter.name),
        extensions: [...filter.extensions],
      })),
    });
    if (selected === null) {
      return null;
    }
    return Array.isArray(selected) ? selected : [selected];
  }

  async openFolder(options: OpenFolderDialogOptions = {}): Promise<string[] | null> {
    requireTauriDialogs();
    const selected = await open({
      title: options.title,
      multiple: options.multiple ?? false,
      directory: true,
    });
    if (selected === null) {
      return null;
    }
    return Array.isArray(selected) ? selected : [selected];
  }

  async saveFile(options: SaveFileDialogOptions = {}): Promise<string | null> {
    requireTauriDialogs();
    const filters =
      options.filters && options.filters.length > 0
        ? options.filters.map((filter) => ({
            name: localizedFilterName(filter.name),
            extensions: [...filter.extensions],
          }))
        : MARKDOWN_SAVE_FILTERS.map((filter) => ({
            name: localizedFilterName(filter.name),
            extensions: [...filter.extensions],
          }));
    return save({
      title: options.title,
      defaultPath: options.defaultPath ?? options.defaultName,
      filters,
    });
  }
}

export const dialogAdapter = new TauriDialogAdapter();
