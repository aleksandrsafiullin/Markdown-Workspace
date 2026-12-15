import { afterEach, describe, expect, it, vi } from "vitest";
import type { Root } from "hast";
import { processMarkdown } from "../../features/preview/pipeline/markdown-pipeline";
import { renderMermaidElementForExport } from "../../features/export/mermaid-to-svg";
import type { PrintViewOptions } from "../../domain/print/print-options";
import {
  preparePrintDocument,
  preparePrintStylesheet,
  type PreparePrintDocumentDeps,
} from "./prepare-print-document";
import {
  allowAll,
  resetRemoteImageAllowlistForTests,
} from "../preview/remote-image-allowlist";

const options: PrintViewOptions = {
  title: "Note",
  theme: "reading",
  pageSize: "a4",
  margins: "moderate",
  includeFrontMatter: false,
  includeSourceFilename: true,
  includePrintDate: true,
  includeCustomCss: false,
};

function deps(overrides: Partial<PreparePrintDocumentDeps> = {}) {
  const base: PreparePrintDocumentDeps = {
    processMarkdown: (markdown, pipelineOptions) =>
      processMarkdown(markdown, pipelineOptions) as Promise<{ hast: Root }>,
    loadStyles: () => ({
      stylesheets: {
        baseCss: ".mw-export { color: #111; }",
        themeCss: ".mw-export--reading { max-width: 40rem; }",
        katexCss: "",
        shikiCss: "",
        customCss: null,
      },
      katexFontsDegraded: false,
    }),
    hast: {
      highlightCode: async () => null,
      renderMermaid: async () => null,
      readAsset: async () => ({
        dataUrl: `data:image/png;base64,${"iVBORw0KGgo="}`,
        byteLength: 12,
      }),
      resolveAssetPath: async (absolutePath) => absolutePath,
      labels: { imageOmitted: "Image omitted", mermaidFailed: "Diagram failed" },
    },
    settingsCustomCss: "",
    footerLabels: { sourceFile: "Source:", exportDate: "Printed:" },
    now: () => new Date("2026-07-31T10:00:00.000Z"),
  };
  return { ...base, ...overrides };
}

