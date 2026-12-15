import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MERMAID_MAX_EDGES,
  MERMAID_MAX_NESTING,
  MERMAID_MAX_NODES,
  MERMAID_MAX_STATEMENTS,
  MERMAID_RENDER_TIMEOUT_MS,
  MERMAID_SOURCE_MAX_CHARS,
  renderMermaidSecurely,
  validateMermaidSource,
} from "./secure-mermaid-render";

const initializeMock = vi.hoisted(() => vi.fn());
const renderMock = vi.hoisted(() => vi.fn());

vi.mock("mermaid", () => ({
  default: {
    initialize: (...args: unknown[]) => initializeMock(...args),
    render: (...args: unknown[]) => renderMock(...args),
  },
}));

const SAFE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';

describe("secure Mermaid render policy", () => {
  beforeEach(() => {
    initializeMock.mockReset();
    renderMock.mockReset();
    renderMock.mockResolvedValue({ svg: SAFE_SVG });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["size", "A".repeat(MERMAID_SOURCE_MAX_CHARS + 1), "size"],
    [
      "configuration",
      "%%{init: { securityLevel: 'loose' }}%%\nflowchart LR\nA-->B",
      "configuration",
    ],
    ["prototype", "flowchart LR\n__proto__[x]", "prototype-pollution"],
    [
      "statements",
      Array.from(
        { length: MERMAID_MAX_STATEMENTS + 1 },
        (_, index) => `s${index}`,
      ).join("\n"),
      "statements",
    ],
    [
      "nodes",
      Array.from({ length: MERMAID_MAX_NODES + 1 }, (_, index) => `n${index}[x]`).join(
        "\n",
      ),
      "nodes",
    ],
    [
      "edges",
      Array.from(
        { length: Math.ceil((MERMAID_MAX_EDGES + 1) / 2) },
        (_, index) => `a${index}-->b${index}-->c${index}`,
      ).join("\n"),
      "edges",
    ],
    [
      "nesting",
      `flowchart LR\n${"(".repeat(MERMAID_MAX_NESTING + 1)}A${")".repeat(
        MERMAID_MAX_NESTING + 1,
      )}`,
      "nesting",
    ],
  ])("rejects %s abuse before Mermaid runs", async (_name, source, reason) => {
    expect(validateMermaidSource(source)).toEqual({ ok: false, reason });
    expect(await renderMermaidSecurely("test-reject", source, "default")).toBeNull();
    expect(initializeMock).not.toHaveBeenCalled();
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("resets deterministic strict config before and after every render", async () => {
    await expect(
      renderMermaidSecurely("preview-dark", "flowchart LR\nA-->B", "dark"),
    ).resolves.toEqual({ svg: SAFE_SVG });
    await expect(
      renderMermaidSecurely("export-default", "sequenceDiagram\nA->>B: hi", "default"),
    ).resolves.toEqual({ svg: SAFE_SVG });

    expect(initializeMock.mock.calls).toEqual([
      [{ startOnLoad: false, securityLevel: "strict", theme: "dark" }],
      [{ startOnLoad: false, securityLevel: "strict", theme: "default" }],
      [{ startOnLoad: false, securityLevel: "strict", theme: "default" }],
      [{ startOnLoad: false, securityLevel: "strict", theme: "default" }],
    ]);
    expect(renderMock).toHaveBeenCalledTimes(2);
  });

  it("quarantines a timed-out singleton until the underlying render settles", async () => {
    vi.useFakeTimers();
    let resolveRender: ((result: { svg: string }) => void) | undefined;
    renderMock.mockReturnValue(
      new Promise<{ svg: string }>((resolve) => {
        resolveRender = resolve;
      }),
    );

    const pending = renderMermaidSecurely("timeout", "flowchart LR\nA-->B", "default");
    await vi.advanceTimersByTimeAsync(MERMAID_RENDER_TIMEOUT_MS);
    await expect(pending).resolves.toBeNull();

    await expect(
      renderMermaidSecurely("while-quarantined", "flowchart LR\nA-->B", "dark"),
    ).resolves.toBeNull();
    expect(renderMock).toHaveBeenCalledTimes(1);

    resolveRender?.({ svg: SAFE_SVG });
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(initializeMock).toHaveBeenLastCalledWith({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "default",
    });

    renderMock.mockResolvedValue({ svg: SAFE_SVG });
    await expect(
      renderMermaidSecurely("after-quarantine", "flowchart LR\nA-->B", "default"),
    ).resolves.toEqual({ svg: SAFE_SVG });
    expect(renderMock).toHaveBeenCalledTimes(2);
  });
});
