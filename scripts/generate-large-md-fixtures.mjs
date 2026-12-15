#!/usr/bin/env node
/**
 * Generate large Markdown fixtures for P10-04 (not committed — run on demand).
 *
 * Usage:
 *   node scripts/generate-large-md-fixtures.mjs
 *   node scripts/generate-large-md-fixtures.mjs --out /tmp/mw-large
 *
 * Emits 5 MiB and 20 MiB .md files under test/fixtures/large/ (gitignored) by default.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const outArg = process.argv.indexOf("--out");
const outDir =
  outArg >= 0 && process.argv[outArg + 1]
    ? process.argv[outArg + 1]
    : join(root, "test/fixtures/large");

const TARGETS = [
  { name: "fixture-5mb.md", bytes: 5 * 1024 * 1024 },
  { name: "fixture-20mb.md", bytes: 20 * 1024 * 1024 },
];

const LINE =
  "## Section\n\nParagraph with enough filler text to pad the fixture without nesting.\n\n";

mkdirSync(outDir, { recursive: true });

for (const target of TARGETS) {
  const chunks = [];
  let size = 0;
  chunks.push(`# Large fixture ${target.name}\n\n`);
  size += chunks[0].length;
  while (size < target.bytes) {
    chunks.push(LINE);
    size += LINE.length;
  }
  const body = chunks.join("").slice(0, target.bytes);
  const path = join(outDir, target.name);
  writeFileSync(path, body, "utf8");
  console.log(`wrote ${path} (${body.length} bytes)`);
}
