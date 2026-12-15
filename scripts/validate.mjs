#!/usr/bin/env node
/**
 * Markdown Workspace — validation orchestrator.
 * Runs portable application quality gates. Private governance remains a
 * separate engineering-repository concern so a clean public export can run this command.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";

const root = join(import.meta.dirname, "..");

const env = {
  ...process.env,
  PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH ?? ""}`,
};

let failed = false;
const results = [];

function record(label, status, detail = "") {
  results.push({ label, status, detail });
  if (status === "FAIL") failed = true;
}

function runStep(label, command, args) {
  // Cargo can emit megabytes of progress before its first diagnostic on a cold build.
  // Stream both channels to the invoking terminal or CI log, keeping the summary small.
  console.log(`\nRunning ${label}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: false, env });
  if (result.status === 0) {
    record(label, "PASS");
    return true;
  }
  const err = result.error?.message ?? (result.signal ? `signal ${result.signal}` : `exit ${result.status}`);
  record(label, "FAIL", err);
  return false;
}

const hasApp = existsSync(join(root, "src")) && existsSync(join(root, "src-tauri"));

if (hasApp) {
  runStep("public-source", "node", ["scripts/validate-public-source.mjs"]);
  runStep("format:check", "pnpm", ["format:check"]);
  runStep("check:versions", "pnpm", ["check:versions"]);
  runStep("check:updater", "pnpm", ["check:updater"]);
  runStep("lint", "pnpm", ["lint"]);
  runStep("lint:i18n", "node", ["scripts/check-i18n-keys.mjs"]);
  runStep("typecheck", "pnpm", ["typecheck"]);
  runStep("test", "pnpm", ["test"]);
  runStep("lint:rust", "pnpm", ["lint:rust"]);
  runStep("test:rust", "pnpm", ["test:rust"]);
  runStep("build", "pnpm", ["build"]);
  runStep("test:contracts", "pnpm", ["test:contracts"]);
  runStep("audit:deps:prod", "pnpm", ["audit:deps:prod"]);
} else {
  record("application", "SKIP", "scaffold not present");
}

console.log("Markdown Workspace — validate\n");
for (const { label, status, detail } of results) {
  console.log(detail ? `${label}: ${status} — ${detail}` : `${label}: ${status}`);
}

console.log("");
if (failed) {
  console.log("RESULT: FAIL");
  process.exit(1);
}
console.log("RESULT: PASS");
process.exit(0);
