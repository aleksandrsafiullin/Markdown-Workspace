import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import "./SettingsConfirmDialog.css";

export type SettingsResetKind = "section" | "all";

interface SettingsResetDialogProps {
  readonly kind: SettingsResetKind;
  readonly sectionLabel?: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly busy?: boolean;
}

export function SettingsResetDialog({
  kind,
  sectionLabel,
  onConfirm,
  onCancel,
  busy = false,
}: SettingsResetDialogProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useFocusTrap(containerRef, {
    initialFocusRef: cancelRef,
    onEscape: busy ? undefined : onCancel,
  });

  const title =
    kind === "all"
      ? t("settings.reset.allTitle")
      : t("settings.reset.sectionTitle", { section: sectionLabel ?? "" });
  const message =
    kind === "all"
      ? t("settings.reset.allMessage")
      : t("settings.reset.sectionMessage");

  return (
    <div
      ref={containerRef}
      className="settings-confirm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-reset-title"
      data-testid="settings-reset-dialog"
    >
      <div className="settings-confirm__panel">
        <h2 id="settings-reset-title">{title}</h2>
        <p>{message}</p>
        <div className="settings-confirm__actions">
          <Button type="button" variant="primary" disabled={busy} onClick={onConfirm}>
            {t("settings.reset.confirm")}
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
