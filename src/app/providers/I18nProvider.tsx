import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import type { AppSettingsV1 } from "../../domain/settings/app-settings-v1";
import { changeAppLocale, i18n } from "../../infrastructure/localization/init-i18n";

interface I18nContextValue {
  readonly localePreference: AppSettingsV1["locale"];
  readonly setLocalePreference: (locale: AppSettingsV1["locale"]) => Promise<void>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

interface I18nProviderProps {
  readonly children: ReactNode;
  readonly settings: AppSettingsV1;
  readonly onSettingsChange: (settings: AppSettingsV1) => Promise<void>;
}

function I18nController({ children, settings, onSettingsChange }: I18nProviderProps) {
  useEffect(() => {
    void changeAppLocale(settings.locale);
  }, [settings.locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      localePreference: settings.locale,
      setLocalePreference: async (locale) => {
        await onSettingsChange({
          ...settings,
          locale,
        });
      },
    }),
    [settings, onSettingsChange],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function I18nProvider(props: I18nProviderProps) {
  return (
    <I18nextProvider i18n={i18n}>
      <I18nController {...props} />
    </I18nextProvider>
  );
}

export function useLocale(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useLocale must be used within I18nProvider");
  }
  return context;
}
