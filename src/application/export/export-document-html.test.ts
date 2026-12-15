/**
 * End-to-end evidence for P8-01 standalone HTML export.
 *
 * These tests drive the **real** preview pipeline (`processMarkdown` + `previewSanitizeSchema`)
 * so they prove the export path has no second Markdown→HTML route, and that the post-sanitize
 * asset rewrite cannot reintroduce active content.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Element } from "hast";
import { processMarkdown } from "../../features/preview/pipeline/markdown-pipeline";
import { renderMermaidElementForExport } from "../../features/export/mermaid-to-svg";
import { EXPORT_CSP, type HtmlExportOptions } from "../../domain/export/export-options";
import type { ExportPort, ExportStandaloneHtmlRequest } from "../ports/export-port";
import { exportDocumentHtml, type HtmlExportDeps } from "./export-document-html";
import type { ExportHastDeps } from "./export-hast-pipeline";
import {
  allowAll,
  resetRemoteImageAllowlistForTests,
} from "../preview/remote-image-allowlist";

const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";

function options(overrides: Partial<HtmlExportOptions> = {}): HtmlExportOptions {
  return {
    title: "Doc",
    theme: "reading",
    assetMode: "portable",
    includeFrontMatter: false,
    includeSourceFilename: false,
    includeExportDate: false,
    includeCustomCss: false,
    ...overrides,
  };
}

interface Harness {
  readonly deps: HtmlExportDeps;
  readonly requests: ExportStandaloneHtmlRequest[];
}

function harness(overrides: Partial<HtmlExportDeps> = {}): Harness {
  const requests: ExportStandaloneHtmlRequest[] = [];
  const selectSaveLease = vi.fn(async () => ({
    leaseId: "lease-export",
    displayPath: "out.html",
  }));
  const exportPort: ExportPort = {
    exportStandaloneHtml: vi.fn(async (request) => {
      requests.push(request);
      return {
        canonicalPath: "/work/out.html",
        bytesWritten: request.html.length,
        assetsCopied: request.assetCopies.length,
        warnings: [],
      };
    }),
  };
  const hast: ExportHastDeps = {
    highlightCode: vi.fn(async () => null),
    renderMermaid: vi.fn(async () => null),
    resolveAssetPath: vi.fn(async (path: string) => path),
    readAsset: vi.fn(async () => ({
      dataUrl: PNG_DATA_URL,
      byteLength: 24,
    })),
    labels: { imageOmitted: "Image omitted", mermaidFailed: "Diagram unavailable" },
  };
  const deps: HtmlExportDeps = {
    exportPort,
    selectSaveLease,
    processMarkdown: (markdown, opts) => processMarkdown(markdown, opts),
    loadStyles: () => ({
      stylesheets: {
        baseCss: ".mw-export{color:#111}",
        themeCss: "",
        katexCss: "",
        shikiCss: "",
        customCss: null,
      },
      katexFontsDegraded: false,
    }),
    hast,
    settingsCustomCss: "",
    remoteImagePolicy: "allow",
    codeTheme: "light",
    lang: "en",
    footerLabels: { sourceFile: "Source", exportDate: "Exported" },
    generator: "Markdown Workspace",
    now: () => new Date("2026-07-31T00:00:00.000Z"),
    ...overrides,
  };
  return { deps, requests };
}

async function runExport(
  markdown: string,
  exportOptions: HtmlExportOptions,
  overrides: Partial<HtmlExportDeps> = {},
  documentPath: string | null = "/work/note.md",
) {
  const { deps, requests } = harness(overrides);
  const outcome = await exportDocumentHtml(
    { markdown, documentPath, displayName: "note.md" },
    exportOptions,
    deps,
  );
  return { outcome, requests, deps };
}

describe("exportDocumentHtml", () => {
  afterEach(() => {
    resetRemoteImageAllowlistForTests();
  });

  it("strips scripts, event handlers and javascript: URLs from malicious Markdown", async () => {
    // Blank lines between HTML blocks so CommonMark does not absorb following
    // Markdown into an HTML block (SUITE-02 / rehype-raw).
    const malicious = [
      "# Title",
      "",
      "<script>alert('pwned')</script>",
      "",
      '<img src="x" onerror="alert(1)">',
      "",
      "[click](javascript:alert(1))",
      "",
      '<iframe src="https://evil.example"></iframe>',
      "",
      '<a href="vbscript:msgbox(1)">vb</a>',
      "",
      "<style>body{background:url(javascript:alert(1))}</style>",
    ].join("\n");

    const { outcome, requests } = await runExport(malicious, options());

    expect(outcome.kind).toBe("exported");
    const html = requests[0]?.html ?? "";
    const articleStart = html.indexOf("<article");
    const articleEnd = html.indexOf("</article>");
    expect(articleStart).toBeGreaterThan(-1);
    expect(articleEnd).toBeGreaterThan(articleStart);
    const body = html.slice(articleStart, articleEnd);
    expect(body).not.toContain("<script");
    expect(body).not.toMatch(/\sonerror\s*=/i);
    expect(body).not.toMatch(/\shref=["'][^"']*javascript:/i);
    expect(body).not.toMatch(/\ssrc=["'][^"']*javascript:/i);
    expect(body).not.toContain("url(javascript:");
    expect(body).not.toMatch(/\shref=["'][^"']*vbscript:/i);
    expect(body).not.toContain("<iframe");
    expect(body).not.toContain("<style");
    expect(body).toContain("Title");
  });

  it("emits a strict CSP with img-src 'self' data: and font-src data:", async () => {
    const { requests } = await runExport("# Doc", options());
    const html = requests[0]?.html ?? "";

    expect(html).toContain('http-equiv="Content-Security-Policy"');
    // The policy is HTML-escaped inside the meta attribute.
    expect(html).toContain(EXPORT_CSP.replace(/'/g, "&#39;"));
    expect(EXPORT_CSP).toContain("script-src 'none'");
    expect(EXPORT_CSP).toMatch(/img-src[^;]*'self'/);
    expect(EXPORT_CSP).toMatch(/img-src[^;]*data:/);
    expect(EXPORT_CSP).toMatch(/font-src[^;]*data:/);
    // SEC-P8-01-008: no remote image kept ⇒ no network scheme advertised.
    expect(html).not.toContain("https:");
  });

  /** SEC-P8-01-008: `https:` appears only because a remote image survived the plan. */
  it("adds img-src https: only when a remote image is kept", async () => {
    const kept = await runExport(
      "![Remote](https://cdn.example/pic.png)",
      options({ assetMode: "portable" }),
    );
    expect(kept.requests[0]?.html).toContain("img-src &#39;self&#39; data: https:;");

    const blocked = await runExport(
      "![Remote](https://cdn.example/pic.png)",
      options({ assetMode: "portable" }),
      { remoteImagePolicy: "block" },
    );
    expect(blocked.requests[0]?.html).toContain("img-src &#39;self&#39; data:;");
    expect(blocked.requests[0]?.html).not.toContain("https:;");
  });

  it("does not inherit a preview session allow-all into export under ask or block", async () => {
    allowAll("doc-1");
    for (const policy of ["ask", "block"] as const) {
      const result = await runExport(
        "![Remote](https://cdn.example/pic.png)",
        options({ assetMode: "portable" }),
        { remoteImagePolicy: policy },
      );
      const html = result.requests[0]?.html ?? "";
      expect(html).not.toContain("https://cdn.example/pic.png");
      expect(html).toContain("img-src &#39;self&#39; data:;");
      expect(html).not.toContain("https:;");
    }
  });

  it("portable mode inlines local images as data: URIs and plans no copies", async () => {
    const { outcome, requests } = await runExport(
      "![Photo](./img/photo.png)",
      options({ assetMode: "portable" }),
    );

    expect(outcome.kind).toBe("exported");
    const request = requests[0];
    expect(request?.html).toContain(`src="${PNG_DATA_URL}"`);
    expect(request?.assetCopies).toEqual([]);
  });

  it("linked mode rewrites src to a relative assets path and plans the copy", async () => {
    const { outcome, requests } = await runExport(
      "![Photo](./img/photo.png)",
      options({ assetMode: "linked" }),
    );

    expect(outcome.kind).toBe("exported");
    const request = requests[0];
    expect(request?.html).toContain('src="out-assets/photo.png"');
    expect(request?.html).not.toContain("data:image/");
    expect(request?.assetCopies).toHaveLength(1);
    expect(request?.assetCopies[0]?.relativeDest).toBe("out-assets/photo.png");
    // Relative srcs only load under file:// because CSP img-src includes 'self'.
    expect(EXPORT_CSP).toMatch(/img-src[^;]*'self'/);
    expect(request?.html).toContain("img-src &#39;self&#39;");
  });

  it("linked mode resolves an intra-plan basename collision to name-2 in both plan and HTML", async () => {
    const { requests } = await runExport(
      "![One](./a/photo.png)\n\n![Two](./b/photo.png)",
      options({ assetMode: "linked" }),
    );

    const request = requests[0];
    expect(request?.assetCopies.map((copy) => copy.relativeDest)).toEqual([
      "out-assets/photo.png",
      "out-assets/photo-2.png",
    ]);
    expect(request?.html).toContain('src="out-assets/photo.png"');
    expect(request?.html).toContain('src="out-assets/photo-2.png"');
  });

  it("linked mode omits unauthorized assets with a warning instead of failing export", async () => {
    const resolveAssetPath = vi.fn(async () => null);
    const { outcome, requests } = await runExport(
      "![Photo](./img/photo.png)",
      options({ assetMode: "linked" }),
      {
        hast: {
          highlightCode: async () => null,
          renderMermaid: async () => null,
          resolveAssetPath,
          readAsset: async () => ({ dataUrl: PNG_DATA_URL, byteLength: 24 }),
          labels: {
            imageOmitted: "Image omitted",
            mermaidFailed: "Diagram unavailable",
          },
        },
      },
    );

    expect(outcome.kind).toBe("exported");
    if (outcome.kind === "exported") {
      expect(outcome.warnings).toContain("imageOmittedUnauthorized");
    }
    expect(resolveAssetPath).toHaveBeenCalled();
    expect(requests[0]?.assetCopies).toEqual([]);
    expect(requests[0]?.html).not.toContain("<img");
    expect(requests[0]?.html).toContain("Image omitted");
  });

  it("omit mode emits an accessible placeholder and no image bytes", async () => {
    const readAsset = vi.fn(async () => ({ dataUrl: PNG_DATA_URL, byteLength: 24 }));
    const { outcome, requests } = await runExport(
      "![Photo](./img/photo.png)",
      options({ assetMode: "omit" }),
      {
        hast: {
          highlightCode: async () => null,
          renderMermaid: async () => null,
          resolveAssetPath: async (path) => path,
          readAsset,
          labels: {
            imageOmitted: "Image omitted",
            mermaidFailed: "Diagram unavailable",
          },
        },
      },
    );

    expect(outcome.kind).toBe("exported");
    const request = requests[0];
    expect(request?.html).not.toContain("<img");
    expect(request?.html).not.toContain("data:image/");
    expect(request?.html).toContain('role="img"');
    expect(request?.html).toContain("Image omitted");
    expect(request?.assetCopies).toEqual([]);
    expect(readAsset).not.toHaveBeenCalled();
    // M1: omit mode is deliberate, so it must not raise an "unsupported type" warning.
    if (outcome.kind === "exported") {
      expect(outcome.warnings).not.toContain("imageOmittedUnsupportedType");
      expect(outcome.warnings).toEqual([]);
    }
  });

  it("never reads or downloads remote images", async () => {
    const readAsset = vi.fn(async () => ({ dataUrl: PNG_DATA_URL, byteLength: 24 }));
    const resolveAssetPath = vi.fn(async (path: string) => path);
    const { requests } = await runExport(
      "![Remote](https://cdn.example/pic.png)",
      options({ assetMode: "portable" }),
      {
        hast: {
          highlightCode: async () => null,
          renderMermaid: async () => null,
          resolveAssetPath,
          readAsset,
          labels: {
            imageOmitted: "Image omitted",
            mermaidFailed: "Diagram unavailable",
          },
        },
      },
    );

    expect(readAsset).not.toHaveBeenCalled();
    expect(requests[0]?.assetCopies).toEqual([]);
    expect(requests[0]?.html).toContain('src="https://cdn.example/pic.png"');
  });

  it("omits local images with a warning when the buffer has no authorized path", async () => {
    const { outcome, requests } = await runExport(
      "![Photo](./img/photo.png)",
      options({ assetMode: "portable" }),
      {},
      null,
    );

    expect(outcome).toMatchObject({ kind: "exported" });
    if (outcome.kind === "exported") {
      expect(outcome.warnings).toContain("imageOmittedNoDocumentPath");
    }
    expect(requests[0]?.html).not.toContain("<img");
  });

  it("reports a failed destination write without claiming success", async () => {
    const failure = Object.assign(new Error("write failed"), {
      dto: { messageKey: "errors.exportFailed" },
    });
    const { outcome } = await runExport("# Doc", options(), {
      exportPort: {
        exportStandaloneHtml: vi.fn(async () => {
          throw failure;
        }),
      },
    });

    expect(outcome).toEqual({
      kind: "failed",
      messageKey: "errors.exportFailed",
      error: failure,
    });
  });

  it("treats a cancelled save dialog as a no-op", async () => {
    const exportStandaloneHtml = vi.fn();
    const { outcome } = await runExport("# Doc", options(), {
      selectSaveLease: vi.fn(async () => null),
      exportPort: { exportStandaloneHtml } as unknown as ExportPort,
    });

    expect(outcome).toEqual({ kind: "cancelled" });
    expect(exportStandaloneHtml).not.toHaveBeenCalled();
  });

  it("refuses to overwrite the open source Markdown file", async () => {
    const exportStandaloneHtml = vi.fn();
    const { outcome } = await runExport(
      "# Doc",
      options(),
      {
        selectSaveLease: vi.fn(async () => ({
          leaseId: "lease-same",
          displayPath: "note.html",
        })),
        exportPort: { exportStandaloneHtml } as unknown as ExportPort,
      },
      "/work/note.html",
    );

    expect(outcome).toEqual({
      kind: "failed",
      messageKey: "export.html.errors.sameAsSource",
    });
    expect(exportStandaloneHtml).not.toHaveBeenCalled();
  });

  it("keeps Mermaid output script-free when rendering fails", async () => {
    const { outcome, requests } = await runExport(
      "```mermaid\ngraph TD; A-->B;\n```",
      options(),
    );

    expect(outcome).toMatchObject({ kind: "exported" });
    if (outcome.kind === "exported") {
      expect(outcome.warnings).toContain("mermaidRenderFailed");
    }
    const html = requests[0]?.html ?? "";
    expect(html).not.toContain("<script");
    expect(html).toContain("Diagram unavailable");
  });

  it("applies the shared Mermaid config guard in the HTML export pipeline", async () => {
    const { outcome, requests } = await runExport(
      [
        "```mermaid",
        "%%{config: { theme: 'forest' }}%%",
        "flowchart LR",
        "A-->B",
        "```",
      ].join("\n"),
      options(),
      {
        hast: {
          highlightCode: async () => null,
          renderMermaid: renderMermaidElementForExport,
          resolveAssetPath: async (path) => path,
          readAsset: async () => null,
          labels: {
            imageOmitted: "Image omitted",
            mermaidFailed: "Diagram unavailable",
          },
        },
      },
    );

    expect(outcome).toMatchObject({
      kind: "exported",
      warnings: ["mermaidRenderFailed"],
    });
    expect(requests[0]?.html).toContain("Diagram unavailable");
    expect(requests[0]?.html).not.toContain("<svg");
  });

  it("embeds a sanitized Mermaid SVG without a script element", async () => {
    const svg: Element = {
      type: "element",
      tagName: "svg",
      properties: { viewBox: "0 0 10 10" },
      children: [
        {
          type: "element",
          tagName: "rect",
          properties: { width: "10", height: "10" },
          children: [],
        },
      ],
    };
    const { requests } = await runExport(
      "```mermaid\ngraph TD; A-->B;\n```",
      options(),
      {
        hast: {
          highlightCode: async () => null,
          renderMermaid: async () => svg,
          resolveAssetPath: async (path) => path,
          readAsset: async () => null,
          labels: {
            imageOmitted: "Image omitted",
            mermaidFailed: "Diagram unavailable",
          },
        },
      },
    );

    const html = requests[0]?.html ?? "";
    expect(html).toContain("<svg");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("foreignObject");
  });
});
