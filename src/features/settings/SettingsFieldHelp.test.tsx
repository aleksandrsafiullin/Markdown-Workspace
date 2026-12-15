import { cleanup, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { i18n, initI18n } from "../../infrastructure/localization/init-i18n";
import { SettingsFieldHelp } from "./SettingsFieldHelp";

describe("SettingsFieldHelp", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("names the trigger from the field label and keeps a persistent description id", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SettingsFieldHelp
          helpId="line-wrapping-help"
          helpText="Wrap long lines in the editor. On by default."
          label="Line wrapping"
        />
      </I18nextProvider>,
    );

    const button = screen.getByRole("button", { name: "About: Line wrapping" });
    expect(button).not.toHaveAttribute("tabIndex");
    expect(button.closest("label")).toBeNull();
    expect(document.getElementById("line-wrapping-help")).toHaveTextContent(
      "Wrap long lines in the editor. On by default.",
    );
  });
});
