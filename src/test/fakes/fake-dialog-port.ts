import type {
  DialogPort,
  OpenFileDialogOptions,
  OpenFolderDialogOptions,
  SaveFileDialogOptions,
} from "../../application/ports/dialog-port";

export class FakeDialogPort implements DialogPort {
  private openResult: string[] | null = null;
  private openFolderResult: string[] | null = null;
  private saveResult: string | null = null;
  lastSaveOptions: SaveFileDialogOptions | undefined;

  setOpenResult(paths: string[] | null): void {
    this.openResult = paths;
  }

  setOpenFolderResult(paths: string[] | null): void {
    this.openFolderResult = paths;
  }

  setSaveResult(path: string | null): void {
    this.saveResult = path;
  }

  async openFile(_options?: OpenFileDialogOptions): Promise<string[] | null> {
    return this.openResult;
  }

  async openFolder(_options?: OpenFolderDialogOptions): Promise<string[] | null> {
    return this.openFolderResult;
  }

  async saveFile(options?: SaveFileDialogOptions): Promise<string | null> {
    this.lastSaveOptions = options;
    return this.saveResult;
  }
}
