import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXPECTED_MENU_ACCEL_BINDINGS } from "../../src/application/commands/menu-shortcut-map";
import { MENU_ENABLEMENT_IDS } from "../../src/infrastructure/tauri/menu-enablement";

const nativeMenu = readFileSync(
  join(import.meta.dirname, "../../src-tauri/src/menu.rs"),
  "utf8",
);

describe("native menu shortcuts", () => {
  it("shares the same command IDs as the native enablement bridge", () => {
    const ids = [...nativeMenu.matchAll(/Command\(\s*"([^"]+)"/g)].map(([, id]) => id);
    expect(new Set(ids)).toEqual(new Set(MENU_ENABLEMENT_IDS));
  });

  it("uses exactly the accelerators advertised by the command registry", () => {
    const declarations = nativeMenu.matchAll(
      /Command\(\s*"([^"]+)",\s*"[^"]+",\s*(?:true|false),\s*Some\("([^"]+)"\)/g,
    );
    const bindings = new Map(
      EXPECTED_MENU_ACCEL_BINDINGS.map(({ id, muda }) => [id, muda]),
    );
    const found = new Map<string, string>();
    for (const [, id, accelerator] of declarations) {
      // Some native actions have different locations depending on the OS.
      if (found.has(id)) {
        expect(found.get(id), id).toBe(accelerator);
      }
      found.set(id, accelerator);
    }
    expect(found).toEqual(bindings);
  });
});
