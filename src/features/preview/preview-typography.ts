import type { CSSProperties } from "react";
import {
  PREVIEW_FONT_FAMILY_VALUES,
  SETTINGS_CLAMP_RANGES,
  type PreviewFontFamily,
} from "../../domain/settings/app-settings-v1";

/** Fixed CSS stacks for preview font enum — no free-text injection. */
export const PREVIEW_FONT_FAMILY_CSS: Record<PreviewFontFamily, string> = {
  "system-sans": 'system-ui, -apple-system, "Segoe UI", sans-serif',
  serif: 'Georgia, "Times New Roman", Times, serif',
  "system-mono":
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
};

function clampPreviewFontSizePx(value: number): number {
  const { min, max } = SETTINGS_CLAMP_RANGES.previewFontSizePx;
  if (!Number.isFinite(value)) {
    return 16;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function resolvePreviewFontFamily(value: unknown): PreviewFontFamily {
  return PREVIEW_FONT_FAMILY_VALUES.includes(value as PreviewFontFamily)
    ? (value as PreviewFontFamily)
    : "system-sans";
}

export function previewTypographyStyle(settings: {
  readonly fontSizePx: number;
  readonly fontFamily: PreviewFontFamily | string;
}): CSSProperties {
  const fontFamily = resolvePreviewFontFamily(settings.fontFamily);
  return {
    ["--preview-font-size" as string]: `${clampPreviewFontSizePx(settings.fontSizePx)}px`,
    ["--preview-font-family" as string]: PREVIEW_FONT_FAMILY_CSS[fontFamily],
  };
}
