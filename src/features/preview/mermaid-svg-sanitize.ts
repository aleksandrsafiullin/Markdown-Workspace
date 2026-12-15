/**
 * Preview Mermaid SVG sanitizer (PREV-01).
 *
 * Re-exports the preview policy from the shared SVG sanitizer. Export keeps the
 * stricter `sanitizeExportSvg` (no foreignObject / style elements — SEC-P8-01-006).
 * Preview allows FO labels + scrubbed `<style>` because insertion is via
 * `innerHTML`, not the export hast raw-text path. Documented for Security Reviewer.
 */
export { sanitizePreviewSvg } from "../export/svg-sanitize";
