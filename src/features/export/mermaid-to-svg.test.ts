import { beforeEach, describe, expect, it, vi } from "vitest";
import { MERMAID_SOURCE_MAX_CHARS } from "../../infrastructure/mermaid/secure-mermaid-render";
import {
  renderMermaidElementForExport,
  renderMermaidForExport,
} from "./mermaid-to-svg";

const initializeMock = vi.hoisted(() => vi.fn());
const renderMock = vi.hoisted(() => vi.fn());

vi.mock("mermaid", () => ({
  default: {
    initialize: (...args: unknown[]) => initializeMock(...args),
    render: (...args: unknown[]) => renderMock(...args),
  },
}));

describe("Mermaid export/print security policy", () => {
  beforeEach(() => {
    initializeMock.mockReset();
    renderMock.mockReset();
    renderMock.mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="1" height="1"/></svg>',
    });
  });

  it("uses strict deterministic config and standalone SVG sanitization", async () => {
    const svg = await renderMermaidForExport("flowchart LR\nA-->B");
    expect(svg).toContain("<rect");
    expect(svg).not.toMatch(/script|onload|foreignObject|<style/i);
    expect(initializeMock.mock.calls).toEqual([
      [{ startOnLoad: false, securityLevel: "strict", theme: "default" }],
      [{ startOnLoad: false, securityLevel: "strict", theme: "default" }],
    ]);
  });

  it.each([
    ["oversize", "A".repeat(MERMAID_SOURCE_MAX_CHARS + 1)],
    ["init directive", "%%{init: { securityLevel: 'loose' }}%%\nflowchart LR\nA-->B"],
    ["prototype key", "flowchart LR\nconstructor[x]"],
  ])("rejects %s before export Mermaid execution", async (_name, source) => {
    await expect(renderMermaidForExport(source)).resolves.toBeNull();
    expect(renderMock).not.toHaveBeenCalled();
    expect(initializeMock).not.toHaveBeenCalled();
  });

  it("applies the same policy to the HAST renderer used by export and print", async () => {
    await expect(
      renderMermaidElementForExport(
        "%%{config: { theme: 'forest' }}%%\nflowchart LR\nA-->B",
      ),
    ).resolves.toBeNull();
    expect(renderMock).not.toHaveBeenCalled();
  });
});
