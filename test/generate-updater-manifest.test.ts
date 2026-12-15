import { describe, expect, it } from "vitest";
import { resolveReleaseBaseUrl } from "../scripts/generate-updater-manifest.mjs";

const expected =
  "https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1";

describe("generate-updater-manifest release base", () => {
  it("derives and accepts only the approved repository/tag base", () => {
    expect(resolveReleaseBaseUrl(undefined, "v0.1.0-beta.1")).toBe(expected);
    expect(resolveReleaseBaseUrl(expected, "v0.1.0-beta.1")).toBe(expected);
    expect(resolveReleaseBaseUrl(`${expected}/`, "v0.1.0-beta.1")).toBe(expected);
  });

  it("rejects arbitrary hosts, paths, queries, credentials, and tags", () => {
    const stalePrivateRepository = [
      "https://github.com",
      "aleksandrsafiullin",
      "MD" + "-Reader",
    ].join("/");
    for (const url of [
      "https://evil.example/releases/download/v0.1.0-beta.1",
      `${stalePrivateRepository}/releases/download/v0.1.0-beta.1`,
      `${expected}?download=1`,
      "https://user@github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1",
    ]) {
      expect(() => resolveReleaseBaseUrl(url, "v0.1.0-beta.1")).toThrow();
    }
    expect(() => resolveReleaseBaseUrl(undefined, "latest")).toThrow(
      /invalid release tag/,
    );
  });
});
