import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { HtmlExportDialog } from "./HtmlExportDialog";

describe("HtmlExportDialog", () => {
  it("exposes Portable / Linked / Omit labels and submits options", async () => {
    await initI18n("en");
    const onExport = vi.fn();
    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={i18n}>
        <HtmlExportDialog
          markdown="# Title"
          displayName="note.md"
          theme="reading"
          showFrontMatter
          hasValidCustomCss={false}
          onExport={onExport}
          onCancel={() => undefined}
        />
      </I18nextProvider>,
    );
    expect(screen.getByTestId("html-export-dialog")).toBeInTheDocument();
    expect(screen.getByText("Portable")).toBeInTheDocument();
    expect(screen.getByText("Linked")).toBeInTheDocument();
    expect(screen.getByText("Omit")).toBeInTheDocument();
    await user.click(screen.getByText("Linked"));
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(onExport).toHaveBeenCalledWith(
      expect.objectContaining({ assetMode: "linked", title: "Title" }),
    );
  });
});
