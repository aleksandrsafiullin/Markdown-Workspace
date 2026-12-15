import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import "../settings/SettingsConfirmDialog.css";

interface ImagePasteConfirmDialogProps {
  readonly relativeDir: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly busy?: boolean;
}

export function ImagePasteConfirmDialog({
  relativeDir,
  onConfirm,
  onCancel,
  busy = false,
}: ImagePasteConfirmDialogProps) {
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
      aria-labelledby="image-paste-confirm-title"
      data-testid="image-paste-confirm-dialog"
    >
      <div className="settings-confirm__panel">
        <h2 id="image-paste-confirm-title">{t("editor.imagePaste.confirmTitle")}</h2>
        <p>
          {t("editor.imagePaste.confirmMessage", {
            relativeDir,
          })}
        </p>
        <div className="settings-confirm__actions">
          <Button type="button" variant="primary" disabled={busy} onClick={onConfirm}>
            {t("editor.imagePaste.confirmInsert")}
          </Button>
          <button
            ref={cancelRef}
            type="button"
            className="ui-button ui-button--ghost"
            disabled={busy}
            onClick={onCancel}
          >
            {t("editor.imagePaste.confirmCancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
