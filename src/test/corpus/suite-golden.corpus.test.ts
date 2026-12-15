/**
 * SUITE-08 aggregate golden corpus — MUST-level clean vs broken expectations.
 * Prefer category presence over brittle full-file AST dumps (W5).
 */
import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { toHtml } from "hast-util-to-html";
import { describe, expect, it } from "vitest";
import {
  analyzeStructureDiagnostics,
  isMustDiagnostic,
} from "../../domain/diagnostics/structure-diagnostics";
import {
  extractLinkCandidates,
  isMustLinkDiagnostic,
  mergeLinkDiagnostics,
  uniqueProbePaths,
  type LinkDiagnosticKind,
  type PathProbeResult,
} from "../../domain/diagnostics/link-diagnostics";
import { isDiagnostic } from "../../domain/diagnostics/types";
import { processMarkdown } from "../../features/preview/pipeline/markdown-pipeline";
import {
  BROKEN_FILES,
  CLEAN_FILES,
  listCleanFiles,
  listBrokenFiles,
  loadSuiteManifest,
  loadSuiteText,
  resolveSuitePath,
  resolveSuiteRoot,
  HAS_SUITE_FIXTURE,
} from "./load-suite-fixture";

/** W5 diagnostic targets — index is not an oracle file. */
const W5_CLEAN = CLEAN_FILES.filter((f) => f !== "00_TEST_INDEX.md");

function isPathInsideRoot(filePath: string, root: string): boolean {
  const resolvedFile = resolve(filePath);
  const resolvedRoot = resolve(root);
  return (
    resolvedFile === resolvedRoot ||
    resolvedFile.startsWith(
      resolvedRoot.endsWith(sep) ? resolvedRoot : resolvedRoot + sep,
    )
  );
}

function probeSuitePaths(
  paths: readonly string[],
  suiteRoot: string,
): PathProbeResult[] {
  return paths.map((path) => {
    if (!isPathInsideRoot(path, suiteRoot)) {
      return { path, status: "outside_scope" as const, caseMismatch: false };
    }
    return {
      path,
      status: existsSync(path) ? ("exists" as const) : ("missing" as const),
      caseMismatch: false,
    };
  });
}

function scanLinks(relativePath: string) {
  const text = loadSuiteText(relativePath);
  const documentPath = resolveSuitePath(relativePath);
  const suiteRoot = resolveSuiteRoot();
  const candidates = extractLinkCandidates({ text, documentPath });
  const probes = probeSuitePaths(uniqueProbePaths(candidates), suiteRoot);
  return mergeLinkDiagnostics(candidates, probes, text);
}

function mustDiagnosticsForFile(relativePath: string) {
  const text = loadSuiteText(relativePath);
  const structure = analyzeStructureDiagnostics(text, { force: true }).filter(
    isMustDiagnostic,
  );
  const links = scanLinks(relativePath).filter(isMustLinkDiagnostic);
  return { structure, links, text };
}

const corpusDescribe = HAS_SUITE_FIXTURE ? describe : describe.skip;

