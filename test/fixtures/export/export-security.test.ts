import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toHtml } from "hast-util-to-html";
import { buildExportHtml } from "../../../src/domain/export/build-export-html";
import { EXPORT_CSP } from "../../../src/domain/export/export-options";
import { preparePrintDocument } from "../../../src/application/print/prepare-print-document";
import { processMarkdown } from "../../../src/features/preview/pipeline/markdown-pipeline";
import { sanitizeExportSvg } from "../../../src/features/export/svg-sanitize";
import {
  enforceShikiStylePolicy,
  highlightCodeForExport,
} from "../../../src/features/export/shiki-export";

const fixtures = join(import.meta.dirname);

describe("export security fixtures", () => {
  it("sanitized markdown export has no script or javascript: href", async () => {
    const md = readFileSync(join(fixtures, "malicious.md"), "utf8");
    const { hast } = await processMarkdown(md, { showFrontMatter: false });
    const body = toHtml(hast);
    const html = buildExportHtml({
      bodyHtml: body,
      options: {
        title: "sec",
        theme: "reading",
        assetMode: "omit",
        includeFrontMatter: false,
        includeSourceFilename: false,
        includeExportDate: false,
        includeCustomCss: false,
      },
      stylesheets: {
        baseCss: "",
        themeCss: "",
        katexCss: "",
        shikiCss: "",
        customCss: null,
      },
      lang: "en",
      sourceFileName: null,
      exportedAtIso: null,
      generator: "Markdown Workspace",
      labels: { sourceFile: "Source:", exportDate: "Exported:" },
    });
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html.toLowerCase()).not.toContain("javascript:");
    expect(html).not.toMatch(/\son\w+=/i);
    expect(EXPORT_CSP).toContain("script-src 'none'");
  });

  it("print surface reuses the sanitized pipeline for the same fixture", async () => {
    const md = readFileSync(join(fixtures, "malicious.md"), "utf8");
    const prepared = await preparePrintDocument(
      { markdown: md, documentPath: "/docs/malicious.md", displayName: "malicious.md" },
      {
        title: "sec",
        theme: "reading",
        pageSize: "a4",
        margins: "default",
        includeFrontMatter: false,
        includeSourceFilename: true,
        includePrintDate: true,
        includeCustomCss: false,
      },
      {
        processMarkdown,
        loadStyles: () => ({
          stylesheets: {
            baseCss: ".mw-export { color: #111; }",
            themeCss: "",
            katexCss: "",
            shikiCss: "",
            customCss: null,
          },
          katexFontsDegraded: false,
        }),
        hast: {
          highlightCode: async () => null,
          renderMermaid: async () => null,
          readAsset: async () => null,
          resolveAssetPath: async () => null,
          labels: { imageOmitted: "Image omitted", mermaidFailed: "Diagram failed" },
        },
        settingsCustomCss: "",
        footerLabels: { sourceFile: "Source:", exportDate: "Printed:" },
        now: () => new Date("2026-07-31T10:00:00.000Z"),
      },
    );

    expect(prepared.html.toLowerCase()).not.toContain("<script");
    expect(prepared.html.toLowerCase()).not.toContain("javascript:");
    expect(prepared.html.toLowerCase()).not.toContain("<iframe");
    expect(prepared.html).not.toMatch(/\son\w+=/i);
    // Page geometry is the only dynamic rule; no chrome or app selectors leak in.
    expect(prepared.pageCss).toBe("@page {\n  size: A4;\n  margin: 20mm;\n}");
    expect(prepared.css).not.toContain("</style");
  });

  it("mermaid svg fixture is hardened", () => {
    const dirty = readFileSync(join(fixtures, "malicious-mermaid.svg"), "utf8");
    const clean = sanitizeExportSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/<script/i);
    expect(clean!).not.toMatch(/foreignObject/i);
    expect(clean!).not.toMatch(/onclick/i);
    expect(clean!).not.toMatch(/javascript:/i);
  });

  it("shiki export fails closed for malicious styles", async () => {
    const html = await highlightCodeForExport("const a = 1", "javascript", false);
    expect(html).not.toContain("url(javascript:");
    expect(html).not.toContain("expression(");
    const dirty = enforceShikiStylePolicy(
      `<span style="color:red;background:url(javascript:1)">x</span>`,
    );
    expect(dirty).not.toContain("url(javascript:");
  });
});
