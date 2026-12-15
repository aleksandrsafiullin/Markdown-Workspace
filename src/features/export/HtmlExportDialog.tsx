import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import {
  createDefaultHtmlExportOptions,
  type ExportAssetMode,
  type HtmlExportOptions,
} from "../../domain/export/export-options";
import type { PreviewTheme } from "../../domain/settings/app-settings-v1";
import "./HtmlExportDialog.css";

export interface HtmlExportDialogProps {
  readonly markdown: string;
  readonly displayName: string;
  readonly theme: PreviewTheme;
  readonly showFrontMatter: boolean;
  readonly hasValidCustomCss: boolean;
  readonly busy?: boolean;
  readonly onExport: (options: HtmlExportOptions) => void;
  readonly onCancel: () => void;
}

export function HtmlExportDialog({
  markdown,
  displayName,
  theme,
  showFrontMatter,
  hasValidCustomCss,
  busy = false,
  onExport,
  onCancel,
}: HtmlExportDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState<HtmlExportOptions>(() =>
    createDefaultHtmlExportOptions({
      markdown,
      displayName,
      previewTheme: theme,
      showFrontMatter,
      customCssAvailable: hasValidCustomCss,
    }),
  );

  useFocusTrap(containerRef, {
    initialFocusRef: firstFieldRef,
    onEscape: busy ? undefined : onCancel,
  });

  const setField = <K extends keyof HtmlExportOptions>(
    key: K,
    value: HtmlExportOptions[K],
  ) => {
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div
      ref={containerRef}
      className="html-export"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="html-export-dialog"
    >
      <button
        type="button"
        className="html-export__backdrop"
        aria-label={t("export.html.cancel")}
        tabIndex={-1}
        disabled={busy}
        onClick={busy ? undefined : onCancel}
      />
      <div className="html-export__panel">
        <header className="html-export__header">
          <h2 id={titleId}>{t("export.html.title")}</h2>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={onCancel}
            aria-label={t("export.html.cancel")}
          >
            {t("export.html.cancel")}
          </Button>
        </header>

        <div className="html-export__body">
          <label className="html-export__field" htmlFor="html-export-page-title">
            <span>{t("export.html.pageTitle")}</span>
            <input
              ref={firstFieldRef}
              id="html-export-page-title"
              type="text"
              value={options.title}
              disabled={busy}
              onChange={(event) => setField("title", event.target.value)}
            />
          </label>

          <label className="html-export__field" htmlFor="html-export-theme">
            <span>{t("export.html.theme")}</span>
            <select
              id="html-export-theme"
              value={options.theme}
              disabled={busy}
              onChange={(event) =>
                setField("theme", event.target.value as PreviewTheme)
              }
            >
              <option value="reading">{t("export.html.themeReading")}</option>
              <option value="technical">{t("export.html.themeTechnical")}</option>
            </select>
          </label>

          <fieldset className="html-export__fieldset">
            <legend>{t("export.html.assetMode")}</legend>
            {(
              [
                ["portable", "export.html.assetPortable"],
                ["linked", "export.html.assetLinked"],
                ["omit", "export.html.assetOmit"],
              ] as const
            ).map(([value, labelKey]) => (
              <label key={value} className="html-export__radio">
                <input
                  type="radio"
                  name="html-export-asset-mode"
                  value={value}
                  checked={options.assetMode === value}
                  disabled={busy}
                  onChange={() => setField("assetMode", value as ExportAssetMode)}
                />
                <span>{t(labelKey)}</span>
              </label>
            ))}
          </fieldset>

          <label className="html-export__check">
            <input
              type="checkbox"
              checked={options.includeFrontMatter}
              disabled={busy}
              onChange={(event) => setField("includeFrontMatter", event.target.checked)}
            />
            <span>{t("export.html.includeFrontMatter")}</span>
          </label>
          <label className="html-export__check">
            <input
              type="checkbox"
              checked={options.includeSourceFilename}
              disabled={busy}
              onChange={(event) =>
                setField("includeSourceFilename", event.target.checked)
              }
            />
            <span>{t("export.html.includeSourceFilename")}</span>
          </label>
          <label className="html-export__check">
            <input
              type="checkbox"
              checked={options.includeExportDate}
              disabled={busy}
              onChange={(event) => setField("includeExportDate", event.target.checked)}
            />
            <span>{t("export.html.includeExportDate")}</span>
          </label>
          <label className="html-export__check">
            <input
              type="checkbox"
              checked={options.includeCustomCss}
              disabled={busy || !hasValidCustomCss}
              onChange={(event) => setField("includeCustomCss", event.target.checked)}
            />
            <span>{t("export.html.includeCustomCss")}</span>
          </label>
        </div>

        <footer className="html-export__actions">
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
            {t("export.html.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => onExport(options)}
          >
            {busy ? t("export.html.exporting") : t("export.html.export")}
          </Button>
        </footer>
      </div>
    </div>
  );
}
