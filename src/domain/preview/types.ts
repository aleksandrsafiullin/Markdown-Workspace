import type { EditableProjection } from "./editable-projection";
import type { Root as HastRoot } from "hast";

export interface SourceLineEntry {
  readonly line: number;
  readonly elementId: string;
}

export interface RenderRequest {
  readonly version: number;
  readonly documentId: string;
  readonly markdown: string;
  readonly showFrontMatter: boolean;
}

export interface RenderResult {
  readonly version: number;
  readonly documentId: string;
  readonly hast: HastRoot;
  readonly editableBlocks?: readonly EditableProjection[];
  readonly markdown?: string;
  readonly frontMatter: string | null;
  readonly sourceMap: readonly SourceLineEntry[];
  readonly renderMs: number;
}

export type RenderErrorResult = {
  readonly version: number;
  readonly documentId: string;
  readonly error: string;
};

export type WorkerOutMessage =
  | { readonly type: "rendered"; readonly result: RenderResult }
  | { readonly type: "error"; readonly result: RenderErrorResult };

export type WorkerInMessage = {
  readonly type: "render";
  readonly request: RenderRequest;
};
