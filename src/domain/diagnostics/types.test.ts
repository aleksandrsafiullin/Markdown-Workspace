import { describe, expect, it } from "vitest";
import {
  isDiagnostic,
  isFixProposal,
  type Diagnostic,
  type FixProposal,
  type UnclosedDiagnostic,
} from "./types";

describe("diagnostic shared types (SUITE-01 / W3)", () => {
  it("accepts a structure diagnostic with optional range + autofix proposal", () => {
    const fix: FixProposal = {
      id: "fix-1",
      mode: "autofix",
      title: "Close emphasis",
      edits: [
        {
          range: {
            start: { line: 4, column: 10 },
            end: { line: 4, column: 10 },
          },
          newText: "**",
        },
      ],
    };

    const diagnostic: Diagnostic = {
      id: "struct-1",
      category: "structure",
      kind: "unmatched-bold",
      severity: "error",
      line: 4,
      range: {
        start: { line: 4, column: 1 },
        end: { line: 4, column: 12 },
      },
      code: "structure.unmatched-bold",
      message: "Unmatched bold delimiter",
      fix,
    };

    expect(isDiagnostic(diagnostic)).toBe(true);
    expect(isFixProposal(fix)).toBe(true);
    expect(diagnostic.fix?.mode).toBe("autofix");
  });

  it("narrows unclosed kinds and suggest-only mode", () => {
    const diagnostic: UnclosedDiagnostic = {
      id: "u-fence",
      category: "unclosed",
      kind: "code-fence",
      severity: "error",
      line: 15,
      code: "unclosed.code-fence",
      message: "Unclosed fenced code block",
      fix: {
        id: "fix-fence",
        mode: "suggest",
        title: "Insert closing fence",
        description: "Append ``` at EOF",
        edits: [
          {
            range: {
              start: { line: 21, column: 1 },
              end: { line: 21, column: 1 },
            },
            newText: "```\n",
          },
        ],
      },
    };

    expect(isDiagnostic(diagnostic)).toBe(true);
    expect(diagnostic.category).toBe("unclosed");
    expect(diagnostic.fix?.mode).toBe("suggest");
  });

  it("rejects invalid category/kind and non-positive line", () => {
    expect(
      isDiagnostic({
        id: "x",
        category: "link",
        kind: "missing",
        severity: "error",
        line: 0,
        code: "link.missing",
        message: "Missing",
      }),
    ).toBe(false);

    expect(
      isDiagnostic({
        id: "x",
        category: "unclosed",
        kind: "not-a-kind",
        severity: "error",
        line: 1,
        code: "unclosed.bad",
        message: "Bad",
      }),
    ).toBe(false);

    expect(
      isFixProposal({
        id: "f",
        mode: "silent",
        title: "Nope",
        edits: [],
      }),
    ).toBe(false);
  });

  it("accepts link + preview category variants", () => {
    const link: Diagnostic = {
      id: "l1",
      category: "link",
      kind: "missing",
      severity: "error",
      line: 3,
      code: "link.missing",
      message: "Missing local file",
      href: "does-not-exist.md",
    };
    const preview: Diagnostic = {
      id: "p1",
      category: "preview",
      kind: "mermaid-error",
      severity: "warning",
      line: 1,
      code: "preview.mermaid-error",
      message: "Mermaid parse failed",
    };

    expect(isDiagnostic(link)).toBe(true);
    expect(isDiagnostic(preview)).toBe(true);
  });
});
