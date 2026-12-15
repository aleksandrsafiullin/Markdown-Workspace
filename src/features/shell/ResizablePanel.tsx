import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import "./ResizablePanel.css";

interface ResizablePanelProps {
  readonly id: string;
  readonly label: string;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly defaultWidth: number;
  readonly width: number;
  readonly collapsed?: boolean;
  readonly onWidthChange: (width: number) => void;
  readonly children: ReactNode;
}

interface Drag {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  readonly direction: number;
  readonly handle: HTMLElement;
}

function resizeDirection(handle: HTMLElement): number {
  return handle.closest("[dir]")?.getAttribute("dir") === "rtl" ? -1 : 1;
}

export function ResizablePanel({
  id,
  label,
  minWidth,
  maxWidth,
  defaultWidth,
  width,
  collapsed = false,
  onWidthChange,
  children,
}: ResizablePanelProps) {
  const drag = useRef<Drag | null>(null);
  const [draftWidth, setDraftWidth] = useState<number | null>(null);

  const clamp = (value: number) => Math.min(maxWidth, Math.max(minWidth, value));
  const dragWidth = (active: Drag, clientX: number) =>
    clamp(active.startWidth + (clientX - active.startX) * active.direction);

  const cancelDrag = useCallback((pointerId?: number) => {
    const active = drag.current;
    if (!active || (pointerId !== undefined && pointerId !== active.pointerId)) return;
    drag.current = null;
    setDraftWidth(null);
    if (active.handle.hasPointerCapture?.(active.pointerId)) {
      active.handle.releasePointerCapture(active.pointerId);
    }
  }, []);

  useEffect(() => {
    const onBlur = () => cancelDrag();
    if (collapsed) cancelDrag();
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [cancelDrag, collapsed]);

  const onHandleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (drag.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelDrag();
      }
      return;
    }
    const step = (event.shiftKey ? 32 : 8) * resizeDirection(event.currentTarget);
    const next = {
      ArrowLeft: width - step,
      ArrowRight: width + step,
      Home: minWidth,
      End: maxWidth,
      Enter: defaultWidth,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onWidthChange(clamp(next));
  };

  return (
    <div
      id={id}
      className="resizable-panel"
      style={{ width: draftWidth ?? width }}
      hidden={collapsed}
    >
      {children}
      {/* A focusable ARIA separator is a widget. jsx-a11y classifies all separators as static. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        role="separator"
        tabIndex={0}
        className="resizable-panel__handle"
        data-resizing={draftWidth !== null}
        aria-orientation="vertical"
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        aria-valuenow={Math.round(draftWidth ?? width)}
        aria-label={label}
        aria-controls={id}
        onPointerDown={(event) => {
          if (event.button !== 0 || event.isPrimary === false || drag.current) return;
          event.preventDefault();
          const handle = event.currentTarget;
          handle.focus({ preventScroll: true });
          handle.setPointerCapture(event.pointerId);
          drag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth: width,
            direction: resizeDirection(handle),
            handle,
          };
          setDraftWidth(width);
        }}
        onPointerMove={(event) => {
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          setDraftWidth(dragWidth(active, event.clientX));
        }}
        onPointerUp={(event) => {
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          const next = dragWidth(active, event.clientX);
          if (next !== width) onWidthChange(next);
          cancelDrag();
        }}
        onPointerCancel={(event) => cancelDrag(event.pointerId)}
        onLostPointerCapture={(event) => cancelDrag(event.pointerId)}
        onDoubleClick={() => onWidthChange(defaultWidth)}
        onKeyDown={onHandleKeyDown}
      />
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
    </div>
  );
}
