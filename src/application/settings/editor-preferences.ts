import type { AppSettingsV1 } from "../../domain/settings/app-settings-v1";
import { clampAppSettingsV1 } from "../../domain/settings/app-settings-v1";

export type EditorToggleKey = "lineWrapping" | "lineNumbers" | "highlightActiveLine";

export function applyEditorPatch(
  settings: AppSettingsV1,
  patch: Partial<AppSettingsV1["editor"]>,
): AppSettingsV1 {
  return clampAppSettingsV1({
    ...settings,
    editor: {
      ...settings.editor,
      ...patch,
    },
  });
}

export function toggleEditorSetting(
  editor: AppSettingsV1["editor"],
  key: EditorToggleKey,
): AppSettingsV1["editor"] {
  return {
    ...editor,
    [key]: !editor[key],
  };
}
