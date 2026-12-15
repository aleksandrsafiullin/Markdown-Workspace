import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "../../components/ui/IconButton";
import {
  allocateSidebarPaneHeights,
  readSidebarPanePreferences,
  rememberSidebarPaneHeights,
  resizeSidebarBoundary,
  sidebarBoundaryRange,
  writeSidebarPanePreferences,
  type SidebarPaneHeights,
  type SidebarPaneId,
  type SidebarPaneMetric,
  type SidebarPanePreferences,
} from "./sidebar-pane-layout";

const DIVIDER_HEIGHT = 6;

interface LayoutMeasurement {
  readonly panes: readonly SidebarPaneMetric[];
  readonly available: number;
}

interface DragState {
  readonly pointerId: number;
  readonly startY: number;
  readonly boundary: number;
  readonly heights: SidebarPaneHeights;
  readonly preferences: SidebarPanePreferences;
  readonly measurement: LayoutMeasurement;
}

interface PaneLayoutContext {
  readonly measurement: LayoutMeasurement;
  readonly heights: SidebarPaneHeights;
  readonly reset: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>, boundary: number) => void;
  readonly onPointerDown: (
    event: PointerEvent<HTMLDivElement>,
    boundary: number,
  ) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  readonly finishDrag: (cancel?: boolean, pointerId?: number) => void;
}

const PaneLayout = createContext<PaneLayoutContext | null>(null);

function outerHeight(element: HTMLElement): number {
  const style = getComputedStyle(element);
  return (
    element.getBoundingClientRect().height +
    (parseFloat(style.marginTop) || 0) +
    (parseFloat(style.marginBottom) || 0)
  );
}

export function SidebarPaneGroup({
  enabled,
  title,
  children,
}: {
  readonly enabled: boolean;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [preferences, setPreferences] = useState(readSidebarPanePreferences);
  const [measurement, setMeasurement] = useState<LayoutMeasurement>({
    panes: [],
    available: 0,
  });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const heights = allocateSidebarPaneHeights(
    measurement.panes,
    measurement.available,
    preferences,
  );

  useEffect(() => {
    if (!dragging) writeSidebarPanePreferences(preferences);
  }, [preferences, dragging]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // Hidden shells can briefly report zero during mount/view transitions.
      if (container.clientHeight <= 0) return;
      const panes: SidebarPaneMetric[] = [];
      for (const section of container.querySelectorAll<HTMLElement>(
        "[data-sidebar-pane]:not([data-sidebar-detached='true'])",
      )) {
        const header = section.querySelector<HTMLElement>("[data-sidebar-header]");
        const body = section.querySelector<HTMLElement>("[data-sidebar-body]");
        if (!header || !body) continue;
        const id = section.dataset.sidebarPane as SidebarPaneId;
        const collapsed = section.dataset.sidebarCollapsed === "true";
        const style = getComputedStyle(section);
        const headerHeight = outerHeight(header);
        const chrome =
          headerHeight +
          (parseFloat(style.paddingTop) || 0) +
          (parseFloat(style.paddingBottom) || 0) +
          (parseFloat(style.borderTopWidth) || 0) +
          (parseFloat(style.borderBottomWidth) || 0);
        const targets = body.querySelectorAll<HTMLElement>("[data-sidebar-measure]");
        const content = targets.length
          ? [...targets].reduce((sum, target) => sum + outerHeight(target), 0)
          : outerHeight((body.firstElementChild as HTMLElement) ?? body);
        const bodyGap = collapsed
          ? 0
          : parseFloat(getComputedStyle(body).marginTop) || 0;
        const minimumBody = id === "files" ? 60 : 32;
        // In short windows the pane uses tighter padding. Only use the
        // full-size fallback while the header has no measurable geometry.
        const fallback = collapsed ? 48 : id === "files" ? 116 : 88;
        const minimum = Math.max(
          headerHeight > 0 ? 0 : fallback,
          Math.ceil(chrome + bodyGap + (collapsed ? 0 : minimumBody)),
        );
        panes.push({
          id,
          collapsed,
          minimum,
          preferred: collapsed
            ? minimum
            : Math.max(minimum, Math.ceil(chrome + bodyGap + content)),
        });
      }
      const dividers = Math.max(0, panes.filter((pane) => !pane.collapsed).length - 1);
      const next = {
        panes,
        available: Math.max(0, container.clientHeight - dividers * DIVIDER_HEIGHT),
      };
      setMeasurement((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const resize =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    const observe = () => {
      resize?.disconnect();
      resize?.observe(container);
      for (const target of container.querySelectorAll<HTMLElement>(
        "[data-sidebar-header], [data-sidebar-measure], [data-sidebar-content]",
      ))
        resize?.observe(target);
      schedule();
    };
    const mutations = new MutationObserver(observe);
    mutations.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-sidebar-collapsed", "data-sidebar-detached"],
    });
    measure();
    observe();
    window.addEventListener("resize", schedule);
    return () => {
      resize?.disconnect();
      mutations.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
    };
  }, [enabled]);

  const finishDrag = (cancel = false, pointerId?: number) => {
    const drag = dragRef.current;
    if (!drag || (pointerId !== undefined && drag.pointerId !== pointerId)) return;
    dragRef.current = null;
    if (cancel) setPreferences(drag.preferences);
    setDragging(false);
  };

  useLayoutEffect(() => {
    const drag = dragRef.current;
    if (!drag || drag.measurement === measurement) return;
    // A content/view/viewport change invalidates the pointer-down geometry.
    dragRef.current = null;
    setPreferences(drag.preferences);
    setDragging(false);
  }, [measurement]);

  useEffect(() => {
    const cancel = () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      setPreferences(drag.preferences);
      setDragging(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && dragRef.current) {
        event.preventDefault();
        cancel();
      }
    };
    if (!enabled) cancel();
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled]);

  const reset = () => {
    dragRef.current = null;
    setDragging(false);
    setPreferences({});
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, boundary: number) => {
    const step = event.shiftKey ? 32 : 8;
    const range = sidebarBoundaryRange(
      measurement.panes,
      heights,
      boundary,
      measurement.available,
    );
    const delta = {
      ArrowUp: -step,
      ArrowDown: step,
      Home: range.minimum - range.value,
      End: range.maximum - range.value,
    }[event.key];
    if (event.key === "Enter") {
      event.preventDefault();
      reset();
    } else if (delta !== undefined) {
      event.preventDefault();
      setPreferences(
        rememberSidebarPaneHeights(
          measurement.panes,
          resizeSidebarBoundary(
            measurement.panes,
            heights,
            boundary,
            delta,
            measurement.available,
          ),
          preferences,
        ),
      );
    }
  };

  return (
    <PaneLayout.Provider
      value={
        enabled
          ? {
              measurement,
              heights,
              reset,
              onKeyDown,
              onPointerDown: (event, boundary) => {
                if (event.button !== 0 || event.isPrimary === false || dragRef.current)
                  return;
                event.preventDefault();
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                dragRef.current = {
                  pointerId: event.pointerId,
                  startY: event.clientY,
                  boundary,
                  heights,
                  preferences,
                  measurement,
                };
                setDragging(true);
              },
              onPointerMove: (event) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                setPreferences(
                  rememberSidebarPaneHeights(
                    drag.measurement.panes,
                    resizeSidebarBoundary(
                      drag.measurement.panes,
                      drag.heights,
                      drag.boundary,
                      event.clientY - drag.startY,
                      drag.measurement.available,
                    ),
                    drag.preferences,
                  ),
                );
              },
              finishDrag,
            }
          : null
      }
    >
      <header className="sidebar__header">
        <h2>{title}</h2>
        {enabled ? (
          <IconButton
            label={t("shell.sidebar.autoSize")}
            className="sidebar__auto-size"
            onClick={reset}
          >
            <RotateCcw size={13} aria-hidden="true" />
          </IconButton>
        ) : null}
      </header>
      <div
        ref={containerRef}
        className={`sidebar__panes${enabled ? "" : " sidebar__panes--inactive"}${dragging ? " sidebar__panes--resizing" : ""}`}
        data-sidebar-sizing={Object.keys(preferences).length ? "manual" : "auto"}
      >
        {children}
      </div>
      {enabled ? (
        <span id="sidebar-resize-help" className="sr-only">
          {t("shell.sidebar.resizeHint")}
        </span>
      ) : null}
    </PaneLayout.Provider>
  );
}

