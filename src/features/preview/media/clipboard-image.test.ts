import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyImageToClipboard } from "./clipboard-image";

const isTauriMock = vi.hoisted(() => vi.fn(() => false));

vi.mock("../../../infrastructure/tauri/is-tauri", () => ({
  isTauri: () => isTauriMock(),
}));

const writeImageMock = vi.hoisted(() =>
  vi.fn<(bytes: Uint8Array) => Promise<void>>(async () => undefined),
);

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeImage: (bytes: Uint8Array) => writeImageMock(bytes),
}));

const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function tinyPngBytes(): Uint8Array {
  return Uint8Array.from(atob(TINY_PNG_B64), (character) => character.charCodeAt(0));
}

function tinyPngBlob(type = "image/png"): Blob {
  return new Blob([tinyPngBytes()], { type });
}

describe("copyImageToClipboard", () => {
  beforeEach(() => {
    isTauriMock.mockReturnValue(false);
    writeImageMock.mockReset();
    writeImageMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns unavailable when clipboard.write is missing", async () => {
    vi.stubGlobal("navigator", { clipboard: undefined });
    expect(await copyImageToClipboard(tinyPngBlob())).toEqual({
      kind: "failed",
      reason: "unavailable",
    });
  });

  it("writes PNG via ClipboardItem with Promise values (WebKit)", async () => {
    const write = vi.fn<(items: ClipboardItem[]) => Promise<void>>(
      async () => undefined,
    );
    let captured: Record<string, unknown> | null = null;
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        readonly types: string[];
        constructor(public readonly items: Record<string, unknown>) {
          captured = items;
          this.types = Object.keys(items);
        }
      },
    );

    const blob = tinyPngBlob();
    expect(await copyImageToClipboard(blob)).toEqual({ kind: "copied" });
    expect(write).toHaveBeenCalledOnce();
    expect(captured).toBeTruthy();
    expect(Object.keys(captured!)).toEqual(["image/png"]);
    // WebKit requires Promise<Blob>, not bare Blob.
    expect(captured!["image/png"]).toBeInstanceOf(Promise);
    await expect(captured!["image/png"] as Promise<Blob>).resolves.toBeInstanceOf(Blob);
  });

  it.each([
    ["honest SVG", "image/svg+xml"],
    ["empty-MIME SVG", ""],
    ["PNG-MIME spoofed SVG", "image/png"],
  ])("rejects %s by bytes before clipboard write", async (_name, type) => {
    const write = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(_items: Record<string, unknown>) {}
      },
    );

    const outcome = await copyImageToClipboard(
      new Blob(["<svg><script>alert(1)</script></svg>"], {
        type,
      }),
    );
    expect(outcome).toEqual({ kind: "failed", reason: "invalid" });
    expect(write).not.toHaveBeenCalled();
  });

  it("rejects a too-short image/png payload", async () => {
    const write = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(_items: Record<string, unknown>) {}
      },
    );

    expect(
      await copyImageToClipboard(
        new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" }),
      ),
    ).toEqual({ kind: "failed", reason: "invalid" });
    expect(write).not.toHaveBeenCalled();
  });

  it("maps NotAllowedError to denied", async () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    vi.stubGlobal("navigator", {
      clipboard: {
        write: async () => {
          throw err;
        },
      },
    });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(_items: Record<string, unknown>) {}
      },
    );

    expect(await copyImageToClipboard(tinyPngBlob())).toEqual({
      kind: "failed",
      reason: "denied",
    });
  });

  it("returns invalid when parts are empty", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { write: vi.fn(async () => undefined) },
    });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(_items: Record<string, unknown>) {}
      },
    );
    expect(await copyImageToClipboard({})).toEqual({
      kind: "failed",
      reason: "invalid",
    });
  });

  it("in Tauri prefers native writeImage with PNG bytes", async () => {
    isTauriMock.mockReturnValue(true);
    const write = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(_items: Record<string, unknown>) {}
      },
    );

    const pngBytes = tinyPngBytes();
    const outcome = await copyImageToClipboard({
      png: new Blob([pngBytes], { type: "image/png" }),
    });
    expect(outcome).toEqual({ kind: "copied" });
    expect(writeImageMock).toHaveBeenCalledOnce();
    const arg = writeImageMock.mock.calls[0]![0];
    expect(arg).toBeInstanceOf(Uint8Array);
    expect(Array.from(arg)).toEqual(Array.from(pngBytes));
    expect(write).not.toHaveBeenCalled();
  });

  it("falls back to web clipboard when Tauri writeImage fails", async () => {
    isTauriMock.mockReturnValue(true);
    writeImageMock.mockRejectedValue(new Error("native fail"));
    const write = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(_items: Record<string, unknown>) {}
      },
    );

    const outcome = await copyImageToClipboard(tinyPngBlob());
    expect(outcome).toEqual({ kind: "copied" });
    expect(writeImageMock).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
  });
});
