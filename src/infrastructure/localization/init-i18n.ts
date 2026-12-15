import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { logger } from "../logging/logger";
import { resolveLocale, translationResources, type SupportedLocale } from "./i18n";

import type { AppLocale } from "../../domain/settings/app-settings-v1";

let initialized = false;

function setDocumentLanguage(language: string) {
  document.documentElement.lang = language;
  document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
}

export async function initI18n(localePreference: AppLocale): Promise<SupportedLocale> {
  const systemLocale = navigator.language || "en";
  const resolved = resolveLocale(localePreference, systemLocale);

  if (!initialized) {
    i18n.on("languageChanged", setDocumentLanguage);
    await i18n.use(initReactI18next).init({
      resources: translationResources,
      lng: resolved,
      fallbackLng: "en",
      interpolation: { escapeValue: false },
      returnNull: false,
      saveMissing: import.meta.env.DEV,
      missingKeyHandler(lngs, _ns, key) {
        if (import.meta.env.DEV) {
          logger.warn(`Missing translation key: ${key} (${lngs.join(", ")})`);
        }
      },
    });
    initialized = true;
    return resolved;
  }

  await i18n.changeLanguage(resolved);
  return resolved;
}

export async function changeAppLocale(
  localePreference: AppLocale,
): Promise<SupportedLocale> {
  const resolved = resolveLocale(localePreference, navigator.language || "en");
  await i18n.changeLanguage(resolved);
  return resolved;
}

export { i18n };
