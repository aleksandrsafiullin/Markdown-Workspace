import { LARGE_FILE_CHAR_THRESHOLD } from "../diagnostics/link-diagnostics";
import type { AppSettingsV1 } from "../settings/app-settings-v1";

export type EffectiveEditorSettings = AppSettingsV1["editor"];

export { LARGE_FILE_CHAR_THRESHOLD };

/**
 * Apply large-file soft overrides at editor config time.
 * Stored user prefs are unchanged; overrides only affect effective config.
 */
export function effectiveEditorSettings(
  editor: AppSettingsV1["editor"],
  opts: { readonly charLength: number },
): EffectiveEditorSettings {
  if (opts.charLength <= LARGE_FILE_CHAR_THRESHOLD) {
    return editor;
  }

  const overrides = editor.largeFileOverrides;
  return {
    ...editor,
    lineNumbers: overrides.disableLineNumbers ? false : editor.lineNumbers,
    highlightActiveLine: overrides.disableActiveLineHighlight
      ? false
      : editor.highlightActiveLine,
    lineWrapping: overrides.forceLineWrapping ? true : editor.lineWrapping,
  };
}
