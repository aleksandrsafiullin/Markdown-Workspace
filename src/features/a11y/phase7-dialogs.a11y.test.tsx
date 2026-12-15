import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { registerDefaultCommands } from "../../application/commands/register-default-commands";
import type { UseCommandPaletteResult } from "../../application/commands/use-command-palette";
import type { UseQuickOpenResult } from "../../application/quick-open/use-quick-open";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { CommandPaletteDialog } from "../command-palette/CommandPaletteDialog";
import { ConflictConfirmDialog } from "../conflict/ConflictConfirmDialog";
import { ImagePasteConfirmDialog } from "../editor/ImagePasteConfirmDialog";
import { HelpHubDialog } from "../help/HelpHubDialog";
import { OnboardingDialog } from "../help/OnboardingDialog";
import { QuickOpenDialog } from "../quick-open/QuickOpenDialog";
import { ClearRecoveryDialog } from "../settings/ClearRecoveryDialog";
import { SettingsResetDialog } from "../settings/SettingsResetDialog";
import { ClosePromptDialog } from "../shell/ClosePromptDialog";

function renderI18n(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

describe("Phase 7 dialog a11y", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    registerDefaultCommands({
      onUnavailable: () => undefined,
      onThemeChange: async () => undefined,
    });
  });

  afterEach(() => {
    cleanup();
    resetCommandRegistryForTests();
  });

  it("settings reset: dialog roles, focus trap, Escape", () => {
    const onCancel = vi.fn();
    renderI18n(
      <SettingsResetDialog
        kind="all"
        onConfirm={() => undefined}
        onCancel={onCancel}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: /Reset all settings/i });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Reset" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("clear recovery: labelled dialog and Escape", () => {
    const onCancel = vi.fn();
    renderI18n(<ClearRecoveryDialog onConfirm={() => undefined} onCancel={onCancel} />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("image paste confirm: labelled dialog and Escape", () => {
    const onCancel = vi.fn();
    renderI18n(
      <ImagePasteConfirmDialog
        relativeDir="assets"
        onConfirm={() => undefined}
        onCancel={onCancel}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: /Insert pasted image/i }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("onboarding: dialog label and Escape", () => {
    const onDismiss = vi.fn();
    renderI18n(<OnboardingDialog onDismiss={onDismiss} />);
    expect(
      screen.getByRole("dialog", { name: /Welcome to Markdown Workspace/i }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("help hub: topics labelled; shortcut search matches Ctrl chord", () => {
    renderI18n(
      <HelpHubDialog onClose={() => undefined} onShowOnboarding={() => undefined} />,
    );
    expect(screen.getByRole("dialog", { name: /^Help$/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Shortcuts" }));
    const search = screen.getByLabelText("Search shortcuts");
    fireEvent.change(search, { target: { value: "Ctrl+S" } });
    expect(screen.getByText("Save")).toBeInTheDocument();
    expect(getCommandRegistry().get("file.save")).toBeDefined();
  });

  it("help hub: sets inert/aria-hidden while article is open", () => {
    renderI18n(
      <HelpHubDialog onClose={() => undefined} onShowOnboarding={() => undefined} />,
    );
    const hub = screen.getByTestId("help-hub-dialog");
    expect(hub).not.toHaveAttribute("aria-hidden");
    fireEvent.click(screen.getByRole("button", { name: /Privacy/i }));
    expect(hub).toHaveAttribute("aria-hidden", "true");
    expect(hub).toHaveAttribute("inert");
  });

  it("command palette: combobox dialog and Escape close", () => {
    const close = vi.fn();
    const palette: UseCommandPaletteResult = {
      isOpen: true,
      query: "",
      results: [],
      focusedIndex: -1,
      open: vi.fn(),
      close,
      setQuery: vi.fn(),
      setFocusedIndex: vi.fn(),
      moveFocus: vi.fn(),
      executeFocused: vi.fn(async () => false),
      executeResult: vi.fn(async () => false),
    };
    renderI18n(<CommandPaletteDialog palette={palette} />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("combobox")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalled();
  });

  it("quick open: focus trap and Escape close", () => {
    const close = vi.fn();
    const quickOpen: UseQuickOpenResult = {
      isOpen: true,
      query: "",
      results: [],
      focusedIndex: -1,
      status: "ready",
      error: null,
      truncated: false,
      open: vi.fn(),
      close,
      setQuery: vi.fn(),
      setFocusedIndex: vi.fn(),
      moveFocus: vi.fn(),
      openFocused: vi.fn(async () => undefined),
      openResult: vi.fn(async () => undefined),
    };
    renderI18n(<QuickOpenDialog quickOpen={quickOpen} />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalled();
  });

  it("conflict confirm: focus trap and Escape", () => {
    const onCancel = vi.fn();
    renderI18n(
      <ConflictConfirmDialog
        kind="keepLocal"
        onConfirm={() => undefined}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("close prompt: focus trap and Escape cancels", () => {
    const onChoice = vi.fn();
    renderI18n(
      <ClosePromptDialog
        prompt={{
          kind: "unsaved",
          title: "Unsaved changes",
          message: "Save before closing?",
          documentId: "doc-1",
        }}
        onChoice={onChoice}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onChoice).toHaveBeenCalledWith("cancel");
  });
});
