import type { DocumentId } from "../../domain/document/types";
import type { RemoteImagePolicy } from "../../domain/settings/app-settings-v1";

export interface PreviewContextValue {
  readonly editing?: PreviewEditingContext;
  readonly documentId: DocumentId | null;
  readonly documentPath: string | null;
  /** Current document markdown — used to resolve `#anchor` → outline line. */
  readonly markdown: string;
  readonly remoteImagePolicy: RemoteImagePolicy;
  /** Bumped when the document-session remote-image allowlist changes. */
  readonly remoteImageAllowlistRevision: number;
  readonly onOpenMarkdown: (path: string) => void;
  readonly onNavigateAnchor: (anchorId: string, line: number | null) => void;
}

export interface PreviewEditingContext {
  readonly blocks: readonly import("../../domain/preview/editable-projection").EditableProjection[];
  readonly source: string;
  readonly renderedSource: string;
  readonly readOnly: boolean;
  readonly blockLabel: string;
  readonly newParagraph?: string;
  readonly onRefusal: () => void;
  readonly tailFrom?: number | null;
  readonly onSyntheticActivity?: (from: number | null) => void;
  readonly onRestoreSelection: (selection: { from: number; to: number }) => void;
  readonly registerBlock: (
    block: import("../../domain/preview/editable-projection").EditableProjection,
    node: HTMLElement | null,
    onSelectionRestored?: (selection: { from: number; to: number }) => void,
    readyForSource?: (source: string) => boolean,
  ) => void;
  readonly onCancelSelection?: () => void;
  readonly onCompositionActivity?: (active: boolean) => void;
  readonly onSurfaceCommit?: () => void;
}
