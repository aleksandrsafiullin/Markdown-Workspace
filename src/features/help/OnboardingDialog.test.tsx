import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { OnboardingDialog } from "./OnboardingDialog";

describe("OnboardingDialog", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("walks steps and dismisses on done", () => {
    const onDismiss = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <OnboardingDialog onDismiss={onDismiss} />
      </I18nextProvider>,
    );

    expect(screen.getByText("Step 1 of 5")).toBeInTheDocument();
    expect(screen.getByText("Open a Markdown file")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Step 2 of 5")).toBeInTheDocument();
    expect(screen.getByText("Choose a pane layout")).toBeInTheDocument();

    for (let i = 0; i < 3; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    }
    expect(screen.getByText("Step 5 of 5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", () => {
    const onDismiss = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <OnboardingDialog onDismiss={onDismiss} />
      </I18nextProvider>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
