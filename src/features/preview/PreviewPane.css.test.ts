import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = join(dirname(fileURLToPath(import.meta.url)), "PreviewPane.css");
const css = readFileSync(cssPath, "utf8");

describe("PreviewPane.css live preview width", () => {
  it("lets .preview-document fill the pane (no 72ch reading measure)", () => {
    const baseRule = css.match(/\.preview-document\s*\{[^}]*\}/);
    expect(baseRule?.[0]).toBeDefined();
    expect(baseRule?.[0]).not.toContain("72ch");
    expect(baseRule?.[0]).toMatch(/max-width:\s*none/);
    expect(baseRule?.[0]).toMatch(/width:\s*100%/);
  });

  it("keeps technical theme full-width override", () => {
    expect(css).toMatch(
      /\.preview-pane--technical\s+\.preview-document\s*\{[^}]*max-width:\s*none/,
    );
  });
});
