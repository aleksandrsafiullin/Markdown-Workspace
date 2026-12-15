import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import "./OnboardingDialog.css";

const ONBOARDING_STEPS = [
  "openFile",
  "switchModes",
  "save",
  "openFolder",
  "externalChanges",
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

interface OnboardingDialogProps {
  readonly onDismiss: () => void;
}

export function OnboardingDialog({ onDismiss }: OnboardingDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const step = ONBOARDING_STEPS[stepIndex]!;
  const isLast = stepIndex === ONBOARDING_STEPS.length - 1;

  useFocusTrap(containerRef, {
    initialFocusRef: closeRef,
    onEscape: onDismiss,
  });

  return (
    <div
      ref={containerRef}
      className="onboarding"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="onboarding-dialog"
    >
      <button
        type="button"
        className="onboarding__backdrop"
        tabIndex={-1}
        aria-label={t("help.onboarding.dismiss")}
        onClick={onDismiss}
      />
      <div className="onboarding__panel">
        <header className="onboarding__header">
          <h2 id={titleId}>{t("help.onboarding.title")}</h2>
          <button
            ref={closeRef}
            type="button"
            className="ui-button ui-button--ghost"
            onClick={onDismiss}
          >
            {t("help.onboarding.dismiss")}
          </button>
        </header>
        <div className="onboarding__body">
          <p className="onboarding__progress" aria-live="polite">
            {t("help.onboarding.stepOf", {
              current: stepIndex + 1,
              total: ONBOARDING_STEPS.length,
            })}
          </p>
          <h3 className="onboarding__step-title">
            {t(`help.onboarding.steps.${step}.title`)}
          </h3>
          <p className="onboarding__step-body">
            {t(`help.onboarding.steps.${step}.body`)}
          </p>
        </div>
        <footer className="onboarding__footer">
          <Button
            type="button"
            variant="ghost"
            disabled={stepIndex === 0}
            onClick={() => setStepIndex((value) => Math.max(0, value - 1))}
          >
            {t("help.onboarding.back")}
          </Button>
          <div className="onboarding__footer-end">
            <Button type="button" variant="ghost" onClick={onDismiss}>
              {t("help.onboarding.skip")}
            </Button>
            {isLast ? (
              <Button type="button" variant="primary" onClick={onDismiss}>
                {t("help.onboarding.done")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                onClick={() =>
                  setStepIndex((value) =>
                    Math.min(ONBOARDING_STEPS.length - 1, value + 1),
                  )
                }
              >
                {t("help.onboarding.next")}
              </Button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
