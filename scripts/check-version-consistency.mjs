#!/usr/bin/env node
/**
 * Version consistency: package.json, Tauri config, Cargo manifest/lockfile,
 * and CITATION.cff.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");
const PUBLIC_REPOSITORY_URL =
  "https://github.com/aleksandrsafiullin/Markdown-Workspace";

/**
 * @param {string} cargoToml
 * @returns {string | null}
 */
export function readCargoPackageVersion(cargoToml) {
  const lines = cargoToml.split(/\r?\n/);
  let inPackage = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      inPackage = trimmed === "[package]";
      continue;
    }
    if (!inPackage) {
      continue;
    }
    const match = /^version\s*=\s*"([^"]+)"\s*(?:#.*)?$/.exec(trimmed);
    if (match) {
      return match[1] ?? null;
    }
  }
  return null;
}

/** @param {string} cargoLock */
export function readCargoLockPackageVersion(cargoLock) {
  const match =
    /^\[\[package\]\]\nname = "markdown-workspace"\nversion = "([^"]+)"$/m.exec(
      cargoLock,
    );
  return match?.[1] ?? null;
}

/** @param {string} citation */
export function readCitationVersion(citation) {
  return /^version:\s*["']?([^"'\s]+)["']?\s*$/m.exec(citation)?.[1] ?? null;
}

/**
 * @param {{ packageJson: string, tauriConf: string, cargoToml: string, cargoLock: string, citation: string }} sources
 * @returns {{ ok: true, version: string } | { ok: false, error: string }}
 */
export function checkVersionConsistency(sources) {
  let pkg;
  let tauri;
  try {
    pkg = JSON.parse(sources.packageJson);
    tauri = JSON.parse(sources.tauriConf);
  } catch (error) {
    return {
      ok: false,
      error: `JSON parse failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const packageVersion = typeof pkg.version === "string" ? pkg.version : null;
  const tauriVersion = typeof tauri.version === "string" ? tauri.version : null;
  const cargoVersion = readCargoPackageVersion(sources.cargoToml);
  const cargoLockVersion = readCargoLockPackageVersion(sources.cargoLock);
  const citationVersion = readCitationVersion(sources.citation);

  if (!packageVersion) {
    return { ok: false, error: "package.json missing top-level version" };
  }
  if (!tauriVersion) {
    return {
      ok: false,
      error: "src-tauri/tauri.conf.json missing top-level version",
    };
  }
  if (!cargoVersion) {
    return {
      ok: false,
      error: "src-tauri/Cargo.toml missing [package].version",
    };
  }
  if (!cargoLockVersion) {
    return {
      ok: false,
      error: "src-tauri/Cargo.lock missing markdown-workspace package version",
    };
  }
  if (!citationVersion) {
    return { ok: false, error: "CITATION.cff missing version" };
  }
  if (
    packageVersion !== tauriVersion ||
    packageVersion !== cargoVersion ||
    packageVersion !== cargoLockVersion ||
    packageVersion !== citationVersion
  ) {
    return {
      ok: false,
      error: `version mismatch: package.json=${packageVersion} tauri.conf.json=${tauriVersion} Cargo.toml=${cargoVersion} Cargo.lock=${cargoLockVersion} CITATION.cff=${citationVersion}`,
    };
  }
  if (packageVersion === "0.0.0") {
    return { ok: false, error: "placeholder version 0.0.0 is not releasable" };
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(packageVersion)) {
    return { ok: false, error: `invalid semver version: ${packageVersion}` };
  }
  if (pkg.private !== true) {
    return {
      ok: false,
      error:
        "package.json must remain private:true to prevent accidental npm publication",
    };
  }
  if (
    pkg.repository?.type !== "git" ||
    pkg.repository?.url !== `${PUBLIC_REPOSITORY_URL}.git` ||
    pkg.homepage !== PUBLIC_REPOSITORY_URL ||
    pkg.bugs?.url !== `${PUBLIC_REPOSITORY_URL}/issues`
  ) {
    return {
      ok: false,
      error: "package.json repository/homepage/bugs must use the approved public URL",
    };
  }
  return { ok: true, version: packageVersion };
}

function main() {
  const result = checkVersionConsistency({
    packageJson: readFileSync(join(root, "package.json"), "utf8"),
    tauriConf: readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"),
    cargoToml: readFileSync(join(root, "src-tauri/Cargo.toml"), "utf8"),
    cargoLock: readFileSync(join(root, "src-tauri/Cargo.lock"), "utf8"),
    citation: readFileSync(join(root, "CITATION.cff"), "utf8"),
  });
  if (!result.ok) {
    console.error(`check-version-consistency: FAIL — ${result.error}`);
    process.exit(1);
  }
  console.log(`check-version-consistency: PASS (${result.version})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
