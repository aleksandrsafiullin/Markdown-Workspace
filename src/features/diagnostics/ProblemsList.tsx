import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { applyDiagnosticAutofixViaActiveEditor } from "../../application/editor/editor-autofix-bridge";
import { useProblemsDiagnostics } from "../../application/diagnostics/use-problems-diagnostics";
import { dispatchOutlineNavigate } from "../../application/shell/outline-navigation";
import type {
  Diagnostic,
  LinkCategoryDiagnostic,
} from "../../domain/diagnostics/types";
import { DiagnosticRow } from "./diagnostic-row";
import "./LinkDiagnosticsPanel.css";
import "./ProblemsList.css";

const APPLY_FAILED_CLEAR_MS = 2500;

function isUnchecked(
  diagnostic: Diagnostic,
): diagnostic is LinkCategoryDiagnostic & { kind: "outside-scope" } {
  return diagnostic.category === "link" && diagnostic.kind === "outside-scope";
}

export interface ProblemsListProps {
  readonly onNavigate?: typeof dispatchOutlineNavigate;
}

export function ProblemsList({
  onNavigate = dispatchOutlineNavigate,
}: ProblemsListProps) {
  const { t } = useTranslation();
  const { diagnostics, status, scanNow, discardDiagnostic, editableText, addFolder } =
    useProblemsDiagnostics();
  const unchecked = diagnostics.filter(isUnchecked);
  const problems = diagnostics.filter((diagnostic) => !isUnchecked(diagnostic));
  const showResults = status === "ready" || status === "error";
  const [applyFailedId, setApplyFailedId] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current) {
        clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  const handleNavigate = (diagnostic: Diagnostic) => {
    const range = diagnostic.range;
    onNavigate(
      range
        ? {
            line: diagnostic.line,
            column: range.start.column,
            matchLength: Math.max(0, range.end.column - range.start.column),
          }
        : { line: diagnostic.line },
    );
  };

  const handleApply = (diagnostic: Diagnostic) => {
    if (editableText === null) return;
    const applied = applyDiagnosticAutofixViaActiveEditor(diagnostic, editableText);
    if (applied) {
      // Drop stale proposal immediately so a second click cannot re-append closers.
      discardDiagnostic(diagnostic.id);
      setApplyFailedId(null);
      panelRef.current?.focus({ preventScroll: true });
      return;
    }

    setApplyFailedId(diagnostic.id);
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
    }
    clearTimerRef.current = setTimeout(() => {
      setApplyFailedId(null);
      clearTimerRef.current = null;
    }, APPLY_FAILED_CLEAR_MS);
  };

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      className="problems-list link-diagnostics"
      aria-label={t("shell.diagnostics.problemsLabel")}
      data-testid="problems-list"
    >
      <p
        className={applyFailedId ? "problems-list__feedback" : "sr-only"}
        aria-live="polite"
        aria-atomic="true"
        data-testid="problems-apply-feedback"
      >
        {applyFailedId ? t("shell.diagnostics.applyFailed") : ""}
      </p>

      {status === "paused" ? (
        <div className="link-diagnostics__paused">
          <p className="link-diagnostics__empty">{t("shell.diagnostics.paused")}</p>
          <button
            type="button"
            className="link-diagnostics__scan"
            onClick={() => scanNow()}
          >
            {t("shell.diagnostics.scanNow")}
          </button>
        </div>
      ) : null}

      {status === "scanning" ? (
        <p className="link-diagnostics__empty" aria-busy="true">
          {t("shell.diagnostics.scanning")}
        </p>
      ) : null}

      {status === "error" ? (
        <p className="link-diagnostics__empty" role="alert">
          {t("shell.diagnostics.error")}
        </p>
      ) : null}

      {status === "idle" ? (
        <p className="link-diagnostics__empty">{t("shell.diagnostics.noDocument")}</p>
      ) : null}

      {status === "ready" && diagnostics.length === 0 ? (
        <p className="link-diagnostics__empty">{t("shell.diagnostics.empty")}</p>
      ) : null}

      {showResults && problems.length > 0 ? (
        <ul
          className="problems-list__list link-diagnostics__list"
          aria-label={t("shell.diagnostics.problemsLabel")}
        >
          {problems.map((diagnostic) => (
            <DiagnosticRow
              key={diagnostic.id}
              diagnostic={diagnostic}
              onNavigate={handleNavigate}
              onApply={editableText === null ? undefined : handleApply}
              applyDisabled={applyFailedId === diagnostic.id}
            />
          ))}
        </ul>
      ) : null}

      {showResults && unchecked.length > 0 && (
        <details className="problems-list__unchecked">
          <summary>
            {t("shell.diagnostics.unchecked", { count: unchecked.length })}
          </summary>
          <div className="problems-list__actions">
            <p className="problems-list__suggest">{t("shell.diagnostics.fix.scope")}</p>
            <button
              type="button"
              className="problems-list__apply"
              onClick={() => void addFolder()}
            >
              {t("shell.sidebar.addFolder")}
            </button>
          </div>
          <ul className="problems-list__paths">
            {unchecked.map((diagnostic) => (
              <li key={diagnostic.id}>
                <button
                  type="button"
                  className="link-diagnostics__row problems-list__row"
                  onClick={() => handleNavigate(diagnostic)}
                >
                  <bdi className="problems-list__detail" title={diagnostic.href}>
                    {diagnostic.href}
                  </bdi>
                  <span className="problems-list__line">
                    {t("shell.diagnostics.line", { line: diagnostic.line })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
