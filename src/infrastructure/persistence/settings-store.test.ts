import { describe, expect, it, beforeEach } from "vitest";
import { TauriSettingsStore } from "./settings-store";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";

describe("TauriSettingsStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("loads defaults when memory store is empty", async () => {
    const store = new TauriSettingsStore();
    const loaded = await store.load();
    expect(loaded.settings).toEqual(DEFAULT_APP_SETTINGS_V1);
  });

  it("persists settings in memory fallback", async () => {
    const store = new TauriSettingsStore();
    const next = {
      ...DEFAULT_APP_SETTINGS_V1,
      locale: "ru" as const,
    };
    await store.save(next);
    const loaded = await store.load();
    expect(loaded.settings.locale).toBe("ru");
  });

  it("resets to defaults", async () => {
    const store = new TauriSettingsStore();
    await store.save({
      ...DEFAULT_APP_SETTINGS_V1,
      appearance: {
        ...DEFAULT_APP_SETTINGS_V1.appearance,
        appTheme: "dark",
      },
    });
    const reset = await store.reset();
    expect(reset.appearance.appTheme).toBe("system");
  });
});
