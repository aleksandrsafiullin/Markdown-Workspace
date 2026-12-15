/** Dialog filter shapes shared by Tauri dialog adapter and Save As call sites. */

export const OPEN_DOCUMENT_FILTERS = [
  { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd"] },
  { name: "SVG", extensions: ["svg"] },
  { name: "All files", extensions: ["*"] },
] as const;

/** Default Save As when active doc is Markdown / untitled — not SVG. */
export const MARKDOWN_SAVE_FILTERS = [
  { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd"] },
  { name: "All files", extensions: ["*"] },
] as const;

/** Save As when active document is SVG — preserve `.svg` filter first. */
export const SVG_SAVE_FILTERS = [
  { name: "SVG", extensions: ["svg"] },
  { name: "All files", extensions: ["*"] },
] as const;

/** Preview Mermaid / diagram Save As (MEDIA-02). */
export const PREVIEW_PNG_SAVE_FILTERS = [
  { name: "PNG", extensions: ["png"] },
  { name: "All files", extensions: ["*"] },
] as const;

export const PREVIEW_SVG_SAVE_FILTERS = [
  { name: "SVG", extensions: ["svg"] },
  { name: "All files", extensions: ["*"] },
] as const;

/** Preview image Save As — common raster kinds (MEDIA-03). */
export const PREVIEW_IMAGE_SAVE_FILTERS = [
  { name: "PNG", extensions: ["png"] },
  { name: "JPEG", extensions: ["jpg", "jpeg"] },
  { name: "GIF", extensions: ["gif"] },
  { name: "WebP", extensions: ["webp"] },
  { name: "All files", extensions: ["*"] },
] as const;
