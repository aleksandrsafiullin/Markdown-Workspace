import type { AppSettingsV1 } from "../../domain/settings/app-settings-v1";

export interface SettingsReadResult {
  readonly settings: AppSettingsV1;
  readonly quarantined: boolean;
}

export interface SettingsPort {
  load(): Promise<SettingsReadResult>;
  save(settings: AppSettingsV1): Promise<void>;
  reset(): Promise<AppSettingsV1>;
}
