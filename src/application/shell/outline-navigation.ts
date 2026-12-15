export const OUTLINE_NAVIGATE_EVENT = "outline-navigate";

export interface OutlineNavigateDetail {
  readonly line: number;
  readonly column?: number;
  readonly matchLength?: number;
  readonly path?: string;
}

export function dispatchOutlineNavigate(detail: OutlineNavigateDetail): void {
  window.dispatchEvent(new CustomEvent(OUTLINE_NAVIGATE_EVENT, { detail }));
}
