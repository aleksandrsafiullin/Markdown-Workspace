import { useCallback, useId, useState, type ChangeEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAppContext } from "../../app/providers/AppProviders";
import {
  applySettingsPatch,
  resetSection,
  sectionSupportsReset,
  wasClamped,
  type SettingsCategoryId,
} from "../../application/settings/apply-settings-patch";
import {
  SETTINGS_CLAMP_RANGES,
  SUPPORTED_LOCALES,
  type AppLocale,
  type AppTheme,
  type CleanExternalChange,
  type EditorFontFamily,
  type PaneOrder,
  type PreviewFontFamily,
  type PreviewTheme,
  type ReducedMotion,
  type RemoteImagePolicy,
  type TabSize,
} from "../../domain/settings/app-settings-v1";
import { recoveryAdapter } from "../../infrastructure/tauri/recovery-adapter";
import { categoryTitleKey } from "./settings-categories";
import { SettingsResetDialog } from "./SettingsResetDialog";
import { ClearRecoveryDialog } from "./ClearRecoveryDialog";
import { ClearLogsDialog } from "./ClearLogsDialog";
import { DiagnosticsExportDialog } from "./DiagnosticsExportDialog";
import { HelpArticleDialog, type HelpArticleId } from "./HelpArticleDialog";
import { CustomCssEditor } from "./CustomCssEditor";
import { SettingsFieldHelp } from "./SettingsFieldHelp";
import {
  clearDiagnosticsLogs,
  exportDiagnosticsBundle,
  openDiagnosticsLogDirectory,
  previewDiagnostics,
} from "../../application/diagnostics/diagnostics-actions";
import { notifyInvokeError } from "../../application/notifications/notify-invoke-error";
import type { DiagnosticsPreview } from "../../domain/diagnostics/diagnostics-preview";
import { diagnosticsAdapter } from "../../infrastructure/tauri/diagnostics-adapter";
import { dialogAdapter } from "../../infrastructure/tauri/dialog-adapter";
import "./SettingsDetail.css";

interface SettingsDetailProps {
  readonly category: SettingsCategoryId;
  readonly searchQuery?: string;
  readonly highlightFieldIds?: readonly string[];
}

function FieldGroup({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="settings-detail__group">
      <legend className="settings-detail__legend">{title}</legend>
      {description ? <p className="settings-detail__helper">{description}</p> : null}
      <div className="settings-detail__fields">{children}</div>
    </fieldset>
  );
}

function fieldHelpId(controlId: string): string {
  return `${controlId}-help`;
}

function LabelLine({
  htmlFor,
  label,
  helpText,
}: {
  readonly htmlFor: string;
  readonly label: string;
  readonly helpText: string;
}) {
  return (
    <span className="settings-detail__label-line">
      <label htmlFor={htmlFor}>{label}</label>
      <SettingsFieldHelp
        helpId={fieldHelpId(htmlFor)}
        helpText={helpText}
        label={label}
      />
    </span>
  );
}

function ToggleRow({
  id,
  label,
  helpText,
  checked,
  onChange,
  className = "settings-detail__row",
}: {
  readonly id: string;
  readonly label: string;
  readonly helpText: string;
  readonly checked: boolean;
  readonly onChange: (value: boolean) => void;
  readonly className?: string;
}) {
  const helpId = fieldHelpId(id);
  return (
    <div className={className}>
      <LabelLine htmlFor={id} label={label} helpText={helpText} />
      <input
        id={id}
        type="checkbox"
        checked={checked}
        aria-describedby={helpId}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );
}

function SelectRow({
  id,
  label,
  helpText,
  value,
  className,
  disabled,
  onChange,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly helpText: string;
  readonly value: string | number;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
  readonly children: ReactNode;
}) {
  const helpId = fieldHelpId(id);
  return (
    <div className={className ?? "settings-detail__control"}>
      <LabelLine htmlFor={id} label={label} helpText={helpText} />
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={helpId}
        onChange={onChange}
      >
        {children}
      </select>
    </div>
  );
}

