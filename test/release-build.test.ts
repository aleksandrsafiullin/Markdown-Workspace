import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  cleanupTemporaryResources,
  validateReleaseMetadata,
  windowsSigningConfig,
} from "../scripts/release-build.mjs";

const root = resolve(import.meta.dirname, "..");
const releaseScript = resolve(root, "scripts/release-build.mjs");

const secretNames = [
  "TAURI_SIGNING_PRIVATE_KEY",
  "APPLE_CERTIFICATE",
  "APPLE_SIGNING_IDENTITY",
  "APPLE_ID",
  "APPLE_PASSWORD",
  "APPLE_TEAM_ID",
  "APPLE_API_KEY",
  "APPLE_API_ISSUER",
  "APPLE_API_KEY_PATH",
  "APPLE_API_KEY_CONTENT",
  "WINDOWS_CERTIFICATE",
  "WINDOWS_CERTIFICATE_PASSWORD",
  "WINDOWS_CERTIFICATE_THUMBPRINT",
  "WINDOWS_TIMESTAMP_URL",
  "MW_REQUIRE_WINDOWS_SIGNING",
  "MW_WINDOWS_SIGNER",
];

type Capture = {
  args: string[];
  configs: { path: string; text: string }[];
  inheritedAppleKey: boolean;
  configPath?: string;
  configExists: boolean;
  configText?: string;
  appleApiKeyPath?: string;
  appleApiKeyExists: boolean;
};

type RunResult = {
  status: number | null;
  stderr: string;
  capture?: Capture;
};

