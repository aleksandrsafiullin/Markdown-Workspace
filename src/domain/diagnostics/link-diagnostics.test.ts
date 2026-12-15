import { describe, expect, it } from "vitest";
import { isDiagnostic } from "./types";
import {
  chunkPaths,
  extractLinkCandidates,
  isMustLinkDiagnostic,
  mergeLinkDiagnostics,
  uniqueProbePaths,
  type PathProbeResult,
} from "./link-diagnostics";

const DOC = "/workspace/docs/note.md";

describe("extractLinkCandidates", () => {
  it.each([
    '[text](doc.md\n "the title")',
    "[text](doc.md\n)",
    "![alt](photo.png\r\n)",
    "    [example](doc.md",
    "<!-- [comment](doc.md -->",
    "<!--\n[comment](doc.md\n-->",
    "---\ntext: [yaml](doc.md\n---",
    "+++\ntext = [toml](doc.md\n+++",
    "`[sample](doc.md`",
    "$[math](doc.md$",
  ])("never suggests a syntax edit inside valid or protected Markdown: %s", (text) => {
    const candidates = extractLinkCandidates({ text, documentPath: DOC });
    expect(candidates.filter((candidate) => candidate.earlyKind)).toEqual([]);
    expect(mergeLinkDiagnostics(candidates, [], text)).toEqual([]);
  });

  it("keeps a malformed sibling beside a valid link actionable", () => {
    const text = "[good](doc.md) and [bad](guide.md";
    const candidates = extractLinkCandidates({ text, documentPath: DOC });
    const issues = mergeLinkDiagnostics(candidates, [], text);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.fix?.edits[0]).toMatchObject({
      range: { start: { line: 1, column: text.length + 1 } },
      newText: ")",
    });
  });
  it("flags unresolved same-document anchors", () => {
    const candidates = extractLinkCandidates({
      text: "# Existing Heading\n\nSee [missing](#missing-anchor) and [ok](#existing-heading).\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        href: "#missing-anchor",
        earlyKind: "unresolved-anchor",
        linkType: "anchor",
        line: 3,
      }),
    ]);
  });

  it("decodes percent-encoded relative paths for probing", () => {
    const candidates = extractLinkCandidates({
      text: "[é](./%C3%A9.md)\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        href: "./%C3%A9.md",
        linkType: "document",
        resolvedPath: "/workspace/docs/é.md",
      }),
    ]);
  });

  it("emits invalid-encoding without a probe path", () => {
    const candidates = extractLinkCandidates({
      text: "[bad](./%E0%A4%A.md)\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        earlyKind: "invalid-encoding",
        href: "./%E0%A4%A.md",
      }),
    ]);
    expect(uniqueProbePaths(candidates)).toEqual([]);
  });

  it("ignores remote http/https and mailto for probing; flags javascript:", () => {
    const candidates = extractLinkCandidates({
      text: [
        "[a](https://example.com/a.md)",
        "![x](https://cdn/x.png)",
        "[m](mailto:a@b.com)",
        "[js](javascript:alert(1))",
      ].join("\n"),
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        earlyKind: "blocked-scheme",
        href: expect.stringMatching(/^javascript:alert\(1/),
      }),
    ]);
  });

  it("collects missing relative markdown and image candidates", () => {
    const candidates = extractLinkCandidates({
      text: "[gone](./Gone.md)\n![x](./gone.png)\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        href: "./Gone.md",
        linkType: "document",
        resolvedPath: "/workspace/docs/Gone.md",
      }),
      expect.objectContaining({
        href: "./gone.png",
        linkType: "image",
        resolvedPath: "/workspace/docs/gone.png",
      }),
    ]);
  });

  it("collects relative non-image assets for probing", () => {
    const candidates = extractLinkCandidates({
      text: "[style](./x.css)\n[note](./assets/missing.txt)\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        href: "./x.css",
        linkType: "asset",
        resolvedPath: "/workspace/docs/x.css",
      }),
      expect.objectContaining({
        href: "./assets/missing.txt",
        linkType: "asset",
        resolvedPath: "/workspace/docs/assets/missing.txt",
      }),
    ]);
  });

  it("ignores links inside fenced code", () => {
    const candidates = extractLinkCandidates({
      text: "```\n[a](b.md)\n[Undefined][missing-reference]\n```\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([]);
  });

  it("ignores links inside inline code on the same line", () => {
    const candidates = extractLinkCandidates({
      text: "See `[a](b.md)` here.\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([]);
  });

  it("skips relative candidates without documentPath", () => {
    const candidates = extractLinkCandidates({
      text: "[a](./Gone.md)\n[anchor](#missing)\n",
      documentPath: null,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        earlyKind: "unresolved-anchor",
        href: "#missing",
      }),
    ]);
  });

  it("validates only file existence for path#fragment (fragment ignored)", () => {
    const candidates = extractLinkCandidates({
      text: "[x](./other.md#section)\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        href: "./other.md#section",
        linkType: "document",
        resolvedPath: "/workspace/docs/other.md",
      }),
    ]);
  });

  it("flags undefined link and image references", () => {
    const candidates = extractLinkCandidates({
      text: [
        "[ok][ref-a]",
        "[Undefined reference][missing-reference]",
        "![Undefined image][missing-image-ref]",
        "",
        "[ref-a]: https://example.com/a",
      ].join("\n"),
      documentPath: DOC,
    });
    expect(candidates.filter((c) => c.earlyKind === "missing-reference")).toEqual([
      expect.objectContaining({
        earlyKind: "missing-reference",
        href: "missing-reference",
      }),
    ]);
    expect(candidates.filter((c) => c.earlyKind === "missing-image-ref")).toEqual([
      expect.objectContaining({
        earlyKind: "missing-image-ref",
        href: "missing-image-ref",
      }),
    ]);
  });

  it("flags malformed inline link/image syntax (oracle 7–12)", () => {
    const text = [
      "[Malformed link](https://example.com",
      "[Malformed link(https://example.com)",
      '[Bad title](https://example.com "title that never closes)',
      "<https://exa mple.com>",
      "![Malformed image](assets/test-image.png",
      "![Malformed alt text(assets/test-image.png)",
    ].join("\n");
    const candidates = extractLinkCandidates({ text, documentPath: DOC });
    const kinds = candidates.map((c) => c.earlyKind).filter(Boolean);
    expect(kinds).toContain("link-missing-paren");
    expect(kinds).toContain("link-missing-bracket");
    expect(kinds).toContain("unterminated-title");
    expect(kinds).toContain("invalid-autolink");
    expect(kinds).toContain("image-missing-paren");
    expect(kinds).toContain("image-missing-bracket");
  });

  it("flags unsafe data: URLs", () => {
    const candidates = extractLinkCandidates({
      text: "[Data URL](data:text/html,<script>alert(1)</script>)\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        earlyKind: "unsafe-url",
      }),
    ]);
  });

  it("does not flag safe data:image/*;base64, URLs", () => {
    const safe =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const candidates = extractLinkCandidates({
      text: `![ok](${safe})\n[also](${safe})\n`,
      documentPath: DOC,
    });
    expect(candidates.filter((c) => c.earlyKind === "unsafe-url")).toEqual([]);
    expect(candidates.filter((c) => c.earlyKind === "blocked-scheme")).toEqual([]);
  });

  it("still flags malformed link on a line that also has a well-formed link", () => {
    const candidates = extractLinkCandidates({
      text: "[ok](./a.md) [bad](https://example.com\n",
      documentPath: DOC,
    });
    expect(candidates.some((c) => c.earlyKind === "link-missing-paren")).toBe(true);
  });

  it("does not repair escaped brackets and recognizes an even backslash count", () => {
    const candidates = extractLinkCandidates({
      text: "\\[text](doc.md\n\\\\[text](doc.md",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({ line: 2, earlyKind: "link-missing-paren" }),
    ]);
  });

  it("ignores prose [foo(bar)] without a URL-ish destination", () => {
    const candidates = extractLinkCandidates({
      text: "See [foo(bar)] in the docs.\n",
      documentPath: DOC,
    });
    expect(candidates.filter((c) => c.earlyKind === "link-missing-bracket")).toEqual(
      [],
    );
  });

  it("emits informational suspicious-remote for .invalid hosts (no network)", () => {
    const candidates = extractLinkCandidates({
      text: "[x](https://this-domain-should-never-exist.invalid/path)\n",
      documentPath: DOC,
    });
    expect(candidates).toEqual([
      expect.objectContaining({
        earlyKind: "suspicious-remote",
      }),
    ]);
  });
});

