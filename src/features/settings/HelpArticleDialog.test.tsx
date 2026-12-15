import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { HelpArticleDialog } from "./HelpArticleDialog";

describe("HelpArticleDialog locale articles", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("renders EN privacy markdown when locale is en", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <HelpArticleDialog articleId="privacy" onClose={vi.fn()} />
      </I18nextProvider>,
    );

    expect(screen.getByTestId("help-article-dialog")).toHaveAttribute(
      "data-article-locale",
      "en",
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Privacy" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/local-first and private by default/i)).toBeInTheDocument();
  });

  it("renders EN data-safety markdown when locale is en", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <HelpArticleDialog articleId="data-safety" onClose={vi.fn()} />
      </I18nextProvider>,
    );

    expect(screen.getByTestId("help-article-dialog")).toHaveAttribute(
      "data-article-locale",
      "en",
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Data Safety and Recovery" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/treats your files as sacred/i)).toBeInTheDocument();
  });

  it("renders RU privacy markdown when locale is ru", async () => {
    await initI18n("ru");
    render(
      <I18nextProvider i18n={i18n}>
        <HelpArticleDialog articleId="privacy" onClose={vi.fn()} />
      </I18nextProvider>,
    );

    expect(screen.getByTestId("help-article-dialog")).toHaveAttribute(
      "data-article-locale",
      "ru",
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Конфиденциальность" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/продукт без обязательной сети/i)).toBeInTheDocument();
    expect(screen.getByText(/Аккаунт не нужен/i)).toBeInTheDocument();
  });

  it("renders RU data-safety markdown when locale is ru", async () => {
    await initI18n("ru");
    render(
      <I18nextProvider i18n={i18n}>
        <HelpArticleDialog articleId="data-safety" onClose={vi.fn()} />
      </I18nextProvider>,
    );

    expect(screen.getByTestId("help-article-dialog")).toHaveAttribute(
      "data-article-locale",
      "ru",
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Безопасность данных и восстановление",
        }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText(/считает ваши файлы неприкосновенными/i),
    ).toBeInTheDocument();
  });
});
