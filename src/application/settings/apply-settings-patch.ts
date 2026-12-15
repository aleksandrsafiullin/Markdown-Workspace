import {
  clampAppSettingsV1,
  DEFAULT_APP_SETTINGS_V1,
  SETTINGS_CLAMP_RANGES,
  type AppSettingsV1,
} from "../../domain/settings/app-settings-v1";

export type SettingsCategoryId =
  | "general"
  | "appearance"
  | "editor"
  | "preview"
  | "files"
  | "privacy"
  | "updates"
  | "advanced";

export const SETTINGS_CATEGORY_IDS: readonly SettingsCategoryId[] = [
  "general",
  "appearance",
  "editor",
  "preview",
  "files",
  "privacy",
  "updates",
  "advanced",
] as const;

/** Sections that own keys eligible for Reset section (Privacy has none). */
export const SETTINGS_SECTION_OWNED_KEYS = {
  general: ["locale"] as const,
  appearance: [
    "appearance.appTheme",
    "appearance.previewTheme",
    "appearance.reducedMotion",
    "appearance.paneOrder",
  ] as const,
  editor: ["editor"] as const,
  preview: [
    "preview.remoteImagePolicy",
    "preview.syncScroll",
    "preview.showFrontMatter",
    "preview.lineNumbers",
    "preview.fontSizePx",
    "preview.fontFamily",
  ] as const,
  files: ["files"] as const,
  privacy: [] as const,
  updates: ["updates.automaticChecks", "updates.channel"] as const,
  advanced: ["preview.customCss"] as const,
} as const satisfies Record<SettingsCategoryId, readonly string[]>;

export function sectionSupportsReset(sectionId: SettingsCategoryId): boolean {
  return SETTINGS_SECTION_OWNED_KEYS[sectionId].length > 0;
}

/**
 * Restore only the keys owned by `sectionId` from defaults.
 * Preview must not touch `customCss`; Advanced clears only `customCss`.
 * Files reset never invokes recovery clearAll.
 */
export function resetSection(
  settings: AppSettingsV1,
  sectionId: SettingsCategoryId,
): AppSettingsV1 {
  const defaults = DEFAULT_APP_SETTINGS_V1;

  switch (sectionId) {
    case "general":
      return clampAppSettingsV1({
        ...settings,
        locale: defaults.locale,
      });
    case "appearance":
      return clampAppSettingsV1({
        ...settings,
        appearance: { ...defaults.appearance },
      });
    case "editor":
      return clampAppSettingsV1({
        ...settings,
        editor: {
          ...defaults.editor,
          largeFileOverrides: { ...defaults.editor.largeFileOverrides },
        },
      });
    case "preview":
      return clampAppSettingsV1({
        ...settings,
        preview: {
          ...settings.preview,
          remoteImagePolicy: defaults.preview.remoteImagePolicy,
          syncScroll: defaults.preview.syncScroll,
          showFrontMatter: defaults.preview.showFrontMatter,
          lineNumbers: defaults.preview.lineNumbers,
          fontSizePx: defaults.preview.fontSizePx,
          fontFamily: defaults.preview.fontFamily,
        },
      });
    case "files":
      return clampAppSettingsV1({
        ...settings,
        files: { ...defaults.files },
      });
    case "privacy":
      return settings;
    case "updates":
      return clampAppSettingsV1({
        ...settings,
        updates: { ...defaults.updates },
      });
    case "advanced":
      return clampAppSettingsV1({
        ...settings,
        preview: {
          ...settings.preview,
          customCss: defaults.preview.customCss,
        },
      });
    default: {
      const _exhaustive: never = sectionId;
      return _exhaustive;
    }
  }
}

export function applySettingsPatch(
  settings: AppSettingsV1,
  patch: {
    readonly locale?: AppSettingsV1["locale"];
    readonly appearance?: Partial<AppSettingsV1["appearance"]>;
    readonly editor?: Partial<Omit<AppSettingsV1["editor"], "largeFileOverrides">> & {
      readonly largeFileOverrides?: Partial<
        AppSettingsV1["editor"]["largeFileOverrides"]
      >;
    };
    readonly preview?: Partial<AppSettingsV1["preview"]>;
    readonly files?: Partial<AppSettingsV1["files"]>;
    readonly updates?: Partial<AppSettingsV1["updates"]>;
  },
): AppSettingsV1 {
  return clampAppSettingsV1({
    ...settings,
    locale: patch.locale ?? settings.locale,
    appearance: patch.appearance
      ? { ...settings.appearance, ...patch.appearance }
      : settings.appearance,
    editor: patch.editor
      ? {
          ...settings.editor,
          ...patch.editor,
          largeFileOverrides: patch.editor.largeFileOverrides
            ? {
                ...settings.editor.largeFileOverrides,
                ...patch.editor.largeFileOverrides,
              }
            : settings.editor.largeFileOverrides,
        }
      : settings.editor,
    preview: patch.preview
      ? { ...settings.preview, ...patch.preview }
      : settings.preview,
    files: patch.files ? { ...settings.files, ...patch.files } : settings.files,
    updates: patch.updates
      ? { ...settings.updates, ...patch.updates }
      : settings.updates,
  });
}

export type ClampField = keyof typeof SETTINGS_CLAMP_RANGES;

export function wasClamped(requested: number, applied: number): boolean {
  return Number.isFinite(requested) && requested !== applied;
}
