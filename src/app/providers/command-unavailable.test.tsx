import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProviders } from "./AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";

describe("command-unavailable toast", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("shows registry disabledReason as-is without unavailable wrapping", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <div />
        </AppProviders>
      </I18nextProvider>,
    );

    window.dispatchEvent(
      new CustomEvent("command-unavailable", { detail: "No active document" }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("No active document");
    });
    expect(screen.getByRole("status").textContent).not.toMatch(/is not yet available/);
  });
});
