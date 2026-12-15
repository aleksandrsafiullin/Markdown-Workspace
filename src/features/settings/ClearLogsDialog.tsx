import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import "./SettingsConfirmDialog.css";

interface ClearLogsDialogProps {
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly busy?: boolean;
}

export function ClearLogsDialog({
  onConfirm,
  onCancel,
  busy = false,
}: ClearLogsDialogProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useFocusTrap(containerRef, {
    initialFocusRef: cancelRef,
    onEscape: busy ? undefined : onCancel,
  });

  return (
    <div
      ref={containerRef}
      className="settings-confirm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clear-logs-title"
      data-testid="clear-logs-dialog"
    >
      <div className="settings-confirm__panel">
        <h2 id="clear-logs-title">{t("settings.privacy.clearLogs.confirmTitle")}</h2>
        <p>{t("settings.privacy.clearLogs.confirmMessage")}</p>
        <div className="settings-confirm__actions">
          <Button type="button" variant="primary" disabled={busy} onClick={onConfirm}>
            {t("settings.privacy.clearLogs.confirmAction")}
          </Button>
          <button
            ref={cancelRef}
            type="button"
            className="ui-button ui-button--ghost"
            disabled={busy}
            onClick={onCancel}
          >
            {t("settings.reset.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
