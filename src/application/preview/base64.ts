/**
 * Shared base64 helpers for preview media IPC / asset write payloads (MEDIA W2).
 * MEDIA-04 and image-asset import must consume this contract — do not reimplement.
 */

/** Encode bytes to standard base64 (chunked to avoid call-stack limits). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Encode a Blob to standard base64. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}
