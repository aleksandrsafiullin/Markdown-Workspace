import { describe, expect, it } from "vitest";
import {
  isNewerVersion,
  looksLikeMinisignSignature,
  parseStaticUpdateManifest,
} from "./update-manifest";

const validPlatform = {
  url: "https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v1.0.0/app.tar.gz",
  signature:
    "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUk1TENU=",
};

describe("parseStaticUpdateManifest", () => {
  it("accepts a well-formed static manifest", () => {
    const result = parseStaticUpdateManifest({
      version: "1.2.3",
      notes: "fixes",
      pub_date: "2026-08-12T12:00:00Z",
      platforms: {
        "darwin-aarch64": validPlatform,
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.version).toBe("1.2.3");
      expect(result.manifest.platforms["darwin-aarch64"]?.url).toContain("app.tar.gz");
    }
  });

  it("rejects malformed / incomplete manifests", () => {
    expect(parseStaticUpdateManifest(null).ok).toBe(false);
    expect(parseStaticUpdateManifest({ version: "1.0.0" }).ok).toBe(false);
    expect(
      parseStaticUpdateManifest({
        version: "nope",
        platforms: { "darwin-aarch64": validPlatform },
      }).ok,
    ).toBe(false);
    expect(
      parseStaticUpdateManifest({
        version: "1.0.0",
        platforms: {},
      }).ok,
    ).toBe(false);
    expect(
      parseStaticUpdateManifest({
        version: "1.0.0",
        platforms: {
          "darwin-aarch64": { url: validPlatform.url, signature: "" },
        },
      }),
    ).toEqual({ ok: false, error: "empty_signature" });
    expect(
      parseStaticUpdateManifest({
        version: "1.0.0",
        platforms: {
          "darwin-aarch64": {
            url: "http://insecure.example/a.tar.gz",
            signature: validPlatform.signature,
          },
        },
      }),
    ).toEqual({ ok: false, error: "invalid_platform_url" });
  });

  it("flags short / invalid signature blobs", () => {
    expect(looksLikeMinisignSignature("short")).toBe(false);
    expect(looksLikeMinisignSignature(validPlatform.signature)).toBe(true);
  });

  it("rejects downgrades and accepts only strictly newer versions", () => {
    expect(isNewerVersion("0.1.0-beta.1", "0.1.0-beta.1")).toBe(false);
    expect(isNewerVersion("0.1.0", "0.0.9")).toBe(false);
    expect(isNewerVersion("0.1.0-beta.1", "0.1.0-beta.2")).toBe(true);
    expect(isNewerVersion("0.1.0-beta.1", "0.1.0")).toBe(true);
    expect(isNewerVersion("0.1.0", "invalid")).toBe(false);
    expect(isNewerVersion("0.1.0", "01.0.0")).toBe(false);
  });
});
