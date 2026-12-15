import { describe, expect, it } from "vitest";
import {
  extractMermaidSvgForLeave,
  extractMermaidSvgMarkup,
  serializeSvgElement,
  stampSvgIntrinsicSize,
} from "./extract-mermaid-svg";

function mountMermaidHost(inner: string): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "mermaid-block";
  root.innerHTML = `<div class="mermaid-block__diagram">${inner}</div>`;
  document.body.appendChild(root);
  return root;
}

describe("extractMermaidSvgMarkup", () => {
  it("returns null for missing host / empty diagram", () => {
    expect(extractMermaidSvgMarkup(null)).toBeNull();
    const empty = mountMermaidHost("");
    expect(extractMermaidSvgMarkup(empty)).toBeNull();
    empty.remove();
  });

  it("extracts SVG markup from .mermaid-block__diagram", () => {
    const host = mountMermaidHost(
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#000"/></svg>`,
    );
    const markup = extractMermaidSvgMarkup(host);
    expect(markup).toBeTruthy();
    expect(markup!).toContain("<svg");
    expect(markup!).toContain("rect");
    host.remove();
  });

  it("accepts the diagram host element directly", () => {
    const host = mountMermaidHost(
      `<svg xmlns="http://www.w3.org/2000/svg"><circle cx="1" cy="1" r="1"/></svg>`,
    );
    const diagram = host.querySelector(".mermaid-block__diagram");
    expect(extractMermaidSvgMarkup(diagram)).toContain("<circle");
    host.remove();
  });
});

describe("stampSvgIntrinsicSize / extractMermaidSvgForLeave", () => {
  it("stamps numeric width/height from bounding rect", () => {
    const host = mountMermaidHost(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 400 200"><rect width="10" height="10"/></svg>`,
    );
    const svg = host.querySelector("svg") as SVGSVGElement;
    Object.defineProperty(svg, "getBoundingClientRect", {
      value: () => ({
        width: 640,
        height: 320,
        top: 0,
        left: 0,
        bottom: 320,
        right: 640,
        x: 0,
        y: 0,
        toJSON() {
          return {};
        },
      }),
    });
    const stamped = stampSvgIntrinsicSize(svg.outerHTML, svg);
    expect(stamped).toMatch(/width="640"/);
    expect(stamped).toMatch(/height="320"/);

    const leave = extractMermaidSvgForLeave(host);
    expect(leave).toMatch(/width="640"/);
    expect(leave).toMatch(/height="320"/);
    host.remove();
  });
});

describe("serializeSvgElement", () => {
  it("serializes an SVGSVGElement", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "10");
    svg.setAttribute("height", "10");
    const markup = serializeSvgElement(svg);
    expect(markup).toContain("svg");
    expect(markup).toContain("10");
  });
});
