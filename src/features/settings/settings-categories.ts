import {
  SETTINGS_CATEGORY_IDS,
  type SettingsCategoryId,
} from "../../application/settings/apply-settings-patch";

export type { SettingsCategoryId };
export { SETTINGS_CATEGORY_IDS };

export interface SettingsFieldMeta {
  readonly id: string;
  readonly categoryId: SettingsCategoryId;
  readonly labelKey: string;
  readonly descriptionKey: string;
}

/** Field registry used by settings search/filter (localized labels resolved at runtime). */
export const SETTINGS_FIELD_REGISTRY: readonly SettingsFieldMeta[] = [
  {
    id: "locale",
    categoryId: "general",
    labelKey: "settings.fields.locale.label",
    descriptionKey: "settings.fields.locale.description",
  },
  {
    id: "appTheme",
    categoryId: "appearance",
    labelKey: "settings.fields.appTheme.label",
    descriptionKey: "settings.fields.appTheme.description",
  },
  {
    id: "previewTheme",
    categoryId: "appearance",
    labelKey: "settings.fields.previewTheme.label",
    descriptionKey: "settings.fields.previewTheme.description",
  },
  {
    id: "reducedMotion",
    categoryId: "appearance",
    labelKey: "settings.fields.reducedMotion.label",
    descriptionKey: "settings.fields.reducedMotion.description",
  },
  {
    id: "paneOrder",
    categoryId: "appearance",
    labelKey: "settings.fields.paneOrder.label",
    descriptionKey: "settings.fields.paneOrder.description",
  },
  {
    id: "fontFamily",
    categoryId: "editor",
    labelKey: "settings.fields.fontFamily.label",
    descriptionKey: "settings.fields.fontFamily.description",
  },
  {
    id: "fontSizePx",
    categoryId: "editor",
    labelKey: "settings.fields.fontSizePx.label",
    descriptionKey: "settings.fields.fontSizePx.description",
  },
  {
    id: "lineWrapping",
    categoryId: "editor",
    labelKey: "settings.fields.lineWrapping.label",
    descriptionKey: "settings.fields.lineWrapping.description",
  },
  {
    id: "lineNumbers",
    categoryId: "editor",
    labelKey: "settings.fields.lineNumbers.label",
    descriptionKey: "settings.fields.lineNumbers.description",
  },
  {
    id: "tabSize",
    categoryId: "editor",
    labelKey: "settings.fields.tabSize.label",
    descriptionKey: "settings.fields.tabSize.description",
  },
  {
    id: "indentWithTabs",
    categoryId: "editor",
    labelKey: "settings.fields.indentWithTabs.label",
    descriptionKey: "settings.fields.indentWithTabs.description",
  },
  {
    id: "highlightActiveLine",
    categoryId: "editor",
    labelKey: "settings.fields.highlightActiveLine.label",
    descriptionKey: "settings.fields.highlightActiveLine.description",
  },
  {
    id: "largeFileOverrides",
    categoryId: "editor",
    labelKey: "settings.fields.largeFileOverrides.label",
    descriptionKey: "settings.fields.largeFileOverrides.description",
  },
  {
    id: "lfoDisableLineNumbers",
    categoryId: "editor",
    labelKey: "settings.fields.lfoDisableLineNumbers.label",
    descriptionKey: "settings.fields.lfoDisableLineNumbers.description",
  },
  {
    id: "lfoDisableActiveLine",
    categoryId: "editor",
    labelKey: "settings.fields.lfoDisableActiveLine.label",
    descriptionKey: "settings.fields.lfoDisableActiveLine.description",
  },
  {
    id: "lfoForceWrap",
    categoryId: "editor",
    labelKey: "settings.fields.lfoForceWrap.label",
    descriptionKey: "settings.fields.lfoForceWrap.description",
  },
  {
    id: "remoteImagePolicy",
    categoryId: "preview",
    labelKey: "settings.fields.remoteImagePolicy.label",
    descriptionKey: "settings.fields.remoteImagePolicy.description",
  },
  {
    id: "syncScroll",
    categoryId: "preview",
    labelKey: "settings.fields.syncScroll.label",
    descriptionKey: "settings.fields.syncScroll.description",
  },
  {
    id: "showFrontMatter",
    categoryId: "preview",
    labelKey: "settings.fields.showFrontMatter.label",
    descriptionKey: "settings.fields.showFrontMatter.description",
  },
  {
    id: "previewLineNumbers",
    categoryId: "preview",
    labelKey: "settings.fields.previewLineNumbers.label",
    descriptionKey: "settings.fields.previewLineNumbers.description",
  },
  {
    id: "previewFontSizePx",
    categoryId: "preview",
    labelKey: "settings.fields.previewFontSizePx.label",
    descriptionKey: "settings.fields.previewFontSizePx.description",
  },
  {
    id: "previewFontFamily",
    categoryId: "preview",
    labelKey: "settings.fields.previewFontFamily.label",
    descriptionKey: "settings.fields.previewFontFamily.description",
  },
  {
    id: "cleanExternalChange",
    categoryId: "files",
    labelKey: "settings.fields.cleanExternalChange.label",
    descriptionKey: "settings.fields.cleanExternalChange.description",
  },
  {
    id: "autosaveOriginal",
    categoryId: "files",
    labelKey: "settings.fields.autosaveOriginal.label",
    descriptionKey: "settings.fields.autosaveOriginal.description",
  },
  {
    id: "autosaveIdleMs",
    categoryId: "files",
    labelKey: "settings.fields.autosaveIdleMs.label",
    descriptionKey: "settings.fields.autosaveIdleMs.description",
  },
  {
    id: "preserveLineEndings",
    categoryId: "files",
    labelKey: "settings.fields.preserveLineEndings.label",
    descriptionKey: "settings.fields.preserveLineEndings.description",
  },
  {
    id: "imageAssetsRelativeDir",
    categoryId: "files",
    labelKey: "settings.fields.imageAssetsRelativeDir.label",
    descriptionKey: "settings.fields.imageAssetsRelativeDir.description",
  },
  {
    id: "recoveryEnabled",
    categoryId: "files",
    labelKey: "settings.fields.recoveryEnabled.label",
    descriptionKey: "settings.fields.recoveryEnabled.description",
  },
  {
    id: "recoveryIdleMs",
    categoryId: "files",
    labelKey: "settings.fields.recoveryIdleMs.label",
    descriptionKey: "settings.fields.recoveryIdleMs.description",
  },
  {
    id: "recoveryRetentionDays",
    categoryId: "files",
    labelKey: "settings.fields.recoveryRetentionDays.label",
    descriptionKey: "settings.fields.recoveryRetentionDays.description",
  },
  {
    id: "clearRecovery",
    categoryId: "files",
    labelKey: "settings.files.clearRecovery.label",
    descriptionKey: "settings.files.clearRecovery.description",
  },
  {
    id: "privacyHelp",
    categoryId: "privacy",
    labelKey: "settings.privacy.helpPrivacy",
    descriptionKey: "settings.privacy.helpPrivacyDescription",
  },
  {
    id: "dataSafetyHelp",
    categoryId: "privacy",
    labelKey: "settings.privacy.helpDataSafety",
    descriptionKey: "settings.privacy.helpDataSafetyDescription",
  },
  {
    id: "openLogs",
    categoryId: "privacy",
    labelKey: "settings.privacy.openLogs.label",
    descriptionKey: "settings.privacy.openLogs.description",
  },
  {
    id: "clearLogs",
    categoryId: "privacy",
    labelKey: "settings.privacy.clearLogs.label",
    descriptionKey: "settings.privacy.clearLogs.description",
  },
  {
    id: "diagnosticsExport",
    categoryId: "privacy",
    labelKey: "settings.privacy.diagnosticsExport",
    descriptionKey: "settings.privacy.diagnosticsExportDescription",
  },
  {
    id: "automaticChecks",
    categoryId: "updates",
    labelKey: "settings.fields.automaticChecks.label",
    descriptionKey: "settings.fields.automaticChecks.description",
  },
  {
    id: "updateChannel",
    categoryId: "updates",
    labelKey: "settings.fields.updateChannel.label",
    descriptionKey: "settings.fields.updateChannel.description",
  },
  {
    id: "customCss",
    categoryId: "advanced",
    labelKey: "settings.fields.customCss.label",
    descriptionKey: "settings.fields.customCss.description",
  },
] as const;

