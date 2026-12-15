import { afterEach, describe, expect, it, vi } from "vitest";
import { OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT } from "../../domain/document/svg-filename";
import {
  BrowserFilePickerAdapter,
  PICKER_UNRESOLVED_CANCEL_MS,
} from "./browser-file-picker-adapter";

type FakeInput = HTMLInputElement & {
  files: FileList | null;
  dispatchChange: () => void;
  dispatchCancel: () => void;
};

function createFakeInput(): FakeInput {
  const listeners = new Map<string, Set<() => void>>();
  let files: FileList | null = null;
  let multiple = false;
  let accept = "";
  let type = "";

  const input = {
    get type() {
      return type;
    },
    set type(value: string) {
      type = value;
    },
    get accept() {
      return accept;
    },
    set accept(value: string) {
      accept = value;
    },
    get multiple() {
      return multiple;
    },
    set multiple(value: boolean) {
      multiple = value;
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

describe("BrowserFilePickerAdapter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("configures a detached file input and clicks it", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();

    expect(document.createElement).toHaveBeenCalledWith("input");
    expect(fake.type).toBe("file");
    expect(fake.accept).toBe(OPENABLE_TEXT_DOCUMENT_FILE_ACCEPT);
    expect(fake.multiple).toBe(false);
    expect(fake.click).toHaveBeenCalledOnce();

    fake.files = fileListOf(new File(["hi"], "note.md", { type: "text/markdown" }));
    fake.dispatchChange();
    await expect(pending).resolves.toHaveLength(1);
  });

  it("returns File[] on change with Markdown files", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles({ multiple: true });

    expect(fake.multiple).toBe(true);
    const a = new File(["a"], "a.md");
    const b = new File(["b"], "b.markdown");
    fake.files = fileListOf(a, b);
    fake.dispatchChange();

    const result = await pending;
    expect(result).toEqual([a, b]);
  });

  it("returns null on cancel", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    fake.dispatchCancel();

    await expect(pending).resolves.toBeNull();
  });

  it("returns null on empty change (cancel-equivalent)", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    fake.files = fileListOf();
    fake.dispatchChange();

    await expect(pending).resolves.toBeNull();
  });

  it("filters out non-openable names from the selection", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles({ multiple: true });
    const md = new File(["x"], "keep.md");
    const svg = new File(["<svg/>"], "icon.svg", { type: "image/svg+xml" });
    fake.files = fileListOf(md, svg, new File(["y"], "skip.txt"));
    fake.dispatchChange();

    await expect(pending).resolves.toEqual([md, svg]);
  });

  it("returns SVG-only selection", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    const svg = new File(["<svg/>"], "logo.SVG", { type: "image/svg+xml" });
    fake.files = fileListOf(svg);
    fake.dispatchChange();

    await expect(pending).resolves.toEqual([svg]);
  });

  it("returns null when selection has only non-openable files", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    fake.files = fileListOf(new File(["y"], "skip.txt"), new File(["z"], "x.png"));
    fake.dispatchChange();

    await expect(pending).resolves.toBeNull();
  });

  it("ignores a second settle after cancel", async () => {
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    fake.dispatchCancel();
    fake.files = fileListOf(new File(["x"], "late.md"));
    fake.dispatchChange();

    await expect(pending).resolves.toBeNull();
  });

  it("returns null via focus fallback when dialog yields no change/cancel", async () => {
    vi.useFakeTimers();
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(PICKER_UNRESOLVED_CANCEL_MS);

    await expect(pending).resolves.toBeNull();
  });

  it("returns null via visibilitychange fallback when dialog yields no events", async () => {
    vi.useFakeTimers();
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(PICKER_UNRESOLVED_CANCEL_MS);

    await expect(pending).resolves.toBeNull();
  });

  it("prefers change over focus fallback within the grace window", async () => {
    vi.useFakeTimers();
    const fake = createFakeInput();
    vi.spyOn(document, "createElement").mockReturnValue(fake);

    const adapter = new BrowserFilePickerAdapter();
    const pending = adapter.pickMarkdownFiles();
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(PICKER_UNRESOLVED_CANCEL_MS / 2);

    const file = new File(["x"], "late.md");
    fake.files = fileListOf(file);
    fake.dispatchChange();

    await expect(pending).resolves.toEqual([file]);
    await vi.advanceTimersByTimeAsync(PICKER_UNRESOLVED_CANCEL_MS);
  });
});
