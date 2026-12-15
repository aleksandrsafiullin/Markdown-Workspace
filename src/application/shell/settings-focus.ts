import type { SettingsCategoryId } from "../settings/apply-settings-patch";

export const SETTINGS_FOCUS_EVENT = "settings-focus";

export type SettingsFocusDetail = {
  readonly category?: SettingsCategoryId;
};

export function requestSettingsFocus(detail?: SettingsFocusDetail): void {
  window.dispatchEvent(
    new CustomEvent(SETTINGS_FOCUS_EVENT, {
      detail: detail ?? {},
    }),
  );
}
