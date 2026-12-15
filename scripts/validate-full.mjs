#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: false });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run("pnpm", ["validate"]);
run("pnpm", ["test:a11y"]);
run("pnpm", ["test:security"]);
run("pnpm", ["test:performance"]);
run("pnpm", ["test:integration"]);
run("pnpm", ["audit:rust"]);

console.log(
  "validate:full complete — implemented local layers passed; native packaged desktop E2E remains manual/pending",
);
