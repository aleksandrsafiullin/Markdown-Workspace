import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  sanitizeExportSvg,
  sanitizePreviewSvg,
  sanitizeStandaloneSvg,
} from "./svg-sanitize";

const fixtures = join(import.meta.dirname, "../../../test/fixtures/export");

describe("sanitizeExportSvg", () => {
  it("strips script, foreignObject, onclick, javascript href", () => {
    const dirty = readFileSync(join(fixtures, "malicious-mermaid.svg"), "utf8");
    const clean = sanitizeExportSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/<script/i);
    expect(clean!).not.toMatch(/foreignObject/i);
    expect(clean!).not.toMatch(/onclick/i);
    expect(clean!).not.toMatch(/javascript:/i);
    expect(clean!).toMatch(/<rect/i);
  });

  it("returns null for entity bombs / doctype", () => {
    expect(sanitizeExportSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>')).toBeNull();
  });

  /**
   * SEC-P8-01-006: `<style>` is a raw-text element once the SVG is re-serialized as HTML,
   * so escaped `</style><img onerror=…>` inside the stylesheet would break out.
   */
  it("removes style elements so raw-text breakout cannot survive", () => {
    const dirty = readFileSync(join(fixtures, "malicious-svg-style.svg"), "utf8");
    const clean = sanitizeExportSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/<\s*style/i);
    expect(clean!).not.toMatch(/<\s*img/i);
    expect(clean!).not.toMatch(/<\s*script/i);
    expect(clean!).not.toMatch(/onerror/i);
    // Geometry survives on presentation attributes.
    expect(clean!).toMatch(/<rect/i);
    expect(clean!).toMatch(/fill="red"/);
  });

  it("drops a style attribute whose declarations contain markup delimiters", () => {
    const clean = sanitizeExportSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><text style="fill:red;&lt;/text&gt;&lt;script&gt;alert(1)&lt;/script&gt;">x</text></svg>',
    );
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/style=/i);
    expect(clean!).toMatch(/<text/i);
  });

  it("keeps a benign style attribute", () => {
    const clean = sanitizeExportSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:#0a0" /></svg>',
    );
    expect(clean).not.toBeNull();
    expect(clean!).toMatch(/style="fill:#0a0"/);
  });

  /** SEC-P8-01-007: control characters must not smuggle a scheme past the denylist. */
  it("strips a scheme obfuscated with control characters", () => {
    const clean = sanitizeExportSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="java&#10;script:alert(1)">x</a></svg>',
    );
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/href/i);
    expect(clean!).not.toMatch(/script/i);
  });

  it("allowlists in-document references and drops remote ones", () => {
    const clean = sanitizeExportSvg(
      [
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
        '<use xlink:href="#marker-1" />',
        '<rect fill="url(#grad-1)" />',
        '<a href="https://evil.example/x">out</a>',
        "</svg>",
      ].join(""),
    );
    expect(clean).not.toBeNull();
    expect(clean!).toContain("#marker-1");
    expect(clean!).toContain("url(#grad-1)");
    expect(clean!).not.toContain("evil.example");
  });
});

