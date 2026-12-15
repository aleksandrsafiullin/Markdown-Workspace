import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { registerDefaultCommands } from "../application/commands/register-default-commands";
import { resetCommandRegistryForTests } from "../application/commands/command-registry";
import { documentService } from "../application/documents/document-store";
import { navigationHistoryService } from "../application/navigation/navigation-history-store";
import { workspaceService } from "../application/workspace/workspace-store";
import {
  applyEditorPatch,
  toggleEditorSetting,
} from "../application/settings/editor-preferences";
import { settingsStore } from "../infrastructure/persistence/settings-store";
import { initI18n, i18n } from "../infrastructure/localization/init-i18n";
import { setupMenuBridge } from "../infrastructure/tauri/menu-bridge";
import { setupWindowCloseHandler } from "../infrastructure/tauri/window-close-handler";
import { logger } from "../infrastructure/logging/logger";
import App from "./App";
import { AppProviders } from "./providers/AppProviders";
import { RootErrorBoundary } from "./error-boundary/RootErrorBoundary";
import { StartupErrorScreen } from "./error-boundary/StartupErrorScreen";
import "../styles/global.css";

let menuCleanup: (() => void) | null = null;
let closeHandlerCleanup: (() => void) | null = null;
let reactRoot: Root | null = null;

export async function bootstrap(): Promise<void> {
  const rootElement = document.getElementById("root");
  if (!rootElement) {
    throw new Error("Root element #root not found");
  }

  teardownBootstrap();
  reactRoot = createRoot(rootElement);
  const root = reactRoot;

  try {
    const loaded = await settingsStore.load();
    await initI18n(loaded.settings.locale);

    resetCommandRegistryForTests();
    navigationHistoryService.setNotify(() => {
      window.dispatchEvent(
        new CustomEvent("workspace-error", {
          detail: i18n.t("navigate.targetMissing"),
        }),
      );
    });
    registerDefaultCommands({
      onUnavailable: (message) => {
        // Registry emits a ready-to-show string (disabledReason or localized label).
        window.dispatchEvent(
          new CustomEvent("command-unavailable", { detail: message }),
        );
        logger.info(message);
      },
      documentService,
      navigationHistory: navigationHistoryService,
      workspaceService,
      onThemeChange: async (theme) => {
        const current = await settingsStore.load();
        await settingsStore.save({
          ...current.settings,
          appearance: {
            ...current.settings.appearance,
            appTheme: theme,
          },
        });
        window.dispatchEvent(new CustomEvent("settings-updated"));
      },
      onTogglePreviewLineNumbers: async () => {
        const { settings } = await settingsStore.load();
        await settingsStore.save({
          ...settings,
          preview: { ...settings.preview, lineNumbers: !settings.preview.lineNumbers },
        });
        window.dispatchEvent(new CustomEvent("settings-updated"));
      },
      onToggleEditorPreference: async (key) => {
        const current = await settingsStore.load();
        const next = applyEditorPatch(
          current.settings,
          toggleEditorSetting(current.settings.editor, key),
        );
        await settingsStore.save(next);
        window.dispatchEvent(new CustomEvent("settings-updated"));
      },
    });

    menuCleanup = await setupMenuBridge();
    closeHandlerCleanup = await setupWindowCloseHandler(documentService);

    root.render(
      <StrictMode>
        <RootErrorBoundary>
          <AppProviders
            initialSettings={loaded.settings}
            settingsQuarantined={loaded.quarantined}
          >
            <App />
          </AppProviders>
        </RootErrorBoundary>
      </StrictMode>,
    );
  } catch (error) {
    logger.error("Bootstrap failed", error);
    const startupError =
      error instanceof Error ? error : new Error("Unknown startup error");
    await initI18n("en").catch(() => undefined);
    root.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>
          <StartupErrorScreen error={startupError} />
        </I18nextProvider>
      </StrictMode>,
    );
  }
}

export function teardownBootstrap(): void {
  menuCleanup?.();
  menuCleanup = null;
  closeHandlerCleanup?.();
  closeHandlerCleanup = null;
  reactRoot?.unmount();
  reactRoot = null;
}
