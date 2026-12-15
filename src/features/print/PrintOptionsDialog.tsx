import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import {
  PRINT_MARGIN_PRESETS,
  PRINT_PAGE_SIZES,
  type PrintMarginPreset,
  type PrintPageSize,
  type PrintViewOptions,
} from "../../domain/print/print-options";
import type { PreviewTheme } from "../../domain/settings/app-settings-v1";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import "./PrintOptionsDialog.css";

const PAGE_SIZE_LABELS: Readonly<Record<PrintPageSize, TranslationKey>> = {
  a4: "print.pageSizeA4",
  letter: "print.pageSizeLetter",
  legal: "print.pageSizeLegal",
};

const MARGIN_LABELS: Readonly<Record<PrintMarginPreset, TranslationKey>> = {
  default: "print.marginsDefault",
  narrow: "print.marginsNarrow",
  moderate: "print.marginsModerate",
  wide: "print.marginsWide",
};

export interface PrintOptionsDialogProps {
  readonly options: PrintViewOptions;
  readonly hasValidCustomCss: boolean;
  /** False while the sanitized document is still being prepared. */
  readonly ready: boolean;
  /** Localized preparation warnings, shown in the panel because it covers the surface. */
  readonly warnings: readonly string[];
  /**
   * Localized failure of the last print attempt. Shown here rather than as a toast: the
   * notification host sits under the print surface (P8-02 review H2 / M2).
   */
  readonly error: string | null;
  readonly onChange: (options: PrintViewOptions) => void;
  readonly onPrint: () => void;
  readonly onCancel: () => void;
}

export function PrintOptionsDialog({
  options,
  hasValidCustomCss,
  ready,
  warnings,
  error,
  onChange,
  onPrint,
  onCancel,
}: PrintOptionsDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useFocusTrap(containerRef, {
    initialFocusRef: firstFieldRef,
    onEscape: onCancel,
  });

  const setField = <K extends keyof PrintViewOptions>(
    key: K,
    value: PrintViewOptions[K],
  ) => {
    onChange({ ...options, [key]: value });
  };

  return (
    <div
      ref={containerRef}
      className="print-options"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="print-options-dialog"
    >
      <div className="print-options__panel">
        <header className="print-options__header">
          <h2 id={titleId}>{t("print.title")}</h2>
        </header>

        <div className="print-options__body">
          <label className="print-options__field" htmlFor="print-page-title">
            <span>{t("print.pageTitle")}</span>
            <input
              ref={firstFieldRef}
              id="print-page-title"
              type="text"
              value={options.title}
              onChange={(event) => setField("title", event.target.value)}
            />
          </label>

          <label className="print-options__field" htmlFor="print-theme">
            <span>{t("print.theme")}</span>
            <select
              id="print-theme"
              value={options.theme}
              onChange={(event) =>
                setField("theme", event.target.value as PreviewTheme)
              }
            >
              <option value="reading">{t("print.themeReading")}</option>
              <option value="technical">{t("print.themeTechnical")}</option>
            </select>
          </label>

          <label className="print-options__field" htmlFor="print-page-size">
            <span>{t("print.pageSize")}</span>
            <select
              id="print-page-size"
              value={options.pageSize}
              onChange={(event) =>
                setField("pageSize", event.target.value as PrintPageSize)
              }
            >
              {PRINT_PAGE_SIZES.map((value) => (
                <option key={value} value={value}>
                  {t(PAGE_SIZE_LABELS[value])}
                </option>
              ))}
            </select>
          </label>

          <label className="print-options__field" htmlFor="print-margins">
            <span>{t("print.margins")}</span>
            <select
              id="print-margins"
              value={options.margins}
              onChange={(event) =>
                setField("margins", event.target.value as PrintMarginPreset)
              }
            >
              {PRINT_MARGIN_PRESETS.map((value) => (
                <option key={value} value={value}>
                  {t(MARGIN_LABELS[value])}
                </option>
              ))}
            </select>
          </label>

          <label className="print-options__check">
            <input
              type="checkbox"
              checked={options.includeFrontMatter}
              onChange={(event) => setField("includeFrontMatter", event.target.checked)}
            />
            <span>{t("print.includeFrontMatter")}</span>
          </label>
          <label className="print-options__check">
            <input
              type="checkbox"
              checked={options.includeSourceFilename}
              onChange={(event) =>
                setField("includeSourceFilename", event.target.checked)
              }
            />
            <span>{t("print.includeSourceFilename")}</span>
          </label>
          <label className="print-options__check">
            <input
              type="checkbox"
              checked={options.includePrintDate}
              onChange={(event) => setField("includePrintDate", event.target.checked)}
            />
            <span>{t("print.includePrintDate")}</span>
          </label>
          <label className="print-options__check">
            <input
              type="checkbox"
              checked={options.includeCustomCss}
              disabled={!hasValidCustomCss}
              onChange={(event) => setField("includeCustomCss", event.target.checked)}
            />
            <span>{t("print.includeCustomCss")}</span>
          </label>

          <p className="print-options__hint">{t("print.saveAsPdfHint")}</p>

          {error ? (
            <p className="print-options__error" role="alert" data-testid="print-error">
              {error}
            </p>
          ) : null}

          {warnings.length > 0 ? (
            <div
              className="print-options__warnings"
              role="status"
              aria-live="polite"
              data-testid="print-warnings"
            >
              <p className="print-options__warnings-title">
                {t("print.warningsTitle", { count: warnings.length })}
              </p>
              <ul>
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <footer className="print-options__actions">
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("print.cancel")}
          </Button>
          <Button type="button" variant="primary" disabled={!ready} onClick={onPrint}>
            {ready ? t("print.print") : t("print.preparing")}
          </Button>
        </footer>
      </div>
    </div>
  );
}
