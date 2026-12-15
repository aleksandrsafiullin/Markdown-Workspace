import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseBuildContractFailures } from "../scripts/lib/public-github-config.mjs";

const fixtures = resolve(import.meta.dirname, "fixtures/public-github");

function fixture(name: string) {
  return readFileSync(resolve(fixtures, name), "utf8");
}

describe("public GitHub release-build metadata contract", () => {
  it("accepts the exact public beta metadata in the source-build step", () => {
    expect(
      releaseBuildContractFailures(fixture("validate-with-release-metadata.yml")),
    ).toEqual([]);
  });

  it("rejects a release-build step without explicit commit/channel metadata", () => {
    expect(
      releaseBuildContractFailures(fixture("validate-without-release-metadata.yml")),
    ).toEqual([
      "release:build step at line 4 must set MW_GIT_COMMIT: ${{ github.sha }}",
      "release:build step at line 4 must set MW_UPDATE_CHANNEL: beta",
    ]);
  });

  it("rejects non-beta or duplicate metadata rather than accepting an ambiguous step", () => {
    const workflow = fixture("validate-with-release-metadata.yml").replace(
      "MW_UPDATE_CHANNEL: beta",
      "MW_UPDATE_CHANNEL: stable\n          MW_UPDATE_CHANNEL: beta",
    );
    expect(releaseBuildContractFailures(workflow)).toContain(
      "release:build step at line 4 must set MW_UPDATE_CHANNEL: beta",
    );
  });
});