export function categoryTitleKey(id: SettingsCategoryId): string {
  return `settings.categories.${id}`;
}

export function filterCategoriesByQuery(
  query: string,
  resolveLabel: (key: string) => string,
): {
  readonly matchedCategoryIds: readonly SettingsCategoryId[];
  readonly matchedFieldIdsByCategory: ReadonlyMap<
    SettingsCategoryId,
    readonly string[]
  >;
} {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return {
      matchedCategoryIds: SETTINGS_CATEGORY_IDS,
      matchedFieldIdsByCategory: new Map(),
    };
  }

  const fieldHits = new Map<SettingsCategoryId, string[]>();
  const categoryHits = new Set<SettingsCategoryId>();

  for (const categoryId of SETTINGS_CATEGORY_IDS) {
    const title = resolveLabel(categoryTitleKey(categoryId)).toLowerCase();
    if (title.includes(normalized)) {
      categoryHits.add(categoryId);
    }
  }

  for (const field of SETTINGS_FIELD_REGISTRY) {
    const label = resolveLabel(field.labelKey).toLowerCase();
    const description = resolveLabel(field.descriptionKey).toLowerCase();
    if (label.includes(normalized) || description.includes(normalized)) {
      categoryHits.add(field.categoryId);
      const list = fieldHits.get(field.categoryId) ?? [];
      list.push(field.id);
      fieldHits.set(field.categoryId, list);
    }
  }

  return {
    matchedCategoryIds: SETTINGS_CATEGORY_IDS.filter((id) => categoryHits.has(id)),
    matchedFieldIdsByCategory: fieldHits,
  };
}
