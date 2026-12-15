import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  FORMAT_TOOLBAR_COLLAPSE_ORDER,
  resolveFormatToolbarOverflow,
} from "../../domain/shell/format-toolbar-overflow";

const GROUP_ATTR = "data-format-group";

function parseCssPx(value: string, remPx: number): number {
  if (!value || value === "normal" || value === "auto") {
    return 0;
  }
  const first = value.trim().split(/\s+/u)[0] ?? "";
  const n = Number.parseFloat(first);
  if (!Number.isFinite(n)) {
    return 0;
  }
  if (first.endsWith("rem")) {
    return n * remPx;
  }
  return n;
}

function remPx(): number {
  const raw = getComputedStyle(document.documentElement).fontSize;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : 16;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function readNaturalGroupWidths(
  measureRoot: HTMLElement,
): Record<string, number> | null {
  const next: Record<string, number> = {};
  for (const id of FORMAT_TOOLBAR_COLLAPSE_ORDER) {
    const el = measureRoot.querySelector<HTMLElement>(`[${GROUP_ATTR}="${id}"]`);
    if (!el) {
      return null;
    }
    const width = el.offsetWidth;
    if (!(width > 0)) {
      return null;
    }
    next[id] = width;
  }
  return next;
}

function readOverflowMetrics(
  measureRoot: HTMLElement,
  liveRoot: HTMLElement,
): { flexGap: number; separatorWidth: number; overflowTriggerWidth: number } {
  const rootRem = remPx();
  const formatStyle = getComputedStyle(liveRoot);
  const flexGap =
    parseCssPx(formatStyle.columnGap, rootRem) || parseCssPx(formatStyle.gap, rootRem);

  const separator = measureRoot.querySelector<HTMLElement>(
    ".toolbar__format-separator",
  );
  let separatorWidth = 0;
  if (separator) {
    const sepStyle = getComputedStyle(separator);
    separatorWidth =
      separator.offsetWidth +
      parseCssPx(sepStyle.marginLeft, rootRem) +
      parseCssPx(sepStyle.marginRight, rootRem);
  }

  const group = measureRoot.querySelector<HTMLElement>(".toolbar__format-group");
  const groupStyle = group ? getComputedStyle(group) : null;
  const groupGap = groupStyle
    ? parseCssPx(groupStyle.columnGap, rootRem) || parseCssPx(groupStyle.gap, rootRem)
    : 0;

  const button = measureRoot.querySelector<HTMLElement>(".toolbar__format-button");
  const buttonWidth = button?.offsetWidth ?? 0;
  const overflowTriggerWidth = buttonWidth > 0 ? buttonWidth + groupGap : 0;

  return { flexGap, separatorWidth, overflowTriggerWidth };
}

function widthFromResizeEntries(
  entries: readonly ResizeObserverEntry[],
  live: HTMLElement,
): number {
  for (const entry of entries) {
    if (entry.target !== live) {
      continue;
    }
    const width = entry.contentRect?.width;
    if (typeof width === "number" && width > 0) {
      return width;
    }
  }
  for (const entry of entries) {
    const width = entry.contentRect?.width;
    if (typeof width === "number" && width > 0) {
      return width;
    }
  }
  if (live.clientWidth > 0) {
    return live.clientWidth;
  }
  const rectWidth = live.getBoundingClientRect().width;
  return rectWidth > 0 ? rectWidth : 0;
}

function naturalWidthsReady(
  widths: Readonly<Record<string, number>> | null,
): widths is Record<string, number> {
  if (widths === null) {
    return false;
  }
  return FORMAT_TOOLBAR_COLLAPSE_ORDER.every((id) => (widths[id] ?? 0) > 0);
}

type ElementRef = { readonly current: HTMLElement | null };

export function useFormatToolbarOverflow(
  liveRef: ElementRef,
  measureRef: ElementRef,
  forceCollapsedGroups?: readonly string[],
): {
  readonly collapsedGroupIds: ReadonlySet<string>;
  readonly wrap: boolean;
} {
  const [policyCollapsed, setPolicyCollapsed] = useState<readonly string[]>([]);
  const naturalWidthsRef = useRef<Record<string, number> | null>(null);

  useLayoutEffect(() => {
    const live = liveRef.current;
    const measure = measureRef.current;
    if (!live || !measure) {
      return;
    }

    let frame: number | null = null;
    let cancelled = false;

    const apply = (entries: readonly ResizeObserverEntry[] = []) => {
      if (cancelled) {
        return;
      }

      const measured = readNaturalGroupWidths(measure);
      if (naturalWidthsReady(measured)) {
        naturalWidthsRef.current = measured;
      }

      const cached = naturalWidthsRef.current;
      const containerWidth = widthFromResizeEntries(entries, live);
      const metrics = readOverflowMetrics(measure, live);

      if (
        !naturalWidthsReady(cached) ||
        containerWidth <= 0 ||
        !(metrics.overflowTriggerWidth > 0)
      ) {
        return;
      }

      const result = resolveFormatToolbarOverflow({
        containerWidth,
        groupWidths: cached,
        overflowTriggerWidth: metrics.overflowTriggerWidth,
        flexGap: metrics.flexGap,
        separatorWidth: metrics.separatorWidth,
      });
      setPolicyCollapsed((prev) =>
        sameIds(prev, result.collapsedGroupIds) ? prev : result.collapsedGroupIds,
      );
    };

    const schedule = (entries: readonly ResizeObserverEntry[] = []) => {
      if (frame != null) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        apply(entries);
      });
    };

    apply();

    let observer: ResizeObserver | null = null;
    const onWindowResize = () => {
      schedule();
    };

    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        schedule(entries);
      });
      observer.observe(live);
    } else {
      window.addEventListener("resize", onWindowResize);
    }

    return () => {
      cancelled = true;
      if (frame != null) {
        cancelAnimationFrame(frame);
      }
      observer?.disconnect();
      window.removeEventListener("resize", onWindowResize);
    };
  }, [liveRef, measureRef]);

  const collapsedGroupIds = useMemo(() => {
    if (forceCollapsedGroups !== undefined) {
      return new Set(forceCollapsedGroups);
    }
    return new Set(policyCollapsed);
  }, [forceCollapsedGroups, policyCollapsed]);

  const wrap = FORMAT_TOOLBAR_COLLAPSE_ORDER.every((id) => collapsedGroupIds.has(id));

  return { collapsedGroupIds, wrap };
}
