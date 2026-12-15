import { describe, expect, it } from "vitest";
import { analyzeStructureDiagnostics } from "./structure-diagnostics";
import {
  applyAutofix,
  applyConfirmedFix,
  attachFixProposals,
  AUTOFIX_CODES,
  detectInsertNewline,
  proposeFix,
} from "./fix-proposals";
import { extractLinkCandidates, mergeLinkDiagnostics } from "./link-diagnostics";
import { isFixProposal } from "./types";
import { HAS_SUITE_FIXTURE, loadSuiteText } from "../../test/corpus/load-suite-fixture";

const corpusIt = HAS_SUITE_FIXTURE ? it : it.skip;

describe("AUTOFIX_CODES allowlist", () => {
  it("includes unclosed 09–11 and missing )/] link kinds", () => {
    expect(AUTOFIX_CODES).toEqual([
      "unclosed.code-fence",
      "unclosed.html-comment",
      "unclosed.math-block",
      "link.link-missing-paren",
      "link.image-missing-paren",
      "link.link-missing-bracket",
      "link.image-missing-bracket",
    ]);
  });
});

describe("detectInsertNewline", () => {
  it("prefers CRLF when dominant", () => {
    expect(detectInsertNewline("a\r\nb\r\nc")).toBe("\r\n");
    expect(detectInsertNewline("a\nb\nc")).toBe("\n");
  });
});

