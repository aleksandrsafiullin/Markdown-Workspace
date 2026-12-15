import {
  DEFAULT_APP_SETTINGS_V1,
  mergeWithDefaults,
  type AppSettingsV1,
} from "./app-settings-v1";

export interface SettingsMigrationResult {
  readonly settings: AppSettingsV1;
  readonly migrated: boolean;
}

export function migrateSettings(raw: unknown): SettingsMigrationResult {
  if (raw === null || raw === undefined) {
    return { settings: DEFAULT_APP_SETTINGS_V1, migrated: false };
  }

  if (typeof raw !== "object") {
    return { settings: DEFAULT_APP_SETTINGS_V1, migrated: false };
  }

  const record = raw as Record<string, unknown>;
  const version = record.schemaVersion;

  if (version === 1) {
    return { settings: mergeWithDefaults(record), migrated: false };
  }

  if (typeof version === "number" && version > 1) {
    return { settings: mergeWithDefaults(record), migrated: true };
  }

  return { settings: mergeWithDefaults(record), migrated: true };
}
