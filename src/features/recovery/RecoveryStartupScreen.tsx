import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import { formatRecoveryRowLabel } from "../../domain/recovery/recovery-startup";
import type { RecoverySnapshotSummary } from "../../domain/recovery/recovery-types";
import "./RecoveryStartupScreen.css";

export interface RecoveryStartupScreenProps {
  readonly snapshots: readonly RecoverySnapshotSummary[];
  readonly rowErrors: Readonly<Record<string, string>>;
  readonly busySnapshotId: string | null;
  readonly onRestore: (snapshotId: string) => Promise<void>;
  readonly onSaveAs: (snapshotId: string) => Promise<void>;
  readonly onDiscard: (snapshotId: string) => Promise<void>;
  readonly onContinue: () => Promise<void>;
}

function formatBytes(byteLength: number): string {
  if (byteLength < 1024) {
    return `${byteLength} B`;
  }
  if (byteLength < 1024 * 1024) {
    return `${(byteLength / 1024).toFixed(1)} KB`;
  }
  return `${(byteLength / (1024 * 1024)).toFixed(1)} MB`;
}

export function RecoveryStartupScreen({
  snapshots,
  rowErrors,
  busySnapshotId,
  onRestore,
  onSaveAs,
  onDiscard,
  onContinue,
}: RecoveryStartupScreenProps) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const confirmation = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [discardConfirmId, setDiscardConfirmId] = useState<string | null>(null);
  const [continuing, setContinuing] = useState(false);

  const anyBusy = Boolean(busySnapshotId);
  const canContinue = snapshots.length === 0 && !anyBusy && !continuing;

  useFocusTrap(panelRef, { enabled: !discardConfirmId, restoreFocus: false });
  useFocusTrap(confirmation, { enabled: !!discardConfirmId });
  useEffect(() => {
    if (discardConfirmId) return;
    const node = panelRef.current;
    if (!node) {
      return;
    }
    const focusable = node.querySelector<HTMLElement>(
      "button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])",
    );
    focusable?.focus();
  }, [snapshots.length, discardConfirmId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (discardConfirmId) {
        event.preventDefault();
        setDiscardConfirmId(null);
        return;
      }
      // Esc must not dismiss the gate while items remain.
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [discardConfirmId]);

  const handleContinue = useCallback(async () => {
    if (!canContinue) {
      return;
    }
    setContinuing(true);
    try {
      await onContinue();
    } finally {
      setContinuing(false);
    }
  }, [canContinue, onContinue]);

  const locale = i18n.language;

  return (
    <div
      className="recovery-startup"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="recovery-startup-screen"
    >
      <div
        className="recovery-startup__panel"
        ref={panelRef}
        inert={!!discardConfirmId}
      >
        <h2 id={titleId}>
          {t("files.recovery.startup.title", { count: snapshots.length })}
        </h2>
        <p className="recovery-startup__lead">{t("files.recovery.startup.lead")}</p>

        {snapshots.length === 0 ? (
          <p className="recovery-startup__empty">{t("files.recovery.startup.empty")}</p>
        ) : (
          <ul className="recovery-startup__list">
            {snapshots.map((summary) => {
              const errorKey = rowErrors[summary.snapshotId];
              const corrupt = Boolean(errorKey);
              const actionsDisabled = anyBusy || corrupt;
              const label = formatRecoveryRowLabel(summary, {
                untitledLabel: t("files.recovery.startup.untitled"),
                formatTime: (ms) =>
                  new Date(ms).toLocaleString(locale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
              });
              return (
                <li
                  key={summary.snapshotId}
                  className="recovery-startup__row"
                  data-testid={`recovery-row-${summary.snapshotId}`}
                >
                  <div className="recovery-startup__row-main">
                    <div className="recovery-startup__row-title">{label}</div>
                    <div className="recovery-startup__row-meta">
                      <span className="recovery-startup__badge">
                        {t(`files.recovery.startup.generation.${summary.generation}`)}
                      </span>
                      <span>{formatBytes(summary.byteLength)}</span>
                    </div>
                    {corrupt ? (
                      <p className="recovery-startup__row-error" role="alert">
                        {t(errorKey as "files.recovery.startup.corrupt")}
                      </p>
                    ) : null}
                  </div>
                  <div className="recovery-startup__row-actions">
                    <Button
                      type="button"
                      variant="primary"
                      disabled={actionsDisabled}
                      onClick={() => void onRestore(summary.snapshotId)}
                    >
                      {t("files.recovery.startup.restore")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={actionsDisabled}
                      onClick={() => void onSaveAs(summary.snapshotId)}
                    >
                      {t("files.recovery.startup.saveAs")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={anyBusy}
                      onClick={() => setDiscardConfirmId(summary.snapshotId)}
                    >
                      {t("files.recovery.startup.discard")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="recovery-startup__footer">
          <Button
            type="button"
            variant="primary"
            disabled={!canContinue}
            onClick={() => void handleContinue()}
            data-testid="recovery-continue"
          >
            {t("files.recovery.startup.continue")}
          </Button>
        </div>
      </div>

      {discardConfirmId ? (
        <div
          className="recovery-startup__confirm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recovery-discard-title"
          data-testid="recovery-discard-confirm"
        >
          <div className="recovery-startup__confirm-panel" ref={confirmation}>
            <h3 id="recovery-discard-title">
              {t("files.recovery.startup.discardConfirmTitle")}
            </h3>
            <p>{t("files.recovery.startup.discardConfirmMessage")}</p>
            <div className="recovery-startup__confirm-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={anyBusy}
                onClick={() => setDiscardConfirmId(null)}
              >
                {t("shell.closePrompt.cancel")}
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={anyBusy}
                onClick={() => {
                  const id = discardConfirmId;
                  setDiscardConfirmId(null);
                  void onDiscard(id);
                }}
              >
                {t("files.recovery.startup.discardConfirmAction")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
