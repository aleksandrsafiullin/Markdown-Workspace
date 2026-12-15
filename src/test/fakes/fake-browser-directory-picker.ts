import type {
  BrowserDirectoryPickerPort,
  PickedWebDirectory,
} from "../../application/ports/browser-directory-picker-port";

export class FakeBrowserDirectoryPicker implements BrowserDirectoryPickerPort {
  private result: PickedWebDirectory | null = null;
  private error: Error | null = null;
  callCount = 0;

  setResult(result: PickedWebDirectory | null): void {
    this.result = result;
    this.error = null;
  }

  setError(error: Error): void {
    this.error = error;
    this.result = null;
  }

  async pickDirectory(): Promise<PickedWebDirectory | null> {
    this.callCount += 1;
    if (this.error) {
      throw this.error;
    }
    return this.result;
  }
}
