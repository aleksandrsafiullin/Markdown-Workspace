import { existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractLinkCandidates,
  isMustLinkDiagnostic,
  mergeLinkDiagnostics,
  uniqueProbePaths,
  type LinkDiagnosticKind,
  type PathProbeResult,
} from "../../domain/diagnostics/link-diagnostics";
import { isDiagnostic } from "../../domain/diagnostics/types";
import {
  CLEAN_FILES,
  loadSuiteText,
  resolveSuitePath,
  resolveSuiteRoot,
  HAS_SUITE_FIXTURE,
} from "./load-suite-fixture";

/** W5 clean files scanned by the link engine (exclude index-only). */
const W5_LINK_CLEAN = CLEAN_FILES.filter((f) => f !== "00_TEST_INDEX.md");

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

function scanSuiteFile(relativePath: string) {
  const text = loadSuiteText(relativePath);
  const documentPath = resolveSuitePath(relativePath);
  const suiteRoot = resolveSuiteRoot();
  const candidates = extractLinkCandidates({ text, documentPath });
  const probes = probeSuitePaths(uniqueProbePaths(candidates), suiteRoot);
  const diagnostics = mergeLinkDiagnostics(candidates, probes, text);
  return { diagnostics, candidates, documentPath, suiteRoot };
}

const corpusDescribe = HAS_SUITE_FIXTURE ? describe : describe.skip;

corpusDescribe("SUITE-05 corpus link diagnostics", () => {
  it("covers 07 MUST oracle categories (≥1 each)", () => {
    const { diagnostics } = scanSuiteFile("07_broken_links_and_images.md");
    expect(diagnostics.every(isDiagnostic)).toBe(true);
    expect(diagnostics.every((d) => d.category === "link")).toBe(true);

    const kinds = new Set(diagnostics.map((d) => d.kind));

    const required: Array<{ kind: LinkDiagnosticKind; oracle: string }> = [
      { kind: "missing", oracle: "1–3 missing local targets" },
      { kind: "unresolved-anchor", oracle: "4 missing anchor" },
      { kind: "missing-reference", oracle: "5 undefined link ref" },
      { kind: "missing-image-ref", oracle: "6 undefined image ref" },
      { kind: "link-missing-paren", oracle: "7 inline link missing )" },
      { kind: "link-missing-bracket", oracle: "8 link text missing ]" },
      { kind: "unterminated-title", oracle: "9 unterminated title" },
      { kind: "invalid-autolink", oracle: "10 invalid autolink" },
      { kind: "image-missing-paren", oracle: "11 image missing )" },
      { kind: "image-missing-bracket", oracle: "12 image alt missing ]" },
      { kind: "blocked-scheme", oracle: "13 javascript:" },
      { kind: "unsafe-url", oracle: "14 unsafe data:" },
      { kind: "outside-scope", oracle: "16 outside-scope climb" },
    ];

    for (const { kind, oracle } of required) {
      expect(kinds.has(kind), `missing kind ${kind} (${oracle})`).toBe(true);
    }

    // Optional informational — hostname heuristic, no network
    expect(kinds.has("suspicious-remote")).toBe(true);

    const missingHrefs = diagnostics
      .filter((d) => d.kind === "missing")
      .map((d) => d.href);
    expect(missingHrefs.some((h) => h.includes("does-not-exist.md"))).toBe(true);
    expect(missingHrefs.some((h) => h.includes("missing.txt"))).toBe(true);
    expect(missingHrefs.some((h) => h.includes("does-not-exist.png"))).toBe(true);
  });

  it.each(W5_LINK_CLEAN)("W5: %s produces zero MUST link diagnostics", (file) => {
    const { diagnostics } = scanSuiteFile(file);
    const must = diagnostics.filter(isMustLinkDiagnostic);
    expect(must, `${file} MUST link diagnostics: ${JSON.stringify(must)}`).toEqual([]);
  });

  it("resolves 03 local assets as existing (no false missing)", () => {
    const { diagnostics, candidates } = scanSuiteFile("03_links_images_anchors.md");
    const sample = candidates.find((c) => c.href.includes("sample.txt"));
    expect(sample?.resolvedPath).toBe(
      join(
        dirname(resolveSuitePath("03_links_images_anchors.md")),
        "assets/sample.txt",
      ),
    );
    expect(diagnostics.filter((d) => d.kind === "missing")).toEqual([]);
  });
});
