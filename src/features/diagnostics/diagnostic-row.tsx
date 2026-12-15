import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { Diagnostic } from "../../domain/diagnostics/types";
import {
  diagnosticAdviceKey,
  diagnosticKindLabelKey,
  severityLabelKey,
} from "./diagnostic-labels";

export interface DiagnosticRowProps {
  readonly diagnostic: Diagnostic;
  readonly onNavigate: (diagnostic: Diagnostic) => void;
  readonly onApply?: (diagnostic: Diagnostic) => void;
  /** Briefly disable Apply after a failed attempt (stale / no editor). */
  readonly applyDisabled?: boolean;
}

export function DiagnosticRow({
  diagnostic,
  onNavigate,
  onApply,
  applyDisabled = false,
}: DiagnosticRowProps) {
  const { t } = useTranslation();
  const adviceId = useId();
  const severity = t(severityLabelKey(diagnostic.severity));
  const kind = t(diagnosticKindLabelKey(diagnostic));
  const adviceKey = diagnosticAdviceKey(diagnostic);
  const advice = adviceKey ? t(adviceKey) : "";
  const href = diagnostic.category === "link" ? diagnostic.href : null;
  const canApply = onApply && diagnostic.fix && diagnostic.fix.edits.length > 0;

  return (
    <li className="problems-list__item">
      <button
        type="button"
        className="problems-list__row link-diagnostics__row"
        aria-describedby={href && advice ? adviceId : undefined}
        data-testid={`problem-row-${diagnostic.id}`}
        aria-label={t("shell.diagnostics.rowAria", {
          severity,
          kind,
          detail: href ?? advice.replace(/[.。]$/, ""),
          line: diagnostic.line,
        })}
        onClick={() => onNavigate(diagnostic)}
      >
        <span
          className={`problems-list__severity problems-list__severity--${diagnostic.severity}`}
          data-testid="problem-severity"
        >
          {severity}
        </span>
        <span className="problems-list__line">
          {t("shell.diagnostics.line", { line: diagnostic.line })}
        </span>
        <span className="problems-list__kind">{kind}</span>
        {href && (
          <bdi className="problems-list__detail" title={href}>
            {href}
          </bdi>
        )}
      </button>
      <div className="problems-list__actions">
        {advice && (
          <p
            id={adviceId}
            className="problems-list__suggest"
            data-testid={`problem-suggest-${diagnostic.id}`}
          >
            {advice}
          </p>
        )}
        {canApply && (
          <button
            type="button"
            className="problems-list__apply"
            data-testid={`problem-apply-${diagnostic.id}`}
            disabled={applyDisabled}
            aria-label={t("shell.diagnostics.applyAria", { title: advice || kind })}
            onClick={() => onApply(diagnostic)}
          >
            {t("shell.diagnostics.apply")}
          </button>
        )}
      </div>
    </li>
  );
}