function ClampedNumberField({
  id,
  label,
  helpText,
  value,
  min,
  max,
  hintId,
  rangeHint,
  className,
  onCommit,
}: {
  readonly id: string;
  readonly label: string;
  readonly helpText: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly hintId: string;
  readonly rangeHint: string;
  readonly className?: string;
  readonly onCommit: (raw: string) => void;
}) {
  const helpId = fieldHelpId(id);
  return (
    <div className="settings-detail__number">
      <div className={className ?? "settings-detail__control"}>
        <LabelLine htmlFor={id} label={label} helpText={helpText} />
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          defaultValue={value}
          key={`${id}-${value}`}
          aria-describedby={`${helpId} ${hintId}`}
          onBlur={(event) => onCommit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
        />
      </div>
      <span id={hintId} className="settings-detail__range">
        {rangeHint}
      </span>
    </div>
  );
}

function ActionHelpRow({
  className,
  controlId,
  label,
  helpText,
  children,
}: {
  readonly className: string;
  readonly controlId: string;
  readonly label: string;
  readonly helpText: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={className}>
      <span className="settings-detail__action-row">
        {children}
        <SettingsFieldHelp
          helpId={fieldHelpId(controlId)}
          helpText={helpText}
          label={label}
        />
      </span>
    </div>
  );
}

export function SettingsDetail({
  category,
  highlightFieldIds = [],
}: SettingsDetailProps) {
  const { t } = useTranslation();
  const {
    settings,
    settingsQuarantined,
    updateSettings,
    resetSettings,
    notifications,
  } = useAppContext();
  const baseId = useId();

  const [resetKind, setResetKind] = useState<"section" | "all" | null>(null);
  const [clearRecoveryOpen, setClearRecoveryOpen] = useState(false);
  const [clearLogsOpen, setClearLogsOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagnosticsPreview, setDiagnosticsPreview] =
    useState<DiagnosticsPreview | null>(null);
  const [diagnosticsPreviewLoading, setDiagnosticsPreviewLoading] = useState(false);
  const [helpArticle, setHelpArticle] = useState<HelpArticleId | null>(null);
  const [busy, setBusy] = useState(false);
  const [clampMessage, setClampMessage] = useState<string | null>(null);
  const [largeFilesOpen, setLargeFilesOpen] = useState(false);

  const highlighted = new Set(highlightFieldIds);

  const persist = useCallback(
    async (next: ReturnType<typeof applySettingsPatch>) => {
      await updateSettings(next);
    },
    [updateSettings],
  );

  const commitNumber = useCallback(
    async (
      raw: string,
      field: keyof typeof SETTINGS_CLAMP_RANGES,
      apply: (value: number) => ReturnType<typeof applySettingsPatch>,
    ) => {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) {
        setClampMessage(t("settings.validation.invalidNumber"));
        return;
      }
      const next = apply(parsed);
      const applied =
        field === "fontSizePx"
          ? next.editor.fontSizePx
          : field === "previewFontSizePx"
            ? next.preview.fontSizePx
            : field === "autosaveIdleMs"
              ? next.files.autosaveIdleMs
              : field === "recoveryIdleMs"
                ? next.files.recoveryIdleMs
                : next.files.recoveryRetentionDays;
      if (wasClamped(parsed, applied)) {
        const range = SETTINGS_CLAMP_RANGES[field];
        setClampMessage(
          t("settings.validation.clamped", {
            min: range.min,
            max: range.max,
            value: applied,
          }),
        );
      } else {
        setClampMessage(null);
      }
      await persist(next);
    },
    [persist, t],
  );

  const handleConfirmReset = async () => {
    if (!resetKind) {
      return;
    }
    setBusy(true);
    try {
      if (resetKind === "all") {
        await resetSettings();
      } else {
        await persist(resetSection(settings, category));
      }
      setResetKind(null);
    } finally {
      setBusy(false);
    }
  };

  const handleClearRecovery = async () => {
    setBusy(true);
    try {
      await recoveryAdapter.clearAll();
      notifications.show({
        id: `recovery-cleared-${Date.now()}`,
        level: "info",
        message: t("settings.files.clearRecovery.success"),
      });
      setClearRecoveryOpen(false);
    } catch {
      notifications.show({
        id: `recovery-clear-failed-${Date.now()}`,
        level: "error",
        message: t("settings.errors.clearRecoveryFailed"),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenLogs = async () => {
    try {
      await openDiagnosticsLogDirectory(diagnosticsAdapter);
      notifications.show({
        id: `logs-opened-${Date.now()}`,
        level: "info",
        message: t("settings.privacy.openLogs.success"),
      });
    } catch (error) {
      notifyInvokeError(error, (key) =>
        t(key as "settings.privacy.diagnosticsDesktopOnly"),
      );
    }
  };

  const handleClearLogs = async () => {
    setBusy(true);
    try {
      const result = await clearDiagnosticsLogs(diagnosticsAdapter);
      notifications.show({
        id: `logs-cleared-${Date.now()}`,
        level: "info",
        message: t("settings.privacy.clearLogs.success", {
          count: result.clearedFiles,
        }),
      });
      setClearLogsOpen(false);
    } catch (error) {
      notifyInvokeError(error, (key) =>
        t(key as "settings.privacy.diagnosticsDesktopOnly"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleOpenDiagnostics = async () => {
    setDiagnosticsOpen(true);
    setDiagnosticsPreview(null);
    setDiagnosticsPreviewLoading(true);
    try {
      const preview = await previewDiagnostics(diagnosticsAdapter);
      setDiagnosticsPreview(preview);
    } catch (error) {
      setDiagnosticsOpen(false);
      notifyInvokeError(error, (key) =>
        t(key as "settings.privacy.diagnosticsDesktopOnly"),
      );
    } finally {
      setDiagnosticsPreviewLoading(false);
    }
  };

  const handleExportDiagnostics = async (includeLogs: boolean) => {
    setBusy(true);
    try {
      const outcome = await exportDiagnosticsBundle({
        diagnostics: diagnosticsAdapter,
        dialogs: dialogAdapter,
        includeLogs,
        saveDialogTitle: t("settings.privacy.diagnosticsExportTitle"),
      });
      if (outcome.kind === "cancelled") {
        return;
      }
      if (outcome.kind === "failed") {
        notifyInvokeError(outcome.error, (key) =>
          t(key as "settings.privacy.diagnosticsExportFailed"),
        );
        return;
      }
      notifications.show({
        id: `diagnostics-exported-${Date.now()}`,
        level: "info",
        message: t("settings.privacy.diagnosticsExportSuccess"),
      });
      setDiagnosticsOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const mark = (fieldId: string, className = "settings-detail__control") =>
    highlighted.has(fieldId) ? `${className} settings-detail__control--hit` : className;

  return (
    <section
      className="settings-detail"
      aria-labelledby={`${baseId}-title`}
      data-testid="settings-detail"
      data-category={category}
    >
      <header className="settings-detail__header">
        <h2 id={`${baseId}-title`}>
          {t(categoryTitleKey(category) as "settings.categories.general")}
        </h2>
        <div className="settings-detail__header-actions">
          {sectionSupportsReset(category) ? (
            <span className="settings-detail__header-action">
              <button
                type="button"
                className="settings-detail__text-btn"
                aria-describedby={fieldHelpId(`${baseId}-resetSection`)}
                onClick={() => setResetKind("section")}
              >
                {t("settings.reset.section")}
              </button>
              <SettingsFieldHelp
                helpId={fieldHelpId(`${baseId}-resetSection`)}
                helpText={t("settings.reset.sectionDescription")}
                label={t("settings.reset.section")}
              />
            </span>
          ) : null}
          <span className="settings-detail__header-action">
            <button
              type="button"
              className="settings-detail__text-btn"
              aria-describedby={fieldHelpId(`${baseId}-resetAll`)}
              onClick={() => setResetKind("all")}
            >
              {t("settings.reset.all")}
            </button>
            <SettingsFieldHelp
              helpId={fieldHelpId(`${baseId}-resetAll`)}
              helpText={t("settings.reset.allDescription")}
              label={t("settings.reset.all")}
            />
          </span>
        </div>
      </header>

      {settingsQuarantined ? (
        <div
          className="settings-detail__banner"
          role="status"
          data-testid="settings-quarantine-banner"
        >
          <p>{t("settings.quarantine.banner")}</p>
          <span className="settings-detail__header-action">
            <button
              type="button"
              className="ui-button ui-button--primary"
              aria-describedby={fieldHelpId(`${baseId}-quarantineResetAll`)}
              onClick={() => setResetKind("all")}
            >
              {t("settings.quarantine.resetAll")}
            </button>
            <SettingsFieldHelp
              helpId={fieldHelpId(`${baseId}-quarantineResetAll`)}
              helpText={t("settings.quarantine.resetAllDescription")}
              label={t("settings.quarantine.resetAllHelpLabel")}
            />
          </span>
        </div>
      ) : null}

      {clampMessage ? (
        <p
          className="settings-detail__clamp"
          role="status"
          data-testid="settings-clamp-message"
        >
          {clampMessage}
        </p>
      ) : null}

      {category === "general" ? (
        <FieldGroup
          title={t("settings.groups.language")}
          description={t("settings.groups.languageHelper")}
        >
          <SelectRow
            id={`${baseId}-locale`}
            label={t("settings.fields.locale.label")}
            helpText={t("settings.fields.locale.description")}
            className={mark("locale")}
            value={settings.locale}
            onChange={(event) =>
              void persist(
                applySettingsPatch(settings, {
                  locale: event.target.value as AppLocale,
                }),
              )
            }
          >
            <option value="system">{t("settings.options.locale.system")}</option>
            {SUPPORTED_LOCALES.map((code) => (
              <option key={code} value={code}>
                {t(`settings.options.locale.${code}`)}
                {t(`settings.options.locale.${code}`) ===
                t(`settings.options.locale.${code}`, { lng: code })
                  ? ""
                  : ` · ${t(`settings.options.locale.${code}`, { lng: code })}`}
              </option>
            ))}
          </SelectRow>
        </FieldGroup>
      ) : null}

      {category === "appearance" ? (
        <FieldGroup
          title={t("settings.groups.appearance")}
          description={t("settings.groups.appearanceHelper")}
        >
          <SelectRow
            id={`${baseId}-appTheme`}
            label={t("settings.fields.appTheme.label")}
            helpText={t("settings.fields.appTheme.description")}
            className={mark("appTheme")}
            value={settings.appearance.appTheme}
            onChange={(event) =>
              void persist(
                applySettingsPatch(settings, {
                  appearance: { appTheme: event.target.value as AppTheme },
                }),
              )
            }
          >
            <option value="system">{t("settings.theme.system")}</option>
            <option value="light">{t("settings.theme.light")}</option>
            <option value="dark">{t("settings.theme.dark")}</option>
          </SelectRow>
          <SelectRow
            id={`${baseId}-previewTheme`}
            label={t("settings.fields.previewTheme.label")}
            helpText={t("settings.fields.previewTheme.description")}
            className={mark("previewTheme")}
            value={settings.appearance.previewTheme}
            onChange={(event) =>
              void persist(
                applySettingsPatch(settings, {
                  appearance: {
                    previewTheme: event.target.value as PreviewTheme,
                  },
                }),
              )
            }
          >
            <option value="reading">
              {t("settings.options.previewTheme.reading")}
            </option>
            <option value="technical">
              {t("settings.options.previewTheme.technical")}
            </option>
          </SelectRow>
          <SelectRow
            id={`${baseId}-reducedMotion`}
            label={t("settings.fields.reducedMotion.label")}
            helpText={t("settings.fields.reducedMotion.description")}
            className={mark("reducedMotion")}
            value={settings.appearance.reducedMotion}
            onChange={(event) =>
              void persist(
                applySettingsPatch(settings, {
                  appearance: {
                    reducedMotion: event.target.value as ReducedMotion,
                  },
                }),
              )
            }
          >
            <option value="system">{t("settings.options.reducedMotion.system")}</option>
            <option value="on">{t("settings.options.reducedMotion.on")}</option>
            <option value="off">{t("settings.options.reducedMotion.off")}</option>
          </SelectRow>
          <SelectRow
            id={`${baseId}-paneOrder`}
            label={t("settings.fields.paneOrder.label")}
            helpText={t("settings.fields.paneOrder.description")}
            className={mark("paneOrder")}
            value={settings.appearance.paneOrder}
            onChange={(event) =>
              void persist(
                applySettingsPatch(settings, {
                  appearance: {
                    paneOrder: event.target.value as PaneOrder,
                  },
                }),
              )
            }
          >
            <option value="editor-preview">
              {t("settings.options.paneOrder.editorPreview")}
            </option>
            <option value="preview-editor">
              {t("settings.options.paneOrder.previewEditor")}
            </option>
          </SelectRow>
        </FieldGroup>
      ) : null}

      {category === "editor" ? (
        <>
          <FieldGroup
            title={t("settings.groups.editor")}
            description={t("settings.groups.editorHelper")}
          >
            <SelectRow
              id={`${baseId}-fontFamily`}
              label={t("settings.fields.fontFamily.label")}
              helpText={t("settings.fields.fontFamily.description")}
              className={mark("fontFamily")}
              value={settings.editor.fontFamily}
              onChange={(event) =>
                void persist(
                  applySettingsPatch(settings, {
                    editor: {
                      fontFamily: event.target.value as EditorFontFamily,
                    },
                  }),
                )
              }
            >
              <option value="system-mono">
                {t("settings.options.fontFamily.systemMono")}
              </option>
              <option value="platform-mono">
                {t("settings.options.fontFamily.platformMono")}
              </option>
            </SelectRow>
            <ClampedNumberField
              id={`${baseId}-fontSizePx`}
              label={t("settings.fields.fontSizePx.label")}
              helpText={t("settings.fields.fontSizePx.description")}
              value={settings.editor.fontSizePx}
              min={SETTINGS_CLAMP_RANGES.fontSizePx.min}
              max={SETTINGS_CLAMP_RANGES.fontSizePx.max}
              hintId={`${baseId}-fontSizePx-hint`}
              rangeHint={t("settings.validation.rangeHint", {
                min: SETTINGS_CLAMP_RANGES.fontSizePx.min,
                max: SETTINGS_CLAMP_RANGES.fontSizePx.max,
              })}
              className={mark("fontSizePx")}
              onCommit={(raw) =>
                void commitNumber(raw, "fontSizePx", (value) =>
                  applySettingsPatch(settings, { editor: { fontSizePx: value } }),
                )
              }
            />
            <ToggleRow
              id={`${baseId}-lineWrapping`}
              label={t("settings.fields.lineWrapping.label")}
              helpText={t("settings.fields.lineWrapping.description")}
              checked={settings.editor.lineWrapping}
              onChange={(value) =>
                void persist(
                  applySettingsPatch(settings, { editor: { lineWrapping: value } }),
                )
              }
            />
            <ToggleRow
              id={`${baseId}-lineNumbers`}
              label={t("settings.fields.lineNumbers.label")}
              helpText={t("settings.fields.lineNumbers.description")}
              checked={settings.editor.lineNumbers}
              onChange={(value) =>
                void persist(
                  applySettingsPatch(settings, { editor: { lineNumbers: value } }),
                )
              }
            />
            <SelectRow
              id={`${baseId}-tabSize`}
              label={t("settings.fields.tabSize.label")}
              helpText={t("settings.fields.tabSize.description")}
              className={mark("tabSize")}
              value={settings.editor.tabSize}
              onChange={(event) =>
                void persist(
                  applySettingsPatch(settings, {
                    editor: { tabSize: Number(event.target.value) as TabSize },
                  }),
                )
              }
            >
              <option value={2}>2</option>
              <option value={4}>4</option>
              <option value={8}>8</option>
            </SelectRow>
            <ToggleRow
              id={`${baseId}-indentWithTabs`}
              label={t("settings.fields.indentWithTabs.label")}
              helpText={t("settings.fields.indentWithTabs.description")}
              checked={settings.editor.indentWithTabs}
              onChange={(value) =>
                void persist(
                  applySettingsPatch(settings, { editor: { indentWithTabs: value } }),
                )
              }
            />
            <ToggleRow
              id={`${baseId}-highlightActiveLine`}
              label={t("settings.fields.highlightActiveLine.label")}
              helpText={t("settings.fields.highlightActiveLine.description")}
              checked={settings.editor.highlightActiveLine}
              onChange={(value) =>
                void persist(
                  applySettingsPatch(settings, {
                    editor: { highlightActiveLine: value },
                  }),
                )
              }
            />
          </FieldGroup>
          <div className={mark("largeFileOverrides", "settings-detail__disclosure")}>
            <div className="settings-detail__disclosure-head">
              <button
                type="button"
                className="settings-detail__disclosure-toggle"
                aria-expanded={largeFilesOpen}
                aria-controls={largeFilesOpen ? `${baseId}-lfo-panel` : undefined}
                aria-describedby={fieldHelpId(`${baseId}-largeFileOverrides`)}
                onClick={() => setLargeFilesOpen((open) => !open)}
              >
                {t("settings.fields.largeFileOverrides.label")}
              </button>
              <SettingsFieldHelp
                helpId={fieldHelpId(`${baseId}-largeFileOverrides`)}
                helpText={t("settings.fields.largeFileOverrides.description")}
                label={t("settings.fields.largeFileOverrides.label")}
              />
            </div>
            {largeFilesOpen ? (
              <div
                id={`${baseId}-lfo-panel`}
                className="settings-detail__disclosure-panel"
              >
                <ToggleRow
                  id={`${baseId}-lfo-lineNumbers`}
                  label={t("settings.fields.lfoDisableLineNumbers.label")}
                  helpText={t("settings.fields.lfoDisableLineNumbers.description")}
                  checked={settings.editor.largeFileOverrides.disableLineNumbers}
                  onChange={(value) =>
                    void persist(
                      applySettingsPatch(settings, {
                        editor: { largeFileOverrides: { disableLineNumbers: value } },
                      }),
                    )
                  }
                />
                <ToggleRow
                  id={`${baseId}-lfo-activeLine`}
                  label={t("settings.fields.lfoDisableActiveLine.label")}
                  helpText={t("settings.fields.lfoDisableActiveLine.description")}
                  checked={
                    settings.editor.largeFileOverrides.disableActiveLineHighlight
                  }
                  onChange={(value) =>
                    void persist(
                      applySettingsPatch(settings, {
                        editor: {
                          largeFileOverrides: { disableActiveLineHighlight: value },
                        },
                      }),
                    )
                  }
                />
                <ToggleRow
                  id={`${baseId}-lfo-wrap`}
                  label={t("settings.fields.lfoForceWrap.label")}
                  helpText={t("settings.fields.lfoForceWrap.description")}
                  checked={settings.editor.largeFileOverrides.forceLineWrapping}
                  onChange={(value) =>
                    void persist(
                      applySettingsPatch(settings, {
                        editor: { largeFileOverrides: { forceLineWrapping: value } },
                      }),
                    )
                  }
                />
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {category === "preview" ? (
        <FieldGroup
          title={t("settings.groups.preview")}
          description={t("settings.groups.previewHelper")}
        >
          <SelectRow
            id={`${baseId}-remoteImagePolicy`}
            label={t("settings.fields.remoteImagePolicy.label")}
            helpText={t("settings.fields.remoteImagePolicy.description")}
            className={mark("remoteImagePolicy")}
            value={settings.preview.remoteImagePolicy}
            onChange={(event) =>
              void persist(
                applySettingsPatch(settings, {
                  preview: {
                    remoteImagePolicy: event.target.value as RemoteImagePolicy,
                  },
                }),
              )
            }
          >
            <option value="block">
              {t("settings.options.remoteImagePolicy.block")}
            </option>
            <option value="ask">{t("settings.options.remoteImagePolicy.ask")}</option>
            <option value="allow">
              {t("settings.options.remoteImagePolicy.allow")}
            </option>
          </SelectRow>
          <ToggleRow
            id={`${baseId}-syncScroll`}
            label={t("settings.fields.syncScroll.label")}
            helpText={t("settings.fields.syncScroll.description")}
            checked={settings.preview.syncScroll}
            onChange={(value) =>
              void persist(
                applySettingsPatch(settings, { preview: { syncScroll: value } }),
              )
            }
          />
          <ToggleRow
            id={`${baseId}-showFrontMatter`}
            label={t("settings.fields.showFrontMatter.label")}
            helpText={t("settings.fields.showFrontMatter.description")}
            checked={settings.preview.showFrontMatter}
            onChange={(value) =>
              void persist(
                applySettingsPatch(settings, {
                  preview: { showFrontMatter: value },
                }),
              )
            }
          />
          <ToggleRow
            id={`${baseId}-previewLineNumbers`}
            label={t("settings.fields.previewLineNumbers.label")}
            helpText={t("settings.fields.previewLineNumbers.description")}
            checked={settings.preview.lineNumbers}
            className={mark("previewLineNumbers", "settings-detail__row")}
            onChange={(value) =>
              void persist(
                applySettingsPatch(settings, { preview: { lineNumbers: value } }),
              )
            }
          />
          <ClampedNumberField
            id={`${baseId}-previewFontSizePx`}
            label={t("settings.fields.previewFontSizePx.label")}
            helpText={t("settings.fields.previewFontSizePx.description")}
            value={settings.preview.fontSizePx}
            min={SETTINGS_CLAMP_RANGES.previewFontSizePx.min}
            max={SETTINGS_CLAMP_RANGES.previewFontSizePx.max}
            hintId={`${baseId}-previewFontSizePx-hint`}
            rangeHint={t("settings.validation.rangeHint", {
              min: SETTINGS_CLAMP_RANGES.previewFontSizePx.min,
              max: SETTINGS_CLAMP_RANGES.previewFontSizePx.max,
            })}
            className={mark("previewFontSizePx")}
            onCommit={(raw) =>
              void commitNumber(raw, "previewFontSizePx", (value) =>
                applySettingsPatch(settings, { preview: { fontSizePx: value } }),
              )
            }
          />
          <SelectRow
            id={`${baseId}-previewFontFamily`}
            label={t("settings.fields.previewFontFamily.label")}
            helpText={t("settings.fields.previewFontFamily.description")}
            className={mark("previewFontFamily")}
            value={settings.preview.fontFamily}
            onChange={(event) =>
              void persist(
                applySettingsPatch(settings, {
                  preview: {
                    fontFamily: event.target.value as PreviewFontFamily,
                  },
                }),
              )
            }
          >
            <option value="system-sans">
              {t("settings.options.previewFontFamily.systemSans")}
            </option>
            <option value="serif">
              {t("settings.options.previewFontFamily.serif")}
            </option>
            <option value="system-mono">
              {t("settings.options.previewFontFamily.systemMono")}
            </option>
          </SelectRow>
        </FieldGroup>
      ) : null}

      {category === "files" ? (
        <>
          <FieldGroup
            title={t("settings.groups.externalChanges")}
            description={t("settings.groups.externalChangesHelper")}
          >
            <SelectRow
              id={`${baseId}-cleanExternalChange`}
              label={t("settings.fields.cleanExternalChange.label")}
              helpText={t("settings.fields.cleanExternalChange.description")}
              className={mark("cleanExternalChange")}
              value={settings.files.cleanExternalChange}
              onChange={(event) =>
                void persist(
                  applySettingsPatch(settings, {
                    files: {
                      cleanExternalChange: event.target.value as CleanExternalChange,
                    },
                  }),
                )
              }
            >
              <option value="auto-reload">
                {t("settings.options.cleanExternalChange.autoReload")}
              </option>
              <option value="prompt">
                {t("settings.options.cleanExternalChange.prompt")}
              </option>
            </SelectRow>
            <ToggleRow
              id={`${baseId}-preserveLineEndings`}
              label={t("settings.fields.preserveLineEndings.label")}
              helpText={t("settings.fields.preserveLineEndings.description")}
              checked={settings.files.preserveLineEndings}
              onChange={(value) =>
                void persist(
                  applySettingsPatch(settings, {
                    files: { preserveLineEndings: value },
                  }),
                )
              }
            />
          </FieldGroup>
          <FieldGroup
            title={t("settings.groups.imageAssets")}
            description={t("settings.groups.imageAssetsHelper")}
          >
            <div className={mark("imageAssetsRelativeDir")}>
              <LabelLine
                htmlFor={`${baseId}-imageAssetsRelativeDir`}
                label={t("settings.fields.imageAssetsRelativeDir.label")}
                helpText={t("settings.fields.imageAssetsRelativeDir.description")}
              />
              <input
                id={`${baseId}-imageAssetsRelativeDir`}
                type="text"
                value={settings.files.imageAssetsRelativeDir}
                spellCheck={false}
                autoComplete="off"
                aria-describedby={fieldHelpId(`${baseId}-imageAssetsRelativeDir`)}
                onChange={(event) =>
                  void persist(
                    applySettingsPatch(settings, {
                      files: { imageAssetsRelativeDir: event.target.value },
                    }),
                  )
                }
              />
            </div>
          </FieldGroup>
          <FieldGroup
            title={t("settings.groups.autosave")}
            description={t("settings.groups.autosaveHelper")}
          >
            <ToggleRow
              id={`${baseId}-autosaveOriginal`}
              label={t("settings.fields.autosaveOriginal.label")}
              helpText={t("settings.fields.autosaveOriginal.description")}
              checked={settings.files.autosaveOriginal}
              onChange={(value) =>
                void persist(
                  applySettingsPatch(settings, {
                    files: { autosaveOriginal: value },
                  }),
                )
              }
            />
            <ClampedNumberField
              id={`${baseId}-autosaveIdleMs`}
              label={t("settings.fields.autosaveIdleMs.label")}
              helpText={t("settings.fields.autosaveIdleMs.description")}
              value={settings.files.autosaveIdleMs}
              min={SETTINGS_CLAMP_RANGES.autosaveIdleMs.min}
              max={SETTINGS_CLAMP_RANGES.autosaveIdleMs.max}
              hintId={`${baseId}-autosaveIdleMs-hint`}
              rangeHint={t("settings.validation.rangeHint", {
                min: SETTINGS_CLAMP_RANGES.autosaveIdleMs.min,
                max: SETTINGS_CLAMP_RANGES.autosaveIdleMs.max,
              })}
              className={mark("autosaveIdleMs")}
              onCommit={(raw) =>
                void commitNumber(raw, "autosaveIdleMs", (value) =>
                  applySettingsPatch(settings, { files: { autosaveIdleMs: value } }),
                )
              }
            />
          </FieldGroup>
          <FieldGroup
            title={t("settings.groups.recovery")}
            description={t("settings.groups.recoveryHelper")}
          >
            <ToggleRow
              id={`${baseId}-recoveryEnabled`}
              label={t("settings.fields.recoveryEnabled.label")}
              helpText={t("settings.fields.recoveryEnabled.description")}
              checked={settings.files.recoveryEnabled}
              onChange={(value) =>
                void persist(
                  applySettingsPatch(settings, {
                    files: { recoveryEnabled: value },
                  }),
                )
              }
            />
            <ClampedNumberField
              id={`${baseId}-recoveryIdleMs`}
              label={t("settings.fields.recoveryIdleMs.label")}
              helpText={t("settings.fields.recoveryIdleMs.description")}
              value={settings.files.recoveryIdleMs}
              min={SETTINGS_CLAMP_RANGES.recoveryIdleMs.min}
              max={SETTINGS_CLAMP_RANGES.recoveryIdleMs.max}
              hintId={`${baseId}-recoveryIdleMs-hint`}
              rangeHint={t("settings.validation.rangeHint", {
                min: SETTINGS_CLAMP_RANGES.recoveryIdleMs.min,
                max: SETTINGS_CLAMP_RANGES.recoveryIdleMs.max,
              })}
              className={mark("recoveryIdleMs")}
              onCommit={(raw) =>
                void commitNumber(raw, "recoveryIdleMs", (value) =>
                  applySettingsPatch(settings, { files: { recoveryIdleMs: value } }),
                )
              }
            />
            <ClampedNumberField
              id={`${baseId}-recoveryRetentionDays`}
              label={t("settings.fields.recoveryRetentionDays.label")}
              helpText={t("settings.fields.recoveryRetentionDays.description")}
              value={settings.files.recoveryRetentionDays}
              min={SETTINGS_CLAMP_RANGES.recoveryRetentionDays.min}
              max={SETTINGS_CLAMP_RANGES.recoveryRetentionDays.max}
              hintId={`${baseId}-recoveryRetentionDays-hint`}
              rangeHint={t("settings.validation.rangeHint", {
                min: SETTINGS_CLAMP_RANGES.recoveryRetentionDays.min,
                max: SETTINGS_CLAMP_RANGES.recoveryRetentionDays.max,
              })}
              className={mark("recoveryRetentionDays")}
              onCommit={(raw) =>
                void commitNumber(raw, "recoveryRetentionDays", (value) =>
                  applySettingsPatch(settings, {
                    files: { recoveryRetentionDays: value },
                  }),
                )
              }
            />
            <ActionHelpRow
              className={mark("clearRecovery", "settings-detail__action-block")}
              controlId={`${baseId}-clearRecovery`}
              label={t("settings.files.clearRecovery.label")}
              helpText={t("settings.files.clearRecovery.description")}
            >
              <button
                type="button"
                className="ui-button ui-button--primary"
                data-testid="clear-recovery-button"
                aria-describedby={fieldHelpId(`${baseId}-clearRecovery`)}
                onClick={() => setClearRecoveryOpen(true)}
              >
                {t("settings.files.clearRecovery.label")}
              </button>
            </ActionHelpRow>
          </FieldGroup>
        </>
      ) : null}

      {category === "privacy" ? (
        <FieldGroup
          title={t("settings.groups.privacy")}
          description={t("settings.groups.privacyHelper")}
        >
          <ActionHelpRow
            className={mark("privacyHelp", "settings-detail__action-block")}
            controlId={`${baseId}-privacyHelp`}
            label={t("settings.privacy.helpPrivacy")}
            helpText={t("settings.privacy.helpPrivacyDescription")}
          >
            <button
              type="button"
              className="settings-detail__link-btn"
              aria-describedby={fieldHelpId(`${baseId}-privacyHelp`)}
              onClick={() => setHelpArticle("privacy")}
            >
              {t("settings.privacy.helpPrivacy")}
            </button>
          </ActionHelpRow>
          <ActionHelpRow
            className={mark("dataSafetyHelp", "settings-detail__action-block")}
            controlId={`${baseId}-dataSafetyHelp`}
            label={t("settings.privacy.helpDataSafety")}
            helpText={t("settings.privacy.helpDataSafetyDescription")}
          >
            <button
              type="button"
              className="settings-detail__link-btn"
              aria-describedby={fieldHelpId(`${baseId}-dataSafetyHelp`)}
              onClick={() => setHelpArticle("data-safety")}
            >
              {t("settings.privacy.helpDataSafety")}
            </button>
          </ActionHelpRow>
          <ActionHelpRow
            className={mark("openLogs", "settings-detail__action-block")}
            controlId={`${baseId}-openLogs`}
            label={t("settings.privacy.openLogs.label")}
            helpText={t("settings.privacy.openLogs.description")}
          >
            <button
              type="button"
              className="ui-button ui-button--ghost"
              data-testid="open-logs-button"
              aria-describedby={fieldHelpId(`${baseId}-openLogs`)}
              onClick={() => void handleOpenLogs()}
            >
              {t("settings.privacy.openLogs.label")}
            </button>
          </ActionHelpRow>
          <ActionHelpRow
            className={mark("clearLogs", "settings-detail__action-block")}
            controlId={`${baseId}-clearLogs`}
            label={t("settings.privacy.clearLogs.label")}
            helpText={t("settings.privacy.clearLogs.description")}
          >
            <button
              type="button"
              className="ui-button ui-button--ghost"
              data-testid="clear-logs-button"
              aria-describedby={fieldHelpId(`${baseId}-clearLogs`)}
              onClick={() => setClearLogsOpen(true)}
            >
              {t("settings.privacy.clearLogs.label")}
            </button>
          </ActionHelpRow>
          <ActionHelpRow
            className={mark("diagnosticsExport", "settings-detail__action-block")}
            controlId={`${baseId}-diagnosticsExport`}
            label={t("settings.privacy.diagnosticsExport")}
            helpText={t("settings.privacy.diagnosticsExportDescription")}
          >
            <button
              type="button"
              className="ui-button ui-button--primary"
              data-testid="diagnostics-export-button"
              aria-describedby={fieldHelpId(`${baseId}-diagnosticsExport`)}
              onClick={() => void handleOpenDiagnostics()}
            >
              {t("settings.privacy.diagnosticsExport")}
            </button>
          </ActionHelpRow>
        </FieldGroup>
      ) : null}

      {category === "updates" && import.meta.env.VITE_MW_MANUAL_BETA === "1" ? (
        <FieldGroup title={t("settings.groups.updates")}>
          <p className="settings-detail__helper">{t("about.updater.manualBeta")}</p>
        </FieldGroup>
      ) : category === "updates" ? (
        <FieldGroup
          title={t("settings.groups.updates")}
          description={t("settings.groups.updatesHelper")}
        >
          <ToggleRow
            id={`${baseId}-automaticChecks`}
            label={t("settings.fields.automaticChecks.label")}
            helpText={t("settings.fields.automaticChecks.description")}
            checked={settings.updates.automaticChecks}
            onChange={(value) =>
              void persist(
                applySettingsPatch(settings, {
                  updates: { automaticChecks: value },
                }),
              )
            }
          />
          <SelectRow
            id={`${baseId}-channel`}
            label={t("settings.fields.updateChannel.label")}
            helpText={t("settings.fields.updateChannel.description")}
            className={mark("updateChannel")}
            value={settings.updates.channel}
            disabled
          >
            <option value="stable">{t("settings.options.updateChannel.stable")}</option>
          </SelectRow>
        </FieldGroup>
      ) : null}

      {category === "advanced" ? (
        <FieldGroup
          title={t("settings.groups.advanced")}
          description={t("settings.groups.advancedHelper")}
        >
          <CustomCssEditor
            value={settings.preview.customCss}
            baseId={baseId}
            markClass={mark("customCss", "settings-detail__action-block")}
            onPersist={async (css) => {
              await persist(
                applySettingsPatch(settings, {
                  preview: { customCss: css },
                }),
              );
            }}
          />
        </FieldGroup>
      ) : null}

      {resetKind ? (
        <SettingsResetDialog
          kind={resetKind}
          sectionLabel={t(categoryTitleKey(category) as "settings.categories.general")}
          busy={busy}
          onConfirm={() => void handleConfirmReset()}
          onCancel={() => setResetKind(null)}
        />
      ) : null}
      {clearRecoveryOpen ? (
        <ClearRecoveryDialog
          busy={busy}
          onConfirm={() => void handleClearRecovery()}
          onCancel={() => setClearRecoveryOpen(false)}
        />
      ) : null}
      {clearLogsOpen ? (
        <ClearLogsDialog
          busy={busy}
          onConfirm={() => void handleClearLogs()}
          onCancel={() => setClearLogsOpen(false)}
        />
      ) : null}
      {diagnosticsOpen ? (
        <DiagnosticsExportDialog
          preview={diagnosticsPreview}
          loadingPreview={diagnosticsPreviewLoading}
          busy={busy}
          onExport={(includeLogs) => void handleExportDiagnostics(includeLogs)}
          onCancel={() => setDiagnosticsOpen(false)}
        />
      ) : null}
      {helpArticle ? (
        <HelpArticleDialog
          key={helpArticle}
          articleId={helpArticle}
          onClose={() => setHelpArticle(null)}
        />
      ) : null}
    </section>
  );
}
