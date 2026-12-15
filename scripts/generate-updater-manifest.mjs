#!/usr/bin/env node
/**
 * Assemble Tauri updater `latest.json` when signed updater artifacts exist.
 *
 * Requires TAURI_SIGNING_PRIVATE_KEY to have been used at build time (`.sig` files).
 * Without signatures, exits 0 with a skip message (unsigned CI fallback).
 *
 * Env:
 *   MW_RELEASE_TAG — e.g. v0.1.0 (optional; derived from package version)
 *   MW_RELEASE_BASE_URL — download base, e.g.
 *     https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1
 *   MW_UPDATER_NOTES — release notes string (optional)
 */

import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { join, basename } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");
const RELEASE_REPOSITORY = "aleksandrsafiullin/Markdown-Workspace";
const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function resolveReleaseBaseUrl(raw, tag) {
  if (!RELEASE_TAG_RE.test(tag)) {
    throw new Error(`invalid release tag: ${tag}`);
  }
  const expected = `https://github.com/${RELEASE_REPOSITORY}/releases/download/${tag}`;
  if (!raw) {
    return expected;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("MW_RELEASE_BASE_URL must be a valid HTTPS URL");
  }
  const normalized = url.toString().replace(/\/$/, "");
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    normalized !== expected
  ) {
    throw new Error(
      `MW_RELEASE_BASE_URL must equal the approved release base: ${expected}`,
    );
  }
  return normalized;
}

function readVersion() {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return pkg.version;
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function listFiles(dir) {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((n) => !n.startsWith("."))
    .map((n) => join(dir, n));
}

/**
 * Map artifact filename → Tauri platform key.
 * @param {string} name
 * @returns {string | null}
 */
function platformKeyFor(name) {
  const lower = name.toLowerCase();
  if (
    lower.includes("aarch64") &&
    (lower.endsWith(".app.tar.gz") || lower.endsWith(".tar.gz"))
  ) {
    return "darwin-aarch64";
  }
  if (lower.includes("x64") || lower.includes("x86_64") || lower.includes("amd64")) {
    if (
      lower.endsWith(".nsis.zip") ||
      lower.endsWith(".zip") ||
      lower.endsWith(".msi")
    ) {
      // Prefer nsis zip for updater when both exist
      if (lower.includes("nsis") || lower.endsWith(".nsis.zip")) {
        return "windows-x86_64";
      }
    }
  }
  // Tauri default updater names
  if (lower.endsWith(".app.tar.gz")) {
    return "darwin-aarch64";
  }
  if (lower.endsWith(".nsis.zip")) {
    return "windows-x86_64";
  }
  return null;
}

function main() {
  const version = readVersion();
  const tag =
    process.env.MW_RELEASE_TAG?.trim() ||
    (version.startsWith("v") ? version : `v${version}`);
  const baseUrl = resolveReleaseBaseUrl(process.env.MW_RELEASE_BASE_URL?.trim(), tag);

  const searchDirs = [
    join(root, "src-tauri/target/release/bundle/macos"),
    join(root, "src-tauri/target/release/bundle/nsis"),
    join(root, "src-tauri/target/release/bundle/msi"),
    join(root, "src-tauri/target/release/bundle/updater"),
    join(root, "src-tauri/target/release/bundle"),
  ];

  /** @type {Map<string, { url: string, signature: string }>} */
  const platforms = new Map();

  for (const dir of searchDirs) {
    for (const file of listFiles(dir)) {
      if (!file.endsWith(".sig")) {
        continue;
      }
      const artifact = file.slice(0, -".sig".length);
      if (!existsSync(artifact)) {
        continue;
      }
      const name = basename(artifact);
      const key = platformKeyFor(name);
      if (!key) {
        console.log(`generate-updater-manifest: skip unrecognized ${name}`);
        continue;
      }
      const signature = readFileSync(file, "utf8").trim();
      platforms.set(key, {
        url: `${baseUrl}/${encodeURIComponent(name).replace(/%20/g, "%20")}`,
        signature,
      });
      console.log(`generate-updater-manifest: ${key} ← ${name}`);
    }
  }

  if (platforms.size === 0) {
    console.log(
      "generate-updater-manifest: SKIP — no .sig artifacts (set TAURI_SIGNING_PRIVATE_KEY at build)",
    );
    process.exit(0);
  }

  const manifest = {
    version,
    notes: process.env.MW_UPDATER_NOTES?.trim() || `Markdown Workspace ${version}`,
    pub_date: new Date().toISOString(),
    platforms: Object.fromEntries(platforms),
  };

  const outDir = join(root, "src-tauri/target/release/bundle");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "latest.json");
  writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`generate-updater-manifest: wrote ${outPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
