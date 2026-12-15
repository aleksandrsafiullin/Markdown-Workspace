#!/usr/bin/env node
/**
 * License policy fail gate (JS prod + Rust crates).
 * See docs/policies/license-policy.md.
 */

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  METADATA_EXCEPTIONS,
  evaluateLicenseExpression,
} from "./lib/license-policy.mjs";

const root = join(fileURLToPath(import.meta.url), "..", "..");

function runCapture(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  });
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim().slice(0, 400);
    throw new Error(`${command} ${args.join(" ")} failed: ${err}`);
  }
  return result.stdout;
}

function auditNpm() {
  const byLicense = JSON.parse(
    runCapture("pnpm", ["licenses", "list", "--json", "--prod"]),
  );
  const violations = [];
  for (const [licenseKey, packages] of Object.entries(byLicense)) {
    for (const pkg of packages) {
      for (const ver of pkg.versions || ["unknown"]) {
        const key = `${pkg.name}@${ver}`;
        const exception = METADATA_EXCEPTIONS.get(key);
        if (exception) {
          const check = evaluateLicenseExpression(exception.treatedAs);
          if (!check.ok) {
            violations.push({
              ecosystem: "npm",
              package: key,
              license: exception.treatedAs,
              reason: `exception-invalid:${check.reason}`,
            });
          }
          continue;
        }
        const expression = pkg.license || licenseKey;
        const check = evaluateLicenseExpression(expression);
        if (!check.ok) {
          violations.push({
            ecosystem: "npm",
            package: key,
            license: expression,
            reason: check.reason,
          });
        }
      }
    }
  }
  return violations;
}

function auditCargo() {
  const meta = JSON.parse(
    runCapture("cargo", [
      "metadata",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--format-version",
      "1",
    ]),
  );
  const violations = [];
  for (const pkg of meta.packages) {
    if (pkg.name === "markdown-workspace" || pkg.name === "markdown_workspace_lib") {
      continue;
    }
    const expression = pkg.license || "";
    const check = evaluateLicenseExpression(expression);
    if (!check.ok) {
      violations.push({
        ecosystem: "cargo",
        package: `${pkg.name}@${pkg.version}`,
        license: expression || "(none)",
        reason: check.reason,
      });
    }
  }
  return violations;
}

function main() {
  const violations = [...auditNpm(), ...auditCargo()];
  if (violations.length === 0) {
    console.log("audit:licenses PASS — no policy violations");
    process.exit(0);
  }

  console.error("audit:licenses FAIL — disallowed or unknown licenses:\n");
  for (const v of violations) {
    console.error(
      `- [${v.ecosystem}] ${v.package} license=${JSON.stringify(v.license)} (${v.reason})`,
    );
  }
  console.error(
    "\nSee docs/policies/license-policy.md. Add a reviewed metadata exception only when justified.",
  );
  process.exit(1);
}

main();
