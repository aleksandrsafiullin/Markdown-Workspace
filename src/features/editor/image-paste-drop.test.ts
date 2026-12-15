import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  consumeImageEvent,
  detectImageDrop,
  detectImagePaste,
  type ImagePasteCandidate,
} from "./image-paste-drop";

function makeFile(name: string, type: string, size = 8): File {
  const bytes = new Uint8Array(size);
  return new File([bytes], name, { type });
}

describe("image-paste-drop", () => {
  it("detects png paste and leaves non-image alone", () => {
    const file = makeFile("a.png", "image/png");
    const pasteEvent = {
      clipboardData: {
        files: [file] as unknown as FileList,
        items: [],
      },
    } as unknown as ClipboardEvent;
    Object.defineProperty(pasteEvent.clipboardData, "files", {
      value: {
        length: 1,
        0: file,
        item: (i: number) => (i === 0 ? file : null),
        [Symbol.iterator]: function* () {
          yield file;
        },
      },
    });

    const detected = detectImagePaste(pasteEvent);
    expect(detected?.extension).toBe("png");

    const textPaste = {
      clipboardData: {
        files: { length: 0, item: () => null, [Symbol.iterator]: function* () {} },
        items: [],
      },
    } as unknown as ClipboardEvent;
    expect(detectImagePaste(textPaste)).toBeNull();
  });

  it("calls preventDefault + stopPropagation synchronously before await", () => {
    const order: string[] = [];
    const candidate: ImagePasteCandidate = {
      file: makeFile("a.png", "image/png"),
      extension: "png",
      source: "paste",
      multiImageDrop: false,
    };

    const event = {
      preventDefault: () => {
        order.push("preventDefault");
      },
      stopPropagation: () => {
        order.push("stopPropagation");
      },
    } as unknown as Event;

    const parent = document.createElement("div");
    const view = new EditorView({
      state: EditorState.create({ doc: "" }),
      parent,
    });

    let resolveAsync: (() => void) | undefined;
    const asyncGate = new Promise<void>((resolve) => {
      resolveAsync = resolve;
    });

    consumeImageEvent(event, candidate, view, {
      isInert: () => false,
      onImage: () => {
        order.push("onImage-sync");
        void asyncGate.then(() => {
          order.push("after-await");
        });
      },
    });

    expect(order).toEqual(["preventDefault", "stopPropagation", "onImage-sync"]);
    expect(order).not.toContain("after-await");
    resolveAsync?.();
    view.destroy();
  });

  it("does not preventDefault when not an image", () => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const event = { preventDefault, stopPropagation } as unknown as Event;
    const parent = document.createElement("div");
    const view = new EditorView({
      state: EditorState.create({ doc: "" }),
      parent,
    });
    const consumed = consumeImageEvent(event, null, view, {
      isInert: () => false,
      onImage: vi.fn(),
    });
    expect(consumed).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
    view.destroy();
  });

  it("detects image drop by extension when mime empty", () => {
    const file = makeFile("shot.webp", "");
    const dropEvent = {
      dataTransfer: {
        files: {
          length: 1,
          0: file,
          item: (i: number) => (i === 0 ? file : null),
          [Symbol.iterator]: function* () {
            yield file;
          },
        },
      },
    } as unknown as DragEvent;
    expect(detectImageDrop(dropEvent)?.extension).toBe("webp");
  });
});
