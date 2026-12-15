import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { settingsStore } from "../../infrastructure/persistence/settings-store";
import { SettingsDetail } from "../settings/SettingsDetail";
import type { SettingsCategoryId } from "../../application/settings/apply-settings-patch";

vi.mock("../../infrastructure/tauri/recovery-adapter", () => ({
  recoveryAdapter: {
    clearAll: vi.fn(),
  },
}));

describe("Settings detail a11y (SETTIPS)", () => {
  beforeEach(async () => {
    await initI18n("en");
    vi.spyOn(settingsStore, "save").mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function renderSettings(category: SettingsCategoryId = "editor") {
    return render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <SettingsDetail category={category} />
        </AppProviders>
      </I18nextProvider>,
    );
  }

  it("shows the help popup when the ? trigger receives keyboard focus", async () => {
    const user = userEvent.setup();
    await renderSettings("editor");
    const help = screen.getByRole("button", { name: "About: Line wrapping" });
    const checkbox = screen.getByLabelText("Line wrapping");
    checkbox.focus();
    expect(
      help.closest(".ui-tooltip")?.querySelector(".ui-tooltip__content--help"),
    ).toBeNull();

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(help);

    const popup = help
      .closest(".ui-tooltip")
      ?.querySelector(".ui-tooltip__content--help");
    expect(popup).toBeInstanceOf(HTMLElement);
    expect(popup).toHaveClass("ui-tooltip__content");
    expect(popup).toHaveClass("ui-tooltip__content--help");
    expect(popup).toHaveAttribute("role", "tooltip");
    expect(popup).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps the control aria-describedby id in the tree while the tip is closed", async () => {
    await renderSettings("editor");
    const checkbox = screen.getByLabelText("Line wrapping");
    const describedBy = checkbox.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const description = document.getElementById(describedBy!);
    expect(description).toBeTruthy();
    expect(description).toHaveTextContent(/Wrap long lines in the editor/);
    expect(
      screen
        .getByRole("button", { name: "About: Line wrapping" })
        .closest(".ui-tooltip")
        ?.querySelector(".ui-tooltip__content--help"),
    ).toBeNull();
  });

  it("keeps the help trigger outside the setting label", async () => {
    await renderSettings("editor");
    const help = screen.getByRole("button", { name: "About: Line wrapping" });
    expect(help.closest("label")).toBeNull();
  });
});
