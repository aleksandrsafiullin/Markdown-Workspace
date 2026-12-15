import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  clampAppSettingsV1,
  DEFAULT_APP_SETTINGS_V1,
  type AppSettingsV1,
} from "../../domain/settings/app-settings-v1";
import {
  createNotificationCoordinator,
  type NotificationCoordinator,
  type NotificationPayload,
} from "../../application/notifications/notification-coordinator";
import { workspaceErrorToastId } from "../../application/notifications/notify-invoke-error";
import { runUpdaterCheck } from "../../application/updates/run-updater";
import { settingsStore } from "../../infrastructure/persistence/settings-store";
import { i18n } from "../../infrastructure/localization/init-i18n";
import { ThemeProvider } from "./ThemeProvider";
import { I18nProvider } from "./I18nProvider";
import { NotificationHost } from "../notifications/NotificationHost";
import { wireExternalReloadRuntime } from "../../application/documents/document-store";

interface AppContextValue {
  readonly settings: AppSettingsV1;
  readonly settingsQuarantined: boolean;
  readonly updateSettings: (settings: AppSettingsV1) => Promise<void>;
  readonly resetSettings: () => Promise<void>;
  readonly notifications: NotificationCoordinator;
}

const AppContext = createContext<AppContextValue | null>(null);

interface AppProvidersProps {
  readonly children: ReactNode;
  readonly initialSettings: AppSettingsV1;
  readonly settingsQuarantined?: boolean;
}

export function AppProviders({
  children,
  initialSettings,
  settingsQuarantined: initialQuarantined = false,
}: AppProvidersProps) {
  const [settings, setSettings] = useState(initialSettings);
  const [settingsQuarantined, setSettingsQuarantined] = useState(initialQuarantined);
  const [notifications, setNotifications] = useState<readonly NotificationPayload[]>(
    [],
  );

  const coordinator = useMemo(
    () => createNotificationCoordinator(setNotifications),
    [],
  );

  useEffect(() => {
    wireExternalReloadRuntime({
      getCleanExternalChange: () => settings.files.cleanExternalChange,
      notifications: coordinator,
      getRecoverySettings: () => ({
        enabled: settings.files.recoveryEnabled,
        idleMs: settings.files.recoveryIdleMs,
        retentionDays: settings.files.recoveryRetentionDays,
      }),
      getAutosaveSettings: () => ({
        enabled: settings.files.autosaveOriginal,
        idleMs: settings.files.autosaveIdleMs,
      }),
    });
  }, [
    coordinator,
    settings.files.cleanExternalChange,
    settings.files.recoveryEnabled,
    settings.files.recoveryIdleMs,
    settings.files.recoveryRetentionDays,
    settings.files.autosaveOriginal,
    settings.files.autosaveIdleMs,
  ]);

  const updateSettings = useCallback(
    async (next: AppSettingsV1) => {
      const clamped = clampAppSettingsV1(next);
      try {
        await settingsStore.save(clamped);
        setSettings(clamped);
      } catch {
        coordinator.show({
          id: `settings-save-failed-${Date.now()}`,
          level: "error",
          message: i18n.t("settings.errors.saveFailed"),
        });
      }
    },
    [coordinator],
  );

  const resetSettings = useCallback(async () => {
    try {
      const defaults = await settingsStore.reset();
      const next = clampAppSettingsV1(defaults ?? DEFAULT_APP_SETTINGS_V1);
      setSettings(next);
      setSettingsQuarantined(false);
      window.dispatchEvent(new CustomEvent("settings-updated"));
    } catch {
      coordinator.show({
        id: `settings-reset-failed-${Date.now()}`,
        level: "error",
        message: i18n.t("settings.errors.resetFailed"),
      });
    }
  }, [coordinator]);

  useEffect(() => {
    const onSettingsUpdated = () => {
      void settingsStore.load().then((loaded) => {
        setSettings(loaded.settings);
      });
    };
    const onCommandUnavailable = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      coordinator.show({
        id: `unavailable-${Date.now()}`,
        level: "info",
        message,
      });
    };
    const onWorkspaceError = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      coordinator.show({
        id: workspaceErrorToastId(message),
        level: "error",
        message,
      });
    };

    window.addEventListener("settings-updated", onSettingsUpdated);
    window.addEventListener(
      "command-unavailable",
      onCommandUnavailable as EventListener,
    );
    window.addEventListener("workspace-error", onWorkspaceError as EventListener);
    return () => {
      window.removeEventListener("settings-updated", onSettingsUpdated);
      window.removeEventListener(
        "command-unavailable",
        onCommandUnavailable as EventListener,
      );
      window.removeEventListener("workspace-error", onWorkspaceError as EventListener);
    };
  }, [coordinator]);

  // Scheduled check when Settings → Updates automaticChecks is enabled (FR-APP-008).
  // Failures stay quiet; only surface an available update toast.
  const autoCheckStarted = useRef(false);
  useEffect(() => {
    if (autoCheckStarted.current) {
      return;
    }
    if (!settings.updates.automaticChecks) {
      return;
    }
    autoCheckStarted.current = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        const result = await runUpdaterCheck({
          automaticChecks: true,
          source: "automatic",
        });
        if (result.kind === "available") {
          coordinator.show({
            id: `auto-update-${Date.now()}`,
            level: "info",
            message: i18n
              .t("about.updater.status.available")
              .replace("{version}", result.update.version),
          });
        }
      })();
    }, 4_000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [coordinator, settings.updates.automaticChecks]);

  const value = useMemo(
    () => ({
      settings,
      settingsQuarantined,
      updateSettings,
      resetSettings,
      notifications: coordinator,
    }),
    [settings, settingsQuarantined, updateSettings, resetSettings, coordinator],
  );

  return (
    <AppContext.Provider value={value}>
      <ThemeProvider initialSettings={settings} onSettingsChange={updateSettings}>
        <I18nProvider settings={settings} onSettingsChange={updateSettings}>
          {children}
          <NotificationHost
            notifications={notifications}
            onDismiss={coordinator.dismiss}
            settingsQuarantined={settingsQuarantined}
          />
        </I18nProvider>
      </ThemeProvider>
    </AppContext.Provider>
  );
}

export function useAppContext(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("useAppContext must be used within AppProviders");
  }
  return context;
}
