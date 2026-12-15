import { describe, expect, it } from "vitest";
import {
  altTextFromStem,
  buildMarkdownImageSnippet,
  clampImageAssetsRelativeDir,
  encodeMarkdownImagePath,
  extensionFromFileName,
  extensionFromMime,
  isAllowedImageMime,
  sanitizeImageFileStem,
} from "./image-paste";

describe("image-paste domain", () => {
  it("allows png/jpeg/gif/webp mime aliases", () => {
    expect(isAllowedImageMime("image/png")).toBe(true);
    expect(isAllowedImageMime("image/jpg")).toBe(true);
    expect(isAllowedImageMime("image/jpeg")).toBe(true);
    expect(isAllowedImageMime("image/svg+xml")).toBe(false);
    expect(extensionFromMime("image/jpg")).toBe("jpg");
    expect(extensionFromFileName("photo.JPEG")).toBe("jpg");
  });

  it("clamps relative dir — invalid → assets", () => {
    expect(clampImageAssetsRelativeDir("assets")).toBe("assets");
    expect(clampImageAssetsRelativeDir("notes/media")).toBe("notes/media");
    expect(clampImageAssetsRelativeDir("../escape")).toBe("assets");
    expect(clampImageAssetsRelativeDir("/abs")).toBe("assets");
    expect(clampImageAssetsRelativeDir("C:\\windows")).toBe("assets");
    expect(clampImageAssetsRelativeDir("a\\b")).toBe("assets");
    expect(clampImageAssetsRelativeDir("")).toBe("assets");
    expect(clampImageAssetsRelativeDir("a//b")).toBe("a/b");
    expect(clampImageAssetsRelativeDir("a/./b")).toBe("assets");
    expect(clampImageAssetsRelativeDir("x".repeat(129))).toBe("assets");
  });

  it("sanitizes stem and builds markdown snippet", () => {
    expect(sanitizeImageFileStem("My Photo!!.png")).toBe("My-Photo");
    expect(sanitizeImageFileStem(null)).toBe("pasted-image");
    expect(altTextFromStem("pasted-image")).toBe("pasted image");
    expect(encodeMarkdownImagePath("assets/my photo.jpg")).toBe(
      "assets/my%20photo.jpg",
    );
    expect(buildMarkdownImageSnippet("assets/x.png", "x")).toBe("![x](assets/x.png)");
  });
});
