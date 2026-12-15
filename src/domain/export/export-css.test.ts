import { describe, expect, it } from "vitest";
import {
  embedKatexFonts,
  rewritePreviewThemeCss,
  sanitizeInlineStyle,
} from "./export-css";

describe("export-css", () => {
  it("rewrites preview theme selectors onto mw-export", () => {
    const css = ".preview-pane--reading .preview-document h1 { color: red; }";
    expect(rewritePreviewThemeCss(css)).toContain(".mw-export--reading h1");
  });

  it("embeds katex fonts as data: and drops missing", () => {
    const css =
      '@font-face{font-family:KaTeX_Main;src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2")}';
    const result = embedKatexFonts(css, {
      "KaTeX_Main-Regular": "data:font/woff2;base64,AAAA",
    });
    expect(result.embedded).toBe(1);
    expect(result.css).toContain("data:font/woff2");
    expect(result.missing).toHaveLength(0);
  });

  it("strips url(javascript and expression from code styles", () => {
    const cleaned = sanitizeInlineStyle(
      "color:#f00;background-color:url(javascript:1);opacity:expression(1)",
      "code",
    );
    expect(cleaned).not.toContain("url(");
    expect(cleaned).not.toContain("expression(");
    expect(cleaned).toContain("color: #f00");
  });

  it("layout mode keeps KaTeX geometry and strips url/image-set fetches", () => {
    const cleaned = sanitizeInlineStyle(
      "height:0.7em;vertical-align:-0.04em;background:url(https://evil/x.png);list-style-image:image-set(url(https://evil/y.png) 1x)",
      "layout",
    );
    expect(cleaned).toContain("height: 0.7em");
    expect(cleaned).toContain("vertical-align: -0.04em");
    expect(cleaned).not.toContain("url(");
    expect(cleaned).not.toContain("image-set(");
    expect(cleaned).not.toContain("https://evil");
  });
});
