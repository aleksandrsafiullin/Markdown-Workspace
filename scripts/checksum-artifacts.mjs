#!/usr/bin/env node
/**
 * Write SHA-256 checksums for release bundle artifacts.
 *
 * Usage:
 *   node scripts/checksum-artifacts.mjs [dir...]
 * Default dirs: src-tauri/target/release/bundle/{dmg,macos,nsis,msi,updater}
 */

import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, basename } from "node:path";

const root = join(import.meta.dirname, "..");

const DEFAULT_DIRS = [
  "src-tauri/target/release/bundle/dmg",
  "src-tauri/target/release/bundle/macos",
  "src-tauri/target/release/bundle/nsis",
  "src-tauri/target/release/bundle/msi",
  "src-tauri/target/release/bundle/updater",
];

/** Skip directories / huge intermediate trees; keep installers + updater payloads. */
const SKIP_NAMES = new Set([".DS_Store"]);
const SKIP_EXT = new Set([".d", ".pdb"]);

/**
 * @param {string} filePath
 * @returns {Promise<string>}
 */
function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * @param {string} dir
 * @param {string[]} out
 */
function collectFiles(dir, out) {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_NAMES.has(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      // Do not recurse into .app Contents (checksum the .app as a whole is hard);
      // prefer DMG / installers / updater archives at top level.
      if (entry.name.endsWith(".app")) {
        continue;
      }
      collectFiles(full, out);
      continue;
    }
    const lower = entry.name.toLowerCase();
    if ([...SKIP_EXT].some((ext) => lower.endsWith(ext))) {
      continue;
    }
    out.push(full);
  }
}

async function main() {
  const dirs =
    process.argv.length > 2
      ? process.argv.slice(2).map((d) => (d.startsWith("/") ? d : join(root, d)))
      : DEFAULT_DIRS.map((d) => join(root, d));

  /** @type {string[]} */
  const files = [];
  for (const dir of dirs) {
    collectFiles(dir, files);
  }

  if (files.length === 0) {
    console.error("checksum-artifacts: no files found under:", dirs.join(", "));
    process.exit(1);
  }

  files.sort();
  const lines = [];
  for (const file of files) {
    const digest = await sha256File(file);
    const name = basename(file);
    const size = statSync(file).size;
    lines.push(`${digest}  ${name}`);
    console.log(`${digest}  ${name}  (${size} bytes)`);
  }

  const outDir = join(root, "src-tauri/target/release/bundle");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "SHA256SUMS.txt");
  writeFileSync(outPath, `${lines.join("\n")}\n`, "utf8");
  console.log(`checksum-artifacts: wrote ${relative(root, outPath)} (${lines.length} files)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
