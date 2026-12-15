#!/usr/bin/env node
/**
 * Generate human-readable third-party notices from pnpm + cargo inventories.
 * Writes docs/legal/THIRD_PARTY_NOTICES.md and public/THIRD_PARTY_NOTICES.md
 */

import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { METADATA_EXCEPTIONS } from "./lib/license-policy.mjs";

const root = join(fileURLToPath(import.meta.url), "..", "..");

function runCapture(command, args, cwd = root) {
  const result = spawnSync(command, args, {
    cwd,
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

function collectNpm() {
  const byLicense = JSON.parse(
    runCapture("pnpm", ["licenses", "list", "--json", "--prod"]),
  );
  const rows = [];
  for (const [licenseKey, packages] of Object.entries(byLicense)) {
    for (const pkg of packages) {
      for (const ver of pkg.versions || ["unknown"]) {
        const key = `${pkg.name}@${ver}`;
        const exception = METADATA_EXCEPTIONS.get(key);
        rows.push({
          ecosystem: "npm",
          name: pkg.name,
          version: ver,
          license: exception?.treatedAs || pkg.license || licenseKey,
          homepage: pkg.homepage || "",
          note: exception ? `metadata exception: ${exception.reason}` : "",
        });
      }
    }
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

function collectCargo() {
  const meta = JSON.parse(
    runCapture("cargo", [
      "metadata",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--format-version",
      "1",
    ]),
  );
  const rows = [];
  for (const pkg of meta.packages) {
    if (pkg.name === "markdown-workspace" || pkg.name === "markdown_workspace_lib") {
      continue;
    }
    rows.push({
      ecosystem: "crates.io",
      name: pkg.name,
      version: pkg.version,
      license: pkg.license || "NOASSERTION",
      homepage: pkg.repository || pkg.homepage || "",
      note: "",
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

function renderMarkdown(npmRows, cargoRows, licenseLink, policyLink) {
  const generatedAt = new Date().toISOString();
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const lines = [];
  lines.push("# Third-party notices");
  lines.push("");
  lines.push(`**Product:** Markdown Workspace \`${pkg.version}\``);
  lines.push(`**Generated:** ${generatedAt}`);
  lines.push("**Generator:** `pnpm notices` (`scripts/generate-notices.mjs`)");
  lines.push("");
  lines.push(
    "This file lists open-source components bundled or linked with Markdown Workspace.",
  );
  lines.push(
    `The application source is licensed under [Apache-2.0](${licenseLink}); third-party components retain their own licenses.`,
  );
  lines.push("");
  lines.push(`See the [license policy](${policyLink}) for the validation rules.`);
  lines.push("");
  lines.push("## JavaScript / TypeScript (production)");
  lines.push("");
  lines.push("| Package | Version | License | Homepage |");
  lines.push("|---|---|---|---|");
  for (const row of npmRows) {
    const home = row.homepage ? `[link](${row.homepage})` : "";
    lines.push(`| \`${row.name}\` | ${row.version} | ${row.license} | ${home} |`);
  }
  lines.push("");
  lines.push("## Rust crates");
  lines.push("");
  lines.push("| Crate | Version | License | Repository |");
  lines.push("|---|---|---|---|");
  for (const row of cargoRows) {
    const home = row.homepage ? `[link](${row.homepage})` : "";
    lines.push(`| \`${row.name}\` | ${row.version} | ${row.license} | ${home} |`);
  }
  lines.push("");
  lines.push("## Notes");
  lines.push("");
  lines.push(
    "- Notices are regenerated from lockfiles; do not hand-edit component rows.",
  );
  lines.push(
    "- `lucide-react@1.31.0` is ISC-licensed; Lucide's upstream license also preserves MIT attribution for Feather-derived icons.",
  );
  lines.push(
    "- Full machine-readable inventory: run `pnpm sbom` → `artifacts/sbom/cyclonedx-merged.json`.",
  );
  lines.push("- Attach this file and the SBOM to every binary GitHub Release.");
  const exceptions = [...METADATA_EXCEPTIONS.entries()];
  if (exceptions.length > 0) {
    lines.push("");
    lines.push("### Metadata exceptions");
    lines.push("");
    for (const [key, info] of exceptions) {
      lines.push(`- \`${key}\` treated as **${info.treatedAs}** — ${info.reason}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function main() {
  const npmRows = collectNpm();
  const cargoRows = collectCargo();
  const legalMd = renderMarkdown(
    npmRows,
    cargoRows,
    "../../LICENSE",
    "../policies/license-policy.md",
  );
  const publicMd = renderMarkdown(
    npmRows,
    cargoRows,
    "../LICENSE",
    "../docs/policies/license-policy.md",
  );

  const legalDir = join(root, "docs", "legal");
  const publicDir = join(root, "public");
  mkdirSync(legalDir, { recursive: true });
  mkdirSync(publicDir, { recursive: true });

  writeFileSync(join(legalDir, "THIRD_PARTY_NOTICES.md"), legalMd);
  writeFileSync(join(publicDir, "THIRD_PARTY_NOTICES.md"), publicMd);

  console.log(
    `Notices written: npm=${npmRows.length} cargo=${cargoRows.length} → docs/legal/THIRD_PARTY_NOTICES.md`,
  );
}

main();
