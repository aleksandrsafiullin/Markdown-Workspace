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

function findElements(tree: HastRoot, tagName: string): Element[] {
  const found: Element[] = [];
  visit(tree, "element", (node) => {
    if (node.tagName === tagName) {
      found.push(node);
    }
  });
  return found;
}

describe("markdown pipeline safe HTML + math", () => {
  corpusIt(
    "renders suite-backed safe HTML from 02 (details/mark/kbd/table)",
    async () => {
      const markdown = loadSuiteText("02_gfm_and_extensions.md");
      const result = await processMarkdown(markdown, { showFrontMatter: true });
      const html = toHtml(result.hast);

      expect(findElements(result.hast, "mark").length).toBeGreaterThan(0);
      expect(findElements(result.hast, "kbd").length).toBeGreaterThanOrEqual(2);
      expect(findElements(result.hast, "details").length).toBeGreaterThan(0);
      expect(findElements(result.hast, "summary").length).toBeGreaterThan(0);
      expect(findElements(result.hast, "table").length).toBeGreaterThan(0);
      expect(html).toContain("HTML mark element");
      expect(html).toContain("Ctrl");
    },
  );

  corpusIt("preserves HTML local img src for PreviewImage routing", async () => {
    const markdown = loadSuiteText("03_links_images_anchors.md");
    const result = await processMarkdown(markdown, { showFrontMatter: true });
    const images = findElements(result.hast, "img");
    const htmlLocal = images.find((node) => node.properties?.alt === "HTML image tag");
    expect(htmlLocal).toBeDefined();
    expect(htmlLocal?.properties?.src).toBe("assets/test-image.png");
  });

  corpusIt("renders $ / $$ math and mermaid blocks from suite 04", async () => {
    const markdown = loadSuiteText("04_code_math_mermaid.md");
    const result = await processMarkdown(markdown, { showFrontMatter: true });
    const html = toHtml(result.hast);

    expect(html).toMatch(/katex|math/i);
    expect(
      findElements(result.hast, "div").some((node) => {
        const className = node.properties?.className;
        const classes = Array.isArray(className)
          ? className.map(String)
          : className
            ? [String(className)]
            : [];
        return classes.includes("mermaid-block");
      }),
    ).toBe(true);
  });

  it("parses all five GitHub alert markers into trusted alert containers", async () => {
    const cases = [
      { marker: "NOTE", kind: "note", title: "Note", body: "This is a note alert." },
      { marker: "tip", kind: "tip", title: "Tip", body: "This is a tip alert." },
      {
        marker: "Important",
        kind: "important",
        title: "Important",
        body: "This is an important alert.",
      },
      {
        marker: "WARNING",
        kind: "warning",
        title: "Warning",
        body: "This is a warning alert.",
      },
      {
        marker: "CaUtIoN",
        kind: "caution",
        title: "Caution",
        body: "This is a caution alert.",
      },
    ] as const;

    const markdown = cases
      .flatMap(({ marker, body }) => [`> [!${marker}]`, `> ${body}`, ""])
      .join("\n");

    const result = await processMarkdown(markdown, { showFrontMatter: true });
    const alerts = findElements(result.hast, "div").filter((node) => {
      const classes = Array.isArray(node.properties?.className)
        ? node.properties.className.map(String)
        : [];
      return classes.includes("markdown-alert");
    });

    expect(alerts).toHaveLength(5);
    const kinds = alerts.map((node) => String(node.properties?.dataAlertKind));
    expect(kinds).toEqual(cases.map((entry) => entry.kind));

    for (let index = 0; index < alerts.length; index += 1) {
      const alert = alerts[index]!;
      const expected = cases[index]!;
      const classes = Array.isArray(alert.properties?.className)
        ? alert.properties.className.map(String)
        : [];
      expect(classes).toContain(`markdown-alert--${expected.kind}`);
      expect(classes.some((value) => value.includes("mw-pipeline-alert"))).toBe(false);

      const html = toHtml({ type: "root", children: [alert] });
      expect(html).toContain(expected.body);
      // Plugin title/octicon row must not survive — React PreviewAlert owns chrome.
      expect(html).not.toMatch(/class="[^"]*mw-pipeline-alert-title/);
      expect(html).not.toMatch(/\bocticon\b/);
      expect(html).not.toMatch(
        new RegExp(`<p[^>]*>\\s*${expected.title}\\s*</p>`, "i"),
      );

      const paragraphs = alert.children.filter(
        (child): child is Element => child.type === "element" && child.tagName === "p",
      );
      expect(paragraphs.length).toBeGreaterThanOrEqual(1);
      const paragraphTexts = paragraphs.map((paragraph) =>
        paragraph.children
          .map((child) => {
            if (child.type === "text") {
              return child.value;
            }
            if (child.type === "element") {
              return child.children
                .filter((nested) => nested.type === "text")
                .map((nested) => nested.value)
                .join("");
            }
            return "";
          })
          .join("")
          .trim(),
      );
      expect(
        paragraphTexts.some(
          (text) => text.toLowerCase() === expected.title.toLowerCase(),
        ),
      ).toBe(false);
      expect(paragraphTexts.some((text) => text.includes(expected.body))).toBe(true);
    }
  });

  it("renders insertAlert NOTE syntax as trusted alert chrome", async () => {
    const result = await processMarkdown("> [!NOTE]\n> hi\n", {
      showFrontMatter: true,
    });
    const alerts = findElements(result.hast, "div").filter((node) => {
      const classes = Array.isArray(node.properties?.className)
        ? node.properties.className.map(String)
        : [];
      return classes.includes("markdown-alert");
    });
    expect(alerts).toHaveLength(1);
    expect(String(alerts[0]?.properties?.dataAlertKind)).toBe("note");
    const classes = Array.isArray(alerts[0]?.properties?.className)
      ? alerts[0]!.properties!.className!.map(String)
      : [];
    expect(classes).toContain("markdown-alert--note");
    expect(toHtml({ type: "root", children: [alerts[0]!] })).toContain("hi");
  });

  it("does not throw on unsupported extensions (==, def lists, emoji)", async () => {
    const markdown = [
      "==highlight==",
      "",
      "Term",
      ": Definition",
      "",
      ":rocket: :smile:",
      "",
    ].join("\n");

    await expect(
      processMarkdown(markdown, { showFrontMatter: true }),
    ).resolves.toMatchObject({ hast: expect.anything() });
  });

  it("keeps invalid mermaid non-fatal as a mermaid-block node", async () => {
    const result = await processMarkdown(
      "```mermaid\nthis is not valid mermaid {{{\n```\n",
      { showFrontMatter: true },
    );
    const blocks = findElements(result.hast, "div").filter((node) => {
      const className = node.properties?.className;
      const classes = Array.isArray(className)
        ? className.map(String)
        : className
          ? [String(className)]
          : [];
      return classes.includes("mermaid-block");
    });
    expect(blocks).toHaveLength(1);
    expect(String(blocks[0]?.properties?.dataMermaidSource ?? "")).toContain(
      "not valid mermaid",
    );
  });

  corpusIt(
    "completes processMarkdown on stress corpus within budget",
    async () => {
      const markdown = loadSuiteText("13_stress_test.md");
      const started = Date.now();
      const result = await processMarkdown(markdown, { showFrontMatter: false });
      const elapsedMs = Date.now() - started;
      expect(result.hast.type).toBe("root");
      expect(elapsedMs).toBeLessThan(15_000);
    },
    20_000,
  );
});

