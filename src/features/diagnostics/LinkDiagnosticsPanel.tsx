import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { dispatchOutlineNavigate } from "../../application/shell/outline-navigation";
import { useLinkDiagnostics } from "../../application/diagnostics/use-link-diagnostics";
import type { LinkDiagnostic } from "../../domain/diagnostics/link-diagnostics";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import "./LinkDiagnosticsPanel.css";

export const DIAGNOSTICS_FOCUS_EVENT = "diagnostics-focus";

function kindLabelKey(kind: LinkDiagnostic["kind"]): TranslationKey {
  switch (kind) {
    case "missing":
      return "shell.diagnostics.kindMissing";
    case "outside-scope":
      return "shell.diagnostics.kindOutsideScope";
    case "case-mismatch":
      return "shell.diagnostics.kindCaseMismatch";
    case "unresolved-anchor":
      return "shell.diagnostics.kindUnresolvedAnchor";
    case "invalid-encoding":
      return "shell.diagnostics.kindInvalidEncoding";
    // New SUITE-05 kinds — full i18n in SUITE-07; stable codes already on diagnostic.
    default:
      return "shell.diagnostics.kindOther";
  }
}

export function LinkDiagnosticsPanel({
  manageFocus = true,
}: {
  readonly manageFocus?: boolean;
} = {}) {
  const { t } = useTranslation();
  const { diagnostics, status, error, scanNow } = useLinkDiagnostics();
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!manageFocus) {
      return;
    }
    const onFocus = () => {
      sectionRef.current?.scrollIntoView?.({ block: "nearest" });
      const first = sectionRef.current?.querySelector<HTMLButtonElement>(
        "button.link-diagnostics__row",
      );
      first?.focus();
    };
    window.addEventListener(DIAGNOSTICS_FOCUS_EVENT, onFocus);
    return () => {
      window.removeEventListener(DIAGNOSTICS_FOCUS_EVENT, onFocus);
    };
  }, [manageFocus]);

  const handleActivate = (diagnostic: LinkDiagnostic) => {
    dispatchOutlineNavigate({ line: diagnostic.line });
  };

  return (
    <section
      ref={sectionRef}
      className="link-diagnostics"
      aria-label={t("shell.diagnostics.label")}
      data-testid="link-diagnostics-panel"
    >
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
          {error ?? t("shell.diagnostics.error")}
        </p>
      ) : null}

      {status === "idle" ? (
        <p className="link-diagnostics__empty">{t("shell.diagnostics.noDocument")}</p>
      ) : null}

      {status === "ready" && diagnostics.length === 0 ? (
        <p className="link-diagnostics__empty">{t("shell.diagnostics.empty")}</p>
      ) : null}

      {status === "ready" && diagnostics.length > 0 ? (
        <ul
          className="link-diagnostics__list"
          role="listbox"
          aria-label={t("shell.diagnostics.label")}
        >
          {diagnostics.map((diagnostic) => (
            <li key={diagnostic.id} role="none">
              <button
                type="button"
                className="link-diagnostics__row"
                role="option"
                aria-selected={false}
                onClick={() => handleActivate(diagnostic)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    handleActivate(diagnostic);
                  }
                }}
              >
                <span className="link-diagnostics__kind">
                  {t(kindLabelKey(diagnostic.kind))}
                </span>
                <span className="link-diagnostics__href">{diagnostic.href}</span>
                <span className="link-diagnostics__line">
                  {t("shell.diagnostics.line", { line: diagnostic.line })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
