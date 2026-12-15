import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ProblemsList } from "./ProblemsList";

const dispatchOutlineNavigate = vi.fn();
const applyAutofixMock = vi.fn((_diagnostic?: unknown) => true);
const discardDiagnostic = vi.fn();
const scanNow = vi.fn();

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
        id: "structure:trailing-whitespace:4",
        category: "structure",
        kind: "trailing-whitespace",
        severity: "warning",
        code: "structure.trailing-whitespace",
        message: "Trailing whitespace",
        line: 4,
        fix: {
          id: "fix:structure:trailing-whitespace:4",
          mode: "suggest",
          title: "Trim trailing whitespace",
          description: "Remove spaces/tabs at end of line.",
          edits: [
            {
              range: {
                start: { line: 4, column: 6 },
                end: { line: 4, column: 9 },
              },
              newText: "",
            },
          ],
        },
      },
      {
        id: "structure:duplicate-heading:3",
        category: "structure",
        kind: "duplicate-heading",
        severity: "warning",
        code: "structure.duplicate-heading",
        message: "Duplicate heading text",
        line: 3,
        fix: {
          id: "fix:structure:duplicate-heading:3",
          mode: "suggest",
          title: "Rename duplicate heading",
          description: "Duplicate heading text may produce colliding anchors.",
          edits: [],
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
    problemCount: 4,
    scanNow,
    discardDiagnostic,
  }),
}));

async function renderList() {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <ProblemsList />
    </I18nextProvider>,
  );
}

describe("ProblemsList", () => {
  beforeEach(() => {
    dispatchOutlineNavigate.mockClear();
    applyAutofixMock.mockClear();
    discardDiagnostic.mockClear();
    scanNow.mockClear();
    applyAutofixMock.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it("lists merged diagnostics and navigates on row activate", async () => {
    const user = userEvent.setup();
    await renderList();

    expect(screen.getByRole("list", { name: "Problems" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Gone\.md/ }));
    expect(dispatchOutlineNavigate).toHaveBeenCalledWith({ line: 2 });
  });

  it("Apply runs autofix bridge and discards the diagnostic", async () => {
    const user = userEvent.setup();
    await renderList();

    await user.click(screen.getByTestId("problem-apply-unclosed:code-fence:1"));
    expect(applyAutofixMock).toHaveBeenCalledTimes(1);
    expect(discardDiagnostic).toHaveBeenCalledWith("unclosed:code-fence:1");
  });

  it("shows Apply for suggest rows with edits and guidance for empty-edit suggests", async () => {
    await renderList();

    expect(
      screen.getByTestId("problem-apply-structure:trailing-whitespace:4"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("problem-suggest-structure:trailing-whitespace:4"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("problem-suggest-structure:duplicate-heading:3"),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("problem-apply-structure:duplicate-heading:3"),
    ).toBeNull();
  });

  it("Apply on trailing-whitespace suggest uses bridge and discards", async () => {
    const user = userEvent.setup();
    await renderList();

    await user.click(
      screen.getByTestId("problem-apply-structure:trailing-whitespace:4"),
    );
    expect(applyAutofixMock).toHaveBeenCalledTimes(1);
    expect(discardDiagnostic).toHaveBeenCalledWith("structure:trailing-whitespace:4");
  });

  it("announces non-blocking feedback when Apply fails", async () => {
    const user = userEvent.setup();
    applyAutofixMock.mockReturnValue(false);
    await renderList();

    await user.click(screen.getByTestId("problem-apply-unclosed:code-fence:1"));
    expect(discardDiagnostic).not.toHaveBeenCalled();
    expect(screen.getByTestId("problems-apply-feedback").textContent).toMatch(
      /Could not apply fix/,
    );
    expect(screen.getByTestId("problem-apply-unclosed:code-fence:1")).toBeDisabled();
  });
});