describe("preparePrintDocument", () => {
  afterEach(() => {
    resetRemoteImageAllowlistForTests();
  });

  it("produces sanitized article html with the shared export footer", async () => {
    const result = await preparePrintDocument(
      {
        markdown: "# Title\n\nHello **world**.",
        documentPath: "/docs/note.md",
        displayName: "note.md",
      },
      options,
      deps(),
    );

    expect(result.html).toContain("<h1");
    expect(result.html).toContain("Hello <strong>world</strong>");
    expect(result.html).toContain('<footer class="mw-export__footer">');
    expect(result.html).toContain("Source: note.md");
    expect(result.html).toContain("Printed:");
    expect(result.html).toContain("2026-07-31T10:00:00.000Z");
  });

  it("omits the footer when both metadata toggles are off", async () => {
    const result = await preparePrintDocument(
      { markdown: "text", documentPath: "/docs/note.md", displayName: "note.md" },
      { ...options, includeSourceFilename: false, includePrintDate: false },
      deps(),
    );
    expect(result.html).not.toContain("mw-export__footer");
  });

  it("never emits scripts, event handlers, or javascript: urls", async () => {
    const hostile = [
      "# Hostile",
      "",
      "<script>window.__pwned = true;</script>",
      "",
      '<img src="x" onerror="window.__pwned = true">',
      "",
      "[click](javascript:alert(1))",
      "",
      '<iframe src="https://evil.example"></iframe>',
      "",
      "```mermaid",
      "graph TD; A-->B;",
      "```",
    ].join("\n");

    const result = await preparePrintDocument(
      { markdown: hostile, documentPath: "/docs/note.md", displayName: "note.md" },
      options,
      deps(),
    );

    expect(result.html.toLowerCase()).not.toContain("<script");
    expect(result.html.toLowerCase()).not.toContain("<iframe");
    expect(result.html.toLowerCase()).not.toContain("javascript:");
    expect(result.html).not.toMatch(/\son\w+=/i);
  });

  it("applies the shared Mermaid config guard in the print pipeline", async () => {
    const result = await preparePrintDocument(
      {
        markdown: [
          "```mermaid",
          "%%{init: { securityLevel: 'loose' }}%%",
          "flowchart LR",
          "A-->B",
          "```",
        ].join("\n"),
        documentPath: "/docs/note.md",
        displayName: "note.md",
      },
      options,
      deps({
        hast: {
          ...deps().hast,
          renderMermaid: renderMermaidElementForExport,
        },
      }),
    );

    expect(result.warnings).toContain("mermaidRenderFailed");
    expect(result.html).toContain("Diagram failed");
    expect(result.html).not.toContain("<svg");
  });

  it("embeds local images as portable data urls without planning disk copies", async () => {
    const readAsset = vi.fn(async () => ({
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      byteLength: 12,
    }));
    const result = await preparePrintDocument(
      {
        markdown: "![shot](img/shot.png)",
        documentPath: "/docs/note.md",
        displayName: "note.md",
      },
      options,
      deps({
        hast: {
          ...deps().hast,
          readAsset,
        },
      }),
    );

    expect(readAsset).toHaveBeenCalledWith("/docs/img/shot.png");
    expect(result.html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(result.warnings).toEqual([]);
  });

  it("omits local images for untitled buffers with a warning", async () => {
    const result = await preparePrintDocument(
      {
        markdown: "![shot](img/shot.png)",
        documentPath: null,
        displayName: "Untitled",
      },
      options,
      deps(),
    );
    expect(result.warnings).toContain("imageOmittedNoDocumentPath");
    expect(result.html).toContain("mw-export-image-omitted");
  });

  it("emits exactly one @page rule from the current options", async () => {
    const result = await preparePrintDocument(
      { markdown: "text", documentPath: null, displayName: "Untitled" },
      { ...options, pageSize: "letter", margins: "wide" },
      deps(),
    );
    expect(result.pageCss).toBe("@page {\n  size: letter;\n  margin: 25mm;\n}");
    expect(result.pageCss.match(/@page/g)).toHaveLength(1);
  });

  it("reports customCssExcluded instead of injecting invalid custom CSS", async () => {
    const result = await preparePrintDocument(
      { markdown: "text", documentPath: null, displayName: "Untitled" },
      { ...options, includeCustomCss: true },
      deps({ settingsCustomCss: "@import url(https://evil.example/x.css);" }),
    );
    expect(result.warnings).toContain("customCssExcluded");
    expect(result.css).not.toContain("@import");
  });

  it("never injects the export KaTeX stylesheet or warns about its fonts", async () => {
    // The app bundle already loads `katex.min.css`; the export copy with `data:` faces
    // must not be duplicated into the running document (review M1).
    const result = await preparePrintDocument(
      { markdown: "text", documentPath: null, displayName: "Untitled" },
      options,
      deps({
        loadStyles: () => ({
          stylesheets: {
            baseCss: ".mw-export { color: #111; }",
            themeCss: "",
            katexCss: ".katex { font-family: serif; }",
            shikiCss: "",
            customCss: null,
          },
          katexFontsDegraded: true,
        }),
      }),
    );
    expect(result.warnings).not.toContain("katexFontsUnavailable");
    expect(result.css).not.toContain(".katex");
    expect(result.css).toContain(".mw-export");
  });

  it("pins the light code theme because the destination is paper", async () => {
    const highlightCode = vi.fn(async () => null);
    await preparePrintDocument(
      {
        markdown: "```ts\nconst a = 1;\n```",
        documentPath: "/docs/note.md",
        displayName: "note.md",
      },
      options,
      deps({ hast: { ...deps().hast, highlightCode } }),
    );
    expect(highlightCode).toHaveBeenCalledWith("const a = 1;\n", "ts", "light");
  });

  it("omits remote images with a warning even when the preview policy allows them", async () => {
    const result = await preparePrintDocument(
      {
        markdown: "![remote](https://example.com/a.png)",
        documentPath: "/docs/note.md",
        displayName: "note.md",
      },
      options,
      deps(),
    );
    expect(result.warnings).toContain("remoteImageOmitted");
    expect(result.html).not.toContain("https://example.com/a.png");
    expect(result.html).toContain("mw-export-image-omitted");
  });

  it("does not inherit a preview session allow-all; print stays force-block", async () => {
    allowAll("doc-1");
    const result = await preparePrintDocument(
      {
        markdown: "![remote](https://example.com/a.png)",
        documentPath: "/docs/note.md",
        displayName: "note.md",
      },
      options,
      deps(),
    );
    expect(result.warnings).toContain("remoteImageOmitted");
    expect(result.html).not.toContain("https://example.com/a.png");
    expect(result.html).toContain("mw-export-image-omitted");
  });
});

describe("preparePrintStylesheet", () => {
  it("runs prepareExportStylesheet on every injected part before concatenation", () => {
    const css = preparePrintStylesheet({
      baseCss: ".a { color: red; }</style><script>alert(1)</script>",
      themeCss:
        ".b { background: url(https://evil.example/x.png); } @import url(https://evil.example/y.css);",
      katexCss: ".katex { font-family: serif; }",
      shikiCss: ".c { color: blue; }",
      customCss: ".d { background: url(data:image/png;base64,AAA); }",
    });

    expect(css).not.toContain("</style");
    expect(css).not.toContain("<script");
    expect(css).not.toContain("evil.example");
    expect(css).not.toContain("@import");
    expect(css).toContain(".a { color: red; }");
    expect(css).toContain(".c { color: blue; }");
    expect(css).toContain("data:image/png;base64,AAA");
    expect(css).not.toContain(".katex");
  });

  it("drops empty parts", () => {
    const css = preparePrintStylesheet({
      baseCss: ".a { color: red; }",
      themeCss: "",
      katexCss: ".katex { font-family: serif; }",
      shikiCss: "",
      customCss: null,
    });
    expect(css).toBe(".a { color: red; }");
  });
});
