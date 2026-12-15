/**
 * Pure FormattingToolbar overflow policy (TBADAPT-01).
 *
 * Decides which format-group ids stay **inline** vs **collapsed** given a
 * measured `.toolbar__format` container width and fully-expanded group widths.
 * Domain-only: no React, DOM, or `FORMAT_TOOLKIT_GROUPS` import.
 *
 * ## Collapse order
 *
 * Least-sticky first (right-to-left of the visual toolkit):
 * `suite` → `blocks` → `insert` → `lists` → `headings` → `emphasis`.
 *
 * Visual LTR in FormattingToolbar is the reverse:
 * `emphasis`, `headings`, `lists`, `insert`, `blocks`, `suite`.
 *
 * `FORMAT_TOOLBAR_COLLAPSE_ORDER` as a set must equal `FORMAT_TOOLKIT_GROUPS`
 * ids as a set (features-owned). Set-equality is asserted in TBADAPT-03;
 * this module drift-guards uniqueness / length / sequence only.
 *
 * ## Projection model (W1 — do not double-count separators)
 *
 * Remaining flex children of `.toolbar__format` = one slot per known group id
 * in visual LTR (inline `.toolbar__format-group` or collapsed overflow trigger).
 * Separators live **inside** `.toolbar__format-group` (leading sep when
 * `groupIndex > 0`). `.toolbar__format` uses `gap` between those flex children.
 *
 * - `groupWidths[id]` — natural **fully-expanded** width of that group’s flex
 *   item. If the caller measures `.toolbar__format-group` `offsetWidth`, that
 *   **includes** the leading separator for every visual group except the first.
 *   Do **not** add `separatorWidth` again for inline groups.
 * - `flexGap` — CSS `gap` between `.toolbar__format` flex children (**required**).
 *   Projected width includes `(childCount - 1) * flexGap` (0 when `childCount` is
 *   0 or 1).
 * - `separatorWidth` — extra separator contribution **not** already inside
 *   `groupWidths`. Use it for separators the overflow UI inserts around
 *   **collapsed triggers** (triggers do not bake the group’s leading separator).
 *   If a collapsed item is not the first remaining flex child, add
 *   `separatorWidth` once per such trigger. Equivalent: all collapsed triggers
 *   except a trigger that occupies the visually first slot (only when every
 *   group is collapsed, because collapse is RTL / least-sticky first).
 * - `overflowTriggerWidth` — width of one collapsed-group IconButton (no
 *   leading separator baked in).
 *
 * Projected width =
 *   sum of `groupWidths` for inline ids
 *   + `collapsedCount * overflowTriggerWidth`
 *   + `max(0, childCount - 1) * flexGap`
 *   + `separatorWidth` once per collapsed trigger that is not the first
 *     remaining flex child.
 *
 * Unknown keys in `groupWidths` are ignored. Missing widths are treated as 0.
 * Wrap when all-collapsed still exceeds `containerWidth` is a CSS last-resort
 * (TBADAPT-03 / W3) — this function does not model wrap or clipping.
 */

/** Least-sticky first. Visual LTR is the reverse. */
export const FORMAT_TOOLBAR_COLLAPSE_ORDER = [
  "suite",
  "blocks",
  "insert",
  "lists",
  "headings",
  "emphasis",
] as const;

export type FormatToolbarGroupId = (typeof FORMAT_TOOLBAR_COLLAPSE_ORDER)[number];

export type FormatToolbarOverflowInput = {
  readonly containerWidth: number;
  readonly groupWidths: Readonly<Record<string, number>>;
  readonly overflowTriggerWidth: number;
  readonly collapseOrder?: readonly string[];
  readonly flexGap: number;
  readonly separatorWidth: number;
};

export type FormatToolbarOverflowResult = {
  /** Still-inline ids in visual LTR (reverse of `collapseOrder`). */
  readonly inlineGroupIds: readonly string[];
  /** Collapsed ids in collapse order (least-sticky first). */
  readonly collapsedGroupIds: readonly string[];
};

function uniquePreserve(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    unique.push(id);
  }
  return unique;
}

function asWidth(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

function visualLtr(collapseOrder: readonly string[]): string[] {
  return collapseOrder.slice().reverse();
}

function projectWidth(
  inline: ReadonlySet<string>,
  order: readonly string[],
  groupWidths: Readonly<Record<string, number>>,
  overflowTriggerWidth: number,
  flexGap: number,
  separatorWidth: number,
): number {
  const children = visualLtr(order);
  let width = 0;

  for (const id of order) {
    if (inline.has(id)) {
      width += asWidth(groupWidths[id]);
    } else {
      width += overflowTriggerWidth;
    }
  }

  if (children.length > 1) {
    width += (children.length - 1) * flexGap;
  }

  const firstChild = children[0];
  for (const id of order) {
    if (!inline.has(id) && id !== firstChild) {
      width += separatorWidth;
    }
  }

  return width;
}

function partition(
  order: readonly string[],
  inline: ReadonlySet<string>,
): FormatToolbarOverflowResult {
  return {
    inlineGroupIds: visualLtr(order).filter((id) => inline.has(id)),
    collapsedGroupIds: order.filter((id) => !inline.has(id)),
  };
}

/**
 * Resolve inline vs collapsed format-group ids for a measured container.
 *
 * Starts every known id in `collapseOrder` (default:
 * {@link FORMAT_TOOLBAR_COLLAPSE_ORDER}) inline. While projected width exceeds
 * `containerWidth`, collapses the next still-inline id from `collapseOrder`.
 * May return **all** groups collapsed (W3). Never returns an id as both inline
 * and collapsed. Deterministic; no hysteresis.
 *
 * Non-finite or `<= 0` `containerWidth` collapses every known id.
 */
export function resolveFormatToolbarOverflow(
  input: FormatToolbarOverflowInput,
): FormatToolbarOverflowResult {
  const order = uniquePreserve(input.collapseOrder ?? FORMAT_TOOLBAR_COLLAPSE_ORDER);
  const flexGap = asWidth(input.flexGap);
  const separatorWidth = asWidth(input.separatorWidth);
  const overflowTriggerWidth = asWidth(input.overflowTriggerWidth);

  if (
    order.length === 0 ||
    !Number.isFinite(input.containerWidth) ||
    input.containerWidth <= 0
  ) {
    return partition(order, new Set());
  }

  const inline = new Set(order);

  for (const id of order) {
    const projected = projectWidth(
      inline,
      order,
      input.groupWidths,
      overflowTriggerWidth,
      flexGap,
      separatorWidth,
    );
    if (projected <= input.containerWidth) {
      break;
    }
    inline.delete(id);
  }

  return partition(order, inline);
}
