import type {
  BrowserFilePickerPort,
  PickMarkdownFilesOptions,
} from "../../application/ports/browser-file-picker-port";

export class FakeBrowserFilePicker implements BrowserFilePickerPort {
  private result: File[] | null = null;
  lastOptions: PickMarkdownFilesOptions | undefined;

  setResult(files: File[] | null): void {
    this.result = files;
  }

  async pickMarkdownFiles(options?: PickMarkdownFilesOptions): Promise<File[] | null> {
    this.lastOptions = options;
    if (this.result !== null && this.result.length === 0) {
      return null;
    }
    return this.result;
  }
}
