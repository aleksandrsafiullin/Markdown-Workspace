import { describe, expect, it } from "vitest";
import {
  assetsDirNameFor,
  buildExportCsp,
  createDefaultHtmlExportOptions,
  defaultExportFileName,
  deriveExportTitle,
  EXPORT_CSP,
  htmlStemFromDestination,
} from "./export-options";

describe("export-options", () => {
  it("derives title from first h1 else filename", () => {
    expect(deriveExportTitle("# Hello World\n\nbody", "note.md")).toBe("Hello World");
    expect(deriveExportTitle("no heading", "report.md")).toBe("report");
    expect(deriveExportTitle("", null)).toBe("Untitled");
  });

  it("builds {stem}-assets/ with hyphen", () => {
    expect(htmlStemFromDestination("/tmp/note.html")).toBe("note");
    expect(assetsDirNameFor("note")).toBe("note-assets");
    expect(defaultExportFileName("readme.md")).toBe("readme.html");
  });

  it("defaults asset mode to portable", () => {
    const opts = createDefaultHtmlExportOptions({
      markdown: "# T",
      displayName: "a.md",
      previewTheme: "reading",
      showFrontMatter: true,
      customCssAvailable: false,
    });
    expect(opts.assetMode).toBe("portable");
    expect(opts.includeCustomCss).toBe(false);
  });

  it("locks CSP with img-src self and script-src none", () => {
    expect(EXPORT_CSP).toContain("img-src 'self' data:");
    expect(EXPORT_CSP).toContain("script-src 'none'");
  });

  /** SEC-P8-01-008: network image schemes only appear when the plan kept one. */
  it("omits remote img-src schemes unless the plan keeps them", () => {
    expect(buildExportCsp()).toContain("img-src 'self' data:;");
    expect(buildExportCsp()).not.toContain("https:");
    expect(buildExportCsp()).not.toContain("http:");
    expect(buildExportCsp({ https: true, http: false })).toContain(
      "img-src 'self' data: https:",
    );
    expect(buildExportCsp({ https: true, http: false })).not.toContain(" http:");
    expect(buildExportCsp({ https: true, http: true })).toContain(
      "img-src 'self' data: https: http:",
    );
  });
});
