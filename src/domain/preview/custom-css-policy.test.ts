import { describe, expect, it } from "vitest";
import {
  CUSTOM_CSS_MAX_LENGTH,
  isCustomCssQuarantined,
  validateCustomCss,
} from "./custom-css-policy";

function expectRejects(
  css: string,
  codes: ReadonlyArray<
    | "oversize"
    | "import"
    | "url"
    | "expression"
    | "behavior"
    | "mozBinding"
    | "javascript"
    | "globalSelector"
  >,
): void {
  const result = validateCustomCss(css);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    const got = result.errors.map((e) => e.code);
    for (const code of codes) {
      expect(got).toContain(code);
    }
  }
}

describe("validateCustomCss", () => {
  it("allows empty string", () => {
    expect(validateCustomCss("")).toEqual({ ok: true, css: "" });
  });

  it("allows safe element selectors", () => {
    const css = "p { color: red; }";
    expect(validateCustomCss(css)).toEqual({ ok: true, css });
  });

  it("allows scoped class selectors", () => {
    const css = ".preview-pane__surface p { color: red; }";
    expect(validateCustomCss(css)).toEqual({ ok: true, css });
  });

  it("returns comment-stripped CSS on success", () => {
    const result = validateCustomCss("/* note */ p { color: green; } /* end */");
    expect(result).toEqual({ ok: true, css: " p { color: green; } " });
  });

  it("rejects @import url(https)", () => {
    expectRejects('@import url("https://evil.example/x.css");', ["import", "url"]);
  });

  it("rejects remote url()", () => {
    expectRejects("div { background: url(https://evil.example/a.png); }", ["url"]);
  });

  it("rejects url(javascript:…)", () => {
    expectRejects("a { background: url(javascript:alert(1)); }", ["url", "javascript"]);
  });

  it("rejects expression(", () => {
    expectRejects("p { width: expression(alert(1)); }", ["expression"]);
  });

  it("rejects behavior:", () => {
    expectRejects("p { behavior: url(#default#time2); }", ["behavior", "url"]);
  });

  it("rejects -moz-binding", () => {
    expectRejects("p { -moz-binding: url(evil.xml#x); }", ["mozBinding", "url"]);
  });

  it("rejects oversize CSS", () => {
    expectRejects("a".repeat(CUSTOM_CSS_MAX_LENGTH + 1), ["oversize"]);
  });

  it("rejects body selector", () => {
    expectRejects("body { color: red; }", ["globalSelector"]);
  });

  it("rejects :root selector", () => {
    expectRejects(":root { --x: 1; }", ["globalSelector"]);
  });

  it("rejects html selector", () => {
    expectRejects("html { font-size: 20px; }", ["globalSelector"]);
  });

  it("rejects :is(html) / :where(body) global bypasses", () => {
    expectRejects(":is(html){color:red}", ["globalSelector"]);
    expectRejects(":where(body){color:red}", ["globalSelector"]);
    expectRejects(":is(body, p){color:red}", ["globalSelector"]);
  });

  it("rejects comment-splitting bypasses", () => {
    expectRejects('@im/**/port "https://evil.css";', ["import"]);
    expectRejects("p{background:u/**/rl(https://evil);}", ["url"]);
    expectRejects("p{width:expr/**/ession(alert(1));}", ["expression"]);
    expectRejects("p{x:java/**/script:alert(1)}", ["javascript"]);
  });

  it("rejects image-set / src resource functions", () => {
    expectRejects("p{background:image-set(url(https://evil) 1x)}", ["url"]);
    expectRejects("p{background:-webkit-image-set('https://evil' 1x)}", ["url"]);
    expectRejects("p{background:src(https://evil)}", ["url"]);
    expectRejects("p{background:image(https://evil)}", ["url"]);
  });

  it("rejects universal selector", () => {
    expectRejects("* { color: red; }", ["globalSelector"]);
    expectRejects("div > * { margin: 0; }", ["globalSelector"]);
  });

  it("does not treat somebody or html-doc classes as global selectors", () => {
    const css = ".somebody, .html-doc, #body-main { color: blue; }";
    expect(validateCustomCss(css)).toEqual({ ok: true, css });
  });

  it("allows attribute substring selectors with *=", () => {
    const css = '[class*="card"] { color: blue; }';
    expect(validateCustomCss(css)).toEqual({ ok: true, css });
  });

  it("strips full-comment blocks containing forbidden tokens (not applied)", () => {
    const result = validateCustomCss(
      "/* @import url(https://x); body{} */ p { color: green; }",
    );
    expect(result).toEqual({ ok: true, css: " p { color: green; }" });
  });

  it("rejects escaped @import tricks when decodable", () => {
    expectRejects("@\\69mport url(https://evil);", ["import"]);
  });

  it("accepts CSS at max length when otherwise safe", () => {
    const safe = "p{}".padEnd(CUSTOM_CSS_MAX_LENGTH, " ");
    expect(validateCustomCss(safe).ok).toBe(true);
  });
});

describe("isCustomCssQuarantined", () => {
  it("is false for empty and safe CSS", () => {
    expect(isCustomCssQuarantined("")).toBe(false);
    expect(isCustomCssQuarantined("p{color:red}")).toBe(false);
  });

  it("is true for unsafe stored CSS", () => {
    expect(isCustomCssQuarantined("body{color:red}")).toBe(true);
    expect(isCustomCssQuarantined("@import 'x.css';")).toBe(true);
    expect(isCustomCssQuarantined('@im/**/port "x";')).toBe(true);
    expect(isCustomCssQuarantined(":is(html){color:red}")).toBe(true);
  });
});
