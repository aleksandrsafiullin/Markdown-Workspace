import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../../infrastructure/localization/init-i18n";
import { CodeBlock, resetCodeBlockHighlighterForTests } from "./CodeBlock";

describe("CodeBlock", () => {
  beforeAll(async () => {
    await initI18n("en");
  });

  beforeEach(() => {
    resetCodeBlockHighlighterForTests();
    document.documentElement.dataset.theme = "light";
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("lazy-loads python and keeps chrome while highlighting", async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <CodeBlock code={"def hi():\n  return 1"} language="python" />
      </I18nextProvider>,
    );

    expect(container.querySelector(".code-block")).toBeTruthy();
    expect(container.querySelector(".code-block__lang")?.textContent).toBe("python");
    expect(container.querySelector(".code-block__copy")).toBeTruthy();

    await waitFor(() => {
      expect(container.querySelector(".code-block__highlight")).toBeTruthy();
    });

    const html = container.querySelector(".code-block__highlight")?.innerHTML ?? "";
    expect(html).toContain("<pre");
    expect(html).toContain("def");
  });

  it("shows copied confirmation after successful clipboard write", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: { writeText },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <CodeBlock code="const x = 1;" language="typescript" />
      </I18nextProvider>,
    );

    const button = screen.getByTestId("code-block-copy");
    expect(button).toHaveTextContent("Copy");

    await userEvent.click(button);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("const x = 1;");
      expect(button).toHaveTextContent("Copied");
      expect(button).toHaveClass("code-block__copy--copied");
    });
  });

  it("keeps Copy label when clipboard write fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: { writeText },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <CodeBlock code="fail" language="text" />
      </I18nextProvider>,
    );

    const button = screen.getByTestId("code-block-copy");
    await userEvent.click(button);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
    expect(button).toHaveTextContent("Copy");
    expect(button).not.toHaveClass("code-block__copy--copied");
  });

  it("re-highlights when data-theme flips", async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <CodeBlock code="const x = 1;" language="typescript" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector(".code-block__highlight")).toBeTruthy();
    });
    const lightHtml =
      container.querySelector(".code-block__highlight")?.innerHTML ?? "";

    document.documentElement.dataset.theme = "dark";

    await waitFor(() => {
      const darkHtml =
        container.querySelector(".code-block__highlight")?.innerHTML ?? "";
      expect(darkHtml).not.toBe(lightHtml);
      expect(darkHtml.length).toBeGreaterThan(0);
    });
  });

  it("keeps chrome when language is unknown (fallback highlight)", async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <CodeBlock code="zzz" language="not-a-real-lang-xyz" />
      </I18nextProvider>,
    );

    expect(container.querySelector(".code-block__lang")?.textContent).toBe(
      "not-a-real-lang-xyz",
    );

    await waitFor(() => {
      const body = container.querySelector(
        ".code-block__highlight, .code-block__fallback",
      );
      expect(body?.textContent).toContain("zzz");
    });
  });

  it("escapes poisoned markup in highlighted output", async () => {
    const poisoned = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <CodeBlock code={poisoned} language="text" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector(".code-block__highlight")).toBeTruthy();
    });

    const highlight = container.querySelector(".code-block__highlight");
    expect(highlight?.querySelector("script")).toBeNull();
    expect(highlight?.querySelector("img")).toBeNull();
    expect(highlight?.textContent).toContain("<script>");
    expect(highlight?.innerHTML).toContain("&lt;script&gt;");
  });
});
