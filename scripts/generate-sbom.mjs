#!/usr/bin/env node
/**
 * Generate CycloneDX 1.5 JSON SBOMs for JS (pnpm) and Rust (cargo metadata).
 * Output: artifacts/sbom/cyclonedx-npm.json, artifacts/sbom/cyclonedx-cargo.json,
 *         artifacts/sbom/cyclonedx-merged.json
 *
 * No extra npm deps — uses pnpm licenses + cargo metadata.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { METADATA_EXCEPTIONS } from "./lib/license-policy.mjs";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const outDir = join(root, "artifacts", "sbom");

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

function readPackageVersion() {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (
    typeof pkg.name !== "string" ||
    typeof pkg.version !== "string" ||
    pkg.version === "0.0.0"
  ) {
    throw new Error(
      "package.json must contain a non-placeholder name and version before generating an SBOM",
    );
  }
  return { name: pkg.name, version: pkg.version };
}

function cyclonedxShell({ name, version, components, bomRef }) {
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${crypto.randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      tools: {
        components: [
          {
            type: "application",
            name: "markdown-workspace-sbom",
            version: "1.0.0",
          },
        ],
      },
      component: {
        type: "application",
        "bom-ref": bomRef,
        name,
        version,
      },
    },
    components,
  };
}

function collectNpmComponents() {
  const raw = runCapture("pnpm", ["licenses", "list", "--json", "--prod"]);
  const byLicense = JSON.parse(raw);
  const components = [];
  const seen = new Set();

  for (const [licenseKey, packages] of Object.entries(byLicense)) {
    for (const pkg of packages) {
      for (const ver of pkg.versions || ["unknown"]) {
        const key = `${pkg.name}@${ver}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        const exception = METADATA_EXCEPTIONS.get(key);
        const license =
          exception?.treatedAs ||
          pkg.license ||
          (licenseKey === "Unknown" ? "NOASSERTION" : licenseKey);
        components.push({
          type: "library",
          "bom-ref": `pkg:npm/${encodeURIComponent(pkg.name)}@${ver}`,
          name: pkg.name,
          version: ver,
          licenses: [
            {
              license: {
                id: license === "NOASSERTION" ? undefined : license,
                name: license === "NOASSERTION" ? "NOASSERTION" : undefined,
              },
            },
          ],
          purl: `pkg:npm/${encodeURIComponent(pkg.name)}@${ver}`,
          externalReferences: pkg.homepage
            ? [{ type: "website", url: pkg.homepage }]
            : undefined,
        });
      }
    }
  }

  // Clean empty license fields
  for (const c of components) {
    c.licenses = c.licenses.map((entry) => {
      const lic = {};
      if (entry.license.id) {
        lic.id = entry.license.id;
      } else {
        lic.name = entry.license.name || "NOASSERTION";
      }
      return { license: lic };
    });
  }

  return components.sort((a, b) => a.name.localeCompare(b.name));
}

function collectCargoComponents() {
  const raw = runCapture("cargo", [
    "metadata",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--format-version",
    "1",
  ]);
  const meta = JSON.parse(raw);
  const components = [];
  for (const pkg of meta.packages) {
    // Skip path/workspace root without registry source when it is our app
    if (pkg.name === "markdown-workspace" || pkg.name === "markdown_workspace_lib") {
      continue;
    }
    const version = pkg.version;
    const license = pkg.license || "NOASSERTION";
    const purl = pkg.source?.includes("crates.io")
      ? `pkg:cargo/${pkg.name}@${version}`
      : `pkg:cargo/${pkg.name}@${version}`;
    components.push({
      type: "library",
      "bom-ref": purl,
      name: pkg.name,
      version,
      licenses: [
        {
          license: license.includes(" ")
            ? { name: license }
            : {
                id: license === "NOASSERTION" ? undefined : license,
                name: license === "NOASSERTION" ? "NOASSERTION" : undefined,
              },
        },
      ],
      purl,
    });
  }

  for (const c of components) {
    c.licenses = c.licenses.map((entry) => {
      const lic = {};
      if (entry.license.id) {
        lic.id = entry.license.id;
      } else {
        lic.name = entry.license.name || "NOASSERTION";
      }
      return { license: lic };
    });
  }

  return components.sort((a, b) => a.name.localeCompare(b.name));
}

function main() {
  mkdirSync(outDir, { recursive: true });
  const app = readPackageVersion();

  const npmComponents = collectNpmComponents();
  const cargoComponents = collectCargoComponents();

  const npmBom = cyclonedxShell({
    name: app.name,
    version: app.version,
    bomRef: `pkg:npm/${app.name}@${app.version}`,
    components: npmComponents,
  });
  const cargoBom = cyclonedxShell({
    name: "markdown-workspace",
    version: app.version,
    bomRef: `pkg:cargo/markdown-workspace@${app.version}`,
    components: cargoComponents,
  });
  const merged = cyclonedxShell({
    name: app.name,
    version: app.version,
    bomRef: `app:${app.name}@${app.version}`,
    components: [...npmComponents, ...cargoComponents],
  });

  writeFileSync(
    join(outDir, "cyclonedx-npm.json"),
    `${JSON.stringify(npmBom, null, 2)}\n`,
  );
  writeFileSync(
    join(outDir, "cyclonedx-cargo.json"),
    `${JSON.stringify(cargoBom, null, 2)}\n`,
  );
  writeFileSync(
    join(outDir, "cyclonedx-merged.json"),
    `${JSON.stringify(merged, null, 2)}\n`,
  );

  // Stable pointer for docs / CI (small summary, not full BOM)
  const summary = {
    generatedAt: new Date().toISOString(),
    format: "CycloneDX-1.5",
    npmComponentCount: npmComponents.length,
    cargoComponentCount: cargoComponents.length,
    outputs: [
      "artifacts/sbom/cyclonedx-npm.json",
      "artifacts/sbom/cyclonedx-cargo.json",
      "artifacts/sbom/cyclonedx-merged.json",
    ],
  };
  writeFileSync(
    join(outDir, "sbom-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );

  // Optional committed snapshot for release auditors (summary only under docs/legal)
  const legalDir = join(root, "docs", "legal");
  if (existsSync(legalDir)) {
    writeFileSync(
      join(legalDir, "sbom-summary.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
  }

  console.log(
    `SBOM written: npm=${npmComponents.length} cargo=${cargoComponents.length} → ${outDir}`,
  );
}

main();
