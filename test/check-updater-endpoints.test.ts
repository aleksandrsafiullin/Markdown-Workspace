import { describe, expect, it } from "vitest";
import {
  checkUpdaterEndpoints,
  EXPECTED_PROD_UPDATER_ENDPOINT,
} from "../scripts/check-updater-endpoints.mjs";

function conf(endpoints: unknown) {
  return JSON.stringify({ plugins: { updater: { endpoints } } });
}

describe("check-updater-endpoints", () => {
  it("accepts only the owner-approved future public feed", () => {
    expect(checkUpdaterEndpoints(conf([EXPECTED_PROD_UPDATER_ENDPOINT]))).toEqual({
      ok: true,
      endpoints: [EXPECTED_PROD_UPDATER_ENDPOINT],
    });
  });

  it("rejects the stale private repository and placeholder feeds", () => {
    const stalePrivateRepository = [
      "https://github.com",
      "aleksandrsafiullin",
      "MD" + "-Reader",
    ].join("/");
    for (const endpoint of [
      `${stalePrivateRepository}/releases/latest/download/latest.json`,
      "https://example.com/latest.json",
      "http://github.com/aleksandrsafiullin/Markdown-Workspace/releases/latest/download/latest.json",
    ]) {
      expect(checkUpdaterEndpoints(conf([endpoint])).ok).toBe(false);
    }
  });
});
