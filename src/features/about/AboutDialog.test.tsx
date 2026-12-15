import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { SETTINGS_FOCUS_EVENT } from "../../application/shell/settings-focus";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { getFocusableElements } from "../../components/a11y/focus-trap";
import { AboutDialog } from "./AboutDialog";

const fetchBuildMetadata = vi.fn();
const showNotification = vi.fn();
const openExternalUrl = vi.fn();
const runUpdaterCheck = vi.fn();
const runUpdaterInstallAndRestart = vi.fn();

vi.mock("../../infrastructure/tauri/build-metadata-adapter", () => ({
  BuildMetadataUnavailableError: class BuildMetadataUnavailableError extends Error {
    messageKey = "about.desktopOnly";
  },
  fetchBuildMetadata: (...args: unknown[]) => fetchBuildMetadata(...args),
}));

vi.mock("../../application/updates/run-updater", () => ({
  runUpdaterCheck: (...args: unknown[]) => runUpdaterCheck(...args),
  runUpdaterInstallAndRestart: (...args: unknown[]) =>
    runUpdaterInstallAndRestart(...args),
}));

vi.mock("../../infrastructure/tauri/link-adapter", () => ({
  openExternalUrl: (...args: unknown[]) => openExternalUrl(...args),
}));

vi.mock("../../app/providers/AppProviders", () => ({
  useAppContext: () => ({
    settings: DEFAULT_APP_SETTINGS_V1,
    notifications: {
      show: showNotification,
      dismiss: () => undefined,
      clear: () => undefined,
    },
  }),
}));

const meta = {
  version: "0.1.0-beta.1",
  gitCommit: "abcdef012345",
  buildTimeUtc: "2026-08-01T02:28:00Z",
  targetTriple: "aarch64-apple-darwin",
  updateChannel: "dev",
};