interface SidebarPaneProps extends HTMLAttributes<HTMLElement> {
  readonly paneId: SidebarPaneId;
  readonly title: string;
  readonly collapsed?: boolean;
  readonly detached?: boolean;
}

/** Keeps each panel mounted; resizing changes only its containing section. */
export function SidebarPane({
  paneId,
  title,
  collapsed = false,
  detached = false,
  children,
  className,
  style,
  ...props
}: SidebarPaneProps) {
  const { t } = useTranslation();
  const layout = useContext(PaneLayout);
  const index = layout?.measurement.panes.findIndex((pane) => pane.id === paneId) ?? -1;
  const next = layout?.measurement.panes
    .slice(index + 1)
    .find((pane) => !pane.collapsed);
  const resizable = layout && !collapsed && !detached && index >= 0 && next;
  const range =
    layout && index >= 0
      ? sidebarBoundaryRange(
          layout.measurement.panes,
          layout.heights,
          index,
          layout.measurement.available,
        )
      : null;

  return (
    <>
      <section
        {...props}
        id={`sidebar-pane-${paneId}`}
        className={`${className ?? ""}${layout && !detached ? " sidebar__pane" : ""}`}
        data-sidebar-pane={paneId}
        data-sidebar-collapsed={collapsed}
        data-sidebar-detached={detached || props.hidden}
        style={{
          ...style,
          ...(layout && !detached ? { height: layout.heights[paneId] } : {}),
        }}
      >
        {children}
      </section>
      {/* ARIA 1.1 defines a focusable separator as a widget; jsx-a11y classifies all separators as static. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      {resizable && range ? (
        <div
          role="separator"
          tabIndex={0}
          className="sidebar__section-divider"
          aria-orientation="horizontal"
          aria-label={t("shell.sidebar.resizeSection", { name: title })}
          aria-controls={`sidebar-pane-${paneId}`}
          aria-describedby="sidebar-resize-help"
          aria-valuemin={Math.round(range.minimum)}
          aria-valuemax={Math.round(range.maximum)}
          aria-valuenow={Math.round(range.value)}
          onKeyDown={(event) => layout.onKeyDown(event, index)}
          onPointerDown={(event) => layout.onPointerDown(event, index)}
          onPointerMove={layout.onPointerMove}
          onPointerUp={(event) => layout.finishDrag(false, event.pointerId)}
          onPointerCancel={(event) => layout.finishDrag(true, event.pointerId)}
          onLostPointerCapture={(event) => layout.finishDrag(false, event.pointerId)}
          onDoubleClick={layout.reset}
          title={t("shell.sidebar.resizeHint")}
        />
      ) : null}
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
    </>
  );
}
