import { CUSTOM_CSS_MAX_LENGTH } from "../preview/custom-css-policy";
import { clampImageAssetsRelativeDir } from "../editor/image-paste";

export const SUPPORTED_LOCALES = ["en", "ru", "ar", "es", "fr", "zh"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type AppLocale = "system" | SupportedLocale;
export type AppTheme = "system" | "light" | "dark";
export type PreviewTheme = "reading" | "technical";
export type ReducedMotion = "system" | "on" | "off";
export type PaneOrder = "editor-preview" | "preview-editor";
export type EditorFontFamily = "system-mono" | "platform-mono";
export type PreviewFontFamily = "system-sans" | "serif" | "system-mono";
export type TabSize = 2 | 4 | 8;
export type CleanExternalChange = "auto-reload" | "prompt";
export type RemoteImagePolicy = "block" | "ask" | "allow";
export type UpdateChannel = "stable";

export const PREVIEW_FONT_FAMILY_VALUES = [
  "system-sans",
  "serif",
  "system-mono",
] as const satisfies readonly PreviewFontFamily[];

export interface AppSettingsV1 {
  readonly schemaVersion: 1;
  readonly locale: AppLocale;
  /** Persisted guide dismissal flag; the guide opens only on demand from Help. */
  readonly onboardingDismissed: boolean;
  readonly appearance: {
    readonly appTheme: AppTheme;
    readonly previewTheme: PreviewTheme;
    readonly reducedMotion: ReducedMotion;
    /** Horizontal pane order when both panes are visible. */
    readonly paneOrder: PaneOrder;
  };
  readonly editor: {
    readonly fontFamily: EditorFontFamily;
    readonly fontSizePx: number;
    readonly lineWrapping: boolean;
    readonly lineNumbers: boolean;
    readonly tabSize: TabSize;
    readonly indentWithTabs: boolean;
    readonly highlightActiveLine: boolean;
    readonly largeFileOverrides: {
      readonly disableLineNumbers: boolean;
      readonly disableActiveLineHighlight: boolean;
      readonly forceLineWrapping: boolean;
    };
  };
  readonly files: {
    readonly cleanExternalChange: CleanExternalChange;
    readonly autosaveOriginal: boolean;
    readonly autosaveIdleMs: number;
    readonly preserveLineEndings: boolean;
    readonly recoveryEnabled: boolean;
    readonly recoveryIdleMs: number;
    readonly recoveryRetentionDays: number;
    /** Document-relative assets folder (default `"assets"`). */
    readonly imageAssetsRelativeDir: string;
  };
  readonly preview: {
    readonly remoteImagePolicy: RemoteImagePolicy;
    readonly syncScroll: boolean;
    readonly showFrontMatter: boolean;
    /** Preview line-number gutter (UI in SYNC-03); persist flag only here. */
    readonly lineNumbers: boolean;
    readonly fontSizePx: number;
    readonly fontFamily: PreviewFontFamily;
    readonly customCss: string;
  };
  readonly updates: {
    readonly automaticChecks: boolean;
    readonly channel: UpdateChannel;
  };
}

export const SETTINGS_CLAMP_RANGES = {
  /** Editor font size (px). Distinct from preview clamp. */
  fontSizePx: { min: 10, max: 32 },
  /** Preview body font size (px). Must not reuse editor `fontSizePx`. */
  previewFontSizePx: { min: 12, max: 28 },
  autosaveIdleMs: { min: 500, max: 3_600_000 },
  recoveryIdleMs: { min: 500, max: 3_600_000 },
  recoveryRetentionDays: { min: 1, max: 365 },
} as const;

export const DEFAULT_APP_SETTINGS_V1: AppSettingsV1 = {
  schemaVersion: 1,
  locale: "system",
  onboardingDismissed: false,
  appearance: {
    appTheme: "system",
    previewTheme: "reading",
    reducedMotion: "system",
    paneOrder: "editor-preview",
  },
  editor: {
    fontFamily: "system-mono",
    fontSizePx: 14,
    lineWrapping: true,
    lineNumbers: true,
    tabSize: 2,
    indentWithTabs: false,
    highlightActiveLine: true,
    largeFileOverrides: {
      disableLineNumbers: true,
      disableActiveLineHighlight: true,
      forceLineWrapping: true,
    },
  },
  files: {
    cleanExternalChange: "auto-reload",
    autosaveOriginal: false,
    autosaveIdleMs: 30_000,
    preserveLineEndings: true,
    recoveryEnabled: true,
    recoveryIdleMs: 2_000,
    recoveryRetentionDays: 14,
    imageAssetsRelativeDir: "assets",
  },
  preview: {
    remoteImagePolicy: "ask",
    syncScroll: true,
    showFrontMatter: true,
    lineNumbers: false,
    fontSizePx: 16,
    fontFamily: "system-sans",
    customCss: "",
  },
  updates: {
    automaticChecks: false,
    channel: "stable",
  },
};

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function pickTabSize(value: unknown, fallback: TabSize): TabSize {
  if (value === 2 || value === 4 || value === 8) {
    return value;
  }
  return fallback;
}

function pickEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function pickString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function pickLargeFileOverrides(
  value: unknown,
  fallback: AppSettingsV1["editor"]["largeFileOverrides"],
): AppSettingsV1["editor"]["largeFileOverrides"] {
  const input =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  return {
    disableLineNumbers: pickBoolean(
      input.disableLineNumbers,
      fallback.disableLineNumbers,
    ),
    disableActiveLineHighlight: pickBoolean(
      input.disableActiveLineHighlight,
      fallback.disableActiveLineHighlight,
    ),
    forceLineWrapping: pickBoolean(input.forceLineWrapping, fallback.forceLineWrapping),
  };
}

export function clampAppSettingsV1(settings: AppSettingsV1): AppSettingsV1 {
  const customCss =
    settings.preview.customCss.length > CUSTOM_CSS_MAX_LENGTH
      ? settings.preview.customCss.slice(0, CUSTOM_CSS_MAX_LENGTH)
      : settings.preview.customCss;
  return {
    ...settings,
    appearance: {
      ...settings.appearance,
      paneOrder: pickEnum(
        settings.appearance.paneOrder,
        ["editor-preview", "preview-editor"] as const,
        DEFAULT_APP_SETTINGS_V1.appearance.paneOrder,
      ),
    },
    editor: {
      ...settings.editor,
      fontSizePx: clampNumber(
        settings.editor.fontSizePx,
        SETTINGS_CLAMP_RANGES.fontSizePx.min,
        SETTINGS_CLAMP_RANGES.fontSizePx.max,
        DEFAULT_APP_SETTINGS_V1.editor.fontSizePx,
      ),
      tabSize: pickTabSize(
        settings.editor.tabSize,
        DEFAULT_APP_SETTINGS_V1.editor.tabSize,
      ),
    },
    preview: {
      ...settings.preview,
      fontSizePx: clampNumber(
        settings.preview.fontSizePx,
        SETTINGS_CLAMP_RANGES.previewFontSizePx.min,
        SETTINGS_CLAMP_RANGES.previewFontSizePx.max,
        DEFAULT_APP_SETTINGS_V1.preview.fontSizePx,
      ),
      fontFamily: pickEnum(
        settings.preview.fontFamily,
        PREVIEW_FONT_FAMILY_VALUES,
        DEFAULT_APP_SETTINGS_V1.preview.fontFamily,
      ),
      customCss,
    },
    files: {
      ...settings.files,
      autosaveIdleMs: clampNumber(
        settings.files.autosaveIdleMs,
        SETTINGS_CLAMP_RANGES.autosaveIdleMs.min,
        SETTINGS_CLAMP_RANGES.autosaveIdleMs.max,
        DEFAULT_APP_SETTINGS_V1.files.autosaveIdleMs,
      ),
      recoveryIdleMs: clampNumber(
        settings.files.recoveryIdleMs,
        SETTINGS_CLAMP_RANGES.recoveryIdleMs.min,
        SETTINGS_CLAMP_RANGES.recoveryIdleMs.max,
        DEFAULT_APP_SETTINGS_V1.files.recoveryIdleMs,
      ),
      recoveryRetentionDays: clampNumber(
        settings.files.recoveryRetentionDays,
        SETTINGS_CLAMP_RANGES.recoveryRetentionDays.min,
        SETTINGS_CLAMP_RANGES.recoveryRetentionDays.max,
        DEFAULT_APP_SETTINGS_V1.files.recoveryRetentionDays,
      ),
      imageAssetsRelativeDir: clampImageAssetsRelativeDir(
        settings.files.imageAssetsRelativeDir,
      ),
    },
  };
}

export function mergeWithDefaults(partial: unknown): AppSettingsV1 {
  const input =
    typeof partial === "object" && partial !== null
      ? (partial as Record<string, unknown>)
      : {};
  const appearance =
    typeof input.appearance === "object" && input.appearance !== null
      ? (input.appearance as Record<string, unknown>)
      : {};
  const editor =
    typeof input.editor === "object" && input.editor !== null
      ? (input.editor as Record<string, unknown>)
      : {};
  const files =
    typeof input.files === "object" && input.files !== null
      ? (input.files as Record<string, unknown>)
      : {};
  const preview =
    typeof input.preview === "object" && input.preview !== null
      ? (input.preview as Record<string, unknown>)
      : {};
  const updates =
    typeof input.updates === "object" && input.updates !== null
      ? (input.updates as Record<string, unknown>)
      : {};

  const merged: AppSettingsV1 = {
    schemaVersion: 1,
    locale: pickEnum(
      input.locale,
      ["system", ...SUPPORTED_LOCALES] as const,
      DEFAULT_APP_SETTINGS_V1.locale,
    ),
    onboardingDismissed: pickBoolean(
      input.onboardingDismissed,
      DEFAULT_APP_SETTINGS_V1.onboardingDismissed,
    ),
    appearance: {
      appTheme: pickEnum(
        appearance.appTheme,
        ["system", "light", "dark"] as const,
        DEFAULT_APP_SETTINGS_V1.appearance.appTheme,
      ),
      previewTheme: pickEnum(
        appearance.previewTheme,
        ["reading", "technical"] as const,
        DEFAULT_APP_SETTINGS_V1.appearance.previewTheme,
      ),
      reducedMotion: pickEnum(
        appearance.reducedMotion,
        ["system", "on", "off"] as const,
        DEFAULT_APP_SETTINGS_V1.appearance.reducedMotion,
      ),
      paneOrder: pickEnum(
        appearance.paneOrder,
        ["editor-preview", "preview-editor"] as const,
        DEFAULT_APP_SETTINGS_V1.appearance.paneOrder,
      ),
    },
    editor: {
      fontFamily: pickEnum(
        editor.fontFamily,
        ["system-mono", "platform-mono"] as const,
        DEFAULT_APP_SETTINGS_V1.editor.fontFamily,
      ),
      fontSizePx: pickNumber(
        editor.fontSizePx,
        DEFAULT_APP_SETTINGS_V1.editor.fontSizePx,
      ),
      lineWrapping: pickBoolean(
        editor.lineWrapping,
        DEFAULT_APP_SETTINGS_V1.editor.lineWrapping,
      ),
      lineNumbers: pickBoolean(
        editor.lineNumbers,
        DEFAULT_APP_SETTINGS_V1.editor.lineNumbers,
      ),
      tabSize: pickTabSize(editor.tabSize, DEFAULT_APP_SETTINGS_V1.editor.tabSize),
      indentWithTabs: pickBoolean(
        editor.indentWithTabs,
        DEFAULT_APP_SETTINGS_V1.editor.indentWithTabs,
      ),
      highlightActiveLine: pickBoolean(
        editor.highlightActiveLine,
        DEFAULT_APP_SETTINGS_V1.editor.highlightActiveLine,
      ),
      largeFileOverrides: pickLargeFileOverrides(
        editor.largeFileOverrides,
        DEFAULT_APP_SETTINGS_V1.editor.largeFileOverrides,
      ),
    },
    files: {
      cleanExternalChange: pickEnum(
        files.cleanExternalChange,
        ["auto-reload", "prompt"] as const,
        DEFAULT_APP_SETTINGS_V1.files.cleanExternalChange,
      ),
      autosaveOriginal: pickBoolean(
        files.autosaveOriginal,
        DEFAULT_APP_SETTINGS_V1.files.autosaveOriginal,
      ),
      autosaveIdleMs: pickNumber(
        files.autosaveIdleMs,
        DEFAULT_APP_SETTINGS_V1.files.autosaveIdleMs,
      ),
      preserveLineEndings: pickBoolean(
        files.preserveLineEndings,
        DEFAULT_APP_SETTINGS_V1.files.preserveLineEndings,
      ),
      recoveryEnabled: pickBoolean(
        files.recoveryEnabled,
        DEFAULT_APP_SETTINGS_V1.files.recoveryEnabled,
      ),
      recoveryIdleMs: pickNumber(
        files.recoveryIdleMs,
        DEFAULT_APP_SETTINGS_V1.files.recoveryIdleMs,
      ),
      recoveryRetentionDays: pickNumber(
        files.recoveryRetentionDays,
        DEFAULT_APP_SETTINGS_V1.files.recoveryRetentionDays,
      ),
      imageAssetsRelativeDir: clampImageAssetsRelativeDir(
        files.imageAssetsRelativeDir ??
          DEFAULT_APP_SETTINGS_V1.files.imageAssetsRelativeDir,
      ),
    },
    preview: {
      remoteImagePolicy: pickEnum(
        preview.remoteImagePolicy,
        ["block", "ask", "allow"] as const,
        DEFAULT_APP_SETTINGS_V1.preview.remoteImagePolicy,
      ),
      syncScroll: pickBoolean(
        preview.syncScroll,
        DEFAULT_APP_SETTINGS_V1.preview.syncScroll,
      ),
      showFrontMatter: pickBoolean(
        preview.showFrontMatter,
        DEFAULT_APP_SETTINGS_V1.preview.showFrontMatter,
      ),
      lineNumbers: pickBoolean(
        preview.lineNumbers,
        DEFAULT_APP_SETTINGS_V1.preview.lineNumbers,
      ),
      fontSizePx: pickNumber(
        preview.fontSizePx,
        DEFAULT_APP_SETTINGS_V1.preview.fontSizePx,
      ),
      fontFamily: pickEnum(
        preview.fontFamily,
        PREVIEW_FONT_FAMILY_VALUES,
        DEFAULT_APP_SETTINGS_V1.preview.fontFamily,
      ),
      customCss: pickString(
        preview.customCss,
        DEFAULT_APP_SETTINGS_V1.preview.customCss,
      ),
    },
    updates: {
      automaticChecks: pickBoolean(
        updates.automaticChecks,
        DEFAULT_APP_SETTINGS_V1.updates.automaticChecks,
      ),
      channel: pickEnum(
        updates.channel,
        ["stable"] as const,
        DEFAULT_APP_SETTINGS_V1.updates.channel,
      ),
    },
  };

  return clampAppSettingsV1(merged);
}

function pickNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && !Number.isNaN(value) ? value : fallback;
}

export interface SettingsValidationResult {
  readonly settings: AppSettingsV1;
  readonly quarantined: boolean;
  readonly notified: boolean;
}

export function validateSettingsPayload(payload: unknown): SettingsValidationResult {
  if (payload === null || payload === undefined) {
    return { settings: DEFAULT_APP_SETTINGS_V1, quarantined: false, notified: false };
  }

  if (typeof payload !== "object") {
    return { settings: DEFAULT_APP_SETTINGS_V1, quarantined: true, notified: true };
  }

  const record = payload as Record<string, unknown>;
  const version = record.schemaVersion;

  if (version !== 1) {
    return {
      settings: mergeWithDefaults(record),
      quarantined: false,
      notified: false,
    };
  }

  return {
    settings: mergeWithDefaults(record),
    quarantined: false,
    notified: false,
  };
}
