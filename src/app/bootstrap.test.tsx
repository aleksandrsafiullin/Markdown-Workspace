import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { bootstrap } from "./bootstrap";
import { i18n, initI18n } from "../infrastructure/localization/init-i18n";
import App from "./App";
import { AppProviders } from "./providers/AppProviders";
import { RootErrorBoundary } from "./error-boundary/RootErrorBoundary";
import { DEFAULT_APP_SETTINGS_V1 } from "../domain/settings/app-settings-v1";

vi.mock("../infrastructure/tauri/menu-bridge", () => ({
  setupMenuBridge: vi.fn(async () => () => undefined),
}));

vi.mock("../infrastructure/persistence/settings-store", () => ({
  settingsStore: {
    load: vi.fn(async () => ({
      settings: DEFAULT_APP_SETTINGS_V1,
      quarantined: false,
    })),
    save: vi.fn(async () => undefined),
    reset: vi.fn(async () => DEFAULT_APP_SETTINGS_V1),
  },
}));

describe("bootstrap", () => {
  beforeEach(async () => {
    document.body.innerHTML = '<div id="root"></div>';
    await initI18n("en");
  });

  it("mounts providers and shell", async () => {
    await bootstrap();
    expect(
      await screen.findByRole(
        "heading",
        { name: "Welcome to Markdown Workspace", level: 1 },
        { timeout: 20_000 },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByTestId("markdown-editor")).not.toBeInTheDocument();
  }, 30_000);

  it("renders startup error screen on failure", async () => {
    const { settingsStore } =
      await import("../infrastructure/persistence/settings-store");
    vi.mocked(settingsStore.load).mockRejectedValueOnce(new Error("boom"));

    await bootstrap();
    expect(
      await screen.findByText("Unable to start Markdown Workspace"),
    ).toBeInTheDocument();
    expect(screen.getByText("boom")).toBeInTheDocument();
  });
});

describe("AppProviders", () => {
  it("renders children inside provider tree", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <App />
        </AppProviders>
      </I18nextProvider>,
    );
    expect(
      await screen.findByRole("heading", {
        name: "Welcome to Markdown Workspace",
        level: 1,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });
});

describe("RootErrorBoundary", () => {
  function Broken(): never {
    throw new Error("render failed");
  }

  it("shows fallback UI on render error", async () => {
    await initI18n("en");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <I18nextProvider i18n={i18n}>
        <RootErrorBoundary>
          <Broken />
        </RootErrorBoundary>
      </I18nextProvider>,
    );
    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