describe("sanitizeStandaloneSvg (disk/clipboard leave boundary)", () => {
  it.each([
    [
      "script",
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    ],
    [
      "event",
      '<svg xmlns="http://www.w3.org/2000/svg"><rect onload="alert(1)"/></svg>',
    ],
    [
      "foreignObject",
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>',
    ],
    [
      "style breakout",
      '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:red}</style></svg>',
    ],
    [
      "external URL",
      '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/x"/></svg>',
    ],
    [
      "encoded protocol",
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="java&#x0a;script:alert(1)">x</a></svg>',
    ],
  ])("strips active %s", (_name, dirty) => {
    const clean = sanitizeStandaloneSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(
      /script|onload|foreignObject|<style|evil\.example|javascript/i,
    );
  });

  it.each([
    ["namespace trick", '<svg xmlns="http://evil.example/svg"><rect/></svg>'],
    ["parser error", '<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>'],
  ])("rejects malformed %s", (_name, dirty) => {
    expect(sanitizeStandaloneSvg(dirty)).toBeNull();
  });

  it("keeps only in-document geometry references and benign style attributes", () => {
    const clean = sanitizeStandaloneSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"/></defs><rect fill="url(#g)" style="fill:#0a0"/><use href="#g"/></svg>',
    );
    expect(clean).toContain("url(#g)");
    expect(clean).toContain('style="fill:#0a0"');
  });

  it.each(["fill", "filter", "mask", "marker-start", "marker-mid", "marker-end"])(
    "strips external url() from the %s attribute",
    (attribute) => {
      const clean = sanitizeStandaloneSvg(
        `<svg xmlns="http://www.w3.org/2000/svg"><path ${attribute}="url(https://evil.example/payload.svg#x)" d="M0 0"/></svg>`,
      );
      expect(clean).not.toBeNull();
      expect(clean!).not.toContain(`${attribute}=`);
      expect(clean!).not.toContain("evil.example");
    },
  );

  it("strips encoded and whitespace-obfuscated external url() references", () => {
    const clean = sanitizeStandaloneSvg(
      [
        '<svg xmlns="http://www.w3.org/2000/svg">',
        '<rect fill="u&#x72;l( h t t p s : / / evil.example/a.svg )"/>',
        '<path filter="url(&#x68;ttps://evil.example/f.svg#x)" d="M0 0"/>',
        "</svg>",
      ].join(""),
    );
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/fill=|filter=|evil\.example/i);
  });

  it.each([
    [
      "escaped url letter",
      String.raw`<svg xmlns="http://www.w3.org/2000/svg"><rect fill="u\72l(https://evil.example/a.svg)"/></svg>`,
    ],
    [
      "escaped parentheses",
      String.raw`<svg xmlns="http://www.w3.org/2000/svg"><rect filter="url\28https://evil.example/a.svg\29"/></svg>`,
    ],
    [
      "CSS comment splice",
      '<svg xmlns="http://www.w3.org/2000/svg"><rect mask="u/**/rl(https://evil.example/a.svg)"/></svg>',
    ],
    [
      "style CSS escape",
      String.raw`<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:u\72l(https://evil.example/a.svg)"/></svg>`,
    ],
  ])("rejects standalone SVG containing %s", (_name, dirty) => {
    expect(sanitizeStandaloneSvg(dirty)).toBeNull();
  });

  it("strips case/whitespace-obfuscated external URLs from presentation and style attributes", () => {
    const clean = sanitizeStandaloneSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path marker-end="UrL ( https://evil.example/m.svg#x )" style="fill:URL (https://evil.example/p.svg)" d="M0 0"/></svg>',
    );
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/marker-end=|evil\.example|url\s*\(/i);
  });

  it("keeps internal url(#id) references across paint/filter/mask/marker attributes", () => {
    const clean = sanitizeStandaloneSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(#paint)" filter="url(#fx)" mask="url(#mask)" marker-start="url(#marker)" d="M0 0"/></svg>',
    );
    expect(clean).not.toBeNull();
    expect(clean).toContain('fill="url(#paint)"');
    expect(clean).toContain('filter="url(#fx)"');
    expect(clean).toContain('mask="url(#mask)"');
    expect(clean).toContain('marker-start="url(#marker)"');
  });
});

