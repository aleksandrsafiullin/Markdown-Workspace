import type { OutlineNavigateDetail } from "../shell/outline-navigation";
import type { NavigationSnapshotGetter } from "./get-navigation-snapshot";
import {
  canGoBack,
  canGoForward,
  createNavigationHistory,
  entryEquals,
  getNavigationTip,
  goBack,
  goForward,
  pruneEntryAtIndex,
  pushNavigation,
  type NavigationEntry,
  type NavigationHistoryState,
  type NavigationSource,
} from "../../domain/navigation/navigation-history";
import {
  flattenOutlineTree,
  parseDocumentOutline,
} from "../../domain/outline/document-outline";

export interface NavigationDestination {
  readonly documentId?: string;
  readonly path?: string;
  readonly line?: number;
  readonly column?: number;
  readonly matchLength?: number;
  readonly anchorId?: string;
  readonly source: NavigationSource;
}

export type NavigationNotifyFn = (message: string) => void;

export interface NavigationHistoryPorts {
  readonly openPath: (path: string) => Promise<{ readonly id: string } | null>;
  readonly focusDocument: (documentId: string) => void;
  readonly dispatchOutlineNavigate: (detail: OutlineNavigateDetail) => void;
  readonly getDocumentText: (documentId: string) => string | null;
  readonly findOpenDocumentId: (path: string) => string | undefined;
  readonly hasOpenDocument: (documentId: string) => boolean;
}

export type ApplyEntryResult = "ok" | "missing" | "in-doc-miss";

export class NavigationHistoryService {
  private history: NavigationHistoryState = createNavigationHistory();
  private isRestoring = false;
  private isNavigating = false;
  private snapshotGetter: NavigationSnapshotGetter | null = null;
  private notifyFn: NavigationNotifyFn | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly ports: NavigationHistoryPorts;

  constructor(ports: NavigationHistoryPorts) {
    this.ports = ports;
  }

  setSnapshotGetter(getter: NavigationSnapshotGetter | null): void {
    this.snapshotGetter = getter;
  }

