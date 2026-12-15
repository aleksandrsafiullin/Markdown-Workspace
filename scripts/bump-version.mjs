#!/usr/bin/env node
/**
 * Bump version metadata: package.json + Tauri + Cargo manifests/lockfile + citation.
 *
 * Usage:
 *   pnpm bump:version 0.1.0-beta.1
 *   pnpm bump:version --to 0.1.0-beta.1
 *
 * Does not create git tags or releases. Run `pnpm check:versions` after.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkVersionConsistency } from "./check-version-consistency.mjs";

const root = join(import.meta.dirname, "..");

function parseArgs(argv) {
  const args = argv.slice(2);
  let to = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--to" || a === "-t") {
      to = args[++i];
      continue;
    }
    if (a && !a.startsWith("-")) {
      to = a;
    }
  }
  return { to };
}

/**
 * @param {string} version
 */
function assertSemver(version) {
  if (!/^\d+\.\d+\.\d+([.-][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`invalid semver: ${version}`);
  }
}

/**
 * @param {string} cargoToml
 * @param {string} version
 */
function replaceCargoVersion(cargoToml, version) {
  const lines = cargoToml.split(/\r?\n/);
  let inPackage = false;
  let replaced = false;
  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      inPackage = trimmed === "[package]";
      return line;
    }
    if (inPackage && /^version\s*=/.test(trimmed) && !replaced) {
      replaced = true;
      return line.replace(/version\s*=\s*"[^"]+"/, `version = "${version}"`);
    }
    return line;
  });
  if (!replaced) {
    throw new Error("Cargo.toml [package].version not found");
  }
  return out.join("\n");
}

/**
 * Update the workspace package entry in Cargo.lock when the lockfile is
 * committed. Dependency versions are intentionally left untouched.
 * @param {string} cargoLock
 * @param {string} version
 */
function replaceCargoLockPackageVersion(cargoLock, version) {
  const match =
    /(^\[\[package\]\]\nname = "markdown-workspace"\nversion = ")[^"]+("\n)/m.exec(
      cargoLock,
    );
  if (!match) {
    throw new Error('Cargo.lock package "markdown-workspace" not found');
  }
  return cargoLock.replace(match[0], `${match[1]}${version}${match[2]}`);
}

function main() {
  const { to } = parseArgs(process.argv);
  if (!to) {
    console.error(
      "Usage: pnpm bump:version <semver>   e.g. pnpm bump:version 0.1.0-beta.1",
    );
    process.exit(1);
  }
  assertSemver(to);

  const pkgPath = join(root, "package.json");
  const tauriPath = join(root, "src-tauri/tauri.conf.json");
  const cargoPath = join(root, "src-tauri/Cargo.toml");
  const cargoLockPath = join(root, "src-tauri/Cargo.lock");
  const citationPath = join(root, "CITATION.cff");

  const before = checkVersionConsistency({
    packageJson: readFileSync(pkgPath, "utf8"),
    tauriConf: readFileSync(tauriPath, "utf8"),
    cargoToml: readFileSync(cargoPath, "utf8"),
    cargoLock: readFileSync(cargoLockPath, "utf8"),
    citation: readFileSync(citationPath, "utf8"),
  });
  if (!before.ok) {
    console.error(`bump-version: refuse — triad already inconsistent: ${before.error}`);
    process.exit(1);
  }

  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  pkg.version = to;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");

  const tauri = JSON.parse(readFileSync(tauriPath, "utf8"));
  tauri.version = to;
  writeFileSync(tauriPath, `${JSON.stringify(tauri, null, 2)}\n`, "utf8");

  const cargo = readFileSync(cargoPath, "utf8");
  writeFileSync(cargoPath, replaceCargoVersion(cargo, to), "utf8");

  if (existsSync(cargoLockPath)) {
    const cargoLock = readFileSync(cargoLockPath, "utf8");
    writeFileSync(cargoLockPath, replaceCargoLockPackageVersion(cargoLock, to), "utf8");
  }

  if (existsSync(citationPath)) {
    const citation = readFileSync(citationPath, "utf8");
    const citationVersionPattern = /^(version:\s*")[^"]+("\s*)$/m;
    if (!citationVersionPattern.test(citation)) {
      throw new Error("CITATION.cff version not found");
    }
    const updatedCitation = citation.replace(citationVersionPattern, `$1${to}$2`);
    writeFileSync(citationPath, updatedCitation, "utf8");
  }

  const after = checkVersionConsistency({
    packageJson: readFileSync(pkgPath, "utf8"),
    tauriConf: readFileSync(tauriPath, "utf8"),
    cargoToml: readFileSync(cargoPath, "utf8"),
    cargoLock: readFileSync(cargoLockPath, "utf8"),
    citation: readFileSync(citationPath, "utf8"),
  });
  if (!after.ok) {
    console.error(`bump-version: FAIL after write: ${after.error}`);
    process.exit(1);
  }

  console.log(
    `bump-version: ${before.version} → ${after.version} (package.json, tauri.conf.json, Cargo.toml)`,
  );
  console.log(
    "Next: pnpm check:versions; create a tag only as an explicit release step.",
  );
}

main();
