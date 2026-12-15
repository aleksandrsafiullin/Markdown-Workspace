import { invoke } from "@tauri-apps/api/core";
import type { AppSettingsV1 } from "../../domain/settings/app-settings-v1";
import { validateSettingsPayload } from "../../domain/settings/app-settings-v1";
import type {
  SettingsPort,
  SettingsReadResult,
} from "../../application/ports/settings-port";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { isTauri } from "../tauri/is-tauri";

const MEMORY_KEY = "markdown-workspace.settings";

interface SettingsReadDto {
  readonly settings: AppSettingsV1;
  readonly quarantined: boolean;
}

function readFromMemory(): SettingsReadResult {
  try {
    const raw = globalThis.localStorage?.getItem(MEMORY_KEY);
    if (!raw) {
      return { settings: DEFAULT_APP_SETTINGS_V1, quarantined: false };
    }
    const parsed: unknown = JSON.parse(raw);
    const result = validateSettingsPayload(parsed);
    return { settings: result.settings, quarantined: result.quarantined };
  } catch {
    return { settings: DEFAULT_APP_SETTINGS_V1, quarantined: true };
  }
}

function writeToMemory(settings: AppSettingsV1): void {
  globalThis.localStorage?.setItem(MEMORY_KEY, JSON.stringify(settings));
}

export class TauriSettingsStore implements SettingsPort {
  async load(): Promise<SettingsReadResult> {
    if (!isTauri()) {
      return readFromMemory();
    }
    const result = await invoke<SettingsReadDto>("settings_read");
    const validated = validateSettingsPayload(result.settings);
    return {
      settings: validated.settings,
      quarantined: result.quarantined || validated.quarantined,
    };
  }

  async save(settings: AppSettingsV1): Promise<void> {
    if (!isTauri()) {
      writeToMemory(settings);
      return;
    }
    await invoke("settings_write", { settings });
  }

  async reset(): Promise<AppSettingsV1> {
    if (!isTauri()) {
      writeToMemory(DEFAULT_APP_SETTINGS_V1);
      return DEFAULT_APP_SETTINGS_V1;
    }
    return invoke<AppSettingsV1>("settings_reset");
  }
}

export const settingsStore = new TauriSettingsStore();
