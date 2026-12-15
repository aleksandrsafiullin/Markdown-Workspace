import { describe, expect, it } from "vitest";
import {
  checkVersionConsistency,
  readCargoLockPackageVersion,
  readCargoPackageVersion,
  readCitationVersion,
} from "../scripts/check-version-consistency.mjs";

function sources(version: string) {
  return {
    packageJson: JSON.stringify({
      private: true,
      version,
      repository: {
        type: "git",
        url: "https://github.com/aleksandrsafiullin/Markdown-Workspace.git",
      },
      homepage: "https://github.com/aleksandrsafiullin/Markdown-Workspace",
      bugs: {
        url: "https://github.com/aleksandrsafiullin/Markdown-Workspace/issues",
      },
    }),
    tauriConf: JSON.stringify({ version }),
    cargoToml: `[package]\nversion = "${version}"\n`,
    cargoLock: `[[package]]\nname = "markdown-workspace"\nversion = "${version}"\n`,
    citation: `version: "${version}"\n`,
  };
}

describe("check-version-consistency", () => {
  it("reads only [package].version from Cargo.toml", () => {
    const toml = `
[package]
name = "demo"
version = "1.2.3"

[dependencies]
serde = { version = "1.0.0" }
`;
    expect(readCargoPackageVersion(toml)).toBe("1.2.3");
  });

  it("reads the workspace package and citation versions", () => {
    expect(
      readCargoLockPackageVersion(
        '[[package]]\nname = "markdown-workspace"\nversion = "1.2.3"\n',
      ),
    ).toBe("1.2.3");
    expect(readCitationVersion('version: "1.2.3"\n')).toBe("1.2.3");
  });

  it("passes when triad matches", () => {
    const result = checkVersionConsistency(sources("0.1.0-beta.1"));
    expect(result).toEqual({ ok: true, version: "0.1.0-beta.1" });
  });

  it("fails on mismatch", () => {
    const input = sources("0.1.0-beta.1");
    const result = checkVersionConsistency({
      ...input,
      tauriConf: JSON.stringify({ version: "0.1.0" }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/mismatch/);
    }
  });

  it("rejects the placeholder version", () => {
    const result = checkVersionConsistency(sources("0.0.0"));
    expect(result).toEqual({
      ok: false,
      error: "placeholder version 0.0.0 is not releasable",
    });
  });

  it("rejects Cargo.lock and CITATION drift", () => {
    const input = sources("0.1.0-beta.1");
    expect(
      checkVersionConsistency({
        ...input,
        cargoLock: input.cargoLock.replace("0.1.0-beta.1", "0.1.0-beta.2"),
      }).ok,
    ).toBe(false);
    expect(
      checkVersionConsistency({
        ...input,
        citation: 'version: "0.1.0-beta.2"\n',
      }).ok,
    ).toBe(false);
  });

  it("rejects stale package repository metadata", () => {
    const input = sources("0.1.0-beta.1");
    const pkg = JSON.parse(input.packageJson) as Record<string, unknown>;
    const stalePrivateRepository = [
      "https://github.com",
      "aleksandrsafiullin",
      "MD" + "-Reader",
    ].join("/");
    expect(
      checkVersionConsistency({
        ...input,
        packageJson: JSON.stringify({
          ...pkg,
          homepage: stalePrivateRepository,
        }),
      }).ok,
    ).toBe(false);
  });
});
