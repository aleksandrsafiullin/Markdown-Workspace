export const ONBOARDING_FOCUS_EVENT = "onboarding-focus";

/** Re-open Getting Started / onboarding from Help menu or palette. */
export function requestOnboardingFocus(): void {
  window.dispatchEvent(new CustomEvent(ONBOARDING_FOCUS_EVENT));
}
