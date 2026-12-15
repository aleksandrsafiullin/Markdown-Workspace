import { useMemo } from "react";
import {
  validateCustomCss,
  type CustomCssValidationResult,
} from "../../domain/preview/custom-css-policy";

/**
 * Validate settings custom CSS for preview application.
 * Invalid / empty → not applied (caller omits style element).
 */
export function useCustomPreviewCss(customCss: string): {
  readonly appliedCss: string | null;
  readonly validation: CustomCssValidationResult;
} {
  const validation = useMemo(() => validateCustomCss(customCss), [customCss]);
  const appliedCss = validation.ok && validation.css.length > 0 ? validation.css : null;
  return { appliedCss, validation };
}
