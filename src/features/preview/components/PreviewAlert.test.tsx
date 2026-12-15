import { cleanup, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { initI18n, i18n } from "../../../infrastructure/localization/init-i18n";
import { ALERT_KINDS, PreviewAlert } from "./PreviewAlert";

describe("PreviewAlert", () => {
  beforeAll(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it.each(ALERT_KINDS)("renders %s chrome with EN title and body", (kind) => {
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewAlert kind={kind}>
          <p>Alert body for {kind}</p>
        </PreviewAlert>
      </I18nextProvider>,
    );

    const alert = screen.getByRole("note");
    expect(alert).toHaveClass("preview-alert", `preview-alert--${kind}`);
    expect(alert).toHaveAttribute("data-alert-kind", kind);
    expect(alert.querySelector(".preview-alert__icon-svg")).toBeTruthy();
    expect(alert.querySelector(".preview-alert__title")?.textContent).toMatch(
      /^(Note|Tip|Important|Warning|Caution)$/,
    );
    expect(screen.getByText(`Alert body for ${kind}`)).toBeInTheDocument();
  });

  it("uses Russian titles when locale is ru", async () => {
    await i18n.changeLanguage("ru");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewAlert kind="warning">
          <p>тело</p>
        </PreviewAlert>
      </I18nextProvider>,
    );

    expect(screen.getByRole("note").getAttribute("aria-label")).toBe("Предупреждение");
    expect(screen.getByText("Предупреждение")).toBeInTheDocument();
    await i18n.changeLanguage("en");
  });
});
