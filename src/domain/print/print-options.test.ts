import { describe, expect, it } from "vitest";
import {
  createDefaultPrintViewOptions,
  DEFAULT_PRINT_MARGIN_PRESET,
  DEFAULT_PRINT_PAGE_SIZE,
  isPrintMarginPreset,
  isPrintPageSize,
  printMarginCss,
  printPageRuleCss,
  printPageSizeCss,
  PRINT_MARGIN_PRESETS,
  PRINT_PAGE_SIZES,
  toHtmlExportOptions,
  type PrintViewOptions,
} from "./print-options";

const base: PrintViewOptions = {
  title: "Report",
  theme: "technical",
  pageSize: "letter",
  margins: "narrow",
  includeFrontMatter: true,
  includeSourceFilename: false,
  includePrintDate: true,
  includeCustomCss: true,
};

describe("print-options", () => {
  it("defaults to A4 with default margins and derives the title", () => {
    const options = createDefaultPrintViewOptions({
      markdown: "# Release notes\n\nbody",
      displayName: "notes.md",
      previewTheme: "reading",
      showFrontMatter: false,
      customCssAvailable: false,
    });
    expect(options.pageSize).toBe("a4");
    expect(options.margins).toBe("default");
    expect(DEFAULT_PRINT_PAGE_SIZE).toBe("a4");
    expect(DEFAULT_PRINT_MARGIN_PRESET).toBe("default");
    expect(options.title).toBe("Release notes");
    expect(options.theme).toBe("reading");
    expect(options.includeFrontMatter).toBe(false);
    expect(options.includeSourceFilename).toBe(true);
    expect(options.includePrintDate).toBe(true);
    expect(options.includeCustomCss).toBe(false);
  });

  it("falls back to the document stem for the title", () => {
    const options = createDefaultPrintViewOptions({
      markdown: "no heading here",
      displayName: "guide.md",
      previewTheme: "reading",
      showFrontMatter: true,
      customCssAvailable: true,
    });
    expect(options.title).toBe("guide");
    expect(options.includeFrontMatter).toBe(true);
    expect(options.includeCustomCss).toBe(true);
  });

  it("maps print options onto HtmlExportOptions with portable assets", () => {
    expect(toHtmlExportOptions(base)).toEqual({
      title: "Report",
      theme: "technical",
      assetMode: "portable",
      includeFrontMatter: true,
      includeSourceFilename: false,
      includeExportDate: true,
      includeCustomCss: true,
    });
  });

  it("forces portable assets regardless of page geometry", () => {
    for (const pageSize of PRINT_PAGE_SIZES) {
      for (const margins of PRINT_MARGIN_PRESETS) {
        expect(toHtmlExportOptions({ ...base, pageSize, margins }).assetMode).toBe(
          "portable",
        );
      }
    }
  });

  it("does not leak print-only fields into the export options shape", () => {
    expect(Object.keys(toHtmlExportOptions(base)).sort()).toEqual([
      "assetMode",
      "includeCustomCss",
      "includeExportDate",
      "includeFrontMatter",
      "includeSourceFilename",
      "theme",
      "title",
    ]);
  });

  it("maps page size and margin enums to CSS values", () => {
    expect(printPageSizeCss("a4")).toBe("A4");
    expect(printPageSizeCss("letter")).toBe("letter");
    expect(printPageSizeCss("legal")).toBe("legal");
    expect(printMarginCss("default")).toBe("20mm");
    expect(printMarginCss("narrow")).toBe("10mm");
    expect(printMarginCss("moderate")).toBe("15mm");
    expect(printMarginCss("wide")).toBe("25mm");
  });

  it("emits a single @page rule with only size and margin", () => {
    const css = printPageRuleCss({ pageSize: "legal", margins: "wide" });
    expect(css).toBe("@page {\n  size: legal;\n  margin: 25mm;\n}");
    expect(css.match(/@page/g)).toHaveLength(1);
    expect(css).not.toMatch(/\.mw-print/);
    for (const declaration of ["size", "margin"]) {
      expect(css).toContain(`${declaration}:`);
    }
    // No other declarations sneak into the dynamic rule.
    expect(css.split(";").filter((part) => part.includes(":"))).toHaveLength(2);
  });

  it("guards enum parsing", () => {
    expect(isPrintPageSize("a4")).toBe(true);
    expect(isPrintPageSize("a3")).toBe(false);
    expect(isPrintMarginPreset("moderate")).toBe(true);
    expect(isPrintMarginPreset("tight")).toBe(false);
  });
});
