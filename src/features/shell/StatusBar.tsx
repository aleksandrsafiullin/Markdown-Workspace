import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useTheme } from "../../app/providers/ThemeProvider";
import {
  DIAGNOSTICS_STATUS_EVENT,
  type DiagnosticsStatusDetail,
} from "../../application/diagnostics/use-link-diagnostics";
import { useRecoveryProtectionStatus } from "../../application/documents/document-store";
import {
  recoveryChipFromAggregate,
  type StatusRecoveryChip,
} from "../../domain/editor/status-fields";
import type { PaneVisibilityStatusKind } from "../../domain/document/pane-visibility";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import { DIAGNOSTICS_FOCUS_EVENT } from "../diagnostics/LinkDiagnosticsPanel";
import {
  DEFAULT_EDITOR_STATUS,
  EDITOR_STATUS_EVENT,
  type EditorStatusDetail,
} from "./editor-status";
import "./StatusBar.css";

const LIVE_ANNOUNCE_DEBOUNCE_MS = 150;

function paneVisibilityKey(kind: PaneVisibilityStatusKind): TranslationKey {
  switch (kind) {
    case "editor":
      return "shell.statusBar.paneEditor";
    case "preview":
      return "shell.statusBar.panePreview";
    case "both":
      return "shell.statusBar.paneBoth";
  }
}

function recoveryKey(chip: StatusRecoveryChip): TranslationKey {
  switch (chip) {
    case "pending":
      return "shell.statusBar.recoveryPending";
    case "protected":
      return "shell.statusBar.recoveryProtected";
    case "unavailable":
      return "shell.statusBar.recoveryUnavailable";
  }
}

export function StatusBar() {
  const { t } = useTranslation();
  const { themePreference } = useTheme();
  const recoveryAggregate = useRecoveryProtectionStatus();
  const [status, setStatus] = useState<EditorStatusDetail>(DEFAULT_EDITOR_STATUS);
  const [brokenCount, setBrokenCount] = useState(0);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  useEffect(() => {
    const onStatus = (event: Event) => {
      setStatus((event as CustomEvent<EditorStatusDetail>).detail);
    };
    const onDiagnostics = (event: Event) => {
      const detail = (event as CustomEvent<DiagnosticsStatusDetail>).detail;
      setBrokenCount(detail.brokenCount);
    };
    window.addEventListener(EDITOR_STATUS_EVENT, onStatus as EventListener);
    window.addEventListener(DIAGNOSTICS_STATUS_EVENT, onDiagnostics as EventListener);
    return () => {
      window.removeEventListener(EDITOR_STATUS_EVENT, onStatus as EventListener);
      window.removeEventListener(
        DIAGNOSTICS_STATUS_EVENT,
        onDiagnostics as EventListener,
      );
    };
  }, []);

  const recoveryChip = recoveryChipFromAggregate(recoveryAggregate.kind);

  useEffect(() => {
    const parts: string[] = [];
    if (status.isConflict) {
      parts.push(t("shell.statusBar.conflict"));
    }
    if (status.isMissing) {
      parts.push(t("shell.statusBar.missing"));
    }
    if (status.isLargeFile) {
      parts.push(t("shell.statusBar.largeFile"));
    }
    if (status.previewError) {
      parts.push(t("shell.statusBar.previewError"));
    }
    if (recoveryChip === "unavailable") {
      parts.push(t(recoveryKey(recoveryChip)));
    }
    const next = parts.join(". ");
    const timer = window.setTimeout(() => {
      setLiveAnnouncement(next);
    }, LIVE_ANNOUNCE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    recoveryChip,
    status.isConflict,
    status.isLargeFile,
    status.isMissing,
    status.previewError,
    t,
  ]);

  const themeLabel = t(`settings.theme.${themePreference}`);
  const stateLabel = !status.displayName
    ? t("shell.statusBar.ready")
    : status.isReadOnly
      ? t("shell.statusBar.readOnly")
      : status.isConflict
        ? t("shell.statusBar.conflict")
        : status.isMissing
          ? t("shell.statusBar.missing")
          : status.isDirty
            ? t("shell.statusBar.dirty")
            : t("shell.statusBar.saved");

  const countsLabel =
    status.selectionLength > 0
      ? t("shell.statusBar.countsWithSelection", {
          words: status.words,
          chars: status.chars,
          selection: status.selectionLength,
        })
      : t("shell.statusBar.counts", {
          words: status.words,
          chars: status.chars,
        });

  const openDiagnostics = () => {
    window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
  };

  return (
    <footer className="status-bar" aria-label={t("shell.statusBar.label")}>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </span>
      <span data-testid="status-bar-state">{stateLabel}</span>
      {status.displayName ? (
        <>
          <span className="status-bar__muted" data-testid="status-bar-line-col">
            {t("shell.statusBar.lineCol", { line: status.line, col: status.column })}
          </span>
          <span className="status-bar__muted" data-testid="status-bar-counts">
            {countsLabel}
          </span>
          <span
            className="status-bar__chip status-bar__muted"
            data-testid="status-bar-pane-visibility"
          >
            {t(paneVisibilityKey(status.paneVisibility))}
          </span>
          {status.isLargeFile ? (
            <span
              className="status-bar__chip status-bar__muted"
              data-testid="status-bar-large-file"
            >
              {t("shell.statusBar.largeFile")}
            </span>
          ) : null}
        </>
      ) : null}
      {recoveryChip ? (
        <span
          className="status-bar__chip status-bar__muted"
          data-testid="status-bar-recovery"
          data-recovery={recoveryChip}
        >
          {t(recoveryKey(recoveryChip))}
        </span>
      ) : null}
      {status.displayName ? (
        <span dir="ltr" className="status-bar__muted">
          {t("shell.statusBar.encoding", {
            encoding: status.encoding,
            newline: status.lineEnding.toUpperCase(),
          })}
        </span>
      ) : null}
      {status.previewError ? (
        <button
          type="button"
          className="status-bar__muted status-bar__diagnostics"
          data-testid="status-bar-preview-error"
          onClick={openDiagnostics}
        >
          {t("shell.statusBar.previewError")}
        </button>
      ) : null}
      {brokenCount > 0 ? (
        <button
          type="button"
          className="status-bar__muted status-bar__diagnostics"
          data-testid="status-bar-problems"
          onClick={openDiagnostics}
        >
          {t("shell.statusBar.problems", { count: brokenCount })}
        </button>
      ) : null}
      <span className="status-bar__spacer" />
      <span>{t("shell.statusBar.theme", { theme: themeLabel })}</span>
    </footer>
  );
}
