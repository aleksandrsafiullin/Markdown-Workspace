import { describe, expect, it } from "vitest";
import {
  analyzeStructureDiagnostics,
  isMustDiagnostic,
  LARGE_FILE_CHAR_THRESHOLD,
  STRUCTURE_MUST_KINDS,
} from "./structure-diagnostics";
import { isDiagnostic } from "./types";
import { scanUnclosedBlocks } from "./unclosed-blocks";

describe("scanUnclosedBlocks", () => {
  it("detects unclosed code fence at opener line", () => {
    const text = "# T\n\n```js\nok\n```\n\n```python\nstill open\n";
    const { diagnostics } = scanUnclosedBlocks(text);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        category: "unclosed",
        kind: "code-fence",
        severity: "error",
        line: 7,
      }),
    ]);
  });

  it("detects unclosed HTML comment", () => {
    const { diagnostics } = scanUnclosedBlocks("ok\n<!--\nstuff\n");
    expect(diagnostics[0]).toMatchObject({
      kind: "html-comment",
      line: 2,
    });
  });

  it("detects unclosed $$ math", () => {
    const { diagnostics } = scanUnclosedBlocks("x\n$$\na+b\n");
    expect(diagnostics[0]).toMatchObject({ kind: "math-block", line: 2 });
  });

  it("masks closed fence / comment / math without diagnostics", () => {
    const text = "```\ncode\n```\n<!-- c -->\n$$\nx\n$$\n";
    const { diagnostics, maskedLines } = scanUnclosedBlocks(text);
    expect(diagnostics).toEqual([]);
    expect(maskedLines.has(1)).toBe(true); // code interior
  });
});

