#!/usr/bin/env node
/**
 * Portable public-source preflight.
 *
 * Do not add private governance files here: this script is intentionally
 * runnable after those files are removed from a clean public export.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const requiredPublicPaths = [
  "package.json",
  "pnpm-lock.yaml",
  "src",
  "src-tauri",
  "scripts",
];
const missing = requiredPublicPaths.filter((file) => !existsSync(join(root, file)));

for (const file of requiredPublicPaths) {
  console.log(`public-source: ${file}: ${missing.includes(file) ? "FAIL" : "PASS"}`);
}

if (missing.length > 0) {
  console.error(`public-source FAIL — ${missing.length} required path(s) missing`);
  process.exit(1);
}

console.log("public-source PASS — no private governance paths required");
