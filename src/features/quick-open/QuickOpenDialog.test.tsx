import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UseQuickOpenResult } from "../../application/quick-open/use-quick-open";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { QuickOpenDialog } from "./QuickOpenDialog";

function createQuickOpenState(
  overrides: Partial<UseQuickOpenResult> = {},
): UseQuickOpenResult {
  return {
    isOpen: true,
    query: "",
    status: "ready",
    results: [
      {
        entry: {
          path: "/ws/readme.md",
          fileName: "readme.md",
          rootRelativePath: "readme.md",
          rootId: "root-1",
        },
        score: 10,
        label: "readme.md",
        detail: "readme.md",
      },
    ],
    truncated: false,
    error: null,
    focusedIndex: 0,
    open: vi.fn(),
    close: vi.fn(),
    setQuery: vi.fn(),
    setFocusedIndex: vi.fn(),
    moveFocus: vi.fn(),
    openFocused: vi.fn().mockResolvedValue(undefined),
    openResult: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderDialog(quickOpen: UseQuickOpenResult) {
  return render(
    <I18nextProvider i18n={i18n}>
      <QuickOpenDialog quickOpen={quickOpen} />
    </I18nextProvider>,
  );
}

describe("QuickOpenDialog", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("does not render when closed", () => {
    renderDialog(createQuickOpenState({ isOpen: false }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Escape", () => {
    const quickOpen = createQuickOpenState();
    renderDialog(quickOpen);
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(quickOpen.close).toHaveBeenCalled();
  });

  it("opens focused result on Enter", () => {
    const quickOpen = createQuickOpenState();
    renderDialog(quickOpen);
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(quickOpen.openFocused).toHaveBeenCalled();
  });
});