describe("AboutDialog", () => {
  beforeEach(async () => {
    await initI18n("en");
    fetchBuildMetadata.mockReset();
    showNotification.mockReset();
    openExternalUrl.mockReset();
    openExternalUrl.mockResolvedValue(undefined);
    runUpdaterCheck.mockReset();
    runUpdaterInstallAndRestart.mockReset();
    fetchBuildMetadata.mockResolvedValue(meta);
    runUpdaterCheck.mockResolvedValue({ kind: "up_to_date" });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders metadata from mock DTO", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={() => undefined} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument();
    });
    expect(screen.getByText("abcdef012345")).toBeInTheDocument();
    expect(screen.getByText("aarch64-apple-darwin")).toBeInTheDocument();
    expect(screen.getByText("dev")).toBeInTheDocument();
    expect(screen.getByText(/Copyright 2026 Aleksandr Safiullin/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Open-source components used by Markdown Workspace/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Application" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "About the author" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Professional background" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Aleksandr Safiullin")).toBeInTheDocument();
    expect(screen.getByText(/developer of Markdown Workspace/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "GitHub" })).not.toHaveAttribute("href");
    expect(screen.getByRole("button", { name: "GitHub" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "LinkedIn" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Website" })).toBeInTheDocument();
    expect(openExternalUrl).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Third-party notices/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Check for updates/i })).toBeEnabled();
    expect(screen.getByText(/Not checked yet/i)).toBeInTheDocument();
  });

  it("opens an author-focused dialog without loading application metadata", () => {
    fetchBuildMetadata.mockClear();
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog mode="author" onClose={() => undefined} />
      </I18nextProvider>,
    );

    expect(screen.getByRole("dialog", { name: "About me" })).toBeInTheDocument();
    expect(screen.getByTestId("about-author-content")).toBeInTheDocument();
    expect(screen.getByText("Aleksandr Safiullin")).toBeInTheDocument();
    expect(screen.getByText(/developer of Markdown Workspace/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Let's connect" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "My iPhone apps" })).toBeInTheDocument();
    expect(screen.getByText(/Have feedback or an idea/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Travel & Residency Tracker/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /GrindPay: Salary & Expenses/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        /Professional background|Selected experience|Alvarez & Marsal|EBITDA|Consultant/,
      ),
    ).not.toBeInTheDocument();
    expect(openExternalUrl).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("heading", { name: "About the author" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Markdown Workspace")).not.toBeInTheDocument();
    expect(fetchBuildMetadata).not.toHaveBeenCalled();
  });

  it("explains manual beta updates without offering the stable feed", async () => {
    vi.stubEnv("VITE_MW_MANUAL_BETA", "1");
    try {
      render(
        <I18nextProvider i18n={i18n}>
          <AboutDialog onClose={() => undefined} />
        </I18nextProvider>,
      );
      expect(
        await screen.findByText(/Install beta updates manually/i),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Check for updates/i }),
      ).not.toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("runs updater check from About", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={() => undefined} />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Check for updates/i }));
    await waitFor(() => expect(runUpdaterCheck).toHaveBeenCalledOnce());
    expect(runUpdaterCheck).toHaveBeenCalledWith({
      automaticChecks: false,
      source: "manual",
    });
    await waitFor(() => {
      expect(screen.getByText(/You are up to date/i)).toBeInTheDocument();
    });
  });

  it("shows install/defer when an update is available", async () => {
    runUpdaterCheck.mockResolvedValue({
      kind: "available",
      update: {
        version: "1.0.0",
        currentVersion: "0.1.0-beta.1",
        body: "Release notes here",
        date: null,
        raw: {},
      },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={() => undefined} />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Check for updates/i }));
    await waitFor(() => {
      expect(screen.getByTestId("about-update-available")).toBeInTheDocument();
    });
    expect(screen.getByText(/Release notes here/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Defer/i }));
    await waitFor(() => {
      expect(screen.getByText(/Update deferred/i)).toBeInTheDocument();
    });
  });

  it("opens approved author links through the constrained opener", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog mode="author" onClose={() => undefined} />
      </I18nextProvider>,
    );
    const github = screen.getByRole("button", { name: "GitHub" });
    expect(github).not.toHaveAttribute("href");
    fireEvent.mouseDown(github, { button: 1 });
    fireEvent.contextMenu(github);
    expect(openExternalUrl).not.toHaveBeenCalled();
    fireEvent.click(github);
    await waitFor(() => {
      expect(openExternalUrl).toHaveBeenCalledWith(
        "https://github.com/aleksandrsafiullin",
      );
    });
    for (const [name, href] of [
      [
        /Travel & Residency Tracker/,
        "https://apps.apple.com/kz/app/travel-residency-tracker/id6741759741",
      ],
      [
        /GrindPay: Salary & Expenses/,
        "https://apps.apple.com/kz/app/grindpay-salary-expenses/id6760530740",
      ],
    ] as const) {
      const app = screen.getByRole("button", { name });
      expect(app).not.toHaveAttribute("href");
      fireEvent.click(app);
      await waitFor(() => expect(openExternalUrl).toHaveBeenCalledWith(href));
    }
  });

  it("notifies when an author link cannot be opened", async () => {
    openExternalUrl.mockRejectedValueOnce(new Error("open-failed"));
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={() => undefined} />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "LinkedIn" }));
    await waitFor(() => {
      expect(showNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          level: "error",
          message: "Could not open the author link.",
        }),
      );
    });
  });

  it("renders the approved author copy in Russian", async () => {
    await initI18n("ru");
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog mode="author" onClose={() => undefined} />
      </I18nextProvider>,
    );
    expect(screen.getByRole("dialog", { name: "Обо мне" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Об авторе" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Будем на связи" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Мои приложения для iPhone" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Есть идея или отзыв/)).toBeInTheDocument();
    expect(screen.getByText(/Я разработчик Markdown Workspace/)).toHaveClass(
      "about-dialog__author-bio",
    );
    expect(
      screen.queryByText(/Профессиональный путь|Примеры проектов|Консультант/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("about-dialog").querySelector(".about-dialog__body"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Веб-сайт" })).toBeInTheDocument();
  });

  it("focuses the close control first and wraps Tab in both directions", async () => {
    const opener = document.createElement("button");
    opener.type = "button";
    document.body.append(opener);
    opener.focus();
    const view = render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog mode="author" onClose={() => undefined} />
      </I18nextProvider>,
    );
    const dialog = screen.getByTestId("about-dialog");
    const focusable = getFocusableElements(dialog);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const closeButton = dialog.querySelector(".about-dialog__header button");
    expect(first).toBe(closeButton);
    expect(document.activeElement).toBe(first);
    expect(last).toBeDefined();

    last?.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first?.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("restores focus to the opener after Escape close and unmount", async () => {
    const opener = document.createElement("button");
    opener.type = "button";
    document.body.append(opener);
    opener.focus();
    const onClose = vi.fn();
    const view = render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={onClose} />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("closes on Escape", async () => {
    const onClose = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={onClose} />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("deep-links to Settings Privacy after About unmounts", async () => {
    const onClose = vi.fn();
    const details: unknown[] = [];
    const listener = (event: Event) => {
      details.push((event as CustomEvent).detail);
    };
    window.addEventListener(SETTINGS_FOCUS_EVENT, listener);
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={onClose} />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Privacy & diagnostics/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(details).toEqual([]);
    await waitFor(() => {
      expect(details).toEqual([{ category: "privacy" }]);
    });
    window.removeEventListener(SETTINGS_FOCUS_EVENT, listener);
  });

  it("copies build info to clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <AboutDialog onClose={() => undefined} />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByText("0.1.0-beta.1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Copy build info/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]?.[0]).toContain("version: 0.1.0-beta.1");
    expect(showNotification).toHaveBeenCalledWith(
      expect.objectContaining({ level: "info" }),
    );
  });
});
