import { afterEach, describe, expect, it, vi } from "vitest";
import { svgToPngBlob } from "./svg-to-png";

const TINY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#0f0"/></svg>';

describe("svgToPngBlob", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns empty for blank SVG", async () => {
    expect(await svgToPngBlob("")).toEqual({ ok: false, kind: "empty" });
    expect(await svgToPngBlob("   ")).toEqual({ ok: false, kind: "empty" });
  });

  it("returns oversized when maxEdge is invalid", async () => {
    expect(await svgToPngBlob(TINY_SVG, { maxEdge: 0 })).toEqual({
      ok: false,
      kind: "oversized",
    });
  });

  it("returns canvasFailed when image load fails", async () => {
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_url: string) {
          queueMicrotask(() => {
            this.onerror?.();
          });
        }
      },
    );
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock-svg",
      revokeObjectURL: vi.fn(),
    });

    expect(await svgToPngBlob(TINY_SVG)).toEqual({
      ok: false,
      kind: "canvasFailed",
    });
  });

  it("returns image/png Blob on happy path", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_url: string) {
          queueMicrotask(() => {
            this.onload?.();
          });
        }
      },
    );
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock-svg",
      revokeObjectURL: vi.fn(),
    });

    const getContext = vi.fn(() => ({
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    }));
    const toBlob = vi.fn((cb: (blob: Blob | null) => void) => {
      cb(new Blob([pngBytes], { type: "image/png" }));
    });
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext,
          toBlob,
        } as unknown as HTMLCanvasElement;
      }
      return document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    });

    const result = await svgToPngBlob(TINY_SVG);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.blob.type).toBe("image/png");
      expect(result.blob.size).toBeGreaterThan(0);
    }
    expect(getContext).toHaveBeenCalledWith("2d");
    expect(toBlob).toHaveBeenCalled();
  });

  it("upscales to minEdge for clipboard-quality raster", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    let canvasW = 0;
    let canvasH = 0;
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_url: string) {
          queueMicrotask(() => {
            this.onload?.();
          });
        }
      },
    );
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock-svg",
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag === "canvas") {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            fillStyle: "",
            fillRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toBlob: (cb: (blob: Blob | null) => void) => {
            cb(new Blob([pngBytes], { type: "image/png" }));
          },
        };
        Object.defineProperty(canvas, "width", {
          get: () => canvasW,
          set: (v: number) => {
            canvasW = v;
          },
        });
        Object.defineProperty(canvas, "height", {
          get: () => canvasH,
          set: (v: number) => {
            canvasH = v;
          },
        });
        return canvas as unknown as HTMLCanvasElement;
      }
      return document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    });

    // TINY_SVG is 10×10 — minEdge 2048 → 2048×2048
    const result = await svgToPngBlob(TINY_SVG, { minEdge: 2048 });
    expect(result.ok).toBe(true);
    expect(canvasW).toBe(2048);
    expect(canvasH).toBe(2048);
  });

  it("returns oversized when PNG blob exceeds maxBlobBytes", async () => {
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_url: string) {
          queueMicrotask(() => {
            this.onload?.();
          });
        }
      },
    );
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock-svg",
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            fillStyle: "",
            fillRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toBlob: (cb: (blob: Blob | null) => void) => {
            cb(new Blob([new Uint8Array(64)], { type: "image/png" }));
          },
        } as unknown as HTMLCanvasElement;
      }
      return document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    });

    expect(await svgToPngBlob(TINY_SVG, { maxBlobBytes: 8 })).toEqual({
      ok: false,
      kind: "oversized",
    });
  });
});
