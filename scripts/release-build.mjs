#!/usr/bin/env node
/**
 * Release / packaging build with unsigned + optional signing fallbacks.
 *
 * - Always produces platform installers via `tauri build`.
 * - If TAURI_SIGNING_PRIVATE_KEY is absent: builds with createUpdaterArtifacts=false
 *   so local/public validation stays green without updater secrets.
 * - Windows supports the native store and external signing executables.
 *   Require signing configuration explicitly for distribution builds.
 *
 * Never logs secret values.
 */

import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const root = join(import.meta.dirname, "..");

function hasNonEmpty(name) {
  const v = process.env[name];
  return typeof v === "string" && v.trim().length > 0;
}

function readProductVersion() {
  const packageJson = readFileSync(join(root, "package.json"), "utf8");
  return JSON.parse(packageJson).version;
}

function validateReleaseMetadata(options = {}) {
  const commit = options.commit ?? process.env.MW_GIT_COMMIT?.trim() ?? "";
  const channel = options.channel ?? process.env.MW_UPDATE_CHANNEL?.trim() ?? "";
  const version = options.version ?? readProductVersion();
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) {
    throw new Error(
      "release-build: MW_GIT_COMMIT must be an explicit 7-40 character hexadecimal commit",
    );
  }
  if (channel !== "beta" && channel !== "stable") {
    throw new Error(
      'release-build: MW_UPDATE_CHANNEL must be exactly "beta" or "stable"',
    );
  }
  const versionMatch = /^(\d+\.\d+\.\d+)(?:-([a-z]+)\.(\d+))?$/.exec(version);
  if (!versionMatch) {
    throw new Error("release-build: package version must be stable or beta.N");
  }
  const prereleaseLabel = versionMatch[2];
  if (prereleaseLabel && prereleaseLabel !== "beta") {
    throw new Error("release-build: unsupported package prerelease label");
  }
  if (channel === "beta" && prereleaseLabel !== "beta") {
    throw new Error("release-build: beta channel requires a beta.N package version");
  }
  if (channel === "stable" && prereleaseLabel) {
    throw new Error(
      "release-build: stable channel requires a non-prerelease package version",
    );
  }
}

