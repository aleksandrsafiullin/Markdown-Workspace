/** Result of `showSaveFilePicker` (or unsupported / cancel). */
export type BrowserSaveFilePickerResult =
  | { readonly kind: "picked"; readonly handle: FileSystemFileHandle }
  | { readonly kind: "cancelled" }
  | { readonly kind: "unsupported" };

export interface BrowserSaveFilePickerOptions {
  readonly suggestedName?: string;
}

type ShowSaveFilePickerOptions = {
  readonly suggestedName?: string;
  readonly types?: ReadonlyArray<{
    readonly description?: string;
    readonly accept: Record<string, readonly string[]>;
  }>;
};

type WindowWithSaveFilePicker = Window & {
  showSaveFilePicker?: (
    options?: ShowSaveFilePickerOptions,
  ) => Promise<FileSystemFileHandle>;
};

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "AbortError"
  );
}

function getShowSaveFilePicker():
  ((options?: ShowSaveFilePickerOptions) => Promise<FileSystemFileHandle>) | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  const fn = (window as WindowWithSaveFilePicker).showSaveFilePicker;
  return typeof fn === "function" ? fn.bind(window) : undefined;
}

/**
 * Prefer File System Access `showSaveFilePicker`; cancel → cancelled; missing API → unsupported.
 */
export async function pickSaveFileHandle(
  options: BrowserSaveFilePickerOptions = {},
): Promise<BrowserSaveFilePickerResult> {
  const showSaveFilePicker = getShowSaveFilePicker();
  if (!showSaveFilePicker) {
    return { kind: "unsupported" };
  }

  try {
    const handle = await showSaveFilePicker({
      suggestedName: options.suggestedName,
      types: [
        {
          description: "Markdown",
          accept: {
            "text/markdown": [".md", ".markdown", ".mdown", ".mkd"],
            "text/plain": [".md", ".markdown", ".mdown", ".mkd", ".txt"],
          },
        },
      ],
    });
    return { kind: "picked", handle };
  } catch (error) {
    if (isAbortError(error)) {
      return { kind: "cancelled" };
    }
    throw error;
  }
}
