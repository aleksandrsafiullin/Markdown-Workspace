export interface OpenFileDialogOptions {
  readonly title?: string;
  readonly multiple?: boolean;
}

export interface OpenFolderDialogOptions {
  readonly title?: string;
  readonly multiple?: boolean;
}

export interface SaveFileDialogFilter {
  readonly name: string;
  readonly extensions: readonly string[];
}

export interface SaveFileDialogOptions {
  readonly title?: string;
  readonly defaultPath?: string;
  readonly defaultName?: string;
  readonly filters?: readonly SaveFileDialogFilter[];
}

export interface DialogPort {
  openFile(options?: OpenFileDialogOptions): Promise<string[] | null>;
  openFolder(options?: OpenFolderDialogOptions): Promise<string[] | null>;
  saveFile(options?: SaveFileDialogOptions): Promise<string | null>;
}