describe("sanitizePreviewSvg (PREV-01 policy split)", () => {
  /**
   * SVG-03 / LOCK A: document SVG preview reuses this PREVIEW_POLICY as-is.
   * Known degradation: `<image>` / `<img>` are always stripped (same as Mermaid).
   * Do not invent a second document-specific sanitize schema here.
   */
  it("strips document-SVG <image> while keeping geometry (LOCK A / SVG-03)", () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
      '<image href="https://evil.example/pic.png" width="20" height="20"/>',
      '<rect width="10" height="10" fill="#0a0"/>',
      "</svg>",
    ].join("");
    const clean = sanitizePreviewSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/<\s*image\b/i);
    expect(clean!).toMatch(/<rect/i);
  });

  it("fail-closes when entity-decoded output contains <image (SEC-SVG-05-002)", () => {
    // DOM walk already strips real <image>; this covers the fail-closed scan gap
    // when &lt;image survives in serialized text and HTML entity-decode would revive it.
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '<desc>&lt;image href="https://evil.example/x"/&gt;</desc>',
      '<rect width="10" height="10"/>',
      "</svg>",
    ].join("");
    expect(sanitizePreviewSvg(dirty)).toBeNull();
  });

  it("keeps foreignObject labels and scrubbed style while stripping script/img", () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      "<style>@import url(https://evil.example/x.css); .node{fill:#0a0}</style>",
      '<foreignObject width="40" height="20">',
      '<div xmlns="http://www.w3.org/1999/xhtml">Label</div>',
      "</foreignObject>",
      "<script>alert(1)</script>",
      '<rect width="10" height="10" onclick="evil()"/>',
      "</svg>",
    ].join("");
    const clean = sanitizePreviewSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).toMatch(/foreignObject/i);
    expect(clean!).toMatch(/Label/);
    expect(clean!).toMatch(/<\s*style/i);
    expect(clean!).toMatch(/\.node\{fill:#0a0\}/);
    expect(clean!).not.toMatch(/@import/i);
    expect(clean!).not.toMatch(/<\s*script/i);
    expect(clean!).not.toMatch(/onclick/i);
  });

  it("strips active HTML inside foreignObject without blanking the SVG", () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '<foreignObject width="40" height="20">',
      '<div xmlns="http://www.w3.org/1999/xhtml">Safe<label/></div>',
      '<img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="alert(1)"/>',
      "</foreignObject>",
      '<rect width="10" height="10"/>',
      "</svg>",
    ].join("");
    const clean = sanitizePreviewSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).toMatch(/foreignObject/i);
    expect(clean!).toMatch(/Safe/);
    expect(clean!).not.toMatch(/<\s*img/i);
    expect(clean!).not.toMatch(/onerror/i);
    expect(clean!).toMatch(/<rect/i);
  });

  it("accepts Mermaid's HTML-style br labels while keeping preview sanitization strict", () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '<foreignObject width="80" height="40">',
      '<div xmlns="http://www.w3.org/1999/xhtml">Line one<br>Line two</div>',
      "</foreignObject>",
      '<rect width="10" height="10"/>',
      "</svg>",
    ].join("");
    const clean = sanitizePreviewSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).toMatch(/Line one<br\s*\/?\s*>Line two/);
    expect(clean!).toMatch(/<rect/i);
  });

  it("does not preserve active content when normalizing br tags", () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '<foreignObject width="80" height="40">',
      '<div xmlns="http://www.w3.org/1999/xhtml">Safe<br onload="alert(1)">text<script>alert(1)</script></div>',
      "</foreignObject>",
      '<rect width="10" height="10"/>',
      "</svg>",
    ].join("");
    const clean = sanitizePreviewSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).toContain("Safe");
    expect(clean!).toContain("text");
    expect(clean!).not.toMatch(/onload|<\s*script/i);
  });

  it("returns null for entity bombs like export", () => {
    expect(sanitizePreviewSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>')).toBeNull();
  });

  /**
   * Mermaid 11 sequence diagrams ship CSS with `>` child combinators and rely on
   * `.messageLine0` / `.messageLine1` stroke rules because `<line>` uses stroke="none".
   * Banning `>` deleted the whole `<style>` and left arrowheads without message strokes.
   */
  it("keeps Mermaid sequence CSS with child combinators and messageLine strokes", () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      "<style>",
      "#mermaid-seq text.actor>tspan{fill:black;stroke:none;}",
      ".messageLine0{stroke:#333;}",
      ".messageLine1{stroke:#333;stroke-dasharray:2,2;}",
      "</style>",
      '<line class="messageLine0" stroke="none" x1="0" y1="10" x2="100" y2="10"/>',
      "</svg>",
    ].join("");
    const clean = sanitizePreviewSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).toMatch(/<\s*style/i);
    // XMLSerializer may emit `>` as `&gt;` in style text; innerHTML re-decodes it for CSSOM.
    expect(clean!).toMatch(/text\.actor(?:>|&gt;)tspan/);
    expect(clean!).toContain(".messageLine0{stroke:#333");
    expect(clean!).toContain(".messageLine1{stroke:#333");
    expect(clean!).toContain('class="messageLine0"');
  });

  it("still removes style elements whose CSS contains < breakout markup", () => {
    // XML entity form: DOM textContent decodes to literal `<`, which must drop the style.
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      "<style>.messageLine0{stroke:#333}&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;</style>",
      '<line class="messageLine0" stroke="none" x1="0" y1="0" x2="10" y2="0"/>',
      "</svg>",
    ].join("");
    const clean = sanitizePreviewSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).not.toMatch(/<\s*style/i);
    expect(clean!).not.toMatch(/<\s*img/i);
    expect(clean!).not.toMatch(/onerror/i);
    expect(clean!).toMatch(/class="messageLine0"/);
  });
});
