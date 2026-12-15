import { describe, expect, it } from "vitest";
import { buildExportHtml } from "./build-export-html";
import { EXPORT_CSP } from "./export-options";
import { sanitizeInlineStyle } from "./export-css";

describe("build-export-html", () => {
  it("embeds CSP with img-src 'self' and keeps linked relative src", () => {
    const html = buildExportHtml({
      bodyHtml: '<p><img src="report-assets/photo.png" alt="pic" /></p>',
      options: {
        title: "R",
        theme: "reading",
        assetMode: "linked",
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
    expect(html).toContain("Content-Security-Policy");
    expect(EXPORT_CSP).toMatch(/img-src[^;]*'self'/);
    expect(html).toContain("report-assets/photo.png");
    expect(html).toContain('id="mw-export-root"');
    expect(html).toContain("script-src &#39;none&#39;");
  });

  it("exports Arabic as RTL with inert file metadata and script blocking", () => {
    const html = buildExportHtml({
      bodyHtml: '<p><img src="report-assets/photo.png" alt="pic" /></p>',
      options: {
        title: "R",
        theme: "reading",
        assetMode: "linked",
        includeFrontMatter: false,
        includeSourceFilename: true,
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
      lang: "ar",
      sourceFileName: '<&".md',
      exportedAtIso: null,
      generator: "Markdown Workspace",
      labels: { sourceFile: "المصدر", exportDate: "Exported:" },
    });
    expect(html).toContain('lang="ar" dir="rtl"');
    expect(html).toContain("&lt;&amp;&quot;.md");
    expect(html).toContain("script-src &#39;none&#39;");
  });

  it("fail-closes dangerous Shiki style values", () => {
    expect(
      sanitizeInlineStyle("color: red; background: url(javascript:alert(1))", "code"),
    ).toBe("color: red");
    expect(sanitizeInlineStyle("font-weight: expression(alert(1))", "code")).toBe("");
    expect(sanitizeInlineStyle("color: #111; font-weight: 700", "code")).toContain(
      "color: #111",
    );
  });
});
