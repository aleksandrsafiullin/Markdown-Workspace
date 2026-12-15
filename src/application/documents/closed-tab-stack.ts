/** Cap for FR-TAB-007 reopen LIFO (Section 30). */
export const CLOSED_TAB_STACK_CAP = 10;

export type ClosedTabStackListener = () => void;

/**
 * Thin LIFO of closed document paths. Untitled / no-path closes never push.
 * Cancel/review must not call {@link ClosedTabStack.push}.
 */
export class ClosedTabStack {
  private readonly paths: string[] = [];
  private readonly listeners = new Set<ClosedTabStackListener>();

  constructor(private readonly cap: number = CLOSED_TAB_STACK_CAP) {}

  push(canonicalPath: string): void {
    const trimmed = canonicalPath.trim();
    if (!trimmed) {
      return;
    }
    // Deduplicate: move existing entry to the top.
    const existing = this.paths.indexOf(trimmed);
    if (existing >= 0) {
      this.paths.splice(existing, 1);
    }
    this.paths.push(trimmed);
    while (this.paths.length > this.cap) {
      this.paths.shift();
    }
    this.emit();
  }

  pop(): string | undefined {
    const path = this.paths.pop();
    if (path !== undefined) {
      this.emit();
    }
    return path;
  }

  peek(): string | undefined {
    return this.paths[this.paths.length - 1];
  }

  size(): number {
    return this.paths.length;
  }

  isEmpty(): boolean {
    return this.paths.length === 0;
  }

  clear(): void {
    if (this.paths.length === 0) {
      return;
    }
    this.paths.length = 0;
    this.emit();
  }

  subscribe(listener: ClosedTabStackListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const closedTabStack = new ClosedTabStack();