describe("analyzeStructureDiagnostics", () => {
  it("returns soft-large empty unless force", () => {
    const huge = `${"a".repeat(LARGE_FILE_CHAR_THRESHOLD + 1)}\n**unclosed\n`;
    expect(analyzeStructureDiagnostics(huge)).toEqual([]);
    const forced = analyzeStructureDiagnostics(huge, { force: true });
    expect(forced.some((d) => d.kind === "unmatched-bold")).toBe(true);
  });

  it("flags MUST structure kinds from planted snippets", () => {
    const text = [
      "# Title",
      "",
      "#### Jump",
      "",
      "## Dup",
      "## Dup",
      "",
      "**bold",
      "*italic",
      "text **",
      "***odd*",
      "`code",
      "",
      "| A | B |",
      "|---|nope|",
      "| 1 |",
      "",
      "<div>",
      "<strong>x",
      "</div>",
      "",
      "<details>",
      "body",
      "",
      "ref.[^missing]",
      "",
      "[^dup]: a",
      "[^dup]: b",
      "",
      "[same]: https://a.com",
      "[same]: https://b.com",
      "",
      "###",
      "",
      "##NoSpace",
    ].join("\n");

    const diags = analyzeStructureDiagnostics(text);
    expect(diags.every(isDiagnostic)).toBe(true);

    const kinds = new Set(diags.map((d) => d.kind));
    expect(kinds.has("heading-level-jump")).toBe(true);
    expect(kinds.has("duplicate-heading")).toBe(true);
    expect(kinds.has("unmatched-bold")).toBe(true);
    expect(kinds.has("unmatched-italic")).toBe(true);
    expect(kinds.has("orphan-emphasis")).toBe(true);
    expect(kinds.has("odd-nested-emphasis")).toBe(true);
    expect(kinds.has("unclosed-inline-code")).toBe(true);
    expect(kinds.has("invalid-table-delimiter")).toBe(true);
    expect(kinds.has("table-column-mismatch")).toBe(true);
    expect(kinds.has("mismatched-html-tag")).toBe(true);
    expect(kinds.has("unclosed-details")).toBe(true);
    expect(kinds.has("undefined-footnote")).toBe(true);
    expect(kinds.has("duplicate-footnote-definition")).toBe(true);
    expect(kinds.has("duplicate-reference-definition")).toBe(true);
    expect(kinds.has("empty-heading")).toBe(true);
    expect(kinds.has("heading-missing-space")).toBe(true);

    for (const d of diags) {
      if (d.severity === "error" && d.category === "structure") {
        expect(STRUCTURE_MUST_KINDS.has(d.kind as never)).toBe(true);
      }
    }
  });

  it("does not flag balanced emphasis / closed fences", () => {
    const text = [
      "# Ok",
      "",
      "**bold** and *italic*",
      "**bold with *italic* inside**",
      "***bold italic***",
      "",
      "```js",
      "const x = 1;",
      "```",
      "",
      "Inline $a+b$ and",
      "$$",
      "x",
      "$$",
      "",
      "<!-- closed -->",
      "",
      "<details>",
      "<summary>S</summary>",
      "body",
      "</details>",
      "",
      "Note.[^1]",
      "",
      "[^1]: def",
    ].join("\n");

    const must = analyzeStructureDiagnostics(text).filter(isMustDiagnostic);
    expect(must).toEqual([]);
  });

  it.each([
    "Before **bold *italic*** and ***bold** italic* after",
    "****Alpha**** ****Beta****",
    "Multi-line *emphasis\r\ncontinues* here",
    "Escaped \\*text\\*, `***`, 2 * 3, Пример_текста, [doc](docs/****.md)",
    "An intentional hard break  \nnext line",
    "A $x_{i} * y$ formula",
    "🔥 __жирный _курсив___",
    "Edit _config.yml and restart.",
    "Create *.md files",
    "The result of 2*3 is 6.",
    "    1. item\n    1. item",
    "---\ntitle: OK\n##NoSpace\n---",
    "Insert `<!--` to start a comment.",
    "    <!--",
    "\\<!--",
    '---\ndescription: "<!--"\n---',
    "    $$\n    2+2",
    "+++\ntitle = '##NoSpace'\n<!--\n+++",
  ])("recognizes valid rendered Markdown: %s", (text) => {
    expect(analyzeStructureDiagnostics(text)).toEqual([]);
  });

  it("reports one partially paired emphasis run with its UTF-16 column", () => {
    const text = "Title\r\n\r\n🔥 ***word*";
    expect(analyzeStructureDiagnostics(text)).toEqual([
      expect.objectContaining({
        kind: "odd-nested-emphasis",
        line: 3,
        range: expect.objectContaining({ start: { line: 3, column: 4 } }),
      }),
    ]);
  });

  it.each(["**bold", "*italic"])("finds %s after a balanced nested span", (opener) => {
    const text = "**a *b*** and " + opener;
    const findings = analyzeStructureDiagnostics(text);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.range?.start.column).toBe(text.indexOf(opener) + 1);
    expect(findings[0]?.fix?.edits).toHaveLength(1);
  });

  it("validates nested marks on both sides of an oversized paragraph during manual scans", () => {
    const text =
      "**bold *italic***\n\n" +
      "a".repeat(LARGE_FILE_CHAR_THRESHOLD + 1) +
      "\n\n***another** span*\n\n***missing*";
    const findings = analyzeStructureDiagnostics(text, { force: true });
    expect(findings.map((d) => [d.kind, d.line])).toEqual([["odd-nested-emphasis", 7]]);
  });

  it("flags SHOULD list/blockquote/whitespace warnings", () => {
    const text = [
      "- parent",
      " - bad indent",
      "",
      "1. one",
      "7. seven",
      "",
      "> quote",
      "interrupt",
      "",
      "trail   ",
    ].join("\n");
    const diags = analyzeStructureDiagnostics(text);
    const kinds = new Set(diags.map((d) => d.kind));
    expect(kinds.has("inconsistent-list-indent")).toBe(true);
    expect(kinds.has("suspicious-ordered-list-numbering")).toBe(true);
    expect(kinds.has("blockquote-interrupted")).toBe(true);
    expect(kinds.has("trailing-whitespace")).toBe(true);
    expect(diags.filter(isMustDiagnostic)).toEqual([]);
  });

  it("respects four-backtick outer fences", () => {
    const text = ["````md", "```js", "x", "```", "````", ""].join("\n");
    expect(analyzeStructureDiagnostics(text).filter(isMustDiagnostic)).toEqual([]);
  });

  it("does not treat HTML tags inside inline code as structure HTML (FP)", () => {
    const text = [
      "# Ok",
      "",
      "Example: `<div>` and `</div>` and `<details>` stay code.",
      "",
      "Also: `<strong>unclosed-looking`",
    ].join("\n");
    const must = analyzeStructureDiagnostics(text).filter(isMustDiagnostic);
    expect(must).toEqual([]);
  });

  it("keeps multiple same-kind HTML diagnostics on one line (unique ids)", () => {
    const text = "<div><span><p>all unclosed\n";
    const diags = analyzeStructureDiagnostics(text).filter(
      (d) => d.kind === "mismatched-html-tag" || d.kind === "unclosed-details",
    );
    expect(diags.length).toBe(3);
    const ids = diags.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some((id) => id.includes("div"))).toBe(true);
    expect(ids.some((id) => id.includes("span"))).toBe(true);
    expect(ids.some((id) => id.includes("p"))).toBe(true);
  });

  it("keeps multiple undefined footnotes on the same line", () => {
    const text = "See.[^a] and.[^b]\n";
    const diags = analyzeStructureDiagnostics(text).filter(
      (d) => d.kind === "undefined-footnote",
    );
    expect(diags.length).toBe(2);
    expect(new Set(diags.map((d) => d.id)).size).toBe(2);
    expect(diags.map((d) => d.id).some((id) => id.endsWith(":a"))).toBe(true);
    expect(diags.map((d) => d.id).some((id) => id.endsWith(":b"))).toBe(true);
  });
});
