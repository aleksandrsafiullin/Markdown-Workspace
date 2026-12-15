/**
 * Evidence: produce leave SVG for suite Mermaid sources and assert usable output.
 * Run: pnpm exec vitest run src/features/preview/media/mermaid-leave-evidence.test.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sanitizeExportSvg, sanitizeStandaloneSvg } from "../../export/svg-sanitize";
import { stampSvgIntrinsicSize } from "./extract-mermaid-svg";

const OUT_DIR = join(process.cwd(), ".tmp-media-evidence");

/** Fixture SVG shaped like Mermaid sequence output (FO labels). */
const SEQUENCE_DOM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 450 220">
  <style type="text/css">#mermaid-seq .actor{stroke:#999;fill:#1e1e2e}</style>
  <rect width="450" height="220" fill="#11111b"/>
  <foreignObject x="40" y="10" width="80" height="28"><div xmlns="http://www.w3.org/1999/xhtml">User</div></foreignObject>
  <foreignObject x="180" y="10" width="80" height="28"><div xmlns="http://www.w3.org/1999/xhtml">Editor</div></foreignObject>
  <foreignObject x="320" y="10" width="80" height="28"><div xmlns="http://www.w3.org/1999/xhtml">Preview</div></foreignObject>
  <text x="50" y="100" fill="#cdd6f4">Edit Markdown</text>
  <text x="200" y="130" fill="#cdd6f4">Update source</text>
  <text x="100" y="160" fill="#cdd6f4">Re-render</text>
</svg>`;

const FLOW_DOM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 680 160">
  <style>.node rect{fill:#313244;stroke:#89b4fa}</style>
  <foreignObject width="120" height="40"><div xmlns="http://www.w3.org/1999/xhtml">Open .md file</div></foreignObject>
  <foreignObject width="120" height="40"><div xmlns="http://www.w3.org/1999/xhtml">Parse Markdown</div></foreignObject>
  <foreignObject width="120" height="40"><div xmlns="http://www.w3.org/1999/xhtml">Show Problems</div></foreignObject>
</svg>`;

function prepareLeaveFromInnerHtml(
  inner: string,
  box: { w: number; h: number },
): string {
  const host = document.createElement("div");
  host.className = "mermaid-block";
  host.innerHTML = `<div class="mermaid-block__diagram">${inner}</div>`;
  document.body.appendChild(host);
  const svg = host.querySelector("svg") as SVGSVGElement;
  Object.defineProperty(svg, "getBoundingClientRect", {
    value: () => ({
      width: box.w,
      height: box.h,
      top: 0,
      left: 0,
      right: box.w,
      bottom: box.h,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      },
    }),
  });
  const raw = new XMLSerializer().serializeToString(svg);
  const stamped = stampSvgIntrinsicSize(raw, svg).replace(
    /foreignobject/gi,
    "foreignObject",
  );
  // Collapse duplicate xmlns from HTML DOM serialization (xmlns redefined).
  const normalized = stamped.replace(
    /(\sxmlns(?::[\w-]+)?\s*=\s*(["'])[^"']*\2)\s*\1/g,
    "$1",
  );
  const leave = sanitizeStandaloneSvg(normalized);
  if (!leave) {
    throw new Error("standalone SVG sanitizer rejected fixture");
  }
  const finalLeave = leave.replace(
    /(\sxmlns(?::[\w-]+)?\s*=\s*(["'])[^"']*\2)\s*\1/g,
    "$1",
  );
  host.remove();
  return finalLeave;
}

describe("Mermaid leave evidence (04_code_math_mermaid)", () => {
  beforeAll(() => {
    mkdirSync(OUT_DIR, { recursive: true });
  });

  afterAll(() => {
    // keep files for manual open — do not delete
  });

  it("writes usable SVG for sequence + flowchart (not tiny PNG)", () => {
    const sequence = prepareLeaveFromInnerHtml(SEQUENCE_DOM_SVG, {
      w: 720,
      h: 360,
    });
    const flow = prepareLeaveFromInnerHtml(FLOW_DOM_SVG, { w: 960, h: 240 });

    expect(sequence).not.toMatch(/foreignObject|<style/i);
    expect(sequence).toMatch(/width="720"/);
    expect(sequence).toMatch(/height="360"/);
    expect(sequence).not.toMatch(
      /xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"\s+xmlns="/,
    );

    expect(flow).not.toMatch(/foreignObject|<style/i);
    expect(flow).toMatch(/width="960"/);

    // Contrasting bad path: export sanitize nukes labels
    const bad = sanitizeExportSvg(SEQUENCE_DOM_SVG);
    expect(bad).toBeTruthy();
    expect(bad!).not.toContain("User");

    const seqPath = join(OUT_DIR, "04-sequence-leave.svg");
    const flowPath = join(OUT_DIR, "04-flowchart-leave.svg");
    writeFileSync(seqPath, sequence, "utf8");
    writeFileSync(flowPath, flow, "utf8");

    expect(sequence.length).toBeGreaterThan(250);
    expect(flow.length).toBeGreaterThan(100);
  });
});
