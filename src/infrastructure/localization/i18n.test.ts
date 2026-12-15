import { describe, expect, it } from "vitest";
import { resolveLocale, formatDate, formatNumber } from "./i18n";
import { initI18n, i18n } from "./init-i18n";
import en from "./locales/en.json";
import { SUPPORTED_LOCALES } from "../../domain/settings/app-settings-v1";
import { TRANSLATION_KEYS } from "./keys";
import ru from "./locales/ru.json";

function flattenKeys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return prefix ? [prefix] : [];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) => {
    const next = prefix ? `${prefix}.${key}` : key;
    if (typeof nested === "object" && nested !== null && !Array.isArray(nested)) {
      return flattenKeys(nested, next);
    }
    return [next];
  });
}

function lookup(tree: unknown, path: string): string | undefined {
  const value = path.split(".").reduce<unknown>((current, segment) => {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    return (current as Record<string, unknown>)[segment];
  }, tree);
  return typeof value === "string" ? value : undefined;
}

describe("localization", () => {
  it("resolves system locale to ru when browser is Russian", () => {
    expect(resolveLocale("system", "ru-RU")).toBe("ru");
  });

  it("falls back to en for unknown system locale", () => {
    expect(resolveLocale("system", "de-DE")).toBe("en");
  });

  it.each(SUPPORTED_LOCALES)(
    "activates %s and resets document direction on switch",
    async (locale) => {
      expect(resolveLocale("system", locale + "-XX")).toBe(locale);
      await initI18n(locale);
      expect(document.documentElement.lang).toBe(locale);
      expect(document.documentElement.dir).toBe(locale === "ar" ? "rtl" : "ltr");
      const dictionary = i18n.getResourceBundle(locale, "translation") as unknown;
      expect(flattenKeys(dictionary).sort()).toEqual([...TRANSLATION_KEYS].sort());
      await initI18n("en");
      expect(document.documentElement.dir).toBe("ltr");
    },
  );

  it("switches runtime locale", async () => {
    await initI18n("en");
    await i18n.changeLanguage("ru");
    expect(i18n.t("shell.statusBar.ready")).toBe("Готово");
  });

  it("formats date and number helpers", () => {
    const date = new Date("2026-01-15T12:00:00Z");
    expect(formatDate(date, "en", { year: "numeric" })).toContain("2026");
    expect(formatNumber(1234.5, "en")).toContain("1");
  });

  it("keeps en/ru key parity", () => {
    const enKeys = flattenKeys(en).sort();
    const ruKeys = flattenKeys(ru).sort();
    expect(ruKeys).toEqual(enKeys);
  });

  it("spot-checks Phase 7 RU strings are localized", async () => {
    await initI18n("ru");
    const samples = [
      "shell.commandPalette.title",
      "shell.statusBar.recoveryPending",
      "shell.diagnostics.sourceLabel",
      "settings.categories.files",
      "settings.customCss.disabledNotice",
      "editor.imagePaste.confirmTitle",
      "editor.label",
      "notifications.dismiss",
      "shell.activityRail.label",
      "shell.statusBar.label",
    ] as const;

    for (const key of samples) {
      const enValue = lookup(en, key);
      const ruValue = i18n.t(key);
      expect(enValue, key).toBeTruthy();
      expect(ruValue, key).toBeTruthy();
      expect(ruValue, key).not.toBe(enValue);
    }

    expect(i18n.t("shell.statusBar.recoveryPending")).toBe("Ожидается восстановление");
    expect(i18n.t("shell.diagnostics.sourceLabel")).toBe("Диагностика источника");
  });
});
