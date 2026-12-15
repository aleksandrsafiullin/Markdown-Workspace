import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { HistoryToolbar } from "./HistoryToolbar";

describe("HistoryToolbar", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    const registry = getCommandRegistry();
    registry.register({
      id: COMMAND_IDS.EDIT_UNDO,
      label: "Undo",
      category: "edit",
      shortcuts: ["Mod+Z"],
      enabled: true,
      handler: vi.fn(),
    });
    registry.register({
      id: COMMAND_IDS.EDIT_REDO,
      label: "Redo",
      category: "edit",
      shortcuts: ["Mod+Shift+Z"],
      enabled: true,
      handler: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    resetCommandRegistryForTests();
  });

  it("renders undo/redo and routes clicks through registry.execute", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");

    render(
      <I18nextProvider i18n={i18n}>
        <HistoryToolbar />
      </I18nextProvider>,
    );

    const group = screen.getByRole("group", { name: "History" });
    expect(group).toHaveClass("toolbar__history");
    const undo = screen.getByRole("button", { name: /^Undo/i });
    const redo = screen.getByRole("button", { name: /^Redo/i });
    expect(undo).toHaveAttribute("aria-label", "Undo (Ctrl+Z)");
    expect(redo).toHaveAttribute("aria-label", "Redo (Ctrl+Shift+Z)");

    fireEvent.click(undo);
    fireEvent.click(redo);
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.EDIT_UNDO);
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.EDIT_REDO);
  });

  it("disables buttons from registry.isEnabled", () => {
    const registry = getCommandRegistry();
    registry.setDisabled(COMMAND_IDS.EDIT_UNDO, "Nothing to undo");
    registry.setDisabled(COMMAND_IDS.EDIT_REDO, "Nothing to redo");

    render(
      <I18nextProvider i18n={i18n}>
        <HistoryToolbar />
      </I18nextProvider>,
    );

    expect(screen.getByRole("button", { name: /^Undo/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Redo/i })).toBeDisabled();
  });
});