function runReleaseBuildProcess(
  options: {
    windows?: boolean;
    updaterKey?: string;
    commit?: string | null;
    channel?: string | null;
    appleKeyContent?: string;
    childStatus?: number;
    includeSeparator?: boolean;
  } = {},
): RunResult {
  const scratch = mkdtempSync(join(tmpdir(), "mw-release-build-test-"));
  const bin = join(scratch, "node_modules", "@tauri-apps", "cli");
  const capturePath = join(scratch, "capture.json");
  const script = join(scratch, "scripts/release-build.mjs");
  const fakeTauri = `#!/usr/bin/env node
const { writeFileSync, existsSync, readFileSync } = require("node:fs");
const capturePath = process.env.MW_RELEASE_BUILD_CAPTURE;
const args = process.argv.slice(2);
const configIndex = args.indexOf("--config");
const configPath = configIndex >= 0 ? args[configIndex + 1] : undefined;
writeFileSync(capturePath, JSON.stringify({
  args,
  configs: args.flatMap((arg, i) => arg === "--config" ? [{path:args[i+1], text:readFileSync(args[i+1],"utf8")}] : []),
  inheritedAppleKey: Boolean(process.env.APPLE_API_KEY_CONTENT),
  configPath,
  configExists: Boolean(configPath && existsSync(configPath)),
  configText: configPath && existsSync(configPath) ? readFileSync(configPath, "utf8") : undefined,
  appleApiKeyPath: process.env.APPLE_API_KEY_PATH,
  appleApiKeyExists: Boolean(process.env.APPLE_API_KEY_PATH && existsSync(process.env.APPLE_API_KEY_PATH)),
}));
process.exit(Number(process.env.MW_RELEASE_BUILD_CHILD_STATUS ?? 0));
`;

  try {
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(scratch, "scripts"));
    copyFileSync(releaseScript, script);
    copyFileSync(join(root, "package.json"), join(scratch, "package.json"));
    writeFileSync(join(bin, "package.json"), '{"type":"commonjs"}');
    writeFileSync(join(bin, "tauri.js"), fakeTauri);
    const env = {
      ...process.env,
      MW_RELEASE_BUILD_CAPTURE: capturePath,
      MW_GIT_COMMIT: "commit" in options ? (options.commit ?? "") : "abcdef1234567",
      MW_UPDATE_CHANNEL: "channel" in options ? (options.channel ?? "") : "beta",
    };
    for (const name of secretNames) delete env[name];
    if (options.updaterKey !== undefined)
      env.TAURI_SIGNING_PRIVATE_KEY = options.updaterKey;
    if (options.appleKeyContent !== undefined)
      env.APPLE_API_KEY_CONTENT = options.appleKeyContent;
    if (options.childStatus !== undefined)
      env.MW_RELEASE_BUILD_CHILD_STATUS = String(options.childStatus);

    const releaseArgs = ["--target", "aarch64-apple-darwin"];
    if (options.windows) {
      env.MW_WINDOWS_SIGNER = process.execPath;
      env.MW_REQUIRE_WINDOWS_SIGNING = "1";
      releaseArgs.splice(1, 1, "x86_64-pc-windows-msvc", "--", "--locked");
    }
    if (options.includeSeparator) releaseArgs.unshift("--");
    const result = spawnSync(process.execPath, [script, ...releaseArgs], {
      cwd: scratch,
      env,
      encoding: "utf8",
    });
    return {
      status: result.status,
      stderr: result.stderr,
      capture: existsSync(capturePath)
        ? (JSON.parse(readFileSync(capturePath, "utf8")) as Capture)
        : undefined,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function runReleaseBuild(options: { updaterKey?: string } = {}): Capture {
  const result = runReleaseBuildProcess(options);
  expect(result.status, result.stderr).toBe(0);
  expect(result.capture).toBeDefined();
  return result.capture as Capture;
}

describe("Windows signing configuration", () => {
  const args = ["--target", "x86_64-pc-windows-msvc"];
  const thumb = { WINDOWS_CERTIFICATE_THUMBPRINT: "a".repeat(40) };
  it("keeps Apple credentials out of a Windows build and passes both overrides before Cargo options", () => {
    const { status, stderr, capture } = runReleaseBuildProcess({
      windows: true,
      includeSeparator: true,
      appleKeyContent: "fixture-only",
      childStatus: 17,
    });
    expect(status, stderr).toBe(17);
    expect(capture?.args.slice(-2)).toEqual(["--", "--locked"]);
    expect(capture?.configs).toHaveLength(2);
    expect(capture?.configs[0]?.text).toContain("createUpdaterArtifacts = false");
    expect(capture?.configs[1]?.text).toContain("signCommand");
    for (const config of capture!.configs) expect(existsSync(config.path)).toBe(false);
    expect(capture?.appleApiKeyPath).toBeUndefined();
    expect(capture?.inheritedAppleKey).toBe(false);
  });
  it("rejects misleading signing flags and redacts malformed timestamp URLs", () => {
    expect(() =>
      windowsSigningConfig([...args, "--no-bundle"], thumb, "win32"),
    ).toThrow(/bundle/);
    expect(() =>
      windowsSigningConfig(
        args,
        { ...thumb, WINDOWS_CERTIFICATE_PASSWORD: "fixture-only" },
        "win32",
      ),
    ).toThrow(/PFX/);
    expect(() =>
      windowsSigningConfig(
        args,
        { ...thumb, WINDOWS_TIMESTAMP_URL: "fixture-only" },
        "win32",
      ),
    ).toThrow(/^Invalid timestamp URL$/);
  });
  it("enables the cross-signing hook with one binary argument", () => {
    const config = windowsSigningConfig(args, {
      MW_WINDOWS_SIGNER: process.execPath,
      MW_REQUIRE_WINDOWS_SIGNING: "1",
    });
    expect(config).toBe(
      "[bundle.windows.signCommand]\ncmd = " +
        JSON.stringify(process.execPath) +
        '\nargs = ["%1"]\n',
    );
  });
  it("requires SHA-256 and an RFC 3161 timestamp for a Windows store certificate", () => {
    const config = windowsSigningConfig([], thumb, "win32");
    expect(config).toContain('digestAlgorithm = "sha256"');
    expect(config).toContain("tsp = true");
    expect(config).toContain("timestamp.digicert.com");
    expect(config).toContain(thumb.WINDOWS_CERTIFICATE_THUMBPRINT);
  });
  it("allows unsigned internal Windows builds without credentials", () => {
    expect(windowsSigningConfig(args, {}, "darwin")).toBeNull();
    expect(
      windowsSigningConfig(["--target=aarch64-apple-darwin"], thumb, "darwin"),
    ).toBeNull();
  });
  it("never silently ignores a mandatory or incompatible signing provider", () => {
    expect(() => windowsSigningConfig(args, thumb, "darwin")).toThrow(/Windows host/);
    expect(() =>
      windowsSigningConfig(args, { MW_REQUIRE_WINDOWS_SIGNING: "1" }, "darwin"),
    ).toThrow(/needs/);
    expect(() =>
      windowsSigningConfig(args, { WINDOWS_CERTIFICATE: "fixture" }, "win32"),
    ).toThrow(/PFX/);
    expect(() =>
      windowsSigningConfig(
        args,
        { WINDOWS_CERTIFICATE_THUMBPRINT: "invalid" },
        "win32",
      ),
    ).toThrow(/thumbprint/);
    expect(() =>
      windowsSigningConfig(
        args,
        { ...thumb, MW_WINDOWS_SIGNER: process.execPath },
        "win32",
      ),
    ).toThrow(/only one/);
    expect(() =>
      windowsSigningConfig(args, { MW_WINDOWS_SIGNER: "relative" }, "darwin"),
    ).toThrow(/absolute/);
    expect(() =>
      windowsSigningConfig(
        args,
        { ...thumb, WINDOWS_TIMESTAMP_URL: "file:///tmp/test" },
        "win32",
      ),
    ).toThrow(/timestamp/);
    expect(() =>
      windowsSigningConfig([], { MW_REQUIRE_WINDOWS_SIGNING: "1" }, "darwin"),
    ).toThrow(/target/);
  });
});

describe("release-build config overrides", () => {
  it("uses an explicit TOML file for the unsigned updater-disabled path", () => {
    const capture = runReleaseBuild();

    expect(capture.args.slice(0, 3)).toEqual([
      "build",
      "--target",
      "aarch64-apple-darwin",
    ]);
    expect(capture.configPath).toMatch(/no-updater-artifacts\.toml$/);
    expect(capture.configExists).toBe(true);
    expect(capture.configText).toBe("bundle.createUpdaterArtifacts = false\n");
  });

  it("strips pnpm's argument separator before invoking Tauri", () => {
    const capture = runReleaseBuildProcess({ includeSeparator: true });

    expect(capture.status).toBe(0);
    expect(capture.capture?.args.slice(0, 3)).toEqual([
      "build",
      "--target",
      "aarch64-apple-darwin",
    ]);
  });

  it("leaves the signed/update path unmodified so updater artifacts remain enabled", () => {
    const capture = runReleaseBuild({ updaterKey: "unit-test-only-sentinel" });

    expect(capture.args).toEqual(["build", "--target", "aarch64-apple-darwin"]);
    expect(capture.configPath).toBeUndefined();
    expect(capture.configExists).toBe(false);
  });

  it.each([
    ["missing commit", undefined, "beta"],
    ["short commit", "abc123", "beta"],
    ["non-hex commit", "not-a-commit", "beta"],
    ["missing channel", "abcdef1234567", undefined],
    ["unsupported channel", "abcdef1234567", "dev"],
  ])("rejects %s metadata before spawning Tauri", (_label, commit, channel) => {
    const result = runReleaseBuildProcess({ commit, channel });

    expect(result.status).not.toBe(0);
    expect(result.capture).toBeUndefined();
  });

  it("rejects stable channel for the current beta package", () => {
    const result = runReleaseBuildProcess({ channel: "stable" });

    expect(result.status).not.toBe(0);
    expect(result.capture).toBeUndefined();
  });

  it("rejects unsupported prerelease labels in the reviewed version helper", () => {
    expect(() =>
      validateReleaseMetadata({
        commit: "abcdef1234567",
        channel: "beta",
        version: "1.0.0-rc.1",
      }),
    ).toThrow(/unsupported package prerelease label/);
  });

  it("cleans temporary config and Apple API-key files after a child failure", () => {
    const result = runReleaseBuildProcess({
      appleKeyContent: "unit-test-only-key-content",
      childStatus: 17,
    });

    expect(result.status).toBe(17);
    expect(result.capture).toBeDefined();
    expect(result.capture?.configExists).toBe(true);
    expect(result.capture?.appleApiKeyExists).toBe(true);
    expect(result.capture?.configPath).toBeDefined();
    expect(result.capture?.appleApiKeyPath).toBeDefined();
    expect(existsSync(result.capture?.configPath ?? "")).toBe(false);
    expect(existsSync(result.capture?.appleApiKeyPath ?? "")).toBe(false);
  });

  it("reports cleanup failure and exposes no path or secret values", () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const remove = vi.fn(() => false);
    try {
      expect(
        cleanupTemporaryResources(["test-only-path", "second-test-only-path"], remove),
      ).toBe(false);
      expect(remove).toHaveBeenCalledTimes(2);
      expect(warning).toHaveBeenCalledWith(
        "release-build: warning: temporary release material cleanup failed",
      );
    } finally {
      warning.mockRestore();
    }
  });
});
