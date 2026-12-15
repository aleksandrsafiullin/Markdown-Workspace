import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import {
  formatLogSize,
  type DiagnosticsPreview,
} from "../../domain/diagnostics/diagnostics-preview";
import "./DiagnosticsExportDialog.css";

export interface DiagnosticsExportDialogProps {
  readonly preview: DiagnosticsPreview | null;
  readonly loadingPreview?: boolean;
  readonly busy?: boolean;
  readonly onExport: (includeLogs: boolean) => void;
  readonly onCancel: () => void;
}

const excludedLabels = new Map<
  string,
  keyof typeof import("../../infrastructure/localization/locales/en.json").settings.privacy.bundle
>([
  ["destination under {app_data_dir}", "destination"],
  ["document contents", "contents"],
  ["search queries", "queries"],
  ["search hit/snippet text", "snippets"],
  ["full personal paths", "paths"],
  ["custom CSS source", "css"],
  ["session buffers", "buffers"],
]);

export function DiagnosticsExportDialog({
  preview,
  loadingPreview = false,
  busy = false,
  onExport,
  onCancel,
}: DiagnosticsExportDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const includeRef = useRef<HTMLInputElement>(null);
  const [includeLogsOverride, setIncludeLogsOverride] = useState<boolean | null>(null);
  const includeLogs = includeLogsOverride ?? preview?.includeLogsDefault ?? true;

  useFocusTrap(containerRef, {
    initialFocusRef: includeRef,
    onEscape: busy ? undefined : onCancel,
  });

  return (
    <div
      ref={containerRef}
      className="diagnostics-export"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="diagnostics-export-dialog"
    >
      <button
        type="button"
        className="diagnostics-export__backdrop"
        aria-label={t("settings.privacy.diagnosticsCancel")}
        tabIndex={-1}
        disabled={busy}
        onClick={busy ? undefined : onCancel}
      />
      <div className="diagnostics-export__panel">
        <header className="diagnostics-export__header">
          <h2 id={titleId}>{t("settings.privacy.diagnosticsExportTitle")}</h2>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={onCancel}
            aria-label={t("settings.privacy.diagnosticsCancel")}
          >
            {t("settings.privacy.diagnosticsCancel")}
          </Button>
        </header>

        <div className="diagnostics-export__body">
          {loadingPreview || !preview ? (
            <p className="diagnostics-export__helper">
              {t("settings.privacy.diagnosticsPreviewLoading")}
            </p>
          ) : (
            <>
              <section
                className="diagnostics-export__section"
                data-testid="diagnostics-preview-included"
              >
                <h3>{t("settings.privacy.diagnosticsIncluded")}</h3>
                <ul>
                  {preview.includedByDefault.map((member) => (
                    <li key={member.id}>
                      {member.id === "logs/" ? (
                        t("settings.privacy.bundle.optionalLogs")
                      ) : (
                        <bdi>{member.label}</bdi>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              <section
                className="diagnostics-export__section"
                data-testid="diagnostics-preview-excluded"
              >
                <h3>{t("settings.privacy.diagnosticsExcluded")}</h3>
                <ul>
                  {preview.alwaysExcluded.map((item) => {
                    const key = excludedLabels.get(item);
                    return (
                      <li key={item}>
                        {key ? t(`settings.privacy.bundle.${key}`) : <bdi>{item}</bdi>}
                      </li>
                    );
                  })}
                </ul>
              </section>

              {preview.logs.length > 0 ? (
                <section className="diagnostics-export__section">
                  <h3>{t("settings.privacy.diagnosticsLogFiles")}</h3>
                  <ul>
                    {preview.logs.map((file) => (
                      <li key={file.name}>
                        {file.name} ({formatLogSize(file.sizeBytes)})
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <label className="diagnostics-export__toggle">
                <input
                  ref={includeRef}
                  type="checkbox"
                  checked={includeLogs}
                  disabled={busy}
                  data-testid="diagnostics-include-logs"
                  onChange={(event) => setIncludeLogsOverride(event.target.checked)}
                />
                <span>{t("settings.privacy.diagnosticsIncludeLogs")}</span>
              </label>
            </>
          )}
        </div>

        <div className="diagnostics-export__actions">
          <Button
            type="button"
            variant="primary"
            disabled={busy || loadingPreview || !preview}
            data-testid="diagnostics-export-confirm"
            onClick={() => onExport(includeLogs)}
          >
            {t("settings.privacy.diagnosticsExportConfirm")}
          </Button>
          <button
            type="button"
            className="ui-button ui-button--ghost"
            disabled={busy}
            onClick={onCancel}
          >
            {t("settings.privacy.diagnosticsCancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
