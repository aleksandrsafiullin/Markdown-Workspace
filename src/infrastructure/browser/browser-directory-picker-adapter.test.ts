import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BrowserDirectoryPickerAdapter,
  WEB_DIRECTORY_PICKER_UNSUPPORTED_KEY,
  WebDirectoryPickerUnsupportedError,
} from "./browser-directory-picker-adapter";
import { PICKER_UNRESOLVED_CANCEL_MS } from "./browser-file-picker-adapter";

type FakeInput = HTMLInputElement & {
  files: FileList | null;
  webkitdirectory: boolean;
  dispatchChange: () => void;
  dispatchCancel: () => void;
};

function createFakeInput(): FakeInput {
  const listeners = new Map<string, Set<() => void>>();
  let files: FileList | null = null;
  let multiple = false;
  let type = "";
  let webkitdirectory = false;

  const input = {
    get type() {
      return type;
    },
    set type(value: string) {
      type = value;
    },
    get multiple() {
      return multiple;
    },
    set multiple(value: boolean) {
      multiple = value;
    },
    get webkitdirectory() {
      return webkitdirectory;
    },
    set webkitdirectory(value: boolean) {
      webkitdirectory = value;
    },
    get files() {
      return files;
    },
    set files(value: FileList | null) {
      files = value;
    },
    click: vi.fn(),
    addEventListener(event: string, handler: () => void) {
      const set = listeners.get(event) ?? new Set();
      set.add(handler);
      listeners.set(event, set);
    },
    removeEventListener(event: string, handler: () => void) {
      listeners.get(event)?.delete(handler);
    },
    dispatchChange() {
      for (const handler of listeners.get("change") ?? []) {
        handler();
      }
    },
    dispatchCancel() {
      for (const handler of listeners.get("cancel") ?? []) {
        handler();
      }
    },
  } as unknown as FakeInput;

  return input;
}

function fileListOf(...files: File[]): FileList {
  const list = {
    length: files.length,
    item: (index: number) => files[index] ?? null,
    *[Symbol.iterator]() {
      yield* files;
    },
  };
  files.forEach((file, index) => {
    Object.defineProperty(list, index, { value: file, enumerable: true });
  });
  return list as unknown as FileList;
}

function webkitFile(relativePath: string): File {
  const name = relativePath.split("/").pop() ?? relativePath;
  const file = new File(["x"], name);
  Object.defineProperty(file, "webkitRelativePath", {
    value: relativePath,
    configurable: true,
  });
  return file;
}

describe("BrowserDirectoryPickerAdapter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    Reflect.deleteProperty(window, "showDirectoryPicker");
  });

  it("prefers showDirectoryPicker when present", async () => {
    const handle = {
      kind: "directory",
      name: "Docs",
    } as FileSystemDirectoryHandle;
    const showDirectoryPicker = vi.fn().mockResolvedValue(handle);
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: showDirectoryPicker,
    });

    const adapter = new BrowserDirectoryPickerAdapter();
    const result = await adapter.pickDirectory();

    expect(showDirectoryPicker).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(result).toEqual({
      kind: "fsa",
      displayName: "Docs",
      capability: "readwrite",
      handle,
    });
  });

  it("returns null when showDirectoryPicker aborts", async () => {
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError")),
    });

    const adapter = new BrowserDirectoryPickerAdapter();
    await expect(adapter.pickDirectory()).resolves.toBeNull();
  });

  it("retries without mode when readwrite options throw TypeError", async () => {
    const handle = { kind: "directory", name: "X" } as FileSystemDirectoryHandle;
    const showDirectoryPicker = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("mode"))
      .mockResolvedValueOnce(handle);
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: showDirectoryPicker,
    });

    const adapter = new BrowserDirectoryPickerAdapter();
    const result = await adapter.pickDirectory();
    expect(showDirectoryPicker).toHaveBeenCalledTimes(2);
    expect(showDirectoryPicker).toHaveBeenLastCalledWith();
    expect(result?.kind).toBe("fsa");
  });

  it("falls back to webkitdirectory when FSA is absent", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserDirectoryPickerAdapter();
    const pending = adapter.pickDirectory();

    expect(fake.type).toBe("file");
    expect(fake.multiple).toBe(true);
    expect(fake.webkitdirectory).toBe(true);
    expect(fake.click).toHaveBeenCalledOnce();

    fake.files = fileListOf(webkitFile("MyFolder/a.md"));
    fake.dispatchChange();

    await expect(pending).resolves.toMatchObject({
      kind: "webkit",
      displayName: "MyFolder",
      capability: "readonly",
    });
  });

  it("returns null on webkitdirectory cancel", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserDirectoryPickerAdapter();
    const pending = adapter.pickDirectory();
    fake.dispatchCancel();
    await expect(pending).resolves.toBeNull();
  });

  it("returns null via focus fallback when webkit dialog yields no events", async () => {
    vi.useFakeTimers();
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserDirectoryPickerAdapter();
    const pending = adapter.pickDirectory();
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(PICKER_UNRESOLVED_CANCEL_MS);
    await expect(pending).resolves.toBeNull();
  });

  it("throws typed unsupported error when no picker surface exists", async () => {
    vi.spyOn(document, "createElement").mockImplementation(() => {
      // input without webkitdirectory support
      return {} as HTMLInputElement;
    });

    const adapter = new BrowserDirectoryPickerAdapter();
    await expect(adapter.pickDirectory()).rejects.toBeInstanceOf(
      WebDirectoryPickerUnsupportedError,
    );
    try {
      await adapter.pickDirectory();
    } catch (error) {
      expect(error).toMatchObject({
        messageKey: WEB_DIRECTORY_PICKER_UNSUPPORTED_KEY,
      });
    }
  });
});
