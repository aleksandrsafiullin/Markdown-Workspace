import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { processMarkdown } from "./pipeline/markdown-pipeline";
import type { PreviewContextValue } from "./preview-context";
import { renderHastToReact } from "./render-hast";

const mermaidSources: string[] = [];

vi.mock("./components/MermaidBlock", () => ({
  MermaidBlock: ({ source }: { readonly source: string }) => {
    mermaidSources.push(source);
    return (
      <div data-testid="mermaid-block-mock" data-source-len={String(source.length)}>
        {source}
      </div>
    );
  },
}));

const previewContext: PreviewContextValue = {
  documentId: null,
  documentPath: null,
  markdown: "",
  remoteImagePolicy: "allow",
  remoteImageAllowlistRevision: 0,
  onOpenMarkdown: () => undefined,
  onNavigateAnchor: () => undefined,
};

async function renderMarkdown(markdown: string) {
  const result = await processMarkdown(markdown, { showFrontMatter: true });
  return render(
    <I18nextProvider i18n={i18n}>
      <div className="preview-document">
        {renderHastToReact(result.hast, previewContext)}
      </div>
    </I18nextProvider>,
  );
}

describe("renderHastToReact passNode wiring", () => {
  beforeAll(async () => {
    await initI18n("en");
  });

  beforeEach(() => {
    mermaidSources.length = 0;
  });

  afterEach(() => {
    cleanup();
  });

  it("renders fenced python/json/typescript as CodeBlock chrome, not bare pre", async () => {
    const markdown = [
      "```python",
      "print(1)",
      "```",
      "",
      "```json",
      '{"a":1}',
      "```",
      "",
      "```typescript",
      " cons x: number = 1",
      "```",
    ].join("\n");

    const { container } = await renderMarkdown(markdown);

    await waitFor(() => {
      expect(container.querySelectorAll(".code-block")).toHaveLength(3);
    });

    const langs = [...container.querySelectorAll(".code-block__lang")].map(
      (el) => el.textContent,
    );
    expect(langs).toEqual(["python", "json", "typescript"]);

    // Without passNode, handlers fall back to raw <pre> and skip CodeBlock.
    expect(container.querySelectorAll(".preview-document > pre")).toHaveLength(0);
    expect(
      container.querySelectorAll(".code-block__fallback, .code-block__highlight")
        .length,
    ).toBe(3);
  });

  it("renders fenced mermaid as MermaidBlock with non-empty source", async () => {
    const diagram = "flowchart LR\n  A-->B";
    const markdown = ["```mermaid", diagram, "```"].join("\n");

    await renderMarkdown(markdown);

    await waitFor(() => {
      expect(screen.getByTestId("mermaid-block-mock")).toBeTruthy();
    });

    expect(mermaidSources).toHaveLength(1);
    expect(mermaidSources[0]).toContain("flowchart LR");
    expect(mermaidSources[0]).toContain("A-->B");
    expect(mermaidSources[0]!.trim().length).toBeGreaterThan(0);
  });

  it("leaves pre without a code child as raw pre", () => {
    const hast = {
      type: "root" as const,
      children: [
        {
          type: "element" as const,
          tagName: "pre",
          properties: {},
          children: [{ type: "text" as const, value: "plain pre text" }],
        },
      ],
    };

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <div className="preview-document">
          {renderHastToReact(hast, previewContext)}
        </div>
      </I18nextProvider>,
    );

    expect(container.querySelector(".code-block")).toBeNull();
    expect(container.querySelector(".preview-document > pre")?.textContent).toBe(
      "plain pre text",
    );
  });
});
