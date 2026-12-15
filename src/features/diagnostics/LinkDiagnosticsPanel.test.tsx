import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { DIAGNOSTICS_FOCUS_EVENT, LinkDiagnosticsPanel } from "./LinkDiagnosticsPanel";

const dispatchOutlineNavigate = vi.fn();
const scanNow = vi.fn();

vi.mock("../../application/shell/outline-navigation", () => ({
  dispatchOutlineNavigate: (...args: unknown[]) => dispatchOutlineNavigate(...args),
}));

vi.mock("../../application/diagnostics/use-link-diagnostics", () => ({
  useLinkDiagnostics: () => ({
    diagnostics: [
      {
        id: "missing|./Gone.md|2",
        category: "link",
        kind: "missing",
        severity: "error",
        code: "link.missing",
        message: "Missing local target",
        href: "./Gone.md",
        resolvedPath: "/workspace/Gone.md",
        line: 2,
        linkType: "document",
      },
    ],
    status: "ready",
    error: null,
    brokenCount: 1,
    scanNow,
  }),
}));

async function renderPanel() {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <LinkDiagnosticsPanel />
    </I18nextProvider>,
  );
}

describe("LinkDiagnosticsPanel", () => {
  beforeEach(() => {
    dispatchOutlineNavigate.mockClear();
    scanNow.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("lists diagnostics and navigates to source line on activate", async () => {
    const user = userEvent.setup();
    await renderPanel();

    expect(screen.getByRole("listbox", { name: "Link diagnostics" })).toBeTruthy();
    await user.click(screen.getByRole("option", { name: /Gone\.md/ }));

    expect(dispatchOutlineNavigate).toHaveBeenCalledWith({ line: 2 });
  });

  it("focuses the panel on diagnostics-focus events", async () => {
    await renderPanel();
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    expect(focusSpy).toHaveBeenCalled();
    focusSpy.mockRestore();
  });
});
