import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ProblemsList } from "../diagnostics/ProblemsList";

const dispatchOutlineNavigate = vi.fn();
const applyAutofixMock = vi.fn((_diagnostic?: unknown) => true);
const discardDiagnostic = vi.fn();

vi.mock("../../application/shell/outline-navigation", () => ({
  dispatchOutlineNavigate: (...args: unknown[]) => dispatchOutlineNavigate(...args),
}));

vi.mock("../../application/editor/editor-autofix-bridge", () => ({
  applyDiagnosticAutofixViaActiveEditor: (diagnostic: unknown) =>
    applyAutofixMock(diagnostic),
}));

vi.mock("../../application/diagnostics/use-problems-diagnostics", () => ({
  useProblemsDiagnostics: () => ({
    diagnostics: [
      {
        id: "unclosed:code-fence:1",
        category: "unclosed",
        kind: "code-fence",
        severity: "error",
        code: "unclosed.code-fence",
        message: "Unclosed fenced code block",
        line: 1,
        fix: {
          id: "fix:unclosed:code-fence:1",
          mode: "autofix",
          title: "Close fenced code block",
          description: "Insert ``` at end of file",
          edits: [
            {
              range: {
                start: { line: 2, column: 1 },
                end: { line: 2, column: 1 },
              },
              newText: "```\n",
            },
          ],
        },
      },
      {
        id: "missing|./Gone.md|2",
        category: "link",
        kind: "missing",
        severity: "error",
        code: "link.missing",
        message: "Missing local target",
        href: "./Gone.md",
        line: 2,
      },
    ],
    status: "ready",
    error: null,
    problemCount: 2,
    scanNow: vi.fn(),
    discardDiagnostic,
  }),
}));

describe("Problems panel a11y (S2)", () => {
  beforeEach(async () => {
    await initI18n("en");
    dispatchOutlineNavigate.mockClear();
    applyAutofixMock.mockClear();
    discardDiagnostic.mockClear();
    applyAutofixMock.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  function renderPanel() {
    return render(
      <I18nextProvider i18n={i18n}>
        <ProblemsList />
      </I18nextProvider>,
    );
  }

  it("exposes a named list with navigation and Apply buttons without focus trap", async () => {
    const user = userEvent.setup();
    renderPanel();

    const list = screen.getByRole("list", { name: "Problems" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    const options = within(list).getAllByRole("button", { name: /Line [12]/ });
    expect(options.length).toBeGreaterThanOrEqual(2);

    const fenceButton = options.find((el) =>
      (el.getAttribute("aria-label") ?? "").includes("Unclosed fence"),
    );
    expect(fenceButton).toBeTruthy();
    expect(fenceButton!.getAttribute("aria-label")).toMatch(/Line 1/);

    const apply = screen.getByRole("button", {
      name: /Apply fix: Close fenced code block/,
    });
    expect(apply).toBeTruthy();

    apply.focus();
    expect(document.activeElement).toBe(apply);

    await user.tab();
    // Tab leaves Apply — focus must not be trapped inside the panel.
    expect(document.activeElement).not.toBe(apply);

    await user.click(fenceButton!);
    expect(dispatchOutlineNavigate).toHaveBeenCalledWith({ line: 1 });

    await user.keyboard("{Enter}");
    // Enter on focused button already navigated via click; ensure Apply remains activatable.
    apply.focus();
    await user.keyboard("{Enter}");
    expect(applyAutofixMock).toHaveBeenCalled();
  });
});