corpusDescribe("SUITE-08 golden corpus (manifest W5)", () => {
  it("manifest clean/broken lists match harness exports", () => {
    const manifest = loadSuiteManifest();
    expect(listCleanFiles()).toEqual(manifest.clean_files);
    expect(listBrokenFiles()).toEqual(manifest.intentionally_broken_files);
    expect(CLEAN_FILES).toEqual(manifest.clean_files);
    expect(BROKEN_FILES).toEqual(manifest.intentionally_broken_files);
    expect(BROKEN_FILES).toEqual([
      "07_broken_links_and_images.md",
      "08_broken_structure_and_formatting.md",
      "09_unclosed_code_fence.md",
      "10_unclosed_html_comment.md",
      "11_unclosed_math_block.md",
    ]);
  });

  it.each(W5_CLEAN)(
    "W5 clean %s → zero MUST structure/unclosed + link diagnostics",
    (file) => {
      const { structure, links } = mustDiagnosticsForFile(file);
      expect(structure, `${file} structure MUST: ${JSON.stringify(structure)}`).toEqual(
        [],
      );
      expect(links, `${file} link MUST: ${JSON.stringify(links)}`).toEqual([]);
    },
  );

  it.each(W5_CLEAN)("clean %s preview pipeline completes (no throw)", async (file) => {
    const text = loadSuiteText(file);
    const result = await processMarkdown(text, { showFrontMatter: true });
    expect(result.hast).toBeTruthy();
    const html = toHtml(result.hast);
    expect(typeof html).toBe("string");
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).not.toMatch(/\sonerror\s*=/i);
  });

  it("07 broken links → MUST link category presence (oracle)", () => {
    const diags = scanLinks("07_broken_links_and_images.md");
    expect(diags.every(isDiagnostic)).toBe(true);
    expect(diags.every((d) => d.category === "link")).toBe(true);
    const must = diags.filter(isMustLinkDiagnostic);
    expect(must.length).toBeGreaterThan(0);
    const kinds = new Set(must.map((d) => d.kind));
    const required: readonly LinkDiagnosticKind[] = [
      "missing",
      "unresolved-anchor",
      "missing-reference",
      "missing-image-ref",
      "link-missing-paren",
      "link-missing-bracket",
      "unterminated-title",
      "invalid-autolink",
      "image-missing-paren",
      "image-missing-bracket",
      "blocked-scheme",
      "unsafe-url",
      "outside-scope",
    ];
    for (const kind of required) {
      expect(kinds.has(kind), `07 missing MUST kind ${kind}`).toBe(true);
    }
  });

  it("08 broken structure → MUST structure category presence", () => {
    const text = loadSuiteText("08_broken_structure_and_formatting.md");
    const must = analyzeStructureDiagnostics(text).filter(isMustDiagnostic);
    expect(must.every((d) => d.category === "structure")).toBe(true);
    expect(must.length).toBeGreaterThan(0);
    const kinds = new Set(must.map((d) => d.kind));
    for (const kind of [
      "unmatched-bold",
      "unmatched-italic",
      "orphan-emphasis",
      "unclosed-inline-code",
      "invalid-table-delimiter",
      "table-column-mismatch",
      "mismatched-html-tag",
      "unclosed-details",
      "undefined-footnote",
      "empty-heading",
      "heading-missing-space",
    ]) {
      expect(kinds.has(kind), `08 missing MUST kind ${kind}`).toBe(true);
    }
  });

  it.each([
    ["09_unclosed_code_fence.md", "code-fence"] as const,
    ["10_unclosed_html_comment.md", "html-comment"] as const,
    ["11_unclosed_math_block.md", "math-block"] as const,
  ])("%s → MUST unclosed %s", (file, kind) => {
    const text = loadSuiteText(file);
    const must = analyzeStructureDiagnostics(text).filter(isMustDiagnostic);
    const unclosed = must.filter((d) => d.category === "unclosed" && d.kind === kind);
    expect(unclosed.length).toBe(1);
    expect(unclosed[0]!.fix?.mode).toBe("autofix");
  });

  it("BROKEN_FILES each produce ≥1 MUST diagnostic in expected family", () => {
    const expected: Record<string, "link" | "structure" | "unclosed"> = {
      "07_broken_links_and_images.md": "link",
      "08_broken_structure_and_formatting.md": "structure",
      "09_unclosed_code_fence.md": "unclosed",
      "10_unclosed_html_comment.md": "unclosed",
      "11_unclosed_math_block.md": "unclosed",
    };
    for (const file of BROKEN_FILES) {
      const family = expected[file];
      expect(family, file).toBeTruthy();
      if (family === "link") {
        const must = scanLinks(file).filter(isMustLinkDiagnostic);
        expect(must.length, file).toBeGreaterThan(0);
        expect(must.every((d) => d.category === "link")).toBe(true);
      } else {
        const must = analyzeStructureDiagnostics(loadSuiteText(file)).filter(
          isMustDiagnostic,
        );
        expect(must.length, file).toBeGreaterThan(0);
        expect(must.every((d) => d.category === family)).toBe(true);
      }
    }
  });

  it("security: suite 06 script/onerror never survive sanitize", async () => {
    const markdown = loadSuiteText("06_unicode_edge_cases.md");
    const html = toHtml(
      (await processMarkdown(markdown, { showFrontMatter: true })).hast,
    );
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).not.toMatch(/\sonerror\s*=/i);
    expect(html).not.toContain('alert("This must not execute")');
  });

  it("security: suite 07 javascript:/data: blocked in sanitized HTML", async () => {
    const markdown = loadSuiteText("07_broken_links_and_images.md");
    const html = toHtml(
      (await processMarkdown(markdown, { showFrontMatter: true })).hast,
    );
    expect(html.toLowerCase()).not.toContain("javascript:");
    expect(html.toLowerCase()).not.toMatch(/\shref=["']data:/i);
    expect(html.toLowerCase()).not.toMatch(/\ssrc=["']data:/i);
  });
});