describe("markdown pipeline superscript / subscript (PREV-03 / W4)", () => {
  it("renders H~2~O as <sub> when GFM singleTilde is false", async () => {
    const result = await processMarkdown("H~2~O\n", { showFrontMatter: true });
    const html = toHtml(result.hast);
    expect(html).toMatch(/<sub\b[^>]*>2<\/sub>/);
    expect(html).not.toMatch(/<(del|s)\b[^>]*>2<\/(del|s)>/);
    expect(findElements(result.hast, "sub")).toHaveLength(1);
    expect(findElements(result.hast, "del")).toHaveLength(0);
  });

  it("keeps ~~strikethrough~~ as GFM delete", async () => {
    const result = await processMarkdown("~~strike~~\n", {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    expect(html).toMatch(/<(del|s)\b[^>]*>strike<\/(del|s)>/);
    expect(findElements(result.hast, "sub")).toHaveLength(0);
    expect(
      findElements(result.hast, "del").length + findElements(result.hast, "s").length,
    ).toBeGreaterThan(0);
  });

  it("renders x^2^ and 21^st^ as <sup>", async () => {
    const result = await processMarkdown("x^2^ and 21^st^\n", {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    expect(html).toMatch(/<sup\b[^>]*>2<\/sup>/);
    expect(html).toMatch(/<sup\b[^>]*>st<\/sup>/);
    expect(findElements(result.hast, "sup").length).toBeGreaterThanOrEqual(2);
  });

  it("preserves authored HTML <sub>/<sup> through sanitize", async () => {
    const result = await processMarkdown("Raw <sub>2</sub> and <sup>nd</sup>\n", {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    expect(html).toMatch(/<sub\b[^>]*>2<\/sub>/);
    expect(html).toMatch(/<sup\b[^>]*>nd<\/sup>/);
    expect(findElements(result.hast, "sub")).toHaveLength(1);
    expect(findElements(result.hast, "sup")).toHaveLength(1);
  });

  it("goldens coexist: strike + sub + sup in one document", async () => {
    const result = await processMarkdown("~~strike~~ H~2~O x^2^\n", {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    expect(html).toMatch(/<(del|s)\b[^>]*>strike<\/(del|s)>/);
    expect(html).toMatch(/<sub\b[^>]*>2<\/sub>/);
    expect(html).toMatch(/<sup\b[^>]*>2<\/sup>/);
  });
});

describe("markdown pipeline GFM footnote clobber (id/href parity)", () => {
  const FOOTNOTE_MD = "See note[^1].\n\n[^1]: Footnote body\n";

  it("keeps single user-content- on ref/def ids matching href fragments", async () => {
    const result = await processMarkdown(FOOTNOTE_MD, { showFrontMatter: true });
    const anchors = findElements(result.hast, "a");
    const ref = anchors.find((node) => {
      const id = node.properties?.id;
      return typeof id === "string" && id.includes("fnref");
    });
    expect(ref).toBeDefined();
    expect(ref?.properties?.id).toBe("user-content-fnref-1");
    expect(String(ref?.properties?.href)).toBe("#user-content-fn-1");

    const defId = String(ref?.properties?.href).slice(1);
    const withDefId = findElements(result.hast, "li").concat(
      findElements(result.hast, "section"),
    );
    const definition = withDefId.find((node) => node.properties?.id === defId);
    expect(definition, `expected element with id=${defId}`).toBeDefined();
    expect(defId).not.toMatch(/^user-content-user-content-/);

    const backref = anchors.find((node) => {
      const href = node.properties?.href;
      return typeof href === "string" && href.includes("fnref");
    });
    expect(backref).toBeDefined();
    expect(String(backref?.properties?.href)).toBe("#user-content-fnref-1");
    expect(String(backref?.properties?.href).slice(1)).toBe(
      String(ref?.properties?.id),
    );
  });

  it("still clobbers author HTML ids once (sanitize protection)", async () => {
    const result = await processMarkdown('<p id="evil">x</p>\n', {
      showFrontMatter: true,
    });
    const paragraphs = findElements(result.hast, "p");
    expect(paragraphs.some((node) => node.properties?.id === "user-content-evil")).toBe(
      true,
    );
    expect(
      paragraphs.some((node) =>
        String(node.properties?.id ?? "").startsWith("user-content-user-content-"),
      ),
    ).toBe(false);
  });
});

describe("markdown pipeline nested lists (UXFIX-02)", () => {
  it("renders valid nested unordered list under ordered as ol containing ul", async () => {
    const result = await processMarkdown("1. item\n   - nested\n", {
      showFrontMatter: true,
    });
    const html = toHtml(result.hast);
    const ordered = findElements(result.hast, "ol");
    expect(ordered).toHaveLength(1);
    const parentOl = ordered[0];
    expect(parentOl).toBeDefined();
    if (!parentOl) {
      return;
    }

    const nestedUnordered: Element[] = [];
    visit(parentOl, "element", (node) => {
      if (node.tagName === "ul") {
        nestedUnordered.push(node);
      }
    });
    expect(nestedUnordered.length).toBeGreaterThan(0);
    expect(html).toMatch(/<ol\b/);
    expect(html).toMatch(/<ul\b/);
    expect(html).not.toMatch(/item\s*-+\s*nested/);
  });

  it("does not treat -пот as a list item (lazy continuation, not a rewrite)", async () => {
    const markdown = ["1. Па", "2. РО", "3. М", "4. 69", "-пот"].join("\n");
    const result = await processMarkdown(markdown, { showFrontMatter: true });
    const html = toHtml(result.hast);

    expect(findElements(result.hast, "ul")).toHaveLength(0);
    expect(findElements(result.hast, "ol").length).toBeGreaterThan(0);
    expect(html).toContain("69");
    expect(html).toContain("-пот");
    expect(html).toMatch(/69[\s\S]*-пот/);
  });
});
