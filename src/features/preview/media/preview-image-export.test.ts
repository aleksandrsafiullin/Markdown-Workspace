import { describe, expect, it, vi } from "vitest";
import {
  defaultNameForSrc,
  mediaKindFromMime,
  parseDataUrlImage,
  resolvePreviewImageLeaveBytes,
  sanitizeBasename,
} from "./preview-image-export";

const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

vi.mock("./svg-to-png", () => ({
  SVG_TO_PNG_MAX_BLOB_BYTES: 16 * 1024 * 1024,
  svgToPngBlob: vi.fn(async () => ({
    ok: true,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
  })),
}));

describe("preview-image-export", () => {
  it("parses raster data URLs", () => {
    const parsed = parseDataUrlImage(`data:image/png;base64,${TINY_PNG_B64}`);
    expect(parsed?.mime).toBe("image/png");
    expect(parsed?.bytes.byteLength).toBeGreaterThan(0);
  });

  it("maps mime to mediaKind (jpeg → jpg)", () => {
    expect(mediaKindFromMime("image/png")).toBe("png");
    expect(mediaKindFromMime("image/jpeg")).toBe("jpg");
    expect(mediaKindFromMime("image/svg+xml")).toBe("svg");
    expect(mediaKindFromMime("image/tiff")).toBeNull();
  });

  it("sanitizes basename and builds default names", () => {
    expect(sanitizeBasename("https://cdn.example/a/b/photo.jpeg?x=1")).toBe(
      "photo.jpeg",
    );
    expect(defaultNameForSrc("https://x.test/dir/photo.jpeg", "png")).toBe("photo.png");
    expect(defaultNameForSrc(`data:image/png;base64,${TINY_PNG_B64}`, "png")).toBe(
      "image.png",
    );
  });

  it("resolves PNG data URL leave bytes without conversion", async () => {
    const result = await resolvePreviewImageLeaveBytes({
      imageSrc: `data:image/png;base64,${TINY_PNG_B64}`,
      imgEl: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.mediaKind).toBe("png");
    expect(result.value.defaultName).toBe("image.png");
    expect(result.value.blob.type).toBe("image/png");
  });

  it("converts linked SVG data URL to PNG-only leave (W1)", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
    const b64 = btoa(svg);
    const result = await resolvePreviewImageLeaveBytes({
      imageSrc: `data:image/svg+xml;base64,${b64}`,
      imgEl: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.mediaKind).toBe("png");
    expect(result.value.blob.type).toBe("image/png");
  });
});