  setNotify(notify: NavigationNotifyFn | null): void {
    this.notifyFn = notify;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  canGoBack(): boolean {
    return canGoBack(this.history);
  }

  canGoForward(): boolean {
    return canGoForward(this.history);
  }

  getHistoryForTests(): NavigationHistoryState {
    return this.history;
  }

  isRestoringForTests(): boolean {
    return this.isRestoring;
  }

  isNavigatingForTests(): boolean {
    return this.isNavigating;
  }

  resetForTests(): void {
    this.history = createNavigationHistory();
    this.isRestoring = false;
    this.isNavigating = false;
    this.snapshotGetter = null;
    this.notifyFn = null;
    this.emitChange();
  }

  async navigateTo(destination: NavigationDestination): Promise<void> {
    if (this.isRestoring || this.isNavigating) {
      await this.performNavigate(destination);
      return;
    }

    const snapshot = this.snapshotGetter?.() ?? null;
    const tip = getNavigationTip(this.history);
    if (snapshot != null && !entryEquals(tip, snapshot)) {
      this.history = pushNavigation(this.history, withTimestamp(snapshot));
    }

    this.isNavigating = true;
    try {
      const opened = await this.performNavigate(destination);
      if (opened) {
        const tipCandidate = this.normalizeDestination(destination);
        const currentTip = getNavigationTip(this.history);
        if (!entryEquals(currentTip, tipCandidate)) {
          this.history = pushNavigation(this.history, tipCandidate);
        }
      }
    } finally {
      this.isNavigating = false;
    }

    this.emitChange();
  }

  async back(): Promise<void> {
    await this.restoreDirection("back");
  }

  async forward(): Promise<void> {
    await this.restoreDirection("forward");
  }

  private async restoreDirection(direction: "back" | "forward"): Promise<void> {
    const moved = direction === "back" ? goBack(this.history) : goForward(this.history);
    if (!moved) {
      return;
    }

    this.history = moved.state;
    this.isRestoring = true;
    try {
      const result = await this.applyEntry(moved.entry);
      if (result === "missing") {
        this.notifyMissing();
        this.history = pruneEntryAtIndex(this.history, this.history.index);
        await this.retrySameDirectionOnce(direction);
      }
    } finally {
      this.isRestoring = false;
    }

    this.emitChange();
  }

  private async retrySameDirectionOnce(direction: "back" | "forward"): Promise<void> {
    const moved = direction === "back" ? goBack(this.history) : goForward(this.history);
    if (!moved) {
      return;
    }

    this.history = moved.state;
    const result = await this.applyEntry(moved.entry);
    if (result === "missing") {
      this.notifyMissing();
      this.history = pruneEntryAtIndex(this.history, this.history.index);
    }
  }

  private async performNavigate(destination: NavigationDestination): Promise<boolean> {
    const opened = await this.openOrFocus(destination);
    if (!opened) {
      return false;
    }

    let line = destination.line;
    if (destination.anchorId && line == null) {
      const documentId =
        destination.documentId ??
        (destination.path
          ? this.ports.findOpenDocumentId(destination.path)
          : undefined);
      if (documentId) {
        const text = this.ports.getDocumentText(documentId);
        if (text != null) {
          const resolved = resolveAnchorLine(text, destination.anchorId);
          if (resolved != null) {
            line = resolved;
          }
        }
      }
    }

    // Only outline-navigate when we have a concrete view target. Unresolved
    // anchors must not force line 1 (PreviewLink already scrollIntoView-fallback).
    if (line != null || destination.column != null || destination.matchLength != null) {
      this.ports.dispatchOutlineNavigate({
        path: destination.path,
        line: line ?? 1,
        column: destination.column,
        matchLength: destination.matchLength,
      });
    }

    return true;
  }

  private async applyEntry(entry: NavigationEntry): Promise<ApplyEntryResult> {
    const opened = await this.openOrFocus(entry);
    if (!opened) {
      return "missing";
    }

    let line = entry.line;
    if (entry.anchorId) {
      const documentId =
        entry.documentId ??
        (entry.path ? this.ports.findOpenDocumentId(entry.path) : undefined);
      const text = documentId ? this.ports.getDocumentText(documentId) : null;
      if (text == null) {
        this.notifyMissing();
        return "in-doc-miss";
      }
      const resolved = resolveAnchorLine(text, entry.anchorId);
      if (resolved == null) {
        this.notifyMissing();
        return "in-doc-miss";
      }
      line = resolved;
    }

    if (line != null || entry.column != null || entry.matchLength != null) {
      this.ports.dispatchOutlineNavigate({
        path: entry.path,
        line: line ?? 1,
        column: entry.column,
        matchLength: entry.matchLength,
      });
    }

    return "ok";
  }

  private async openOrFocus(
    target: Pick<NavigationDestination, "documentId" | "path">,
  ): Promise<boolean> {
    if (target.documentId && this.ports.hasOpenDocument(target.documentId)) {
      this.ports.focusDocument(target.documentId);
      return true;
    }

    if (target.path) {
      try {
        const opened = await this.ports.openPath(target.path);
        return opened != null;
      } catch {
        return false;
      }
    }

    if (target.documentId) {
      // documentId present but not open and no path — treat as missing
      return false;
    }

    return false;
  }

  private normalizeDestination(destination: NavigationDestination): NavigationEntry {
    let documentId = destination.documentId;
    if (!documentId && destination.path) {
      documentId = this.ports.findOpenDocumentId(destination.path);
    }

    return withTimestamp({
      documentId,
      path: destination.path,
      line: destination.line,
      column: destination.column,
      matchLength: destination.matchLength,
      anchorId: destination.anchorId,
      source: destination.source,
      recordedAtMs: 0,
    });
  }

  private notifyMissing(): void {
    this.notifyFn?.("navigate.targetMissing");
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function resolveAnchorLine(source: string, anchorId: string): number | null {
  // Prefer outline slug/id parity with rehype-slug via assignUniqueSlugs.
  const rows = flattenOutlineTree(parseDocumentOutline(source));
  const match = rows.find((row) => row.id === anchorId);
  return match?.line ?? null;
}

function withTimestamp(entry: NavigationEntry): NavigationEntry {
  return {
    ...entry,
    recordedAtMs: entry.recordedAtMs > 0 ? entry.recordedAtMs : Date.now(),
  };
}
