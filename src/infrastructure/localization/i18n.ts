import {
  SUPPORTED_LOCALES,
  type AppLocale,
  type SupportedLocale,
} from "../../domain/settings/app-settings-v1";
import ar from "./locales/ar.json";
import en from "./locales/en.json";
import es from "./locales/es.json";
import fr from "./locales/fr.json";
import ru from "./locales/ru.json";
import zh from "./locales/zh.json";

export { SUPPORTED_LOCALES, type SupportedLocale };

export const translationResources = {
  ar: { translation: ar },
  en: { translation: en },
  es: { translation: es },
  fr: { translation: fr },
  ru: { translation: ru },
  zh: { translation: zh },
} satisfies Record<SupportedLocale, { translation: typeof en }>;

export function resolveLocale(
  preference: AppLocale,
  systemLocale: string,
): SupportedLocale {
  if (preference !== "system") return preference;
  const language = systemLocale.toLowerCase().split(/[-_]/, 1)[0];
  return SUPPORTED_LOCALES.find((code) => code === language) ?? "en";
}

export function formatDate(
  value: Date,
  locale: SupportedLocale,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(locale, options).format(value);
}

export function formatNumber(
  value: number,
  locale: SupportedLocale,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}
