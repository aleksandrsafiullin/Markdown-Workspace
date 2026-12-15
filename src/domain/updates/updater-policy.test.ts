import { describe, expect, it } from "vitest";
import {
  gateUpdaterCheck,
  isAllowedUpdaterFeedUrl,
  resolveConfiguredEndpoints,
  UPDATER_PROD_ENDPOINT,
} from "./updater-policy";

describe("updater-policy", () => {
  it("allows desktop checks when automaticChecks is true", () => {
    expect(
      gateUpdaterCheck({
        automaticChecks: true,
        isDesktop: true,
        source: "manual",
      }),
    ).toEqual({ kind: "allow" });
  });

  it("keeps manual checks available when background checks are disabled", () => {
    expect(
      gateUpdaterCheck({
        automaticChecks: false,
        isDesktop: true,
        source: "manual",
      }),
    ).toEqual({ kind: "allow" });
    expect(
      gateUpdaterCheck({
        automaticChecks: false,
        isDesktop: true,
        source: "automatic",
      }),
    ).toEqual({ kind: "disabled" });
  });

  it("blocks browser / non-Tauri shell", () => {
    expect(
      gateUpdaterCheck({
        automaticChecks: true,
        isDesktop: false,
        source: "manual",
      }),
    ).toEqual({ kind: "browser_only" });
  });

  it("allowlists HTTPS feed hosts only", () => {
    expect(isAllowedUpdaterFeedUrl(UPDATER_PROD_ENDPOINT)).toBe(true);
    expect(isAllowedUpdaterFeedUrl("http://github.com/x")).toBe(false);
    expect(isAllowedUpdaterFeedUrl("https://evil.example/latest.json")).toBe(false);
    expect(isAllowedUpdaterFeedUrl("not-a-url")).toBe(false);
  });

  it("resolves stable channel to the future public repository endpoint", () => {
    expect(resolveConfiguredEndpoints("stable")).toEqual([UPDATER_PROD_ENDPOINT]);
  });

  it("shipped tauri.conf endpoints match the updater allowlist", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const conf = JSON.parse(
      readFileSync(join(process.cwd(), "src-tauri/tauri.conf.json"), "utf8"),
    ) as { plugins?: { updater?: { endpoints?: string[] } } };
    const endpoints = conf.plugins?.updater?.endpoints ?? [];
    expect(endpoints.length).toBeGreaterThan(0);
    for (const endpoint of endpoints) {
      expect(isAllowedUpdaterFeedUrl(endpoint)).toBe(true);
    }
  });
});
