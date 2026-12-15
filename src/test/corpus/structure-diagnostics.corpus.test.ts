import { describe, expect, it } from "vitest";
import {
  analyzeStructureDiagnostics,
  isMustDiagnostic,
} from "../../domain/diagnostics/structure-diagnostics";
import { isDiagnostic } from "../../domain/diagnostics/types";
import {
  CLEAN_FILES,
  HAS_SUITE_FIXTURE,
  loadSuiteText,
} from "../corpus/load-suite-fixture";

/** W5 clean files that must produce zero MUST structure/unclosed diagnostics. */
const W5_ZERO_MUST_FILES = CLEAN_FILES.filter((f) => f !== "00_TEST_INDEX.md");

const corpusDescribe = HAS_SUITE_FIXTURE ? describe : describe.skip;

corpusDescribe("SUITE-04 corpus structure diagnostics", () => {
  it("finds planted MUST issues in 08_broken_structure_and_formatting.md", () => {
    const text = loadSuiteText("08_broken_structure_and_formatting.md");
    const diags = analyzeStructureDiagnostics(text);
    expect(diags.every(isDiagnostic)).toBe(true);

    const kinds = new Set(diags.map((d) => d.kind));
    const required = [
      "unmatched-bold",
      "unmatched-italic",
      "orphan-emphasis",
      "odd-nested-emphasis",
      "unclosed-inline-code",
      "invalid-table-delimiter",
      "table-column-mismatch",
      "mismatched-html-tag",
      "unclosed-details",
      "undefined-footnote",
      "duplicate-footnote-definition",
      "duplicate-reference-definition",
      "empty-heading",
      "heading-missing-space",
    ];
    for (const kind of required) {
      expect(kinds.has(kind), `missing kind ${kind}`).toBe(true);
    }

    // SHOULD also present (oracle)
    expect(kinds.has("heading-level-jump")).toBe(true);
    expect(kinds.has("duplicate-heading")).toBe(true);
  });

  it("detects unclosed fence in 09 at python opener", () => {
    const text = loadSuiteText("09_unclosed_code_fence.md");
    const diags = analyzeStructureDiagnostics(text);
    const fence = diags.filter(
      (d) => d.category === "unclosed" && d.kind === "code-fence",
    );
    expect(fence.length).toBe(1);
    expect(fence[0]!.line).toBe(15);
    expect(fence[0]!.severity).toBe("error");
  });

  it("detects unclosed HTML comment in 10", () => {
    const text = loadSuiteText("10_unclosed_html_comment.md");
    const diags = analyzeStructureDiagnostics(text);
    const comment = diags.filter(
      (d) => d.category === "unclosed" && d.kind === "html-comment",
    );
    expect(comment.length).toBe(1);
    expect(comment[0]!.line).toBe(7);
  });

  it("detects unclosed $$ math in 11", () => {
    const text = loadSuiteText("11_unclosed_math_block.md");
    const diags = analyzeStructureDiagnostics(text);
    const math = diags.filter(
      (d) => d.category === "unclosed" && d.kind === "math-block",
    );
    expect(math.length).toBe(1);
    expect(math[0]!.line).toBe(9);
  });

  it.each(W5_ZERO_MUST_FILES)(
    "W5: %s produces zero MUST structure/unclosed diagnostics",
    (file) => {
      const text = loadSuiteText(file);
      // Soft-large pause would skip; force so W5 asserts content safety.
      const must = analyzeStructureDiagnostics(text, { force: true }).filter(
        isMustDiagnostic,
      );
      expect(must, `${file} MUST diagnostics: ${JSON.stringify(must)}`).toEqual([]);
    },
  );
});
