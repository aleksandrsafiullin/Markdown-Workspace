import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/** Focusable descendants inside a modal container (excludes tabindex=-1). */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (element) =>
      element.getAttribute("aria-hidden") !== "true" && element.tabIndex >= 0,
  );
}

export interface UseFocusTrapOptions {
  readonly enabled?: boolean;
  /** Escape handler; omit to leave Escape to other listeners. */
  readonly onEscape?: () => void;
  /** Preferred initial focus; falls back to first focusable. */
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
  /** Restore previously focused element on unmount (default true). */
  readonly restoreFocus?: boolean;
  /**
   * Mutable override checked on unmount (wins over `restoreFocus`).
   * Set `current = false` before close when navigating elsewhere (e.g. About → Privacy).
   */
  readonly restoreFocusRef?: RefObject<boolean>;
}

/**
 * Tab-cycles focus within `containerRef` while enabled; restores opener focus on cleanup.
 * `onEscape` is read via ref so identity changes (e.g. palette close after each keystroke)
 * do not re-run the effect or re-steal focus.
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  options: UseFocusTrapOptions = {},
): void {
  const {
    enabled = true,
    onEscape,
    initialFocusRef,
    restoreFocus = true,
    restoreFocusRef,
  } = options;
  const onEscapeRef = useRef(onEscape);
  const restoreFocusLatestRef = useRef(restoreFocus);

  // Keep latest callbacks/flags without re-subscribing the trap (avoids focus thrash).
  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    restoreFocusLatestRef.current = restoreFocus;
  }, [restoreFocus]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    const container = containerRef.current;
    if (!container) {
      return undefined;
    }

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusInitial = (): void => {
      const preferred = initialFocusRef?.current;
      if (preferred) {
        preferred.focus();
        return;
      }
      getFocusableElements(container)[0]?.focus();
    };

    focusInitial();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && onEscapeRef.current) {
        event.preventDefault();
        event.stopPropagation();
        onEscapeRef.current();
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;

      if (!(active instanceof Node) || !container.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    const restoreOverrideRef = restoreFocusRef;
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const shouldRestore = restoreOverrideRef
        ? restoreOverrideRef.current
        : restoreFocusLatestRef.current;
      if (shouldRestore && previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [containerRef, enabled, initialFocusRef, restoreFocusRef]);
}