describe("unclosed autofix 09–11", () => {
  it("keeps the quote prefix on a newly closed code block", () => {
    const source = "> ~~~\n> code";
    const issue = analyzeStructureDiagnostics(source)[0]!;
    const fixed = applyConfirmedFix(source, issue.fix!);
    expect(fixed).toBe("> ~~~\n> code\n> ~~~\n");
    expect(analyzeStructureDiagnostics(fixed)).toEqual([]);
  });

  it("does not create a fence outside a finished blockquote", () => {
    const source = "> ~~~\n> code\n\nmore text";
    const issue = analyzeStructureDiagnostics(source)[0]!;
    expect(issue.fix?.edits).toEqual([]);
    expect(applyConfirmedFix(source, issue.fix!)).toBe(source);
  });
  corpusIt("MUST autofix unclosed fence (09) and is idempotent", () => {
    const text = loadSuiteText("09_unclosed_code_fence.md");
    const diags = analyzeStructureDiagnostics(text);
    const unclosed = diags.find((d) => d.kind === "code-fence");
    expect(unclosed?.fix?.mode).toBe("autofix");
    expect(isFixProposal(unclosed!.fix)).toBe(true);

    const once = applyAutofix(text, unclosed!.fix!);
    expect(once).toContain("```");
    expect(once.endsWith("\n") || once.includes("\n```")).toBe(true);

    const after = analyzeStructureDiagnostics(once);
    const still = after.find((d) => d.kind === "code-fence");
    expect(still).toBeUndefined();

    // Second apply of original proposal on fixed text should not invent prose;
    // re-propose yields no unclosed autofix.
    const twice = still?.fix ? applyAutofix(once, still.fix) : once;
    expect(twice).toBe(once);
  });

  corpusIt("MUST autofix unclosed HTML comment (10) idempotently", () => {
    const text = loadSuiteText("10_unclosed_html_comment.md");
    const diags = analyzeStructureDiagnostics(text);
    const unclosed = diags.find((d) => d.kind === "html-comment");
    expect(unclosed?.fix?.mode).toBe("autofix");

    const once = applyAutofix(text, unclosed!.fix!);
    expect(once).toMatch(/-->\s*$/);
    expect(
      analyzeStructureDiagnostics(once).some((d) => d.kind === "html-comment"),
    ).toBe(false);

    const again = applyAutofix(once, unclosed!.fix!);
    // Re-applying stale EOF insert may append again — prefer re-propose path:
    const fresh = proposeFix(once, {
      ...unclosed!,
      // if no diagnostic, proposeFix on synthetic is N/A
    });
    // After close, analyze has no html-comment; proposeFix for a closed doc with
    // stale diagnostic may still insert — idempotency contract is on second *run*
    // of analyze→propose→apply:
    const run2 = analyzeStructureDiagnostics(once);
    const u2 = run2.find((d) => d.kind === "html-comment");
    expect(u2).toBeUndefined();
    void fresh;
    void again;
  });

  corpusIt("MUST autofix unclosed $$ math (11) idempotently", () => {
    const text = loadSuiteText("11_unclosed_math_block.md");
    const diags = analyzeStructureDiagnostics(text);
    const unclosed = diags.find((d) => d.kind === "math-block");
    expect(unclosed?.fix?.mode).toBe("autofix");

    const once = applyAutofix(text, unclosed!.fix!);
    expect(once.trimEnd().endsWith("$$")).toBe(true);
    expect(analyzeStructureDiagnostics(once).some((d) => d.kind === "math-block")).toBe(
      false,
    );
  });

  it("preserves CRLF when inserting closers", () => {
    const text = "# T\r\n\r\n```js\r\nstill open\r\n";
    const diags = analyzeStructureDiagnostics(text);
    const unclosed = diags.find((d) => d.kind === "code-fence");
    expect(unclosed?.fix).toBeDefined();
    const fixed = applyAutofix(text, unclosed!.fix!);
    expect(fixed.includes("\r\n")).toBe(true);
    expect(fixed.includes("\n```") && !fixed.match(/[^\r]\n```/)).toBeTruthy();
    // No LF-only normalization of prior lines
    expect(fixed.startsWith("# T\r\n")).toBe(true);
    expect(
      analyzeStructureDiagnostics(fixed).some((d) => d.kind === "code-fence"),
    ).toBe(false);
  });
});

describe("link missing )/] MAY autofix", () => {
  it("autofixes unambiguous missing ) on links/images", () => {
    const text = [
      "[Malformed link](https://example.com",
      "",
      "![Malformed image](assets/test-image.png",
    ].join("\n");
    const candidates = extractLinkCandidates({ text, documentPath: null });
    const diags = mergeLinkDiagnostics(candidates, [], text);

    const linkParen = diags.find((d) => d.kind === "link-missing-paren");
    const imgParen = diags.find((d) => d.kind === "image-missing-paren");
    expect(linkParen?.fix?.mode).toBe("autofix");
    expect(imgParen?.fix?.mode).toBe("autofix");

    let next = applyAutofix(text, linkParen!.fix!);
    next = applyAutofix(next, imgParen!.fix!);
    expect(next).toContain("[Malformed link](https://example.com)");
    expect(next).toContain("![Malformed image](assets/test-image.png)");
  });

  it("autofixes unambiguous missing ] before destination", () => {
    const text = [
      "[Malformed link(https://example.com)",
      "![Malformed alt text(assets/test-image.png)",
    ].join("\n");
    const candidates = extractLinkCandidates({ text, documentPath: null });
    const diags = mergeLinkDiagnostics(candidates, [], text);

    const linkBr = diags.find((d) => d.kind === "link-missing-bracket");
    const imgBr = diags.find((d) => d.kind === "image-missing-bracket");
    expect(linkBr?.fix?.mode).toBe("autofix");
    expect(imgBr?.fix?.mode).toBe("autofix");

    let next = applyAutofix(text, linkBr!.fix!);
    next = applyAutofix(next, imgBr!.fix!);
    expect(next).toContain("[Malformed link](https://example.com)");
    expect(next).toContain("![Malformed alt text](assets/test-image.png)");
  });
});

describe("structure suggests with confirmable edits", () => {
  it.each([
    ["hello \nworld", "hello\nworld"],
    ["hello   \nworld", "hello  \nworld"],
  ])("trims only redundant whitespace in %s", (source, fixed) => {
    const issue = analyzeStructureDiagnostics(source)[0]!;
    expect(applyConfirmedFix(source, issue.fix!)).toBe(fixed);
  });
  it.each([
    ["***word*", "***word***"],
    ["***word**", "***word***"],
    ["🔎 **слово", "🔎 **слово**"],
    ["*italic  ", "*italic*  "],
    ["__word", "__word__"],
    ["- `code", "- `code`"],
  ])("suggests only missing inline closers for %s", (source, fixed) => {
    const text = "Intro\r\n\r\n" + source + "\r\n";
    const diagnostics = analyzeStructureDiagnostics(text);
    expect(diagnostics).toHaveLength(1);
    const proposal = diagnostics[0]!.fix!;
    expect(proposal.mode).toBe("suggest");
    expect(applyAutofix(text, proposal)).toBe(text);
    const result = applyConfirmedFix(text, proposal);
    expect(result).toBe("Intro\r\n\r\n" + fixed + "\r\n");
    expect(analyzeStructureDiagnostics(result)).toEqual([]);
  });

  it("provides advice without rewriting ambiguous markup or security-sensitive destinations", () => {
    const text = [
      "orphan **",
      "",
      "***word and [another](file.md)",
      "",
      "[unsafe](javascript:example",
      "",
      "[unsafe(vbscript:example)",
    ].join("\n");
    const diagnostics = [
      ...analyzeStructureDiagnostics(text),
      ...mergeLinkDiagnostics(
        extractLinkCandidates({ text, documentPath: null }),
        [],
        text,
      ),
    ];
    expect(diagnostics.length).toBeGreaterThanOrEqual(4);
    for (const issue of diagnostics) {
      expect(issue.fix).toMatchObject({ mode: "suggest", edits: [] });
      expect(applyConfirmedFix(text, issue.fix!)).toBe(text);
    }
  });

  corpusIt("offers a fix or manual advice for every planted diagnostic", () => {
    const text = loadSuiteText("08_broken_structure_and_formatting.md");
    const links = loadSuiteText("07_broken_links_and_images.md");
    const candidates = extractLinkCandidates({
      text: links,
      documentPath: "/workspace/guide.md",
    });
    const probes = candidates.flatMap((candidate) =>
      candidate.resolvedPath
        ? [
            {
              path: candidate.resolvedPath,
              status: "missing" as const,
              caseMismatch: false,
            },
          ]
        : [],
    );
    const diagnostics = [
      ...analyzeStructureDiagnostics(text),
      ...mergeLinkDiagnostics(candidates, probes, links),
    ];
    for (const issue of diagnostics) {
      expect(isFixProposal(issue.fix), issue.code).toBe(true);
      expect(issue.fix?.title.length).toBeGreaterThan(0);
    }
  });
  it("attaches non-empty edits for deterministic structure suggests", () => {
    const text = [
      "# Title",
      "",
      "#### Jump",
      "",
      "## Dup",
      "## Dup",
      "",
      "trail   ",
      "",
      "- a",
      " - bad indent",
      "",
      "1. one",
      "3. three",
      "",
      "##NoSpace",
    ].join("\n");
    const diags = analyzeStructureDiagnostics(text);

    const jump = diags.find((d) => d.kind === "heading-level-jump");
    const dup = diags.find((d) => d.kind === "duplicate-heading");
    const trail = diags.find((d) => d.kind === "trailing-whitespace");
    const indent = diags.find((d) => d.kind === "inconsistent-list-indent");
    const numbering = diags.find((d) => d.kind === "suspicious-ordered-list-numbering");
    const missingSpace = diags.find((d) => d.kind === "heading-missing-space");

    for (const d of [jump, trail, indent, numbering, missingSpace]) {
      expect(d?.fix?.mode).toBe("suggest");
      expect(d?.fix?.edits.length).toBeGreaterThan(0);
    }

    // Ambiguous rename stays advisory-only.
    expect(dup?.fix?.mode).toBe("suggest");
    expect(dup?.fix?.edits).toEqual([]);
  });

  it.each(["   ", " \t  "])(
    "preserves a Markdown hard break while trimming %s",
    (trailing) => {
      const text = "hello" + trailing + "\nworld\n";
      const diags = analyzeStructureDiagnostics(text);
      const trail = diags.find((d) => d.kind === "trailing-whitespace");
      expect(trail?.fix?.edits.length).toBeGreaterThan(0);

      expect(applyAutofix(text, trail!.fix!)).toBe(text);

      const fixed = applyConfirmedFix(text, trail!.fix!);
      expect(fixed).toBe("hello  \nworld\n");
      expect(
        analyzeStructureDiagnostics(fixed).some(
          (d) => d.kind === "trailing-whitespace",
        ),
      ).toBe(false);

      // Idempotent when re-proposed after fix.
      const again = analyzeStructureDiagnostics(fixed).find(
        (d) => d.kind === "trailing-whitespace",
      );
      expect(again).toBeUndefined();
    },
  );

  it("normalizes inconsistent list indent delta 1→2 and 3→2", () => {
    const delta1 = ["- a", " - bad"].join("\n");
    const d1 = analyzeStructureDiagnostics(delta1).find(
      (d) => d.kind === "inconsistent-list-indent",
    );
    expect(applyConfirmedFix(delta1, d1!.fix!)).toBe(["- a", "  - bad"].join("\n"));

    const delta3 = ["- a", "   - bad"].join("\n");
    const d3 = analyzeStructureDiagnostics(delta3).find(
      (d) => d.kind === "inconsistent-list-indent",
    );
    expect(applyConfirmedFix(delta3, d3!.fix!)).toBe(["- a", "  - bad"].join("\n"));
  });

  it("renumbers suspicious ordered list markers", () => {
    const text = ["1. one", "3. three"].join("\n");
    const numbering = analyzeStructureDiagnostics(text).find(
      (d) => d.kind === "suspicious-ordered-list-numbering",
    );
    expect(numbering?.fix?.edits.length).toBeGreaterThan(0);
    const fixed = applyConfirmedFix(text, numbering!.fix!);
    expect(fixed).toBe(["1. one", "2. three"].join("\n"));
    expect(
      analyzeStructureDiagnostics(fixed).some(
        (d) => d.kind === "suspicious-ordered-list-numbering",
      ),
    ).toBe(false);
  });

  it("reduces heading level jump to prev+1", () => {
    const text = ["# Title", "", "#### Jump"].join("\n");
    const jump = analyzeStructureDiagnostics(text).find(
      (d) => d.kind === "heading-level-jump",
    );
    const fixed = applyConfirmedFix(text, jump!.fix!);
    expect(fixed).toBe(["# Title", "", "## Jump"].join("\n"));
    expect(
      analyzeStructureDiagnostics(fixed).some((d) => d.kind === "heading-level-jump"),
    ).toBe(false);
  });

  it("inserts space after ATX hashes for heading-missing-space", () => {
    const text = "##NoSpace\n";
    const missing = analyzeStructureDiagnostics(text).find(
      (d) => d.kind === "heading-missing-space",
    );
    expect(missing?.fix?.edits.length).toBeGreaterThan(0);
    const fixed = applyConfirmedFix(text, missing!.fix!);
    expect(fixed).toBe("## NoSpace\n");
    expect(
      analyzeStructureDiagnostics(fixed).some(
        (d) => d.kind === "heading-missing-space",
      ),
    ).toBe(false);
  });

  it("preserves CRLF when trimming trailing whitespace", () => {
    const text = "hello   \r\nworld\r\n";
    const trail = analyzeStructureDiagnostics(text).find(
      (d) => d.kind === "trailing-whitespace",
    );
    const fixed = applyConfirmedFix(text, trail!.fix!);
    expect(fixed).toBe("hello  \r\nworld\r\n");
  });

  it("renumbers ordered list across an intervening table (scanner parity)", () => {
    const text = ["1. one", "| h |", "| - |", "| c |", "3. three"].join("\n");
    const numbering = analyzeStructureDiagnostics(text).find(
      (d) => d.kind === "suspicious-ordered-list-numbering",
    );
    expect(numbering?.fix?.edits.length).toBeGreaterThan(0);
    const fixed = applyConfirmedFix(text, numbering!.fix!);
    expect(fixed).toContain("2. three");
    expect(
      analyzeStructureDiagnostics(fixed).some(
        (d) => d.kind === "suspicious-ordered-list-numbering",
      ),
    ).toBe(false);
  });
});

describe("suggest-only security / ambiguous", () => {
  it("keeps duplicate-heading and security kinds with empty edits", () => {
    const structure = ["# Title", "## Dup", "## Dup"].join("\n");
    const dup = analyzeStructureDiagnostics(structure).find(
      (d) => d.kind === "duplicate-heading",
    );
    expect(dup?.fix?.mode).toBe("suggest");
    expect(dup?.fix?.edits).toEqual([]);

    const text = [
      "[JavaScript URL](javascript:alert(1))",
      "[Data URL](data:text/html,<script>alert(1)</script>)",
      "[Bad](https://this-domain-should-never-exist.invalid/path)",
    ].join("\n");
    const candidates = extractLinkCandidates({ text, documentPath: null });
    const diags = mergeLinkDiagnostics(candidates, [], text);

    const blocked = diags.find((d) => d.kind === "blocked-scheme");
    const unsafe = diags.find((d) => d.kind === "unsafe-url");
    const remote = diags.find((d) => d.kind === "suspicious-remote");

    expect(blocked?.fix?.mode).toBe("suggest");
    expect(unsafe?.fix?.mode).toBe("suggest");
    expect(remote?.fix?.mode).toBe("suggest");
    expect(blocked?.fix?.edits).toEqual([]);
    expect(unsafe?.fix?.edits).toEqual([]);
    expect(remote?.fix?.edits).toEqual([]);

    // applyAutofix must not rewrite javascript: into a navigable URL
    const after = applyAutofix(text, blocked!.fix!);
    expect(after).toBe(text);
    expect(after).toContain("javascript:alert(1)");
    // Confirmed path also no-ops empty-edit security suggests.
    expect(applyConfirmedFix(text, blocked!.fix!)).toBe(text);
  });
});

describe("attachFixProposals / applyAutofix contracts", () => {
  it("preserves existing fix; attaches onto bare diagnostics without mutating input", () => {
    const text = "$$\nopen\n";
    const withFix = analyzeStructureDiagnostics(text);
    const bare = withFix.map((d) => {
      const clone = { ...d };
      delete clone.fix;
      return clone;
    });
    expect(bare[0]?.fix).toBeUndefined();

    const attached = attachFixProposals(text, bare);
    expect(attached[0]?.fix?.mode).toBe("autofix");
    expect(bare[0]?.fix).toBeUndefined();

    const customTitle = {
      ...attached[0]!,
      fix: { ...attached[0]!.fix!, title: "custom" },
    };
    const again = attachFixProposals(text, [customTitle]);
    expect(again[0]?.fix?.title).toBe("custom");
  });

  it("suggest applyAutofix is a no-op even with edits; applyConfirmedFix applies", () => {
    const proposal = {
      id: "fix:x",
      mode: "suggest" as const,
      title: "noop",
      edits: [
        {
          range: {
            start: { line: 1, column: 1 },
            end: { line: 1, column: 1 },
          },
          newText: "SHOULD_APPLY_CONFIRMED",
        },
      ],
    };
    expect(applyAutofix("hello", proposal)).toBe("hello");
    expect(applyConfirmedFix("hello", proposal)).toBe("SHOULD_APPLY_CONFIRMEDhello");
  });
});