function removeTemporaryTree(path) {
  if (!path) return true;
  try {
    rmSync(path, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function cleanupTemporaryResources(paths, remove = removeTemporaryTree) {
  let ok = true;
  for (const path of paths.filter(Boolean)) {
    if (!remove(path)) ok = false;
  }
  if (!ok) {
    console.warn("release-build: warning: temporary release material cleanup failed");
  }
  return ok;
}

function targetsWindows(args, platform) {
  const option = args.findIndex(
    (arg) => arg === "--target" || arg === "-t" || arg.startsWith("--target="),
  );
  const target =
    option < 0 ? undefined : (args[option].split("=")[1] ?? args[option + 1]);
  return target ? target.includes("-windows-") : platform === "win32";
}

function windowsSigningConfig(args, env = process.env, platform = process.platform) {
  const required = env.MW_REQUIRE_WINDOWS_SIGNING?.trim();
  if (required && required !== "1")
    throw new Error("MW_REQUIRE_WINDOWS_SIGNING must be 1 or unset");
  if (!targetsWindows(args, platform)) {
    if (required) throw new Error("Windows signing requires a Windows target");
    return null;
  }
  const signer = env.MW_WINDOWS_SIGNER?.trim();
  const thumb = env.WINDOWS_CERTIFICATE_THUMBPRINT?.trim();
  if (env.WINDOWS_CERTIFICATE || env.WINDOWS_CERTIFICATE_PASSWORD)
    throw new Error(
      "Raw PFX environment variables are unsupported. Configure a certificate-store thumbprint or MW_WINDOWS_SIGNER.",
    );
  if ((required || signer || thumb) && args.includes("--no-bundle"))
    throw new Error("Windows signing requires an installer bundle");
  if (signer && thumb) throw new Error("Select only one Windows signing provider");
  if (signer) {
    if (!isAbsolute(signer) || /[\r\n"'$%]/.test(signer) || !statSync(signer).isFile())
      throw new Error("MW_WINDOWS_SIGNER must name an absolute signing executable");
    accessSync(signer, constants.X_OK);
    return [
      "[bundle.windows.signCommand]",
      "cmd = " + JSON.stringify(signer),
      'args = ["%1"]',
      "",
    ].join("\n");
  }
  if (thumb) {
    if (platform !== "win32")
      throw new Error(
        "A Windows certificate store requires a Windows host. Configure MW_WINDOWS_SIGNER for cross-builds.",
      );
    if (!/^[0-9a-f]{40}$/i.test(thumb))
      throw new Error("Invalid Windows certificate thumbprint");
    const timestampUrl =
      env.WINDOWS_TIMESTAMP_URL?.trim() || "http://timestamp.digicert.com";
    if (!URL.canParse(timestampUrl)) throw new Error("Invalid timestamp URL");
    const timestamp = new URL(timestampUrl);
    if (
      !["http:", "https:"].includes(timestamp.protocol) ||
      timestamp.username ||
      timestamp.password ||
      timestamp.search ||
      timestamp.hash
    )
      throw new Error("Expected a public timestamp service URL");
    return [
      "[bundle.windows]",
      "certificateThumbprint = " + JSON.stringify(thumb),
      'digestAlgorithm = "sha256"',
      "tsp = true",
      "timestampUrl = " + JSON.stringify(timestamp.href),
      "",
    ].join("\n");
  }
  if (required)
    throw new Error(
      "Windows signing needs a certificate-store thumbprint or MW_WINDOWS_SIGNER.",
    );
  console.log("release-build: Windows unsigned internal build");
  return null;
}

function logSigningStatus() {
  const updater = hasNonEmpty("TAURI_SIGNING_PRIVATE_KEY");
  const appleCert = hasNonEmpty("APPLE_CERTIFICATE");
  const appleIdentity = hasNonEmpty("APPLE_SIGNING_IDENTITY");
  const appleApiKeyMaterial =
    hasNonEmpty("APPLE_API_KEY_PATH") || hasNonEmpty("APPLE_API_KEY_CONTENT");
  const appleNotary =
    (hasNonEmpty("APPLE_ID") &&
      hasNonEmpty("APPLE_PASSWORD") &&
      hasNonEmpty("APPLE_TEAM_ID")) ||
    (hasNonEmpty("APPLE_API_KEY") &&
      hasNonEmpty("APPLE_API_ISSUER") &&
      appleApiKeyMaterial);

  console.log("release-build: credential presence (names only)");
  console.log(`  TAURI_SIGNING_PRIVATE_KEY: ${updater ? "present" : "absent"}`);
  console.log(`  APPLE_CERTIFICATE: ${appleCert ? "present" : "absent"}`);
  console.log(`  APPLE_SIGNING_IDENTITY: ${appleIdentity ? "present" : "absent"}`);
  console.log(`  Apple notarization creds: ${appleNotary ? "present" : "absent"}`);

  if (!updater) {
    console.log(
      "release-build: updater artifacts DISABLED for this build (createUpdaterArtifacts=false)",
    );
  }
  if (
    process.platform === "darwin" &&
    !appleCert &&
    !appleIdentity &&
    !process.argv.some((arg) => arg.includes("-windows-"))
  ) {
    console.log(
      "release-build: macOS unsigned/ad-hoc path (signingIdentity '-' / no Apple secrets)",
    );
  }
}

function materializeAppleApiKeyIfNeeded() {
  // Prefer file path; allow CI secret body → temp .p8
  if (hasNonEmpty("APPLE_API_KEY_PATH")) {
    return null;
  }
  if (!hasNonEmpty("APPLE_API_KEY_CONTENT")) {
    return null;
  }
  const dir = mkdtempSync(join(tmpdir(), "mw-apple-api-"));
  try {
    const path = join(dir, "AuthKey.p8");
    writeFileSync(path, process.env.APPLE_API_KEY_CONTENT, { mode: 0o600 });
    process.env.APPLE_API_KEY_PATH = path;
    console.log(
      "release-build: wrote APPLE_API_KEY_PATH from APPLE_API_KEY_CONTENT (temp)",
    );
    return dir;
  } catch (error) {
    cleanupTemporaryResources([dir]);
    throw error;
  }
}

function main() {
  validateReleaseMetadata();
  logSigningStatus();
  let cleanupDir = null;
  let configPath = null;
  let winConfigPath = null;
  try {
    const extraArgs = process.argv.slice(2);
    // `pnpm run <script> -- <args>` can preserve the argument separator for
    // the Node entrypoint. It belongs to pnpm, not to Tauri; leaving it here
    // forwards the build options to Cargo and breaks target-aware bundling.
    if (extraArgs[0] === "--") {
      extraArgs.shift();
    }
    const separator = extraArgs.indexOf("--");
    const cargoArgs = separator === -1 ? [] : extraArgs.splice(separator);
    const windowsConfig = windowsSigningConfig(extraArgs);
    const windows = targetsWindows(extraArgs, process.platform);
    if (!windows) cleanupDir = materializeAppleApiKeyIfNeeded();
    const env = { ...process.env };
    if (windows) {
      for (const name of Object.keys(env))
        if (/^(APPLE_|WINDOWS_CERTIFICATE($|_PASSWORD$))/i.test(name)) delete env[name];
    }
    const args = ["build", ...extraArgs];

    if (!hasNonEmpty("TAURI_SIGNING_PRIVATE_KEY")) {
      const dir = mkdtempSync(join(tmpdir(), "mw-tauri-cfg-"));
      // Keep the override explicitly TOML. The installed Tauri CLI currently
      // routes an external JSON/JSON5 path through its TOML parser despite the
      // CLI help listing JSON/JSON5 files as supported.
      configPath = join(dir, "no-updater-artifacts.toml");
      writeFileSync(configPath, "bundle.createUpdaterArtifacts = false\n", "utf8");
      args.push("--config", configPath);
    }

    if (windowsConfig) {
      const dir = mkdtempSync(join(tmpdir(), "mw-win-sign-"));
      winConfigPath = join(dir, "windows-sign.toml");
      writeFileSync(winConfigPath, windowsConfig, { mode: 0o600 });
      args.push("--config", winConfigPath);
      console.log(
        "release-build: Windows signing configured. Verify the installer and installed binaries on Windows.",
      );
    }

    args.push(...cargoArgs);
    // A single argv vector avoids cmd.exe rewriting paths on Windows.
    const cli = fileURLToPath(import.meta.resolve("@tauri-apps/cli/tauri.js"));
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      stdio: "inherit",
      env,
      shell: false,
    });
    process.exitCode = result.status ?? 1;
  } finally {
    const cleanupOk = cleanupTemporaryResources([
      cleanupDir,
      configPath ? join(configPath, "..") : null,
      winConfigPath ? join(winConfigPath, "..") : null,
    ]);
    if (!cleanupOk && (process.exitCode ?? 0) === 0) {
      process.exitCode = 1;
    }
  }
}

export { cleanupTemporaryResources, validateReleaseMetadata, windowsSigningConfig };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
