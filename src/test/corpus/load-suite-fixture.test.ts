import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BROKEN_FILES,
  CLEAN_FILES,
  listAssetPaths,
  loadExpectedIssues,
  loadSuiteManifest,
  loadSuiteText,
  resolveSuitePath,
  resolveSuiteRoot,
  HAS_SUITE_FIXTURE,
} from "./load-suite-fixture";

const corpusDescribe = HAS_SUITE_FIXTURE ? describe : describe.skip;

corpusDescribe("load-suite-fixture", () => {
  it("resolves suite root and loads manifest clean/broken lists", () => {
    const root = resolveSuiteRoot();
    expect(existsSync(root)).toBe(true);
    expect(root.endsWith("md-reader-test-suite")).toBe(true);

    const manifest = loadSuiteManifest();
    expect(manifest.suite).toContain("MD Reader");
    expect(CLEAN_FILES).toEqual(manifest.clean_files);
    expect(BROKEN_FILES).toEqual(manifest.intentionally_broken_files);
    expect(CLEAN_FILES).toContain("01_commonmark_basics.md");
    expect(CLEAN_FILES).toContain("13_stress_test.md");
    expect(BROKEN_FILES).toContain("09_unclosed_code_fence.md");
  });

  it("loads clean corpus file without copying into src/", () => {
    const text = loadSuiteText("01_commonmark_basics.md");
    expect(text.length).toBeGreaterThan(0);
    expect(text).toMatch(/commonmark|heading|paragraph/i);
  });

  it("loads broken 09 text containing unclosed fence marker", () => {
    const text = loadSuiteText("09_unclosed_code_fence.md");
    expect(text).toContain("```python");
    expect(text).toMatch(/intentionally no closing|still open/i);
    // Opening fence for python exists; no matching closer after it.
    const openIndex = text.lastIndexOf("```python");
    expect(openIndex).toBeGreaterThan(-1);
    const afterOpen = text.slice(openIndex + "```python".length);
    expect(afterOpen.includes("```")).toBe(false);
  });

  it("loads EXPECTED_ISSUES.md and suite assets paths", () => {
    const oracle = loadExpectedIssues();
    expect(oracle).toContain("07_broken_links_and_images.md");
    expect(oracle).toContain("Missing local file");

    const assets = listAssetPaths();
    expect(assets.length).toBeGreaterThan(0);
    for (const path of assets) {
      expect(existsSync(path)).toBe(true);
    }
    expect(existsSync(resolveSuitePath("assets/test-image.png"))).toBe(true);
  });

  it("can load all numbered fixtures 01–13", () => {
    const files = [
      "01_commonmark_basics.md",
      "02_gfm_and_extensions.md",
      "03_links_images_anchors.md",
      "04_code_math_mermaid.md",
      "05_complex_nesting.md",
      "06_unicode_edge_cases.md",
      "07_broken_links_and_images.md",
      "08_broken_structure_and_formatting.md",
      "09_unclosed_code_fence.md",
      "10_unclosed_html_comment.md",
      "11_unclosed_math_block.md",
      "12_utf8_bom_crlf.md",
      "13_stress_test.md",
    ];
    for (const file of files) {
      const text = loadSuiteText(file);
      expect(text.length, file).toBeGreaterThan(0);
    }
  });

  it("rejects path traversal in resolveSuitePath", () => {
    expect(() => resolveSuitePath("../package.json")).toThrow(/unsafe/i);
  });
});
