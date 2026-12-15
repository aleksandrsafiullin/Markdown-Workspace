import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { registerDefaultCommands } from "../../application/commands/register-default-commands";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { HelpHubDialog } from "./HelpHubDialog";

describe("HelpHubDialog", () => {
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

  it("lists topics and opens shortcuts search", () => {
    const onClose = vi.fn();
    const onShowOnboarding = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <HelpHubDialog onClose={onClose} onShowOnboarding={onShowOnboarding} />
      </I18nextProvider>,
    );

    expect(screen.getByTestId("help-hub-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Shortcuts" }));
    const search = screen.getByLabelText("Search shortcuts");
    expect(search).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "Save" } });
    expect(screen.getByText("Save")).toBeInTheDocument();
    expect(getCommandRegistry().get("file.save")).toBeDefined();
  });

  it("requests onboarding from getting started topic", () => {
    const onClose = vi.fn();
    const onShowOnboarding = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <HelpHubDialog onClose={onClose} onShowOnboarding={onShowOnboarding} />
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Getting started" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onShowOnboarding).toHaveBeenCalledTimes(1);
  });

  it("opens privacy article dialog", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <HelpHubDialog onClose={() => undefined} onShowOnboarding={() => undefined} />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Privacy" }));
    expect(screen.getByTestId("help-article-dialog")).toBeInTheDocument();
  });
});
