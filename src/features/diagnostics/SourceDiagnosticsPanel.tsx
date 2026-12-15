import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EDITOR_STATUS_EVENT, type EditorStatusDetail } from "../shell/editor-status";
import { DIAGNOSTICS_FOCUS_EVENT } from "./LinkDiagnosticsPanel";
import { ProblemsList, type ProblemsListProps } from "./ProblemsList";
import "./LinkDiagnosticsPanel.css";
import "./SourceDiagnosticsPanel.css";

export { DIAGNOSTICS_FOCUS_EVENT };

export interface SourceDiagnosticsPanelProps extends ProblemsListProps {
  /**
   * When hosted in Sidebar, pass whether the floating overlay is open.
   * Focus-on-event waits until this is true so rows are visible/focusable.
   * Defaults to true for standalone mounts/tests.
   */
  readonly overlayExpanded?: boolean;
}

/**
 * Source diagnostics: preview/render errors plus merged Problems (links + structure).
 */
export function SourceDiagnosticsPanel({
  overlayExpanded = true,
  onNavigate,
}: SourceDiagnosticsPanelProps = {}) {
  const { t } = useTranslation();
  const sectionRef = useRef<HTMLElement>(null);
  const pendingFocusRef = useRef(false);
  const overlayExpandedRef = useRef(overlayExpanded);
  const previewErrorRef = useRef<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    overlayExpandedRef.current = overlayExpanded;
    previewErrorRef.current = previewError;
  });

  useEffect(() => {
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent<EditorStatusDetail>).detail;
      setPreviewError(detail.previewError ?? null);
    };
    window.addEventListener(EDITOR_STATUS_EVENT, onStatus as EventListener);
    return () => {
      window.removeEventListener(EDITOR_STATUS_EVENT, onStatus as EventListener);
    };
  }, []);

  useEffect(() => {
    if (!overlayExpanded) {
      pendingFocusRef.current = false;
    }
  }, [overlayExpanded]);

  useEffect(() => {
    const focusFirstProblem = (): boolean => {
      if (!pendingFocusRef.current || !overlayExpandedRef.current) {
        return false;
      }
      const section = sectionRef.current;
      if (!section) {
        return false;
      }
      section.scrollIntoView?.({ block: "nearest" });

      const target = previewErrorRef.current
        ? section.querySelector<HTMLElement>("[data-testid='preview-render-error']")
        : section.querySelector<HTMLElement>(
            "button.problems-list__row, .problems-list__unchecked > summary, button.link-diagnostics__scan",
          );
      if (!target) {
        return false;
      }
      target.focus();
      pendingFocusRef.current = false;
      return true;
    };

    let rafId = 0;
    let observer: MutationObserver | null = null;

    const stopRetry = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      observer?.disconnect();
      observer = null;
    };

    const ensureFocusAttempt = () => {
      if (focusFirstProblem()) {
        stopRetry();
        return;
      }
      if (!pendingFocusRef.current || !sectionRef.current) {
        return;
      }
      if (rafId === 0) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (focusFirstProblem()) {
            stopRetry();
          }
        });
      }
      if (!observer) {
        observer = new MutationObserver(() => {
          if (focusFirstProblem()) {
            stopRetry();
          }
        });
        observer.observe(sectionRef.current, { childList: true, subtree: true });
      }
    };

    const onFocus = () => {
      pendingFocusRef.current = true;
      ensureFocusAttempt();
    };

    window.addEventListener(DIAGNOSTICS_FOCUS_EVENT, onFocus);
    // Retry after host expands the overlay (Sidebar sets overlayExpanded on the same event).
    ensureFocusAttempt();

    return () => {
      window.removeEventListener(DIAGNOSTICS_FOCUS_EVENT, onFocus);
      stopRetry();
    };
  }, [overlayExpanded, previewError]);

  return (
    <section
      ref={sectionRef}
      className="source-diagnostics"
      aria-label={t("shell.diagnostics.sourceLabel")}
      data-testid="source-diagnostics-panel"
    >
      {previewError ? (
        <div
          className="source-diagnostics__preview-error"
          role="alert"
          tabIndex={-1}
          data-testid="preview-render-error"
        >
          <span className="source-diagnostics__preview-error-label">
            {t("shell.diagnostics.previewError")}
          </span>
          <span className="source-diagnostics__preview-error-detail">
            {previewError}
          </span>
        </div>
      ) : null}
      <ProblemsList onNavigate={onNavigate} />
    </section>
  );
}
