function dispatchBlobDownload(
  suggestedName: string,
  blob: Blob,
  fallbackName: string,
): void {
  const filename = suggestedName.trim() || fallbackName;
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    // Revoke on next tick so the browser can start the download.
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 0);
  }
}

/**
 * Trigger a browser download for UTF-8 text (Save fallback when no FSA write handle).
 * Returns after dispatching the download click — does not wait for user save completion.
 */
export function downloadTextFile(
  suggestedName: string,
  text: string,
  mimeType = "text/markdown;charset=utf-8",
): void {
  const blob = new Blob([text], { type: mimeType });
  dispatchBlobDownload(suggestedName, blob, "untitled.md");
}

/**
 * Trigger a browser download for an arbitrary Blob (PNG/SVG/media Save on web).
 * Returns after dispatching the download click — does not wait for user save completion.
 */
export function downloadBlob(suggestedName: string, blob: Blob): void {
  dispatchBlobDownload(suggestedName, blob, "download.bin");
}