describe("mergeLinkDiagnostics", () => {
  it("maps probe statuses to diagnostic kinds including case-mismatch", () => {
    const candidates = extractLinkCandidates({
      text: "[a](./Gone.md)\n![b](./gone.png)\n[c](../outside.png)\n[d](./Foo.PNG)\n",
      documentPath: DOC,
    });

    const probes: PathProbeResult[] = [
      {
        path: "/workspace/docs/Gone.md",
        status: "missing",
        caseMismatch: false,
      },
      {
        path: "/workspace/docs/gone.png",
        status: "missing",
        caseMismatch: false,
      },
      {
        path: "/workspace/outside.png",
        status: "outside_scope",
        caseMismatch: false,
      },
      {
        path: "/workspace/docs/Foo.PNG",
        status: "exists",
        canonicalPath: "/workspace/docs/foo.png",
        caseMismatch: true,
      },
    ];

    const diagnostics = mergeLinkDiagnostics(candidates, probes);
    expect(diagnostics.every(isDiagnostic)).toBe(true);
    expect(diagnostics.every((d) => d.category === "link")).toBe(true);
    expect(diagnostics.map((d) => d.kind).sort()).toEqual([
      "case-mismatch",
      "missing",
      "missing",
      "outside-scope",
    ]);
    expect(diagnostics.find((d) => d.kind === "case-mismatch")?.severity).toBe(
      "warning",
    );
  });

  it("deduplicates by kind, path, and line", () => {
    const diagnostics = mergeLinkDiagnostics(
      [
        {
          href: "./a.md",
          line: 1,
          linkType: "document",
          resolvedPath: "/workspace/docs/a.md",
        },
        {
          href: "./a.md",
          line: 1,
          linkType: "document",
          resolvedPath: "/workspace/docs/a.md",
        },
      ],
      [
        {
          path: "/workspace/docs/a.md",
          status: "missing",
          caseMismatch: false,
        },
      ],
    );
    expect(diagnostics).toHaveLength(1);
    expect(isMustLinkDiagnostic(diagnostics[0]!)).toBe(true);
  });

  it("merges earlyKind candidates into shared Diagnostic shape", () => {
    const diagnostics = mergeLinkDiagnostics(
      [
        {
          href: "missing-reference",
          line: 2,
          linkType: "document",
          earlyKind: "missing-reference",
        },
        {
          href: "javascript:alert(1)",
          line: 3,
          linkType: "document",
          earlyKind: "blocked-scheme",
        },
      ],
      [],
    );
    expect(diagnostics).toEqual([
      expect.objectContaining({
        category: "link",
        kind: "missing-reference",
        code: "link.missing-reference",
        severity: "error",
        line: 2,
      }),
      expect.objectContaining({
        category: "link",
        kind: "blocked-scheme",
        severity: "error",
      }),
    ]);
    expect(diagnostics.every(isDiagnostic)).toBe(true);
  });
});

describe("uniqueProbePaths / chunkPaths", () => {
  it("returns unique paths and chunks by batch size", () => {
    const paths = uniqueProbePaths([
      {
        href: "./a.md",
        line: 1,
        linkType: "document",
        resolvedPath: "/a.md",
      },
      {
        href: "./a.md",
        line: 2,
        linkType: "document",
        resolvedPath: "/a.md",
      },
      {
        href: "./b.md",
        line: 3,
        linkType: "document",
        resolvedPath: "/b.md",
      },
    ]);
    expect(paths).toEqual(["/a.md", "/b.md"]);
    expect(chunkPaths(paths, 1)).toEqual([["/a.md"], ["/b.md"]]);
  });
});
