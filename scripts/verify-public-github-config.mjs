#!/usr/bin/env node
/**
 * Static preflight for the public GitHub configuration.
 *
 * It accepts both layouts used by the release process:
 *   private staging: inactive public-template .github (root .github absent)
 *   public export:   .github (template wrapper absent)
 *
 * Use `--root <directory>` to verify a clean-export fixture without changing
 * the private workspace. This intentionally does not execute Actions; remote
 * GitHub checks remain a publication gate.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { releaseBuildContractFailures } from "./lib/public-github-config.mjs";

const defaultRoot = join(import.meta.dirname, "..");
const rootArgIndex = process.argv.indexOf("--root");
if (rootArgIndex >= 0 && !process.argv[rootArgIndex + 1]) {
  console.error("verify-public-github-config FAIL — --root requires a directory");
  process.exit(1);
}
const root = resolve(rootArgIndex >= 0 ? process.argv[rootArgIndex + 1] : defaultRoot);
const templateRoot = join(root, "tools", "public-repo-" + "template", ".github");
const publicRoot = join(root, ".github");
const templatePresent = existsSync(templateRoot);
const publicPresent = existsSync(publicRoot);
const failures = [];

function requireCondition(condition, message) {
  if (!condition) failures.push(message);
}

function read(path) {
  requireCondition(existsSync(path), `missing ${path.replace(`${root}/`, "")}`);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

requireCondition(
  templatePresent !== publicPresent,
  "exactly one private-template or mapped-public layout must be present",
);
const configRoot = templatePresent ? templateRoot : publicRoot;
const workflowPath = join(configRoot, "workflows", "validate.yml");
const dependabotPath = join(configRoot, "dependabot.yml");
const workflow = read(workflowPath);
const dependabot = read(dependabotPath);

if (templatePresent) {
  requireCondition(
    !publicPresent,
    "private staging layout must keep root .github absent",
  );
  requireCondition(
    existsSync(join(templateRoot, "ISSUE_TEMPLATE")),
    "public issue templates are missing",
  );
  requireCondition(
    existsSync(join(templateRoot, "PULL_REQUEST_TEMPLATE.md")),
    "public pull-request template is missing",
  );
} else {
  requireCondition(publicPresent, "mapped public layout must contain root .github");
  requireCondition(
    !existsSync(join(root, "tools", "public-repo-" + "template")),
    "mapped public layout must not retain the template wrapper",
  );
  requireCondition(
    existsSync(join(publicRoot, "ISSUE_TEMPLATE")),
    "mapped public issue templates are missing",
  );
  requireCondition(
    existsSync(join(publicRoot, "PULL_REQUEST_TEMPLATE.md")),
    "mapped public pull-request template is missing",
  );
}

const workflowDir = join(configRoot, "workflows");
const workflowEntries = existsSync(workflowDir)
  ? readdirSync(workflowDir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
  : [];
requireCondition(
  workflowEntries.length === 1 && workflowEntries[0] === "validate.yml",
  "only validate.yml may be exported as a public workflow",
);
requireCondition(
  !workflow.includes("pull_request_target"),
  "untrusted pull_request_target is forbidden",
);
requireCondition(
  !/permissions:\s*(?:.|\n)*?write-all/.test(workflow),
  "write-all workflow permissions are forbidden",
);
requireCondition(
  !/permissions:\s*\n(?:\s+\w+:\s*write\b)/.test(workflow),
  "write permissions are forbidden in the validation workflow",
);
requireCondition(
  !/\bsecrets\./.test(workflow),
  "repository secrets must not be referenced by public PR validation",
);
requireCondition(
  !/\buses:\s*[^\s@]+@(?:[vV]\d|main|master|latest)\b/.test(workflow),
  "mutable action tags are forbidden",
);

const allowedActions = new Map([
  ["actions/checkout", "11bd71901bbe5b1630ceea73d27597364c9af683"],
  ["actions/setup-node", "49933ea5288caeca8642d1e84afbd3f7d6820020"],
  ["pnpm/action-setup", "a7487c7e89a18df4991f7f222e4898a00d66ddda"],
  ["gitleaks/gitleaks-action", "ff98106e4c7b2bc287b24eaf42907196329070c7"],
]);
const actionRefs = [...workflow.matchAll(/^\s*uses:\s*([^\s#]+)\s*(?:#.*)?$/gm)].map(
  (match) => match[1],
);
requireCondition(actionRefs.length > 0, "workflow must use reviewed actions");
for (const ref of actionRefs) {
  const separator = ref.lastIndexOf("@");
  const ownerRepo = separator > 0 ? ref.slice(0, separator) : ref;
  const commit = separator > 0 ? ref.slice(separator + 1) : "";
  const expected = allowedActions.get(ownerRepo);
  requireCondition(
    Boolean(expected),
    `action is not in the reviewed allowlist: ${ownerRepo}`,
  );
  requireCondition(
    Boolean(expected && expected === commit),
    `action pin is not the reviewed commit: ${ref}`,
  );
}

const checkoutCount = (workflow.match(/uses:\s*actions\/checkout@/g) ?? []).length;
const persistCredentialCount = (workflow.match(/persist-credentials:\s*false/g) ?? [])
  .length;
requireCondition(checkoutCount > 0, "workflow must check out source");
requireCondition(
  checkoutCount === persistCredentialCount,
  "every checkout must set persist-credentials: false",
);

const jobsSection = workflow.split("\njobs:\n", 2)[1] ?? "";
const jobMatches = [...jobsSection.matchAll(/^  ([a-z][\w-]*):\s*$/gm)];
for (const [index, match] of jobMatches.entries()) {
  const job = match[1];
  const jobStart = match.index ?? 0;
  const nextJob = jobMatches[index + 1]?.index ?? jobsSection.length;
  const block = jobsSection.slice(jobStart, nextJob);
  requireCondition(
    /\btimeout-minutes:\s*\d+\b/.test(block),
    `job ${job} is missing timeout-minutes`,
  );
  const nodeIndex = block.indexOf("actions/setup-node@");
  const pnpmIndex = block.indexOf("pnpm/action-setup@");
  if (nodeIndex >= 0) {
    requireCondition(
      pnpmIndex >= 0 && pnpmIndex < nodeIndex,
      `job ${job} must install pnpm before setup-node cache`,
    );
  }
}

for (const failure of releaseBuildContractFailures(workflow)) {
  failures.push(failure);
}

for (const required of [
  "contents: read",
  "concurrency:",
  "cancel-in-progress: true",
  "node-version: ${{ env.NODE_VERSION }}",
  "PNPM_VERSION: 10.33.2",
  "RUST_VERSION: 1.97.1",
  'cargo install cargo-audit --version "${CARGO_AUDIT_VERSION}" --locked',
  "libwebkit2gtk-4.1-dev",
  "libayatana-appindicator3-dev",
  "pnpm install --frozen-lockfile",
  "pnpm validate:full",
  "pnpm audit:licenses",
  "pnpm release:build --no-bundle",
  "gitleaks/gitleaks-action@",
  "macos-15",
  "windows-2022",
]) {
  requireCondition(
    workflow.includes(required),
    `workflow is missing required contract: ${required}`,
  );
}

for (const ecosystem of ["npm", "cargo", "github-actions"]) {
  requireCondition(
    dependabot.includes(`package-ecosystem: ${ecosystem}`),
    `Dependabot is missing ${ecosystem}`,
  );
}
requireCondition(
  !existsSync(join(configRoot, "workflows", "release.yml")),
  "release workflow must not be exported",
);
requireCondition(
  !existsSync(join(configRoot, "workflows", "codeql.yml")),
  "CodeQL must use documented GitHub default setup, not a duplicate workflow",
);

if (failures.length > 0) {
  console.error(
    `verify-public-github-config FAIL (${templatePresent ? "private-template" : "mapped-public"})`,
  );
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  `verify-public-github-config PASS (${templatePresent ? "private-template" : "mapped-public"}) — ${actionRefs.length} reviewed action pins; no release/CodeQL workflow`,
);
