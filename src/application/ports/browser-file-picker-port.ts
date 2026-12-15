export interface PickMarkdownFilesOptions {
  /** When true, allow selecting multiple files. Defaults to `false`. */
  readonly multiple?: boolean;
}

/**
 * Thin picked-file shape for web Open (DOM `File` satisfies this).
 * `text()` is called only after the hard size gate.
 */
export interface PickedMarkdownFile {
  readonly name: string;
  readonly size: number;
  text(): Promise<string>;
}

/**
 * Browser-native Markdown file picker (hidden `<input type="file">`).
 * Returns `null` when the user cancels; otherwise a non-empty `File[]`.
 * DOM `File` objects carry content for web Open without Tauri dialogs.
 */
export interface BrowserFilePickerPort {
  pickMarkdownFiles(options?: PickMarkdownFilesOptions): Promise<File[] | null>;
}
