import type { PaneVisibilityStatusKind } from "../../domain/document/pane-visibility";

export const EDITOR_STATUS_EVENT = "editor-status";

export interface EditorStatusDetail {
  readonly line: number;
  readonly column: number;
  readonly outlineLine?: number;
  readonly isDirty: boolean;
  readonly isReadOnly: boolean;
  readonly isConflict: boolean;
  readonly isMissing: boolean;
  readonly encoding: string;
  readonly lineEnding: string;
  readonly words: string;
  readonly chars: string;
  readonly displayName: string;
  /** Pane summary for status chip (Both / Editor / Preview). */
  readonly paneVisibility: PaneVisibilityStatusKind;
  /** Characters in the primary selection; 0 when caret-only. */
  readonly selectionLength: number;
  readonly isLargeFile: boolean;
  /** Preview pipeline error message when present. */
  readonly previewError: string | null;
}

export const DEFAULT_EDITOR_STATUS: EditorStatusDetail = {
  line: 1,
  column: 1,
  isDirty: false,
  isReadOnly: false,
  isConflict: false,
  isMissing: false,
  encoding: "utf-8",
  lineEnding: "lf",
  words: "0",
  chars: "0",
  displayName: "",
  paneVisibility: "both",
  selectionLength: 0,
  isLargeFile: false,
  previewError: null,
};
