import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UseCommandPaletteResult } from "../../application/commands/use-command-palette";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { CommandPaletteDialog } from "./CommandPaletteDialog";

function createPaletteState(
  overrides: Partial<UseCommandPaletteResult> = {},
): UseCommandPaletteResult {
  return {
    isOpen: true,
    query: "",
    results: [
      {
        entry: {
          id: "file.save",
          label: "Save",
          category: "file",
          shortcuts: ["Mod+S"],
          enabled: true,
        },
        score: 10,
      },
      {
        entry: {
          id: "edit.find",
          label: "Find",
          category: "edit",
          shortcuts: ["Mod+F"],
          enabled: false,
          disabledReason: "Coming in a later update",
        },
        score: 5,
      },
    ],
    focusedIndex: 0,
    open: vi.fn(),
    close: vi.fn(),
    setQuery: vi.fn(),
    setFocusedIndex: vi.fn(),
    moveFocus: vi.fn(),
    executeFocused: vi.fn().mockResolvedValue(true),
    executeResult: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

function renderDialog(palette: UseCommandPaletteResult) {
  return render(
    <I18nextProvider i18n={i18n}>
      <CommandPaletteDialog palette={palette} />
    </I18nextProvider>,
  );
}

describe("CommandPaletteDialog", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("does not render when closed", () => {
    renderDialog(createPaletteState({ isOpen: false }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Escape", () => {
    const palette = createPaletteState();
    renderDialog(palette);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(palette.close).toHaveBeenCalled();
  });

  it("executes focused command on Enter", () => {
    const palette = createPaletteState();
    renderDialog(palette);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(palette.executeFocused).toHaveBeenCalled();
  });

  it("moves focus with arrow keys", () => {
    const palette = createPaletteState();
    renderDialog(palette);
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(palette.moveFocus).toHaveBeenCalledWith(1);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(palette.moveFocus).toHaveBeenCalledWith(-1);
  });

  it("shows disabled reason for disabled commands", () => {
    renderDialog(createPaletteState());
    expect(screen.getByText("Coming in a later update")).toBeInTheDocument();
    const findOption = screen.getByRole("option", { name: /Find/i });
    expect(findOption).toHaveAttribute("aria-disabled", "true");
    expect(findOption).toHaveAttribute("tabIndex", "-1");
  });

  it("keeps option buttons out of Tab order so combobox retains focus", () => {
    renderDialog(createPaletteState());
    const input = screen.getByRole("combobox");
    input.focus();
    expect(input).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(input).toHaveFocus();
  });
});
