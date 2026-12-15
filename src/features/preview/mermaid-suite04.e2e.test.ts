import { beforeAll, describe, expect, it } from "vitest";
import mermaid from "mermaid";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sanitizeExportSvg, sanitizePreviewSvg } from "../export/svg-sanitize";
import { HAS_SUITE_FIXTURE } from "../../test/corpus/load-suite-fixture";

const suiteRoot = join(import.meta.dirname, "../../../md-reader-test-suite");

/** jsdom lacks SVG geometry APIs Mermaid uses for label layout. */
function installSvgGeometryPolyfill(): void {
  const proto = SVGElement.prototype as SVGElement & {
    getBBox?: () => DOMRect;
    getCTM?: () => DOMMatrix;
    getScreenCTM?: () => DOMMatrix;
  };
  proto.getBBox = () =>
    ({
      x: 0,
      y: 0,
      width: 120,
      height: 24,
      top: 0,
      left: 0,
      bottom: 24,
      right: 120,
      toJSON() {
        return this;
      },
    }) as DOMRect;
  proto.getCTM = () => new DOMMatrix();
  proto.getScreenCTM = () => new DOMMatrix();
}

function extractMermaidFences(markdown: string): string[] {
  const fences: string[] = [];
  const re = /```mermaid\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    fences.push(match[1]!.trim());
  }
  return fences;
}

const corpusDescribe = HAS_SUITE_FIXTURE ? describe : describe.skip;

corpusDescribe("PREV-01 suite 04 Mermaid render → sanitize (W3)", () => {
  beforeAll(() => {
    installSvgGeometryPolyfill();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "default",
    });
  });

  // Mermaid render under jsdom + polyfill is cold-start heavy; keep W3 green under load.
  it("produces non-empty sanitized SVG for flowchart and sequenceDiagram", async () => {
    const markdown = readFileSync(join(suiteRoot, "04_code_math_mermaid.md"), "utf8");
    const fences = extractMermaidFences(markdown);
    expect(fences).toHaveLength(2);
    expect(fences[0]).toMatch(/flowchart/i);
    expect(fences[1]).toMatch(/sequenceDiagram/i);

    for (const [index, source] of fences.entries()) {
      const { svg } = await mermaid.render(`suite04-mermaid-${index + 1}`, source);
      expect(svg.trim().length).toBeGreaterThan(0);

      const preview = sanitizePreviewSvg(svg);
      expect(preview, `preview sanitize null for fence ${index}`).not.toBeNull();
      expect(preview!.trim().length).toBeGreaterThan(0);
      expect(preview!).toMatch(/<svg\b/i);
      expect(preview!).not.toMatch(/<script/i);
      expect(preview!).not.toMatch(/\son[a-z-]+\s*=/i);
      expect(preview!).not.toMatch(/javascript\s*:/i);

      // Flowchart labels live in foreignObject; preview must keep them (H1).
      if (index === 0) {
        expect(svg).toMatch(/foreignObject/i);
        expect(preview!).toMatch(/foreignObject/i);
      }

      // Sequence message <line stroke="none"> gets color from CSS; `>` combinators
      // must not cause sanitizePreviewSvg to drop the whole <style> block.
      if (index === 1) {
        expect(preview!).toMatch(/<\s*style\b/i);
        expect(preview!).toMatch(/\.messageLine0\{[^}]*stroke/i);
        expect(preview!).toMatch(/text\.actor(?:>|&gt;)tspan/);
      }
    }
  }, 20_000);

  it("renders the production flowchart with multiline Cyrillic labels", async () => {
    const source = `flowchart LR
    A[Операционная геология<br/>Grade control] --> B[Краткосрочное планирование<br/>и управление исполнением]
    B --> C[Бурение]
    C --> D[Взрывание]
    D --> E[Выемка и погрузка]

    E --> F1[Открытые работы:<br/>карьерный транспорт]
    E --> F2[Подземные работы:<br/>LHD / truck / ore pass]

    F1 --> G[Дробление<br/>и конвейеры]
    F2 --> G

    G --> H[ROM / склады<br/>смешение и маршрутизация]
    H --> I[Измельчение<br/>и классификация]

    I --> J{Технологический маршрут}
    J --> K[Флотация]
    J --> L[Выщелачивание<br/>SX-EW]

    K --> M[Сгущение / фильтрация<br/>концентрат]
    L --> N[Катод / товарный металл]

    K --> O[Хвосты<br/>и водооборот]
    L --> O

    M --> P[Продуктовая логистика<br/>ж/д / порт / отгрузка]
    N --> P`;
    const { svg } = await mermaid.render("production-flowchart", source);
    expect(svg.trim().length).toBeGreaterThan(0);
    const preview = sanitizePreviewSvg(svg);
    expect(preview).not.toBeNull();
    expect(preview!).toMatch(/Операционная геология/);
    expect(preview!).toMatch(/<br\s*\/?\s*>/i);
    expect(preview!).toMatch(/<svg\b/i);

    const exported = sanitizeExportSvg(svg);
    expect(exported).not.toBeNull();
    expect(exported!).not.toMatch(/foreignObject|<style/i);
    expect(exported!).toMatch(/<svg\b/i);
  }, 20_000);

  it("keeps export path stricter (no foreignObject / style elements)", async () => {
    const flowchart = extractMermaidFences(
      readFileSync(join(suiteRoot, "04_code_math_mermaid.md"), "utf8"),
    )[0]!;
    const { svg } = await mermaid.render("suite04-export-check", flowchart);
    const exported = sanitizeExportSvg(svg);
    expect(exported).not.toBeNull();
    expect(exported!).not.toMatch(/foreignObject/i);
    expect(exported!).not.toMatch(/<\s*style\b/i);
    expect(exported!).toMatch(/<(?:path|rect|polygon|line|circle|g)\b/i);
  }, 20_000);
});
