import type { Element, Root as HastRoot } from "hast";
import { toHtml } from "hast-util-to-html";
import { visit } from "unist-util-visit";
import { describe, expect, it } from "vitest";
import {
  HAS_SUITE_FIXTURE,
  loadSuiteText,
} from "../../../test/corpus/load-suite-fixture";
import { processMarkdown } from "./markdown-pipeline";

const corpusIt = HAS_SUITE_FIXTURE ? it : it.skip;

function collectTagNames(html: string): string[] {
  return [...html.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((match) =>
    match[1]!.toLowerCase(),
  );
}

function findMermaidBlocks(tree: HastRoot): Element[] {
  const found: Element[] = [];
  visit(tree, "element", (node) => {
    if (node.tagName !== "div") {
      return;
    }
    const className = node.properties?.className;
    const classes = Array.isArray(className)
      ? className.map(String)
      : className
        ? [String(className)]
        : [];
    if (classes.includes("mermaid-block") || node.properties?.dataMermaidSource) {
      found.push(node);
    }
  });
  return found;
}

describe("markdown pipeline security", () => {
  it("strips raw HTML script tags", async () => {
    const result = await processMarkdown('<script>alert("xss")</script>\n\n# Hello', {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("alert(");
    expect(html).toContain("Hello");
  });

  it("does not preserve javascript links in sanitized output", async () => {
    const result = await processMarkdown("[click](javascript:alert(1))", {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    expect(html).not.toContain("javascript:");
  });

  corpusIt("strips suite 06 script and onerror XSS payloads", async () => {
    const markdown = loadSuiteText("06_unicode_edge_cases.md");
    const result = await processMarkdown(markdown, { showFrontMatter: true });
    const html = toHtml(result.hast);
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).not.toMatch(/\sonerror\s*=/i);
    expect(html).not.toContain('alert("This must not execute")');
    expect(html).not.toContain("alert('This must not execute')");
  });

  corpusIt(
    "blocks suite 07 javascript: and data: URLs in sanitized output",
    async () => {
      const markdown = loadSuiteText("07_broken_links_and_images.md");
      const result = await processMarkdown(markdown, { showFrontMatter: true });
      const html = toHtml(result.hast);
      expect(html.toLowerCase()).not.toContain("javascript:");
      expect(html.toLowerCase()).not.toMatch(/\shref=["']data:/i);
      expect(html.toLowerCase()).not.toMatch(/\ssrc=["']data:/i);
    },
  );

  it("strips event handlers from raw HTML images", async () => {
    const result = await processMarkdown(
      '<img src="assets/test-image.png" onerror="alert(1)" onclick="alert(2)">',
      { showFrontMatter: true },
    );
    const html = toHtml(result.hast);
    expect(html).not.toMatch(/\son\w+=/i);
    expect(html).toContain('src="assets/test-image.png"');
  });

  it("strips iframe/object/style tags and their content", async () => {
    const result = await processMarkdown(
      [
        '<iframe src="https://evil.example"></iframe>',
        "",
        '<object data="https://evil.example"></object>',
        "",
        "<style>body{background:url(javascript:alert(1))}</style>",
        "",
        "safe",
      ].join("\n"),
      { showFrontMatter: true },
    );
    const html = toHtml(result.hast);
    const tags = collectTagNames(html);
    expect(tags).not.toContain("iframe");
    expect(tags).not.toContain("object");
    expect(tags).not.toContain("style");
    expect(html).not.toContain("url(javascript:");
    expect(html).toContain("safe");
  });

  it("renders GFM footnotes", async () => {
    const result = await processMarkdown("Text[^1]\n\n[^1]: note", {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    expect(html).toContain("footnote");
    expect(html).toContain('id="user-content-fnref-1"');
    expect(html).toContain('href="#user-content-fn-1"');
    expect(html).toContain('id="user-content-fn-1"');
    expect(html).not.toContain("user-content-user-content-");
  });

  it("strips picture/source so srcset cannot carry javascript: or data: (SEC-SUITE02-001)", async () => {
    const result = await processMarkdown(
      [
        "<picture>",
        '  <source srcset="javascript:alert(1)" type="image/webp">',
        '  <source srcset="data:text/html,<script>alert(1)</script>" type="image/png">',
        '  <img src="assets/test-image.png" alt="fallback">',
        "</picture>",
      ].join("\n"),
      { showFrontMatter: true },
    );
    const html = toHtml(result.hast);
    const tags = collectTagNames(html);
    expect(tags).not.toContain("picture");
    expect(tags).not.toContain("source");
    expect(html.toLowerCase()).not.toContain("srcset");
    expect(html.toLowerCase()).not.toContain("javascript:");
    expect(html.toLowerCase()).not.toMatch(/data:text\/html/i);
    expect(html).toContain('src="assets/test-image.png"');
  });

  it("rejects author-forged mermaid-block / data-mermaid-source HTML", async () => {
    const forged = [
      '<div class="mermaid-block" data-mermaid-source="flowchart LR\nA-->B">forged</div>',
      "",
      '<div class="mermaid-block other" data-mermaid-source="sequenceDiagram\nX->>Y: hi"></div>',
      "",
      "```mermaid",
      "flowchart TD",
      "  Trusted-->Ok",
      "```",
    ].join("\n");

    const result = await processMarkdown(forged, { showFrontMatter: true });
    const blocks = findMermaidBlocks(result.hast);
    expect(blocks).toHaveLength(1);
    const source = String(blocks[0]?.properties?.dataMermaidSource ?? "");
    expect(source).toContain("Trusted-->Ok");
    expect(source).not.toContain("A-->B");
    expect(source).not.toContain("sequenceDiagram");

    const html = toHtml(result.hast);
    // Forged author divs lose mermaid routing; only the fenced block keeps the attr.
    expect(html).toContain('class="mermaid-block"');
    expect(html.match(/class="mermaid-block"/g)?.length).toBe(1);
    expect(html).toContain(">forged</div>");
    expect(html).toContain('class="other"');
  });

  it("rejects author-forged markdown-alert / data-alert-kind HTML", async () => {
    const forged = [
      '<div class="markdown-alert markdown-alert--note" data-alert-kind="note"><p>forged note</p></div>',
      "",
      '<div class="markdown-alert markdown-alert-warning" data-alert-kind="warning">forged warn</div>',
      "",
      "> [!CAUTION]",
      "> Trusted caution body",
      "",
    ].join("\n");

    const result = await processMarkdown(forged, { showFrontMatter: true });
    const alerts: Element[] = [];
    visit(result.hast, "element", (node) => {
      if (node.tagName !== "div") {
        return;
      }
      const className = node.properties?.className;
      const classes = Array.isArray(className)
        ? className.map(String)
        : className
          ? [String(className)]
          : [];
      if (classes.includes("markdown-alert") || node.properties?.dataAlertKind) {
        alerts.push(node);
      }
    });

    expect(alerts).toHaveLength(1);
    expect(String(alerts[0]?.properties?.dataAlertKind)).toBe("caution");
    const html = toHtml(result.hast);
    expect(html).toContain("Trusted caution body");
    expect(html).toContain("forged note");
    expect(html).toContain("forged warn");
    expect(html.match(/data-alert-kind=/g)?.length ?? 0).toBe(1);
    expect(html).not.toContain('data-alert-kind="note"');
    expect(html).not.toContain('data-alert-kind="warning"');
  });

  it("rejects author-forged private mw-pipeline-alert prefix HTML", async () => {
    const forged = [
      '<div class="mw-pipeline-alert mw-pipeline-alert-note"><p class="mw-pipeline-alert-title">Note</p><p>forged private</p></div>',
      "",
      '<div class="mw-pipeline-alert mw-pipeline-alert-warning" data-alert-kind="warning" data-mw-alert-trust="forged-nonce">forged warn private</div>',
      "",
      "> [!TIP]",
      "> Trusted tip body",
      "",
    ].join("\n");

    const result = await processMarkdown(forged, { showFrontMatter: true });
    const alerts: Element[] = [];
    visit(result.hast, "element", (node) => {
      if (node.tagName !== "div") {
        return;
      }
      const className = node.properties?.className;
      const classes = Array.isArray(className)
        ? className.map(String)
        : className
          ? [String(className)]
          : [];
      if (
        classes.includes("markdown-alert") ||
        classes.some((value) => value.startsWith("mw-pipeline-alert")) ||
        node.properties?.dataAlertKind
      ) {
        alerts.push(node);
      }
    });

    expect(alerts).toHaveLength(1);
    expect(String(alerts[0]?.properties?.dataAlertKind)).toBe("tip");
    const html = toHtml(result.hast);
    expect(html).toContain("Trusted tip body");
    expect(html).toContain("forged private");
    expect(html).toContain("forged warn private");
    expect(html).not.toContain("mw-pipeline-alert");
    expect(html).not.toContain("data-mw-alert-trust");
    expect(html).not.toContain("forged-nonce");
    expect(html.match(/data-alert-kind=/g)?.length ?? 0).toBe(1);
    expect(html).not.toContain('data-alert-kind="note"');
    expect(html).not.toContain('data-alert-kind="warning"');
  });

  it("strips author span style url(https:) after sanitize (SEC-UXFIX-03-001)", async () => {
    const result = await processMarkdown(
      [
        '<span style="color:red;background:url(https://evil/x.png);height:1em">tracked</span>',
        "",
        '<span style="background-image:image-set(url(https://evil/y.png) 1x)">imgset</span>',
        "",
        "$x$",
      ].join("\n"),
      { showFrontMatter: true },
    );
    const html = toHtml(result.hast);
    expect(html).not.toMatch(/url\s*\(\s*https:/i);
    expect(html).not.toContain("evil/x.png");
    expect(html).not.toContain("evil/y.png");
    expect(html).toContain("tracked");
    expect(html).toMatch(/color:\s*red/i);
    expect(html).toMatch(/height:\s*1em/i);
    expect(html).toMatch(/katex|math/i);
    expect(html).toMatch(/class="katex-strut" style="height:\s*\d+(?:\.\d+)?em"/i);
  });

  it("still blocks XSS inside alert bodies", async () => {
    const result = await processMarkdown(
      [
        "> [!NOTE]",
        '> <script>alert("xss")</script>',
        '> <img src="x" onerror="alert(1)">',
        "> safe text",
        "",
      ].join("\n"),
      { showFrontMatter: true },
    );
    const html = toHtml(result.hast);
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).not.toMatch(/\sonerror\s*=/i);
    expect(html).toContain("safe text");
    expect(html).toContain('data-alert-kind="note"');
  });
});
