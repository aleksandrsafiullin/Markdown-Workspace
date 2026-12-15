import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import {
  isSupportedImageFile,
  resolveImageExtension,
  type ImageAssetExtension,
} from "../../domain/editor/image-paste";

export interface ImagePasteCandidate {
  readonly file: File;
  readonly extension: ImageAssetExtension;
  readonly source: "paste" | "drop";
  readonly multiImageDrop: boolean;
}

export interface ImagePasteDropHandlers {
  /**
   * Called after sync preventDefault/stopPropagation.
   * Must not throw synchronously into the browser event path.
   */
  readonly onImage: (candidate: ImagePasteCandidate, view: EditorView) => void;
  /** When true, still consume the event but skip async work. */
  readonly isInert: () => boolean;
}

function firstImageFromFileList(
  files: FileList | null | undefined,
): { file: File; extension: ImageAssetExtension; multi: boolean } | null {
  if (!files || files.length === 0) {
    return null;
  }
  let first: { file: File; extension: ImageAssetExtension } | null = null;
  let count = 0;
  for (const file of Array.from(files)) {
    if (!isSupportedImageFile(file)) {
      continue;
    }
    const extension = resolveImageExtension(file);
    if (!extension) {
      continue;
    }
    count += 1;
    first ??= { file, extension };
  }
  if (!first) {
    return null;
  }
  return { ...first, multi: count > 1 };
}

function imageFromClipboard(data: DataTransfer | null): File | null {
  if (!data) {
    return null;
  }
  const fromFiles = firstImageFromFileList(data.files);
  if (fromFiles) {
    return fromFiles.file;
  }
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") {
      continue;
    }
    if (!item.type || !item.type.startsWith("image/")) {
      continue;
    }
    const file = item.getAsFile();
    if (file && isSupportedImageFile(file)) {
      return file;
    }
  }
  return null;
}

/**
 * Detect supported image paste/drop synchronously.
 * Callers must preventDefault/stopPropagation in the same turn when non-null.
 */
export function detectImagePaste(event: ClipboardEvent): ImagePasteCandidate | null {
  const file = imageFromClipboard(event.clipboardData);
  if (!file) {
    return null;
  }
  const extension = resolveImageExtension(file);
  if (!extension) {
    return null;
  }
  return { file, extension, source: "paste", multiImageDrop: false };
}

export function detectImageDrop(event: DragEvent): ImagePasteCandidate | null {
  const found = firstImageFromFileList(event.dataTransfer?.files);
  if (!found) {
    return null;
  }
  return {
    file: found.file,
    extension: found.extension,
    source: "drop",
    multiImageDrop: found.multi,
  };
}

/**
 * Consume a supported image event synchronously (D1.1), then hand off async work.
 * Returns true when the event was consumed.
 */
export function consumeImageEvent(
  event: Event,
  candidate: ImagePasteCandidate | null,
  view: EditorView,
  handlers: ImagePasteDropHandlers,
): boolean {
  if (!candidate) {
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  if (handlers.isInert()) {
    return true;
  }
  handlers.onImage(candidate, view);
  return true;
}

export function createImagePasteDropExtension(
  handlers: ImagePasteDropHandlers,
): Extension {
  return EditorView.domEventHandlers({
    paste(event, view) {
      const candidate = detectImagePaste(event);
      return consumeImageEvent(event, candidate, view, handlers);
    },
    drop(event, view) {
      const candidate = detectImageDrop(event);
      return consumeImageEvent(event, candidate, view, handlers);
    },
  });
}
