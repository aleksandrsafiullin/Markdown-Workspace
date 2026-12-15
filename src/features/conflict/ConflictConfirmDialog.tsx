import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import "./ConflictConfirmDialog.css";

export type ConflictConfirmKind = "keepLocal" | "acceptDisk" | "saveElsewhere";

export interface ConflictConfirmDialogProps {
  readonly kind: ConflictConfirmKind;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly busy?: boolean;
}

const COPY: Record<
  ConflictConfirmKind,
  {
    title:
      | "files.conflict.confirmKeepLocalTitle"
      | "files.conflict.confirmAcceptDiskTitle"
      | "files.conflict.confirmSaveElsewhereTitle";
    message:
      | "files.conflict.confirmKeepLocalMessage"
      | "files.conflict.confirmAcceptDiskMessage"
      | "files.conflict.confirmSaveElsewhereMessage";
    action:
      | "files.conflict.confirmKeepLocalAction"
      | "files.conflict.confirmAcceptDiskAction"
      | "files.conflict.confirmSaveElsewhereAction";
  }
> = {
  keepLocal: {
    title: "files.conflict.confirmKeepLocalTitle",
    message: "files.conflict.confirmKeepLocalMessage",
    action: "files.conflict.confirmKeepLocalAction",
  },
  acceptDisk: {
    title: "files.conflict.confirmAcceptDiskTitle",
    message: "files.conflict.confirmAcceptDiskMessage",
    action: "files.conflict.confirmAcceptDiskAction",
  },
  saveElsewhere: {
    title: "files.conflict.confirmSaveElsewhereTitle",
    message: "files.conflict.confirmSaveElsewhereMessage",
    action: "files.conflict.confirmSaveElsewhereAction",
  },
};

export function ConflictConfirmDialog({
  kind,
  onConfirm,
  onCancel,
  busy = false,
}: ConflictConfirmDialogProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const copy = COPY[kind];

  useFocusTrap(containerRef, {
    initialFocusRef: cancelRef,
    onEscape: busy ? undefined : onCancel,
  });

  return (
    <div
      ref={containerRef}
      className="conflict-confirm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-confirm-title"
      data-testid="conflict-confirm-dialog"
    >
      <div className="conflict-confirm__panel">
        <h2 id="conflict-confirm-title">{t(copy.title)}</h2>
        <p>{t(copy.message)}</p>
        <div className="conflict-confirm__actions">
          <Button type="button" variant="primary" disabled={busy} onClick={onConfirm}>
            {t(copy.action)}
          </Button>
          <button
            ref={cancelRef}
            type="button"
            className="ui-button ui-button--ghost"
            disabled={busy}
            onClick={onCancel}
          >
            {t("shell.closePrompt.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
