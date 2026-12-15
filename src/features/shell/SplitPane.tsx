import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { PaneOrder } from "../../domain/settings/app-settings-v1";
import "./SplitPane.css";

interface SplitPaneProps {
  readonly label: string;
  readonly initialRatio?: number;
  readonly minLeftPx?: number;
  readonly minRightPx?: number;
  readonly paneOrder: PaneOrder;
  readonly editorVisible: boolean;
  readonly previewVisible: boolean;
  /** Stable editor host — always the same React tree position. */
  readonly editor: ReactNode;
  /** Stable preview host — always the same React tree position. */
  readonly preview: ReactNode;
}

export function SplitPane({
  label,
  initialRatio = 0.5,
  minLeftPx = 200,
  minRightPx = 200,
  paneOrder,
  editorVisible,
  previewVisible,
  editor,
  preview,
}: SplitPaneProps) {
  const { t } = useTranslation();
  const leadingId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(initialRatio);
  const bothVisible = editorVisible && previewVisible;
  const editorIsLeading = paneOrder === "editor-preview";
  const [size, setSize] = useState({ width: 0, height: 0 });
  const drag = useRef<number | null>(null);

  useLayoutEffect(() => {
    const root = containerRef.current;
    if (!root || !bothVisible || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [bothVisible]);

  // Use the actual document area: expanding the sidebar can make a wide
  // desktop window too narrow for two horizontal panes.
  const vertical = bothVisible && size.width > 0 && size.width < 540;
  const available = (vertical ? size.height : size.width) - 8;
  const minimum =
    available > 0 ? Math.min(0.5, (vertical ? 130 : minLeftPx) / available) : 0.1;
  const maximum =
    available > 0 ? Math.max(0.5, 1 - (vertical ? 130 : minRightPx) / available) : 0.9;
  const clamp = (next: number) => Math.min(maximum, Math.max(minimum, next));
  const value = clamp(ratio);
  const onHandleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!bothVisible) return;
    const direction =
      !vertical && getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    const step = (event.shiftKey ? 0.1 : 0.02) * direction;
    const negative = vertical ? "ArrowUp" : "ArrowLeft";
    const positive = vertical ? "ArrowDown" : "ArrowRight";
    const next =
      event.key === negative
        ? value - step
        : event.key === positive
          ? value + step
          : event.key === "Home"
            ? minimum
            : event.key === "End"
              ? maximum
              : event.key === "Enter"
                ? 0.5
                : null;
    if (next === null) return;
    event.preventDefault();
    setRatio(clamp(next));
  };
  const leadingBasis = bothVisible ? `${value * 100}%` : "100%";
  const trailingBasis = bothVisible ? `${(1 - value) * 100}%` : "100%";
  const editorBasis = editorIsLeading ? leadingBasis : trailingBasis;
  const previewBasis = editorIsLeading ? trailingBasis : leadingBasis;

  return (
    <div
      ref={containerRef}
      className={`split-pane${bothVisible ? "" : " split-pane--single"}`}
      data-pane-order={paneOrder}
      data-stacked={vertical}
    >
      <div
        className={[
          "split-pane__pane",
          "split-pane__pane--editor",
          editorIsLeading ? "split-pane__pane--leading" : "split-pane__pane--trailing",
        ].join(" ")}
        style={{
          order: editorIsLeading ? 0 : 2,
          flexBasis: editorVisible ? editorBasis : 0,
        }}
        id={editorIsLeading ? leadingId : undefined}
        hidden={!editorVisible}
      >
        {editor}
      </div>
      {/* A focusable ARIA window splitter is an adjustable separator. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        role="separator"
        aria-controls={leadingId}
        aria-orientation={vertical ? "horizontal" : "vertical"}
        aria-valuemin={Math.round(minimum * 100)}
        aria-valuemax={Math.round(maximum * 100)}
        aria-valuenow={Math.round(value * 100)}
        className="split-pane__divider"
        style={{ order: 1 }}
        aria-label={label || t("preview.split.resize")}
        hidden={!bothVisible}
        tabIndex={bothVisible ? 0 : -1}
        onDoubleClick={() => setRatio(0.5)}
        onPointerDown={(event) => {
          if (!bothVisible || event.button !== 0 || !event.isPrimary) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = event.pointerId;
        }}
        onPointerMove={(event) => {
          const container = containerRef.current;
          if (
            drag.current !== event.pointerId ||
            !bothVisible ||
            !container ||
            available <= 0
          )
            return;
          const rect = container.getBoundingClientRect();
          const offset = vertical
            ? event.clientY - rect.top
            : getComputedStyle(container).direction === "rtl"
              ? rect.right - event.clientX
              : event.clientX - rect.left;
          setRatio(clamp((offset - 4) / available));
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onKeyDown={onHandleKeyDown}
      />
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        className={[
          "split-pane__pane",
          "split-pane__pane--preview",
          editorIsLeading ? "split-pane__pane--trailing" : "split-pane__pane--leading",
        ].join(" ")}
        style={{
          order: editorIsLeading ? 2 : 0,
          flexBasis: previewVisible ? previewBasis : 0,
        }}
        id={!editorIsLeading ? leadingId : undefined}
        hidden={!previewVisible}
      >
        {preview}
      </div>
    </div>
  );
}
